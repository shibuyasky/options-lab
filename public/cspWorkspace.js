import {strategyChip} from './components/strategyHeader.js';
import {latestRequest,pause} from './lib/safeFetch.js';
import {earningsRisk,eventGuard} from './eventGuard.js';
import {researchSnapshot} from './components/wheelSearch.js';
import {node,money,number,timeLabel,dateLabel} from './ui.js';
import {calendarDays, probOtm, PROB_OTM_NOTE} from './components/optionMath.js';
import {ariaSort,nextSort,sortGlyph,sortRows} from './components/tableSort.js';
import {liveLots} from './components/ccSignals.js';
import {rowScoreButton,scoreRows} from './components/scoreBreakdown.js';
import {breakeven,contractTitle,createContractDetails,liquidity,maxLabel,statusPill,WIDE_SPREAD,yieldComparison} from './scannerReview.js';
import {chainContract,cspCash,defaults,efficiencyPick,estimatedDelta,MAX_DELTA,putHistory,quoteBadge,rankPuts,relaxedLimits,scanDiagnosis} from './csp.js';
import {ALL_ACCOUNTS,accountOption,accountSummary,chosenAccounts,maxContracts,portfolioPlan,position,syncedPrices,wholeMoney} from './scannerPortfolio.js';
import {MAX_TICKERS,tickerChips} from './tickerChips.js';
import {accountLabel} from './formatters.js';
import {pricedAt,priceNote,pricingToggle,targetPrice} from './components/priceNegotiator.js';

const pct = n => Number.isFinite(n) ? n.toFixed(2)+'%' : 'Unknown';
const dollars = n => Number.isFinite(n) ? money(n) : 'Unknown';
const CHART='<svg class="phone-only" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 2v16h16M5 13l4-5 3 2 6-7"/></svg>';
// Phone card roles (mobile.css) for the seven result columns.
const CARD_CELLS=['m-card-head','m-card-grid-4','m-card-grid-4','m-card-grid-4','m-card-meta','m-card-meta','m-card-actions'];
const plural = (count,word) => count+' '+word+(count===1?'':'s');
const PRICE_TTL=300000, PAGE_ROWS=50;
// shortcut: one request per expiration, so a scan spends at most 48 of the 60 requests a session gets each minute. Raise it when the API returns several expirations per call.
const REQUEST_BUDGET=48;
const spaced = (items,limit) => items.length<=limit ? items : Array.from({length:limit},(_,i)=>items[Math.round(i*(items.length-1)/Math.max(1,limit-1))]);
function capacitySource(accounts) {
  const oldest=Math.min(...accounts.map(a=>Math.min(Date.parse(a.account?.dataFreshness?.balancesAsOf),Date.parse(a.account?.dataFreshness?.positionsAsOf))));
  const now=Date.now();
  if(!Number.isFinite(oldest) || oldest>now) return 'Broker snapshot time unknown. Sync before relying on capacity.';
  return 'Broker snapshot as of '+timeLabel(oldest)+
    (now-oldest>600000 ? ' · Stale. Sync before relying on capacity.' : '.');
}
const columns = ['ticker','expiration','strike','bid','ask','multiplier','quoteAt','spot','volume','openInterest','delta'];
const tickerRE = /^[A-Z][A-Z0-9.-]{0,14}$/;
const realDay = text => /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text)) && new Date(text).toISOString().slice(0,10)===text;
export function parseRows(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length > 2000) throw Error('Import up to 2,000 rows.');
  return lines.map((line,i)=>{
    const cells=line.split(',').map(s=>s.trim());
    const row=Object.fromEntries(columns.map((key,j)=>[key,cells[j]]));
    row.ticker=row.ticker.toUpperCase();
    for (const key of ['strike','bid','ask','multiplier','spot','volume','openInterest']) {
      row[key]=row[key] ? Number(row[key]) : null;
      if (row[key] !== null && !(Number.isFinite(row[key]) && row[key]>=0)) throw Error('Invalid '+key+' on row '+(i+1));
      if ((key==='volume' || key==='openInterest') && row[key] !== null && !Number.isSafeInteger(row[key])) throw Error('Enter a whole number of contracts for '+key+' on row '+(i+1));
    }
    row.delta = row.delta ? Number(row.delta) : null;
    if (row.delta !== null && (!Number.isFinite(row.delta) || row.delta < -1 || row.delta > 0)) throw Error('Enter a signed put delta from -1 to 0 on row '+(i+1));
    if ((cells.length!==columns.length && cells.length!==columns.length-1) || !tickerRE.test(row.ticker) || !(row.strike>0) ||
      // Date.parse turns February 30 into March 2, so the written day is checked before its offset applies.
      !realDay(row.expiration) || !realDay(row.quoteAt.slice(0,10)) ||
      !/[T ].*(Z|[+-]\d\d:\d\d)$/i.test(row.quoteAt) || !Number.isFinite(Date.parse(row.quoteAt))) throw Error('Check row '+(i+1)+' and include a snapshot timezone.');
    return {...row,source:'manual',provider:'Reviewed manual snapshot'};
  });
}
const keyOf = r => [r.ticker,r.kind ?? 'PUT',r.expiration,r.strike,r.symbol].join('|');
const sideOf = r => r.kind==='CALL' ? 'call' : 'put';
const contractName = r => dateLabel(r.expiration).replace(/, \d{4}$/,'')+' · $'+number(r.strike)+(r.kind==='CALL'?'C':'P');
const annualized = r => r.actual!==null && r.dte>0 ? r.actual*365/r.dte : null;

