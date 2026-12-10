import {currency,quantity,accountLabel} from './formatters.js';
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
  login.hidden = true;
  retry.hidden = true;
  try {
    const response = await api('session');
    if (response.ok) {
      const {user} = await response.json();
      document.getElementById('role').textContent = user.role;
      status.textContent = message;
      workspace.hidden = false;
      if(new URLSearchParams(location.search).get('broker')==='connected'){
        const url=new URL(location.href);url.searchParams.delete('broker');history.replaceState(null,'',url);
        await syncBrokerage(true);
      }else await loadBrokerage();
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

initialize();

async function brokerApi(path,method='GET') {
  const response=await fetch('/api/'+path,{method,credentials:'same-origin',cache:'no-store',
    ...(method==='POST'?{headers:{'Content-Type':'application/json'},body:'{}'}:{})});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error || 'Brokerage request failed');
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
    const tables=document.getElementById('broker-tables');tables.replaceChildren();
    feedback.textContent=accounts.length?'Last synced '+accounts.map(a=>a.synced_at).sort().at(-1):'Connect a brokerage to view your portfolio.';
    tables.append(portfolioTable('Connected Accounts',['Name','Account'],accounts.map(a=>[a.account.name,a.account.number])));
    tables.append(portfolioTable('Cash Balances',['Account','Currency','Cash'],accounts.flatMap(a=>a.balances.map(b=>[accountLabel(a.account),b.currency,currency(b.cash,b.currency)]))));
    const positions=accounts.flatMap(a=>a.positions.map(p=>({...p,account:accountLabel(a.account)})));
    tables.append(portfolioTable('Equity Positions',['Account','Ticker','Quantity','Average cost','Market value'],positions.filter(p=>p.kind!=='option').map(p=>[p.account,p.ticker,quantity(p.quantity),currency(p.averageCost,p.currency),currency(p.marketValue,p.currency)])));
    tables.append(portfolioTable('Option Positions',['Account','Ticker','Strike','Expiration','Put/Call','Quantity','Average cost','Market value'],positions.filter(p=>p.kind==='option').map(p=>[p.account,p.ticker,currency(p.strike,p.currency),p.expiration,p.putCall,quantity(p.quantity),currency(p.averageCost,p.currency),currency(p.marketValue,p.currency)])));
  }catch(error){portfolioConnected=false;updateSyncButton();feedback.textContent=error.message;}
}
async function syncBrokerage(afterConnection=false) {
  if(brokerageSyncing || (!portfolioConnected && afterConnection!==true))return;
  brokerageSyncing=true;
  const button=document.getElementById('sync-broker');button.disabled=true;
  document.getElementById('broker-status').textContent='Syncing portfolio?';
  try{await brokerApi('brokers/sync','POST');await loadBrokerage();}
  catch(error){document.getElementById('broker-status').textContent=error.message;}
  finally{brokerageSyncing=false;updateSyncButton();}
}
document.getElementById('connect-broker').addEventListener('click',async()=>{
  const button=document.getElementById('connect-broker');button.disabled=true;
  try{const {redirectUri}=await brokerApi('brokers/connect','POST');const url=new URL(redirectUri);if(url.protocol!=='https:')throw Error('Invalid portal URL');location.assign(url.href);}
  catch(error){document.getElementById('broker-status').textContent=error.message;button.disabled=false;}
});
document.getElementById('sync-broker').addEventListener('click',()=>syncBrokerage());

document.getElementById('scan-market').addEventListener('click',async()=>{
 const button=document.getElementById('scan-market'),feedback=document.getElementById('scanner-status');
 button.disabled=true;feedback.textContent='Loading brokerage market data?';
 try{
  const portfolio=await brokerApi('portfolio');
  const watched=document.getElementById('watch-symbols').value.trim();
  const symbols=watched || [...new Set(portfolio.accounts.flatMap(a=>a.positions.filter(p=>p.kind!=='option').map(p=>p.ticker)))].slice(0,10).join(',');
  if(!symbols)throw Error('Sync holdings or enter watched tickers first.');
  const result=await brokerApi('market/quotes?symbols='+encodeURIComponent(symbols));
  const target=document.getElementById('scanner-results');target.replaceChildren();
  if(!result.available)throw Error(result.reason);
  target.append(portfolioTable('Brokerage quotes',['Ticker','Last','Bid','Ask'],result.quotes.map(q=>[q.ticker,currency(q.last),currency(q.bid),currency(q.ask)])));
  for(const account of result.analysis ?? []){
   const original=portfolio.accounts.find(a=>a.account_id===account.accountId);
   target.append(portfolioTable('Share coverage ? '+accountLabel(original?.account ?? {id:account.accountId}),['Ticker','Shares','Covered shares','Uncovered shares','Available calls','Uncovered short calls'],account.coverage.map(p=>[p.ticker,quantity(p.shares),quantity(p.coveredShares),quantity(p.uncoveredShares),p.availableContracts,p.uncoveredShortCalls])));
   target.append(portfolioTable('Short option watch',['Ticker','Expiration','DTE','Within 14 days','In the money'],account.risks.map(p=>[p.ticker,p.expiration,p.dte,p.nearExpiration?'Yes':'No',p.inTheMoney===null?'Quote unavailable':p.inTheMoney?'Yes':'No'])));
  }
  const chain=await brokerApi('market/options/'+encodeURIComponent(symbols.split(',')[0].trim()));
  feedback.textContent=chain.reason;
 }catch(error){feedback.textContent=error.message;}
 finally{button.disabled=false;}
});
