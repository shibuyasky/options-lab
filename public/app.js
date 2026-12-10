import {currency,quantity,accountLabel} from './formatters.js';
import {setupStrategyBuilder} from './strategyBuilder.js';
import {setupPortfolioInsights} from './portfolioInsights.js';
import {setupWheelTracker} from './wheelTracker.js';
import {setupTradeTicket} from './tradeTicket.js';
import {setupWorkspaceTabs} from './workspaceTabs.js';
let portfolioConnected=false;
let brokerageSyncing=false;
function updateSyncButton(){const b=document.getElementById('sync-broker');b.disabled=!portfolioConnected||brokerageSyncing;b.title=portfolioConnected?'Sync portfolio':'Connect a brokerage first';document.getElementById('sync-help').textContent=portfolioConnected?'':'Connect a brokerage first';}
const authOrigin = 'https://shibuyasky.us.auth0.com';
const redirectUri = new URL('/', location.origin).href;
const transactionKey = 'options-lab.pkce';
const status = document.getElementById('status');
const login = document.getElementById('login');
const logout = document.getElementById('logout');
const retry = document.getElementById('retry');
const workspace = document.getElementById('workspace');

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function api(path, options) {
  return fetch('/api/auth/' + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    ...options,
  });
}

function post(path, headers) {
  return api(path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', ...headers},
    body: '{}',
  });
}

async function readConfig() {
  const response = await api('config');
  if (!response.ok) throw new Error('Configuration unavailable');
  const config = await response.json();
  if (!config.configured) return null;
  if (![authOrigin, authOrigin + '/'].includes(config.issuer) || !config.audience || !config.clientId) {
    throw new Error('Invalid authentication configuration');
  }
  return config;
}

async function startLogin() {
  login.disabled = true;
  status.textContent = 'Opening Auth0â€¦';
  try {
    const config = await readConfig();
    if (!config) throw new Error('Sign-in is unavailable');
    const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const authorize = new URL('/authorize', authOrigin);
    authorize.search = new URLSearchParams({
      response_type: 'code',
      client_id: config.clientId,
      redirect_uri: redirectUri,
      audience: config.audience,
      scope: 'openid',
      state,
      code_challenge: base64url(new Uint8Array(digest)),
      code_challenge_method: 'S256',
    });
    sessionStorage.setItem(transactionKey, JSON.stringify({
      state, verifier, clientId: config.clientId, createdAt: Date.now(),
    }));
    location.assign(authorize.href);
  } catch {
    status.textContent = 'Could not start sign-in. Try again.';
    login.disabled = false;
  }
}

async function completeLogin(params) {
  const saved = sessionStorage.getItem(transactionKey);
  sessionStorage.removeItem(transactionKey);
  const transaction = JSON.parse(saved);
  const code = params.get('code');
  if (!transaction || params.getAll('state').length !== 1 || params.get('state') !== transaction.state ||
      params.getAll('code').length !== 1 || !code || params.has('error') ||
      Date.now() - transaction.createdAt > 10 * 60 * 1000) {
    throw new Error('Invalid sign-in response');
  }

  const config = await readConfig();
  if (!config || config.clientId !== transaction.clientId) throw new Error('Configuration changed');
  const response = await fetch(new URL('/oauth/token', authOrigin), {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      redirect_uri: redirectUri,
      code,
      code_verifier: transaction.verifier,
    }),
  });
  if (!response.ok) throw new Error('Token exchange failed');
  const {access_token: token} = await response.json();
  if (typeof token !== 'string' || !token) throw new Error('Access token missing');
  const session = await post('session', {Authorization: 'Bearer ' + token});
  if (!session.ok) throw new Error('Session exchange failed');
}

async function renderSession(message) {
  workspace.hidden = true;
  strategyBuilder.reset();
  portfolioInsights.reset();
  wheelTracker.reset();
  tradeTicket.reset();
  workspaceTabs.reset();
  login.hidden = true;
  retry.hidden = true;
  try {
    const response = await api('session');
    if (response.ok) {
      const {user} = await response.json();
      document.getElementById('role').textContent = user.role;
      status.textContent = message;
      workspace.hidden = false;
      void strategyBuilder.load();
      void tradeTicket.load();
      if(new URLSearchParams(location.search).get('broker')==='connected'){
        const url=new URL(location.href);url.searchParams.delete('broker');history.replaceState(null,'',url);
        await syncBrokerage(true);
      }else await Promise.all([loadBrokerage(),wheelTracker.load()]);
      return;
    }
    if (response.status !== 401) throw new Error('Session unavailable');
    const config = await readConfig();
    login.hidden = !config;
    status.textContent = config ? message || 'Sign in to open your workspace.' : 'Browser sign-in is unavailable.';
  } catch {
    status.textContent = 'Could not check your session. Try again.';
    retry.hidden = false;
  }
}