const STRATEGIES=[['AUTO','Smart Wheel (Auto)'],['CALL','Covered Calls'],['PUT','Cash-Secured Puts']];
const DELTAS=[[.2,'Conservative (≤ 0.20Δ)'],[.3,'Standard (≤ 0.30Δ)'],[.4,'Income (≤ 0.40Δ)']];
const WINDOWS=[[1,10,'Weekly 1–10d'],[10,35,'Sweet Spot 10–35d'],[0,45,'Monthly 0–45d']];
const FILTERS=[['low','Min target %',{min:0,step:'any'}],['high','Max target %',{min:0,step:'any'}],['from','First DTE',{min:0,max:45,step:1}],['to','Last DTE',{min:0,max:45,step:1}],
  ['minDays','Min rec DTE',{min:0,max:45,step:1}],['spread','Max spread %',{min:0,step:'any'}],['oi','Min open interest',{min:0,step:1}],['volume','Min volume',{min:0,step:1}]];
// [title, sort value, cell lines, alignment, help]
const TABLE=[
  ['Contract',r=>r.ticker+keyOf(r),r=>[contractTitle(r),dateLabel(r.expiration).replace(/, \d{4}$/,'')+' · '+r.dte+'d']],
  ['Profit (Credit)',r=>r.at.credit,r=>[r.at.credit===null?'—':wholeMoney(r.at.credit),(r.at.count>1?r.at.count+' × '+wholeMoney(r.premium)+' · ':'')+dollars(r.limit)+' / sh'+(r.limit>r.bid?' · bid '+dollars(r.bid):'')],'number','Cash collected at the price set by Pricing, before fees. A target is a limit to try, not a guaranteed fill.'],
  ['Return',r=>r.actual,r=>[pct(r.actual),r.monthly===null?'':yieldComparison(r) ?? r.monthly.toFixed(1)+'% / 30d'],'number','Return for this trade, and the same pace over 30 days'],
  ['Prob. OTM / Δ',probOtm,r=>[probOtm(r)===null?'Unknown':probOtm(r).toFixed(0)+'% safe',Number.isFinite(r.delta)?Math.abs(r.delta).toFixed(2)+'Δ'+(estimatedDelta(r)?' est.':''):''],'number','Chance the option expires worthless. '+PROB_OTM_NOTE],
  ['Your Position',null,r=>[r.at.text,r.at.note]]];

/** guest() is true outside Live, where there is no synced account to size against. onReview(row, {accountId, contracts}) prefills a paper ticket; onChart(ticker) opens the price chart; watchlist() lists pinned tickers. */
export function setupCsp(root,api,{onReview,onChart,paperAccount,imports,onImport,watchlist=()=>[],guest=()=>false}={}) {
  const button=(label,handler,className)=>{const b=node('button',label,className);b.type='button';b.onclick=handler;return b;};
  const group=(label,className='scan-pills')=>{const g=node('div',undefined,className);g.setAttribute('role','group');g.setAttribute('aria-label',label);return g;};
  const field=(parent,label,input)=>{const wrap=node('label',label+' ');wrap.append(input);parent.append(wrap);return input;};
  const toned=([text,tone],title)=>{const b=node('span',text,'badge');b.dataset.tone=tone;if(title)b.title=title;return b;};
  const badgeOf=r=>{const {text,tone,title}=quoteBadge(r);return toned([text,tone],title);};
  const inputs={};
  let strategy='AUTO',accounts=[],synced=null,raw=null,loaded=null,rows=[],selected=[],opened='',sort=null,showRejected=false,showAll=false,restore=null;
  let pricing='target';
  const scans=latestRequest(), histories=latestRequest(), priceRequests=latestRequest();
  let active,expiryTimer,prices=new Map(),pricesAt=0,pricesFor='',history=new Map();

  // Portfolio import bar
  const importBar=node('div',undefined,'scan-import'),importText=node('p'),ribbon=group('Portfolio holdings','scan-ribbon');
  const importButton=button('Import & Scan My Portfolio',()=>void scanPortfolio(),'button-primary');
  importBar.append(importButton,importText,ribbon);

  // Row 1: tickers, strategy, scan. Row 2: account, delta and expiration presets, advanced filters.
  const form=node('form',undefined,'scan-form');form.autocomplete='off';
  const status=node('p',undefined,'scan-status');
  status.setAttribute('role','status');
  const tickerBox=node('div',undefined,'scan-tickers'),tickerInput=node('input');
  tickerInput.placeholder='Ticker or company, e.g. Figure';tickerInput.spellcheck=false;
  field(tickerBox,'Tickers',tickerInput);
  const scan=node('button','Scan','button-primary');
  scan.append(node('span',' contracts','wide-label'));
  const chips=tickerChips(tickerInput,{onChange:list=>{scan.dataset.ready=String(list.length>0);}});
  const strategies=group('Strategy','scan-segments');
  for(const [value,label] of STRATEGIES){const b=button(label,()=>{setStrategy(value);if(raw||active)void run();});b.dataset.value=value;strategies.append(b);}
  const account=node('select'),snapshot=node('p',undefined,'scan-meta');
  account.dataset.scan='account';
  const second=node('div',undefined,'scan-row');
  const deltas=group('Maximum absolute delta presets'),windows=group('Days to expiration presets'),presets=[];
  // Phones keep only the numbers until Filters opens.
  const preset=(parent,label,values)=>{const b=button('',()=>{for(const [key,value] of Object.entries(values))inputs[key].value=value;restore=null;applyFilters();});
    b.append(...label.split(/((?:≤ )?[\d.–]+[Δd])/).filter(Boolean).map((part,i)=>i===1?part:node('span',part,'wide-label')));presets.push([b,values]);parent.append(b);};
  for(const [value,label] of DELTAS)preset(deltas,label,{maxDelta:value});
  for(const [from,to,label] of WINDOWS)preset(windows,label,{from,to});
  const addFilter=(parent,key,label,attributes)=>{
    const input=field(parent,label,node('input'));
    Object.assign(input,{type:'number',required:true,value:defaults[key],...attributes});
    input.dataset.filter=key;input.oninput=markPresets;input.onchange=()=>{restore=null;applyFilters();};inputs[key]=input;
  };
  // Phones keep the presets on one line and open the rest with this button.
  const filters=button('Filters ▾',()=>{const open=filters.getAttribute('aria-expanded')!=='true';filters.setAttribute('aria-expanded',String(open));filters.textContent='Filters '+(open?'▴':'▾');},'phone-only scan-filters');
  filters.setAttribute('aria-expanded','false');
  second.append(filters);
  addFilter(second,'maxDelta','Max absolute delta',{min:.05,max:MAX_DELTA,step:.05});
  second.append(deltas,windows,pricingToggle(pricing,value=>{pricing=value;if(raw)render();}));
  field(second,'Account',account).parentElement.classList.add('scan-account');
  const advanced=node('details',undefined,'scan-advanced'),settings=node('div',undefined,'builder-fields');
  for(const [key,label,attributes] of FILTERS)addFilter(settings,key,label,attributes);
  advanced.append(node('summary','Advanced Filters ('+FILTERS.length+')'),settings);
  second.append(advanced);
  const line=node('div',undefined,'scan-line');
  line.append(snapshot,status);
  form.append(tickerBox,strategies,scan,second,line);

  // Results
  const diagnosis=node('div',undefined,'scan-diagnosis'),cards=node('div',undefined,'scan-cards'),output=node('div',undefined,'scan-results'),compare=node('section',undefined,'scan-compare');
  compare.setAttribute('aria-label','Compare two contracts');
  const notes=node('details',undefined,'scan-notes'),summary=node('p'),decision=node('p'),historyNote=node('p');
  const scanHistory=button('Scan my traded tickers',()=>{
    const symbols=[...history.values()].sort((a,b)=>b.total-a.total||a.ticker.localeCompare(b.ticker)).slice(0,MAX_TICKERS);
    void run(symbols.map(s=>({ticker:s.ticker,kind:'PUT'})));
  });
  notes.append(node('summary','Ranking notes (at the bid) and trade history'),summary,decision,historyNote,scanHistory);
  const manual=node('details',undefined,'scan-manual'), csv=node('textarea'), reviewed=node('input'), apply=button('Analyze reviewed rows',()=>{
    try{
      onImport?.();
      if(!reviewed.checked)throw Error('Review and confirm the snapshot first.');
      const data=parseRows(csv.value),v=limits();
      scans.cancel();active=null;clearTimeout(expiryTimer);loaded={from:0,to:45};showRejected=true;showAll=false;selected=[];
      finish(data,v);status.textContent='Manual snapshot only · gross returns before fees.';
    }catch(e){status.textContent=e.message;}
  });
  reviewed.type='checkbox';manual.append(node('summary','Import screenshot rows manually'),node('p','Enter standard USD equity puts, one row per line, with these columns in order: '+columns.join(', ')+'. The final signed delta is optional; missing delta prevents a recommendation. Use an ISO timestamp with timezone. Leave unknown numeric values blank.'));
  field(manual,'Rows',csv);field(manual,'I verified the original snapshot, contract terms, multiplier and quotes',reviewed);manual.append(apply);
  csv.oninput=()=>{reviewed.checked=false;};
  root.classList.add('scan-workspace');
  root.append(importBar,form,diagnosis,cards,output,compare,notes);
  (imports ?? root).append(manual);

  const chosen=()=>chosenAccounts(accounts,account.value).filter(a=>!synced?.incompleteAccounts?.some(item=>item.id===a.account_id));
  const practiceAccount=()=>guest()?paperAccount?.():null;
  function reviewContext(r) {
    const paper=practiceAccount(), list=chosen(), {best}=maxContracts(r,list);
    // A review and its draft must refer to the same account, even when scanning all accounts.
    const selected=list.filter(a=>a.account_id===best?.accountId);
    return {account:paper ?? accountSummary(selected),position:position(r,selected,paper),
      snapshot:paper?'Paper balance · simulation':selected.length?capacitySource(selected):'',
      history:paper || r.kind==='CALL'?null:history.get(r.ticker)};
  }
  const details=createContractDetails({
    context:reviewContext,
    actions:(r,close)=>[...actions(r,opening(r)).children].map(b=>{const go=b.onclick;b.onclick=()=>{close();go();};return b;})});
  function setStrategy(value){strategy=value;manual.hidden=!imports && value==='CALL';for(const b of strategies.children)b.setAttribute('aria-pressed',String(b.dataset.value===value));}
  function markPresets(){for(const [b,values] of presets)b.setAttribute('aria-pressed',String(Object.entries(values).every(([key,value])=>inputs[key].valueAsNumber===value)));}
  function limits(){
    const v=Object.fromEntries(Object.entries(inputs).map(([k,e])=>[k,e.valueAsNumber]));
    if(Object.values(inputs).every(input=>input.validity.valid)&&v.low<=v.high&&v.from<=v.to)return {...v,research:true};
    throw Error('Check the target, delta and expiration ranges.');
  }
  /** Refilters what is already loaded. Scans again only when the date window grew. */
  function applyFilters(){
    markPresets();
    if(active)return void run(active.targets);
    if(!raw)return;
    try{const v=limits();if(v.from>=loaded.from&&v.to<=loaded.to)finish(raw,v);else void run(loaded.targets);}catch(e){status.textContent=e.message;}
  }
  function relax(){
    restore=Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.value]));
    for(const [key,value] of Object.entries(relaxedLimits))inputs[key].value=value;
    applyFilters();
  }

  async function loadHistory(){
    const controller=histories.start();
    const id=account.value;
    history=new Map();
    scanHistory.disabled=true;
    historyNote.textContent=id?'Reading synced Wheel Ledger…':'Sync a brokerage account to compare with your trade history.';
    if(!id)return;
    try{
      const response=await api('wheel','GET',controller.signal);
      if(!controller.current())return;
      history=putHistory(response.data.cycles,id);
      scanHistory.disabled=!history.size;
      historyNote.textContent=history.size?'History from the selected accounts’ synced USD Wheel cycles. Historical entry delta is unavailable.':'No synced Wheel cycles for this account. Refresh the Wheel Ledger to import brokerage activity.';
      if(rows.length)render();
    }catch(error){if(!controller.ignore(error))historyNote.textContent='Trade history unavailable: '+error.message;}
  }

  // Portfolio: what the synced shares and cash can open
  async function refreshPrices(){
    if(!accounts.length){priceRequests.cancel();pricesFor='';return;}
    const symbols=watchlist().filter(t=>tickerRE.test(t)).slice(0,16).join(',');
    if(symbols===pricesFor&&Date.now()-pricesAt<PRICE_TTL)return;
    const request=priceRequests.start();
    if(!symbols){pricesFor='';return;}
    pricesFor=symbols;pricesAt=Date.now();
    try{
      const {quotes}=await api('market/tape?'+new URLSearchParams({symbols}),'GET',request.signal);
      if(!request.current())return;
      prices=new Map(quotes.map(q=>[q.symbol,q.price]));
      renderRibbon();
    }catch{if(request.current())pricesAt=0;}
  }
  const plan=()=>!accounts.length?[]:portfolioPlan(chosen(),watchlist(),new Map([...prices,...syncedPrices(chosen())]));
  function renderRibbon(){
    const items=plan();
    importText.textContent=!accounts.length?'Connect and sync a brokerage in Portfolio to scan your own shares and cash.':
      items.length?'Covered calls on your free 100-share lots, cash-secured puts with your available cash. Each ticker is sized as if it used all the free cash.':'No free 100-share lot, and no watched ticker fits the available cash.';
    importText.hidden=items.length>0;importButton.title=items.length?importText.textContent:'';
    importButton.disabled=!items.length;
    ribbon.replaceChildren(...(items.length>1?[button('Scan Entire Portfolio',()=>void scanPortfolio(),'scan-all')]:[]),...items.map(item=>{
      const call=item.kind==='CALL',chip=button('',()=>{setStrategy('AUTO');void run([item]);},'scan-holding');
      const facts=[item.shares?number(item.shares)+' sh':'Watchlist',item.basis?'Avg '+money(item.basis):'',call?plural(item.contracts,'CC'):''];
      chip.append(node('strong',item.ticker),node('span',facts.filter(Boolean).join(' · ')),
        toned([(call?'CC Ready · ':'CSP Eligible · ')+plural(item.contracts,'contract'),call?'positive':'']));
      return chip;
    }));
  }
  async function scanPortfolio(){
    const items=plan(),targets=items.slice(0,MAX_TICKERS);
    setStrategy('AUTO');
    await run(targets,items.length>targets.length?'First '+MAX_TICKERS+' of '+items.length+' portfolio tickers. ':'');
  }
  /** The header's own totals, when every account is selected. */
  const totals=()=>account.value===ALL_ACCOUNTS||accounts.length===1?synced:null;
  /** short: the label a phone card has room for. */
  function metric(label,value,title,short){const item=node('div'),name=node('dt',short?undefined:label);if(title)item.title=title;if(short)name.append(node('span',label,'wide-label'),node('span',short,'phone-only'));item.append(name,value instanceof Node?value:node('dd',value));return item;}
  function renderSnapshot(){
    const list=chosen();
    snapshot.hidden=!list.length;
    if(!list.length)return;
    const s=accountSummary(list,totals()),source=capacitySource(list),warn=text=>{const span=node('span',text);span.dataset.tone='warning';return span;};
    const today=s.syncedAt&&new Date(s.syncedAt).toDateString()===new Date().toDateString();
    const name=account.value===ALL_ACCOUNTS?'All Synced Accounts':accountLabel(list[0].account);
    const parts=['Account: '+name,...(s.marginDebit?[warn('Margin Debit '+money(s.marginDebit)),'Available Cash '+dollars(s.freeCash)]:[]),'Unlocked 100-sh lots: '+number(s.lots),
      'Synced '+(!s.syncedAt?'time unknown':today?new Date(s.syncedAt).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}):timeLabel(s.syncedAt)),...(source.includes('Stale')?[warn('Broker snapshot is stale')]:[])];
    snapshot.replaceChildren(...parts.flatMap((part,i)=>i?[' · ',part]:[part]));
    snapshot.title=source;
  }

  /** The contract with its credit and yields at the chosen pricing. Ranking, filters and the target verdict stay on the bid. */
  const shownAt=r=>pricedAt(r,pricing==='bid'?r.bid:targetPrice(r));
  /** [text, tone]: how the strike sits against the user's cost, or a put's breakeven. */
  function basisText(r){
    if(r.kind!=='CALL')return r.spot>0&&r.bid!=null?[dollars(breakeven(r))+' · '+(100*(1-breakeven(r)/r.spot)).toFixed(1)+'% below','']:['Unknown',''];
    if(!(r.basis>0))return [position(r,chosen(),practiceAccount()).text,''];
    return r.strike>=r.basis?['+'+money(r.strike-r.basis)+' above avg cost','positive']:['Below avg cost','warning'];
  }
  function opening(r){
    const paper=practiceAccount();
    if(paper){
      const {contracts}=position(r,[],paper);
      return {contracts,label:String(contracts ?? '—')};
    }
    const {contracts,best}=maxContracts(r,chosen());
    const needs=r.kind==='CALL'?'needs 100 free shares':'needs '+dollars(r.collateral)+' cash';
    return {contracts,best,label:!accounts.length?(guest()?'—':'Sync an account'):contracts===null?'Cash unknown':contracts?String(contracts):'0 · '+needs};
  }
  function actions(r,open){
    const box=node('div',undefined,'scan-actions');
    if(onReview){
      const practice=guest(),review=button(practice?'Practice in Builder':'Review Ticket',()=>onReview(r,{accountId:open.best?.accountId ?? '',contracts:reviewContext(r).position.count}),'button-primary');
      review.disabled=!practice&&(r.lastClose||r.source==='manual'||r.reasons.length>0);
      if(review.disabled)review.title=r.lastClose?'Last-close quote. Review a ticket when the market is open.':r.source==='manual'?'Manual snapshots cannot open a ticket.':'This contract is filtered out. See the takeaway above.';
      box.append(review);
    }
    if(onChart)box.append(button('Open Chart',()=>onChart(r.ticker,r,reviewContext(r).position.basis)));
    return box;
  }
  function renderCards(matches){
    // Best contract per ticker first, then the next ranked ones. What the account can open goes ahead of what it cannot.
    const ranked=[...matches.filter(r=>r.pick),...matches.filter(r=>!r.pick)].map(shownAt).map(r=>({r,open:opening(r)}));
    const top=[...ranked.filter(x=>x.open.contracts!==0),...ranked.filter(x=>x.open.contracts===0)].slice(0,3);
    const portfolio=practiceAccount() ?? accountSummary(chosen(),totals());
    cards.replaceChildren(...top.map(({r,open},i)=>{
      const card=node('article',undefined,'scan-card m-card'),count=open.contracts ?? 0,head=node('header'),rank=node('p','#'+(i+1)+' · '+r.dte+' DTE');
      card.dataset.kind=r.kind;
      rank.title=r.kind==='CALL'?'Covered call':'Cash-secured put';
      const title=node('h3',r.ticker+' · '+contractName(r));
      head.append(title,strategyChip(r.kind),rank,rowScoreButton(r,{gated:false}),toned(r.pick?statusPill(r):['Next best','']));
      const spread=node('dd'),meter=node('meter'),[text,tone]=basisText(r),basis=node('dd',text.replace(/ below$/,''));
      if(text.endsWith(' below'))basis.append(node('span',' below','wide-label'));
      basis.dataset.tone=tone;
      Object.assign(meter,{min:0,max:20,low:5,high:WIDE_SPREAD,optimum:0,value:Math.min(20,r.spread)});
      meter.setAttribute('aria-label','Bid-ask spread');
      spread.append(meter,' '+liquidity(r.spread)[0]+' · '+pct(r.spread));
      const list=node('dl'),[size,guide]=maxLabel(open.label,r,portfolio).split(' · 20% guide: '),most=node('dd',size);
      if(guide){const small=node('span',undefined,'scan-guide');small.append(node('span',' · 20% '),'guide: '+guide);most.append(small);}
      list.append(metric('Max contracts',most,guide?'The guide keeps this ticker within 20% of the account, counting what you already hold.':'','Max qty'),
        count?metric('Est. total credit',dollars(r.premium*count),dollars(r.limit)+' × 100 × '+plural(count,'contract')+', before fees. '+priceNote(r),'Est. credit'):
          metric('Est. credit (1x)',dollars(r.premium),'Per 100-share contract: '+dollars(r.limit)+' × 100, before fees. '+priceNote(r),'Credit (1x)'),
        metric('30-day yield',yieldComparison(r) ?? (pct(r.monthly)+' · '+(annualized(r)?.toFixed(0) ?? '—')+'%/yr'),'Yield on the capital per contract, scaled to 30 days and to a year. Not compounded.'),
        metric('Est. prob. OTM',(probOtm(r)?.toFixed(0) ?? '—')+'%',PROB_OTM_NOTE,'Est. OTM'),
        metric('Spread quality',spread,'','Spread'),metric(r.kind==='CALL'?'Your position':'Breakeven',basis,'',r.kind==='CALL'?'Position':'Breakeven'));
      const tags=node('div',undefined,'scan-tags');
      tags.append(badgeOf(r),node('small','Bid '+dollars(r.bid)+' · Target '+dollars(targetPrice(r))+' est. · '+pct(100*(r.kind==='CALL'?1:-1)*(r.strike/r.spot-1))+' OTM · '+(estimatedDelta(r)?'Est. Δ ':'Δ ')+(r.delta?.toFixed(2) ?? '—'),'contract-facts'),eventGuard(r));
      const review=button('Review',()=>{opened=keyOf(r);details.open(r);},'button-primary');
      review.append(node('span',' Ticket','wide-label'));
      const controls=actions(r,open);
      controls.querySelector('.button-primary')?.remove();
      const chart=controls.firstChild;
      if(chart){chart.setAttribute('aria-label','Open Chart '+r.ticker);chart.replaceChildren(node('span','Open Chart','wide-label'));chart.insertAdjacentHTML('beforeend',CHART);}
      controls.prepend(review);
      card.append(head,list,tags,controls);
      return card;
    }));
  }
  function renderNotes(){
    const free=chosen().map(cspCash).filter(cash=>cash!==null),affordable=r=>r.kind==='CALL'||!free.length||free.some(cash=>cash>=r.collateral);
    const efficient=efficiencyPick(rows.filter(affordable),null);
    const durationGap=r=>{const median=history.get(r.ticker)?.medianDays;return median==null?Infinity:Math.abs(r.dte-median);};
    const familiar=rows.filter(r=>r.kind!=='CALL' && !r.reasons.length && history.has(r.ticker) && affordable(r))
      .sort((a,b)=>a.gap-b.gap || history.get(b.ticker).closed-history.get(a.ticker).closed || durationGap(a)-durationGap(b) || history.get(b.ticker).total-history.get(a.ticker).total)[0];
    decision.textContent=efficient?'Efficiency pick: '+efficient.ticker+' '+dollars(efficient.strike)+' '+sideOf(efficient)+' expiring '+efficient.expiration+' earns '+dollars(efficient.premium)+' gross on '+dollars(efficient.collateral)+' reserved for '+efficient.dte+' days ('+pct(efficient.actual)+' for the term, '+pct(efficient.monthly)+' per 30 days). Compared at the nearest target distance, then by 30-day return and lower collateral.':'';
    if(familiar)decision.textContent+=' History match: '+familiar.ticker+' '+dollars(familiar.strike)+' put expiring '+familiar.expiration+'; '+history.get(familiar.ticker).closed+' closed put cycles in the selected accounts. Ranked by target fit, number of closed cycles, then proximity to typical holding time. Open its details for gains and losses.';
    if(familiar && efficient && efficient!==familiar)decision.textContent+=' Compared with the history match, the efficiency pick changes reserved cash by '+dollars(efficient.collateral-familiar.collateral)+', duration by '+(efficient.dte-familiar.dte)+' days, and 30-day return by '+(efficient.monthly-familiar.monthly).toFixed(2)+' percentage points.';
    const picks=rows.filter(r=>r.pick);
    summary.textContent=picks.map(r=>r.ticker+' '+dollars(r.strike)+' '+sideOf(r)+', '+r.expiration+' · '+r.pick+' · '+pct(r.actual)+' contract / '+pct(r.monthly)+' per 30 days').join(' | ') ||
      (rows.length?'No eligible recommendation. '+[...new Set(rows.flatMap(r=>r.reasons))].join('. '):'');
    if(picks.length && picks.every(r=>r.gap>0))summary.textContent='No eligible contracts meet the target. '+summary.textContent;
  }
  function renderDiagnosis(v){
    const found=[...new Set(rows.map(r=>r.ticker))].map(ticker=>scanDiagnosis(ticker,rows,v)).filter(Boolean);
    const empty=!rows.length, items=found.map(item=>node('p',item.text)), controls=node('div',undefined,'scan-actions');
    if(empty)items.push(node('p','No listed contracts expire in '+v.from+'–'+v.to+' days.'));
    if(restore){
      items.push(node('p','Filters relaxed: wider spread and liquidity, same delta cap. Check each contract before relying on it.'));
      controls.append(button('Restore my filters',()=>{for(const [key,value] of Object.entries(restore))inputs[key].value=value;restore=null;applyFilters();}));
    }else if(found.some(item=>item.relax)||empty&&(v.from>0||v.to<45))controls.append(button('Relax Filters',relax,'button-primary'));
    diagnosis.replaceChildren(...items,...(controls.childElementCount?[controls]:[]));
    diagnosis.hidden=!diagnosis.childElementCount;
  }
  function render(){
    const matches=rows.filter(r=>!r.reasons.length),pool=showRejected?rows:matches;
    renderNotes();
    renderCards(matches);
    const accountsNow=chosen(),column=sort&&TABLE.find(([title])=>title===sort.key);
    const paper=practiceAccount();
    const placed=pool.map(shownAt).map(r=>({...r,at:position(r,accountsNow,paper)}));
    const data=column?sortRows(placed,column[1],sort.dir):placed, shown=showAll?data:data.slice(0,PAGE_ROWS);
    const table=node('table'),head=table.createTHead().insertRow();
    table.setAttribute('aria-label','Ranked contracts');
    for(const [title,value,,align,help] of [...TABLE,['Status'],['Action',null,null,'number']]){
      const th=node('th',value?undefined:title);th.scope='col';if(align)th.dataset.align=align;if(help)th.title=help;head.append(th);
      if(!value)continue;
      th.setAttribute('aria-sort',ariaSort(sort,title));
      const b=button(title+' ',()=>{sort=nextSort(sort,title);render();[...output.querySelectorAll('.wheel-sort')].find(x=>x.dataset.sort===title)?.focus();},'wheel-sort');
      b.dataset.sort=title;b.append(node('span',sortGlyph(sort,title),'wheel-sort-glyph'));th.append(b);
    }
    // The feed and time are shown once above the table. Only a row from another feed names its own.
    const quotes=new Map(shown.map(r=>[r,quoteBadge(r)])),feeds=new Map();
    for(const {feed} of quotes.values())feeds.set(feed,(feeds.get(feed) ?? 0)+1);
    const mainFeed=[...feeds].sort((a,b)=>b[1]-a[1])[0]?.[0];
    const oldest=[...quotes.values()].filter(q=>q.feed===mainFeed).sort((a,b)=>(a.at ?? 0)-(b.at ?? 0))[0];
    const body=table.createTBody();
    shown.forEach((r,index)=>{
      const tr=body.insertRow(),key=keyOf(r),box=node('input'),risk=earningsRisk(r.expiration,r.calendar);
      const open=()=>{opened=key;details.open(r);};
      tr.onclick=event=>{if(!event.target.closest('input,button,label'))open();};
      box.type='checkbox';box.checked=selected.includes(key);box.disabled=!box.checked&&selected.length===2;box.title='Compare';
      box.setAttribute('aria-label','Compare '+r.ticker+' '+sideOf(r)+' '+r.expiration+' '+r.strike);
      box.onchange=()=>{selected=box.checked?[...selected,key]:selected.filter(x=>x!==key);render();output.querySelectorAll('tbody input')[index]?.focus({preventScroll:true});if(selected.length===2)compare.scrollIntoView({block:'nearest'});};
      TABLE.forEach(([title,,lines,align],i)=>{
        const cell=tr.insertCell(),stack=node('div',undefined,'scan-cell'),[main,note]=lines(r);
        cell.dataset.label=title;if(align)cell.dataset.align=align;if(i===1||i===2)cell.title=priceNote(r);
        stack.append(node('strong',main),...(note?[node('small',note)]:[]));
        if(note?.includes?.(' at the bid')){const [chosen,bid]=note.split(' · ');tr.dataset.yields='two';stack.lastChild.replaceChildren(chosen,node('span',' · '),bid);}
        if(i===0 && risk?.inside){const warning=node('small',risk.text,'event-warning');warning.title=risk.detail;stack.append(warning);}
        if(i===0){stack.firstChild.append(' ',strategyChip(r.kind));const quote=quotes.get(r),line=node('div',undefined,'scan-contract');if(quote.feed!==mainFeed)stack.append(toned([quote.feed,quote.tone],quote.title));line.append(box,stack);cell.append(line);}
        else cell.append(stack);
      });
      const status=tr.insertCell();status.dataset.label='Status';status.append(toned(statusPill(r)));
      const action=tr.insertCell(),review=button('Review',open);action.dataset.align='number';
      review.setAttribute('aria-label','Review '+contractTitle(r)+' '+dateLabel(r.expiration));
      const actions=node('div',undefined,'scan-row-actions');actions.append(review,rowScoreButton(r,{gated:false}));action.append(actions);
      tr.className='m-card';[...tr.cells].forEach((cell,i)=>{cell.className=CARD_CELLS[i];});
    });
    const scroller=node('div',undefined,'table-scroll scan-table');
    scroller.tabIndex=0;scroller.setAttribute('role','region');scroller.setAttribute('aria-label','Ranked contracts');scroller.append(table);
    const bar=node('div',undefined,'scan-actions scan-summary'),filteredOut=rows.length-matches.length;
    const count=node('p',(matches.length===1?'1 match':matches.length+' matches')+' of '+rows.length+(oldest?' · '+mainFeed+' · '+oldest.time:'')+(data.length>shown.length?' · showing '+shown.length:''));
    if(oldest)count.title='Oldest quote in the table. '+oldest.title;
    bar.append(count);
    if(filteredOut)bar.append(button(showRejected?'Hide filtered out':'Show '+filteredOut+' filtered out',()=>{showRejected=!showRejected;render();},'scan-quiet'));
    if(data.length>PAGE_ROWS)bar.append(button(showAll?'Show first '+PAGE_ROWS:'Show all '+data.length,()=>{showAll=!showAll;render();},'scan-quiet'));
    if(shown.length>1)bar.append(node('p','Tick two contracts to compare.'));
    output.replaceChildren(...(rows.length?[bar]:[]),...(shown.length?[scroller]:[]));
    renderCompare();
  }
  function renderCompare(){
    const pair=selected.map(key=>rows.find(r=>keyOf(r)===key)).map(r=>r&&shownAt(r));
    compare.hidden=!pair.length;
    if(pair.length<2){compare.replaceChildren(...pair.map(r=>node('p',r.ticker+' '+contractName(r)+' selected. Tick a second row to compare.')));return;}
    // [label, value, format, better: 1 = higher, -1 = lower, 0 = neither]
    const lines=[['30-day yield',r=>r.monthly,pct,1],['Delta',r=>Math.abs(r.delta),n=>n.toFixed(2),-1],['Prob OTM',probOtm,n=>n.toFixed(0)+'%',1],
      ['Total credit',r=>r.premium*Math.max(1,opening(r).contracts ?? 1),dollars,0],['Breakeven',breakeven,dollars,0],['Spread',r=>r.spread,pct,-1],['Days to expiration',r=>r.dte,String,0],
      ['Capital per contract',r=>r.collateral,dollars,0],['Risk: P&L if stock falls 20%',r=>r.stress,dollars,1]];
    const table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
    for(const title of ['Metric',...pair.map(r=>r.ticker+' '+contractName(r))]){const th=node('th',title);th.scope='col';head.append(th);}
    for(const [label,value,format,better] of lines){
      const tr=body.insertRow(),values=pair.map(value);tr.insertCell().textContent=label;
      values.forEach((v,i)=>{const cell=tr.insertCell();cell.textContent=Number.isFinite(v)?format(v):'—';if((v-values[1-i])*better>0){cell.dataset.better='true';cell.append(' ✓ better');}});
    }
    const header=node('header'),scroller=node('div',undefined,'table-scroll');
    header.append(node('h3','Side-by-side comparison'),button('Close comparison',()=>{selected=[];render();}));
    scroller.append(table);
    compare.replaceChildren(header,scroller);
  }
  function finish(data,v){
    clearTimeout(expiryTimer);
    raw=data;
    const now=Date.now(),basis=new Map(liveLots(chosen()).map(lot=>[lot.ticker,lot.basis]));
    rows=rankPuts(raw.filter(row=>{const days=calendarDays(row.expiration,now);return days>=v.from&&days<=v.to;}).map(row=>({...row,basis:basis.get(row.ticker) ?? null})),v,now,undefined,
      list=>scoreRows(list,row=>({volatility:row.volatility,account:reviewContext(row).account,now})));
    selected=selected.filter(key=>rows.some(r=>keyOf(r)===key));
    renderDiagnosis(v);render();
    if(details.isOpen){const row=rows.find(r=>keyOf(r)===opened);details.refresh(row&&shownAt(row));}
    const next=rows.reduce((min,row)=>Math.min(min,row.freshUntil ?? Infinity),Infinity);
    if(Number.isFinite(next)){
      expiryTimer=setTimeout(()=>finish(raw,v),Math.max(1,next+1-Date.now()));
    }
  }
  /** Smart Wheel sells calls on tickers with a free 100-share lot, and puts on everything else. */
  const sideFor=ticker=>strategy!=='AUTO'?strategy:liveLots(chosen()).some(lot=>lot.ticker===ticker&&lot.capacity>0)?'CALL':'PUT';
  async function run(targets,prefix=''){
    clearTimeout(expiryTimer);
    const task=active=scans.start();
    task.targets=targets;
    const {signal}=task;
    details.close();raw=null;rows=[];selected=[];showRejected=showAll=false;
    decision.textContent=summary.textContent=status.textContent='';compare.hidden=diagnosis.hidden=true;cards.replaceChildren();output.replaceChildren();
    const request=async path=>{
      try{return await api(path,'GET',signal);}
      catch(error){
        if(error.status!==429||signal.aborted)throw error;
        status.textContent='Request limit reached. Continuing shortly…';
        await pause(Math.min(60,error.retryAfter>0?error.retryAfter:15)*1000,signal);
        signal.throwIfAborted();
        return api(path,'GET',signal);
      }
    };
    try{
      const v=limits();
      if(targets)chips.set(targets.map(t=>t.ticker));else targets=(await chips.commit(false,signal)).map(ticker=>({ticker}));
      if(!task.current())return;
      task.targets=targets;
      targets=targets.map(t=>({ticker:t.ticker,kind:t.kind ?? sideFor(t.ticker)}));
      if(!targets.length)throw Error('Add a ticker, or import and scan your portfolio.');
      loaded={from:v.from,to:v.to,targets};
      const data=[],errors=[],perTicker=Math.max(2,Math.floor(REQUEST_BUDGET/targets.length)-1);
      let checked=0,listed=0;
      for(const {ticker,kind} of targets){
        if(!task.current())return;
        try{
          status.textContent=prefix+'Scanning '+ticker+'…';
          const get=expiration=>request('market/chain?'+new URLSearchParams({symbol:ticker,includeClosed:'true',marketOnly:'true',...(expiration?{expiration}:{})}));
          const [first,overview]=await Promise.all([get(),api('market/overview?includeClosed=true&symbols='+encodeURIComponent(ticker),'GET',signal).catch(()=>null)]);
          if(!task.current())return;
          const earnings=overview?.quotes?.[0]?.earnings;
          const wanted=first.expirations.filter(e=>e.dte>=v.from&&e.dte<=v.to),dates=spaced(wanted,perTicker);
          listed+=wanted.length;checked+=dates.length;
          for(let i=0;i<dates.length;i+=3){
            if(signal.aborted)return;
            await Promise.all(dates.slice(i,i+3).map(async e=>{
              try{const chain=e.date===first.expiration?first:await get(e.date);
                if(chain.symbol!==ticker||chain.expiration!==e.date)throw Error('Mismatched chain');
                const snapshotChain=researchSnapshot(chain);
                data.push(...(kind==='CALL'?snapshotChain.calls:snapshotChain.puts).map(c=>({...chainContract(snapshotChain,c,kind),calendar:earnings,volatility:overview?.quotes?.[0],exDividend:chain.exDividend ?? overview?.quotes?.[0]?.exDividend,earnings:earnings?.date && earnings.date<=e.date?dateLabel(earnings.date)+' ('+earnings.status+')':null})));
              }catch(err){if(task.ignore(err))throw err;errors.push(ticker+' '+e.date+': '+err.message);}
            }));
          }
        }catch(err){if(task.ignore(err))throw err;errors.push(ticker+': '+err.message);}
      }
      if(!task.current())return;
      if(data.length||!errors.length)finish(data,v);
      const note=checked<listed?'Checked '+checked+' of '+listed+' expirations, evenly spaced. ':'';
      status.textContent=prefix+(errors.length?(data.length?'Partial scan: ':'Scan failed. ')+errors.join('; '):'Scan complete. '+note+'Gross returns before fees.');
    }catch(err){
      if(!task.ignore(err))status.textContent=err.message;
      else if(task.current())status.textContent='';
    }finally{if(task.current())active=null;}
  }
  form.onsubmit=e=>{e.preventDefault();void run();};
  function accountChanged(){
    renderSnapshot();renderRibbon();void loadHistory();
    if(!raw && !active)return;
    const targets=active ? active.targets : loaded?.targets;
    if(strategy==='AUTO' && targets?.some(t=>t.kind && t.kind!==sideFor(t.ticker))){
      void run(targets.map(({ticker})=>({ticker})));
    }else applyFilters();
  }
  account.onchange=accountChanged;
  function setAccounts(list,usd=null){
    accounts=list;synced=usd;
    const previous=account.value,options=list.map(a=>new Option(accountOption([a],undefined,list.length===1?usd:null),a.account_id));
    if(list.length>1)options.unshift(new Option(accountOption(list,'All Synced Accounts',usd),ALL_ACCOUNTS));
    account.replaceChildren(...(options.length?options:[new Option('Sync a brokerage account','')]));
    if(options.some(option=>option.value===previous))account.value=previous;
    accountChanged();void refreshPrices();
  }
  setStrategy('AUTO');markPresets();setAccounts([]);
  scanHistory.classList.add('scan-owned');historyNote.classList.add('scan-owned');importBar.classList.add('scan-owned');account.parentElement.classList.add('scan-owned');
  compare.hidden=diagnosis.hidden=true;
  return {run:(symbol,target,kind='PUT')=>{
    if(target){inputs.low.value=target.low;inputs.high.value=target.high;}
    chips.set([symbol]);setStrategy(kind);return run([{ticker:symbol,kind}]);
  },setAccounts,reset(){
    details.close();scans.cancel();active=null;clearTimeout(expiryTimer);raw=null;rows=[];selected=[];restore=null;prices=new Map();pricesFor='';
    for(const [key,input] of Object.entries(inputs))input.value=defaults[key];
    chips.set([]);tickerInput.value='';setStrategy('AUTO');markPresets();setAccounts([]);
    cards.replaceChildren();output.replaceChildren();compare.hidden=diagnosis.hidden=true;
    decision.textContent=summary.textContent=status.textContent=csv.value='';reviewed.checked=false;
  }};
}