login.addEventListener('click', startLogin);
retry.addEventListener('click', () => renderSession(''));
logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    const response = await post('logout');
    if (!response.ok && response.status !== 401) throw new Error('Sign-out failed');
    await renderSession('Signed out.');
  } catch {
    await renderSession('Could not confirm sign-out. Try again.');
  } finally {
    logout.disabled = false;
  }
});

async function initialize() {
  const params = new URLSearchParams(location.search);
  let message = '';
  if (params.has('code') || params.has('error') || params.has('state')) {
    history.replaceState(null, '', redirectUri);
    try {
      await completeLogin(params);
    } catch {
      message = 'Could not complete sign-in. Try again.';
    }
  }
  await renderSession(message);
}

const portfolioInsights=setupPortfolioInsights(brokerApi,portfolioTable);
const strategyBuilder=setupStrategyBuilder();
const wheelTracker=setupWheelTracker(brokerApi,portfolioTable);
const tradeTicket=setupTradeTicket(brokerApi);
const workspaceTabs=setupWorkspaceTabs(brokerApi,portfolioTable);
initialize();

async function brokerApi(path,method='GET',signal,body={}) {
  const response=await fetch('/api/'+path,{method,signal,credentials:'same-origin',cache:'no-store',
    ...(method!=='GET'?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await response.json();
  if(!response.ok){
    const error=new Error(data.error || 'Brokerage request failed');
    error.data=data.data;
    throw error;
  }
  return data;
}
function portfolioTable(title,headers,rows) {
  const section=document.createElement('section');
  const heading=document.createElement('h3');heading.textContent=title;section.append(heading);
  const table=document.createElement('table');
  const head=document.createElement('tr');
  for(const label of headers){const th=document.createElement('th');th.textContent=label;th.scope='col';head.append(th);}
  const thead=document.createElement('thead');thead.append(head);table.append(thead);
  const body=document.createElement('tbody');
  for(const values of rows){const tr=document.createElement('tr');for(const value of values){const td=document.createElement('td');td.textContent=value ?? '?';tr.append(td);}body.append(tr);}
  table.append(body);section.append(table);return section;
}
async function loadBrokerage() {
  const feedback=document.getElementById('broker-status');
  try {
    const portfolio=await brokerApi('portfolio');
    portfolioConnected=portfolio.connected===true;updateSyncButton();
    const accounts=portfolio.accounts;
    tradeTicket.setAccounts(accounts);
    const tables=document.getElementById('broker-tables');tables.replaceChildren();
    feedback.textContent=accounts.length?'Last synced '+accounts.map(a=>a.synced_at).sort().at(-1):'Connect a brokerage to view your portfolio.';
    tables.append(portfolioTable('Connected Accounts',['Name','Account'],accounts.map(a=>[a.account.name,a.account.number])));
    tables.append(portfolioTable('Cash Balances',['Account','Currency','Cash'],accounts.flatMap(a=>a.balances.map(b=>[accountLabel(a.account),b.currency,currency(b.cash,b.currency)]))));
    const positions=accounts.flatMap(a=>a.positions.map(p=>({...p,account:accountLabel(a.account)})));
    tables.append(portfolioTable('Equity Positions',['Account','Ticker','Quantity','Average cost','Market value'],positions.filter(p=>p.kind!=='option').map(p=>[p.account,p.ticker,quantity(p.quantity),currency(p.averageCost,p.currency),currency(p.marketValue,p.currency)])));
    tables.append(portfolioTable('Option Positions',['Account','Ticker','Strike','Expiration','Put/Call','Quantity','Average cost','Market value'],positions.filter(p=>p.kind==='option').map(p=>[p.account,p.ticker,currency(p.strike,p.currency),p.expiration,p.putCall,quantity(p.quantity),currency(p.averageCost,p.currency),currency(p.marketValue,p.currency)])));
  }catch(error){portfolioConnected=false;tradeTicket.setAccounts([]);updateSyncButton();feedback.textContent=error.message;}
}
async function syncBrokerage(afterConnection=false) {
  if(brokerageSyncing || (!portfolioConnected && afterConnection!==true))return;
  brokerageSyncing=true;
  const button=document.getElementById('sync-broker');button.disabled=true;
  document.getElementById('broker-status').textContent='Syncing portfolio?';
  try{await brokerApi('brokers/sync','POST');portfolioInsights.reset();await Promise.all([loadBrokerage(),wheelTracker.load()]);}
  catch(error){document.getElementById('broker-status').textContent=error.message;}
  finally{brokerageSyncing=false;updateSyncButton();}
}
document.getElementById('connect-broker').addEventListener('click',async()=>{
  const button=document.getElementById('connect-broker');button.disabled=true;
  try{const {redirectUri}=await brokerApi('brokers/connect','POST');const url=new URL(redirectUri);if(url.protocol!=='https:')throw Error('Invalid portal URL');location.assign(url.href);}
  catch(error){document.getElementById('broker-status').textContent=error.message;button.disabled=false;}
});
document.getElementById('sync-broker').addEventListener('click',()=>syncBrokerage());

function appendScannerText(target,tag,text) {
  const element=document.createElement(tag);
  element.textContent=text;
  target.append(element);
}

function renderScan(target,result,accounts) {
  appendScannerText(target,'p',result.sourceLabel);
  if(result.underlying){
    const quote=result.underlying;
    const date=quote.asOf?' · '+new Date(quote.asOf).toLocaleString():'';
    appendScannerText(target,'p',`Underlying ${currency(quote.price)} · ${quote.source}${date}`);
  }
  const theoretical=result.source==='theoretical';
  if(theoretical&&result.available){
    const {volatility,riskFreeRate,dividendYield}=result.assumptions;
    appendScannerText(target,'p',`Black–Scholes assumes ${(volatility*100).toFixed(0)}% volatility, a ${(riskFreeRate*100).toFixed(0)}% rate, and ${(dividendYield*100).toFixed(0)}% dividends. Strikes and expirations are modeled.`);
  }
  const coverage=[],risks=[];
  for(const account of result.analysis){
    const original=accounts.find(a=>a.account_id===account.accountId);
    const label=accountLabel(original?.account ?? {id:account.accountId});
    for(const p of account.coverage)coverage.push([label,quantity(p.shares),quantity(p.coveredShares),p.availableContracts,p.uncoveredShortCalls]);
    for(const p of account.risks)risks.push([label,p.putCall,currency(p.strike),p.expiration,p.dte,p.inTheMoney===null?'Unknown':p.inTheMoney?'Yes':'No']);
  }
  if(coverage.length)target.append(portfolioTable('Share coverage',['Account','Shares','Covered shares','Available calls','Uncovered short calls'],coverage));
  if(risks.length)target.append(portfolioTable('Short option watch',['Account','Type','Strike','Expiration','DTE','In the money'],risks));
  if(!result.available){
    appendScannerText(target,'p',result.reason);
    return;
  }
  if(!result.candidates.length){
    appendScannerText(target,'p',accounts.length?'No candidates match the selected strategy and synced holdings.':'Sync a brokerage account to screen candidates against its shares and cash.');
    return;
  }
  const priceHeaders=theoretical?['Estimated premium / share']:['Bid','Ask'];
  for(const kind of ['CALL','PUT']){
    const candidates=result.candidates.filter(candidate=>candidate.kind===kind);
    if(!candidates.length)continue;
    const title=kind==='CALL'?'Covered calls':'Cash-secured puts';
    const rows=candidates.slice(0,10).map(c=>[accountLabel(c.account),c.expiration,currency(c.strike),
      ...(theoretical?[currency(c.estimatedPrice)]:[currency(c.bid),currency(c.ask)]),
      c.dte.toFixed(1),`${(c.annualizedYield*100).toFixed(1)}%`,c.maxContracts]);
    target.append(portfolioTable(candidates.length>10?`${title} · Top 10 of ${candidates.length}`:title,
      ['Account','Expiration','Strike',...priceHeaders,'DTE','Annualized yield','Max contracts per candidate'],rows));
  }
}

document.getElementById('scan-market').addEventListener('click',async()=>{
  const button=document.getElementById('scan-market'),feedback=document.getElementById('scanner-status');
  const target=document.getElementById('scanner-results');
  const watch=document.getElementById('watch-symbols'),template=document.getElementById('scanner-template');
  const kind=document.getElementById('scanner-kind');
  const controls=[button,watch,template,kind];
  for(const control of controls)control.disabled=true;
  feedback.textContent='Loading option chains…';
  target.replaceChildren();
  try{
    const {accounts}=await brokerApi('portfolio');
    const watched=[...new Set(watch.value.toUpperCase().split(',').map(s=>s.trim()).filter(Boolean))];
    const validTicker=s=>/^[A-Z][A-Z0-9.\-]{0,14}$/.test(s);
    if(watched.length>10||watched.some(s=>!validTicker(s)))throw Error('Enter up to 10 valid ticker symbols.');
    const held=[...new Set(accounts.flatMap(a=>a.positions.map(p=>String(p.ticker??'').trim().toUpperCase()).filter(validTicker)))];
    const symbols=watched.length?watched:held.slice(0,10);
    if(!symbols.length)throw Error('Sync holdings or enter watched tickers first.');
    const query=new URLSearchParams({template:template.value,kind:kind.value});
    const templateName=template.selectedOptions[0].textContent;
    for(let i=0;i<symbols.length;i+=2){
      const batch=symbols.slice(i,i+2);
      const results=await Promise.allSettled(batch.map(symbol=>brokerApi('market/options/'+encodeURIComponent(symbol)+'?'+query)));
      results.forEach((result,index)=>{
        const section=document.createElement('section');
        appendScannerText(section,'h3',batch[index]);
        if(result.status==='fulfilled')renderScan(section,result.value,accounts);
        else appendScannerText(section,'p',result.reason.message);
        target.append(section);
      });
    }
    feedback.textContent=`${templateName} · ${symbols.length} ticker${symbols.length===1?'':'s'} scanned`;
  }catch(error){feedback.textContent=error.message;}
  finally{for(const control of controls)control.disabled=false;}
});
