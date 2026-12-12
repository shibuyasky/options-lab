import {node,money,timeLabel} from './ui.js';
import {accountLabel} from './formatters.js';
import {calendarDays} from './components/optionMath.js';
import {capacity,chainContract,defaults,rankPuts,putHistory,efficiencyPick} from './csp.js';

const pct = n => Number.isFinite(n) ? n.toFixed(2)+'%' : 'Unknown';
const dollars = n => Number.isFinite(n) ? money(n) : 'Unknown';
function capacitySource(account) {
  const stamps=account?.account?.dataFreshness;
  const oldest=Math.min(Date.parse(stamps?.balancesAsOf),Date.parse(stamps?.positionsAsOf));
  const now=Date.now();
  if(!Number.isFinite(oldest) || oldest>now) return 'Broker snapshot time unknown. Sync before relying on capacity.';
  return 'Broker snapshot as of '+timeLabel(oldest)+
    (now-oldest>600000 ? ' · Stale. Sync before relying on capacity.' : '.');
}
const columns = ['ticker','expiration','strike','bid','ask','multiplier','quoteAt','spot','volume','openInterest','delta'];
const tickerRE = /^[A-Z][A-Z0-9.-]{0,14}$/;
function parseRows(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length > 2000) throw Error('Import up to 2,000 rows.');
  return lines.map((line,i)=>{
    const cells=line.split(',').map(s=>s.trim());
    const row=Object.fromEntries(columns.map((key,j)=>[key,cells[j]]));
    row.ticker=row.ticker.toUpperCase();
    for (const key of ['strike','bid','ask','multiplier','spot','volume','openInterest']) {
      row[key]=row[key] ? Number(row[key]) : null;
      if (row[key] !== null && !(Number.isFinite(row[key]) && row[key]>=0)) throw Error('Invalid '+key+' on row '+(i+1));
    }
    row.delta = row.delta ? Number(row.delta) : null;
    if (row.delta !== null && (!Number.isFinite(row.delta) || row.delta < -1 || row.delta > 0)) throw Error('Enter a signed put delta from -1 to 0 on row '+(i+1));
    if ((cells.length!==columns.length && cells.length!==columns.length-1) || !tickerRE.test(row.ticker) || !(row.strike>0) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.expiration) || !Number.isFinite(Date.parse(row.expiration)) ||
      new Date(row.expiration).toISOString().slice(0,10)!==row.expiration ||
      !/(Z|[+-]\d\d:\d\d)$/i.test(row.quoteAt) || !Number.isFinite(Date.parse(row.quoteAt))) throw Error('Check row '+(i+1)+' and include a snapshot timezone.');
    return {...row,source:'manual',provider:'Reviewed manual snapshot'};
  });
}

export function setupCsp(root,api) {
  const form=node('form'), inputs={}, status=node('p'), output=node('div'), compare=node('p'), summary=node('p');
  status.setAttribute('role','status');
  const field=(parent,label,input)=>{const wrap=node('label',label+' ');wrap.append(input);parent.append(wrap);return input;};
  const tickers=field(form,'Tickers',node('input'));tickers.value='AAPL';tickers.required=true;
  const side=field(form,'Strategy',node('select'));side.add(new Option('Cash-secured puts','PUT'));side.add(new Option('Covered calls','CALL'));
  const settings=node('div',undefined,'builder-fields');
  const names={low:'Minimum target %',high:'Maximum target %',from:'First DTE',to:'Last DTE',minDays:'Minimum recommendation DTE',maxDelta:'Maximum absolute delta',spread:'Maximum spread %',oi:'Minimum open interest',volume:'Minimum volume'};
  for(const [key,v] of Object.entries(defaults)){
    const input=field(settings,names[key],node('input'));Object.assign(input,{type:'number',min:'0',required:true,value:v,step:['low','high','spread','maxDelta'].includes(key)?'any':'1'});if (key === 'maxDelta') input.max='0.30';
    if (['from','to','minDays'].includes(key)) input.max='45';
    inputs[key]=input;
  }
  const scan=node('button','Scan contracts');form.append(settings,scan);
  let accounts=[],rows=[],selected=[],active,expiryTimer,generation=0;
  const account=field(root,'Cash account',node('select'));const sort=field(root,'Sort by',node('select'));
  const scanHistory=node('button','Scan my traded tickers'), historyNote=node('p'), decision=node('p');
  scanHistory.type='button';
  root.append(scanHistory,historyNote);
  let history=new Map(), historyRequest;
  async function loadHistory(){
    historyRequest?.abort();
    const controller=new AbortController();
    historyRequest=controller;
    const id=account.value;
    history=new Map();
    scanHistory.disabled=true;
    historyNote.textContent=id?'Reading synced Wheel Ledger…':'Select a cash account to compare with your synced trade history. Put delta limit |Δ| ≤ 0.30; scan window 0–45 days.';
    if(rows.length) render();
    if(!id)return;
    try{
      const response=await api('wheel','GET',controller.signal);
      if(controller.signal.aborted)return;
      history=putHistory(response.data.cycles,id);
      scanHistory.disabled=!history.size;
      historyNote.textContent=history.size?'History from the selected account’s synced USD Wheel cycles. Historical entry delta is unavailable.':'No synced Wheel cycles for this account. Refresh the Wheel Ledger to import brokerage activity.';
      if(rows.length)render();
    }catch(error){if(!controller.signal.aborted)historyNote.textContent='Trade history unavailable: '+error.message;}
  }
  scanHistory.onclick=()=>{const symbols=[...history.values()].sort((a,b)=>b.total-a.total||a.ticker.localeCompare(b.ticker)).slice(0,10);void run(symbols.map(s=>s.ticker).join(','));};
  for(const name of ['Recommendation','30-day return','Capital required','Expiration'])sort.add(new Option(name,name));
  const manual=node('details'), csv=node('textarea'), reviewed=node('input'), apply=node('button','Analyze reviewed rows');
  reviewed.type='checkbox';manual.append(node('summary','Import screenshot rows manually'),node('p','Enter standard USD equity puts, one row per line, with these columns in order: '+columns.join(', ')+'. The final signed delta is optional; missing delta prevents a recommendation. Use an ISO timestamp with timezone. Leave unknown numeric values blank.'));
  field(manual,'Rows',csv);field(manual,'I verified the original snapshot, contract terms, multiplier and quotes',reviewed);manual.append(apply);
  csv.oninput=()=>{reviewed.checked=false;};
  root.prepend(form);root.append(manual,status,summary,decision,compare,output);
  function limits(){const v=Object.fromEntries(Object.entries(inputs).map(([k,e])=>[k,e.valueAsNumber]));if(!settings.querySelector(':invalid')&&v.low<=v.high&&v.from<=v.to)return v;throw Error('Check the target and expiration ranges.');}
  function render(){
    const table=node('table'),head=table.createTHead().insertRow();
    for(const title of ['Compare','Ticker','Expiry / DTE','Strike','Bid',side.value==='CALL'?'Value of 100 shares':'Cash required','Term premium yield','30-day premium yield','Recommendation'])head.append(node('th',title));
    const body=table.createTBody(),data=[...rows];
    if(sort.value==='Capital required')data.sort((a,b)=>(a.collateral??Infinity)-(b.collateral??Infinity));
    if(sort.value==='30-day return')data.sort((a,b)=>(b.monthly??-Infinity)-(a.monthly??-Infinity));
    if(sort.value==='Expiration')data.sort((a,b)=>a.expiration.localeCompare(b.expiration));
    const cashAccount=accounts.find(a=>a.account_id===account.value);
    const source=cashAccount && side.value==='PUT' ? capacitySource(cashAccount) : '';
    const efficient=efficiencyPick(rows,side.value==='CALL'?null:cashAccount);
    const durationGap=r=>{
      const median=history.get(r.ticker)?.medianDays;
      return median==null?Infinity:Math.abs(r.dte-median);
    };
    const familiar=rows.filter(r=>r.kind!=='CALL' && !r.reasons.length && history.has(r.ticker) && capacity(cashAccount,r.collateral)!==0)
      .sort((a,b)=>a.gap-b.gap || history.get(b.ticker).closed-history.get(a.ticker).closed || durationGap(a)-durationGap(b) || history.get(b.ticker).total-history.get(a.ticker).total)[0];
    decision.textContent=efficient?'Efficiency pick: '+efficient.ticker+' '+dollars(efficient.strike)+' '+(efficient.kind==='CALL'?'call':'put')+' expiring '+efficient.expiration+' earns '+dollars(efficient.premium)+' gross on '+dollars(efficient.collateral)+' reserved for '+efficient.dte+' days ('+pct(efficient.actual)+' for the term, '+pct(efficient.monthly)+' per 30 days). Compared at the nearest target distance, then by 30-day return and lower collateral.':'';
    if(familiar)decision.textContent+=' History match: '+familiar.ticker+' '+dollars(familiar.strike)+' put expiring '+familiar.expiration+'; '+history.get(familiar.ticker).closed+' closed put cycles in this account. Ranked by target fit, number of closed cycles, then proximity to typical holding time. Open its details for gains and losses.';
    if(familiar && efficient && efficient!==familiar)decision.textContent+=' Compared with the history match, the efficiency pick changes reserved cash by '+dollars(efficient.collateral-familiar.collateral)+', duration by '+(efficient.dte-familiar.dte)+' days, and 30-day return by '+(efficient.monthly-familiar.monthly).toFixed(2)+' percentage points.';
    if(source)decision.textContent+=' '+source;
    for(const r of data){
      const tr=body.insertRow(), box=node('input');box.type='checkbox';box.checked=selected.includes(r);box.disabled=!box.checked&&selected.length===2;
      box.setAttribute('aria-label','Compare '+r.ticker+' '+r.expiration+' '+r.strike);
      box.onchange=()=>{selected=box.checked?[...selected,r]:selected.filter(x=>x!==r);render();};tr.insertCell().append(box);
      for(const v of [r.ticker,r.expiration+' / '+r.dte,dollars(r.strike),dollars(r.bid),dollars(r.collateral),pct(r.actual),pct(r.monthly)])tr.insertCell().textContent=v;
      const details=node('details');details.append(node('summary',[r.pick==='Closest match'?r.pick+' ('+r.gap.toFixed(2)+' pp away)':r.pick,r.status,r===familiar?'History match':'',r===efficient?'Efficiency pick':'',r.dte>0&&r.dte<7?'Short term: normalization magnified':'',r.intrinsic>0?'ITM':''].filter(Boolean).join(' · ')));
      const lots=capacity(accounts.find(a=>a.account_id===account.value),r.collateral);
      const metrics=['Source '+r.provider+' ('+r.source+')','Quote '+(r.quoteAt??'unknown'),'Ask '+dollars(r.ask),'Spread '+pct(r.spread),'OI '+(r.openInterest??'unknown'),'Volume '+(r.volume??'unknown'),'Gross premium '+dollars(r.premium),'Loss at expiration if shares fall to zero '+dollars(r.collateral!=null&&r.premium!=null?r.collateral-r.premium:null),'Premium/day '+dollars(r.premium!=null&&r.dte>0?r.premium/r.dte:null),'Breakeven '+dollars(r.bid!=null?(r.kind==='CALL'?r.spot:r.strike)-r.bid:null),'Strike vs spot '+pct(r.spot>0?100*(r.strike/r.spot-1):null),'Intrinsic/share '+dollars(r.intrinsic),'Extrinsic/share '+dollars(r.intrinsic!=null&&r.bid!=null?r.bid-r.intrinsic:null),'Delta '+(r.delta??'unknown')+(r.deltaSource==='modeled'?' (modeled)':''),'IV '+pct(r.iv!=null?100*r.iv:null),'Earnings '+(r.earnings??'unknown'),r.kind==='CALL'?'Coverage requires 100 available shares':lots===null?'Buying power unknown':lots+' affordable contracts'];
      if(source)metrics.push(source);
      metrics.push('If the stock falls 20% by expiration, estimated position P&L '+dollars(r.stress));
      if(r.kind==='CALL')metrics.push('If called away: receive '+dollars(r.strike*100)+' for the shares plus the premium. Stock gain/loss versus current value '+dollars((r.strike-r.spot)*100)+'.');
      else metrics.push('Effective purchase price per assigned share '+dollars(r.bid!=null?r.strike-r.bid:null));
      details.append(node('p',metrics.join(' · ')),node('p',r.reasons.join('. ') || 'Ranked by target distance, tighter spread, lower downside at a 20% stock drop, strike distance, open interest, volume, then normalized return. Distance '+r.gap.toFixed(3)+' percentage points.'));
      const h=r.kind!=='CALL' && history.get(r.ticker);
      if(h){
        const info=h.ticker+' · '+h.closed+' closed put cycles, '+h.wins+' gains, '+h.losses+' losses, '+(h.closed-h.wins-h.losses)+' flat. Net option premium after recorded fees '+dollars(h.net)+'. Other cycles (open or involving shares): '+h.other+'.';
        details.append(node('p',info));
        if(h.worst) details.append(node('p','Across closed put cycles: '+pct(100*h.net/h.capital)+' net premium on summed peak collateral; worst cycle '+pct(100*h.worst.netPremium/h.worst.capital)+'. Median observed holding time '+(h.medianDays??'unknown')+' days. Entry delta and cash coverage at entry are unverified.'));

        if(h.latest) details.append(node('p','Latest put cycle closed '+h.latest.closedAt.slice(0,10)+': '+dollars(h.latest.netPremium)+' on peak reserved cash '+dollars(h.latest.capital)+' ('+pct(100*h.latest.netPremium/h.latest.capital)+' over the cycle).'));
      }
      tr.insertCell().append(details);
    }
    const [a,b]=selected;compare.textContent=b?'Second minus first: premium '+dollars(a.premium!=null&&b.premium!=null?b.premium-a.premium:null)+', collateral '+dollars(a.collateral!=null&&b.collateral!=null?b.collateral-a.collateral:null)+', '+(b.dte-a.dte)+' days, '+(a.monthly!=null&&b.monthly!=null?(b.monthly-a.monthly).toFixed(2):'unknown')+' percentage points.':'Select two rows to compare.';
    output.className='table-scroll';output.replaceChildren(table);
  }
  function finish(raw,v){
    clearTimeout(expiryTimer);
    const now=Date.now();
    rows=rankPuts(raw.filter(row=>{const days=calendarDays(row.expiration,now);return days>=v.from&&days<=v.to;}),v,now);selected=[];
    const picks=rows.filter(r=>r.pick);summary.textContent=picks.map(r=>r.ticker+' '+dollars(r.strike)+' '+(r.kind==='CALL'?'call':'put')+', '+r.expiration+' · '+r.pick+' · '+pct(r.actual)+' contract / '+pct(r.monthly)+' per 30 days').join(' | ') ||
      (rows.length?'No eligible recommendation. '+[...new Set(rows.flatMap(r=>r.reasons))].join('. '):'No contracts in this expiration range.');
    if(picks.length && picks.every(r=>r.gap>0))summary.textContent='No eligible contracts meet the target. '+summary.textContent;
    render();
    const next=rows.reduce((min,row)=>Math.min(min,row.freshUntil ?? Infinity),Infinity);
    if(Number.isFinite(next)){
      const id=generation;
      expiryTimer=setTimeout(()=>{if(id===generation)finish(raw,v);},Math.max(1,next+1-Date.now()));
    }
  }
  async function run(symbol,target){
    if(target){inputs.low.value=target.low;inputs.high.value=target.high;}
    if(symbol)tickers.value=symbol;
    clearTimeout(expiryTimer);
    const id=++generation;active?.abort();active=new AbortController();const signal=active.signal;
    rows=[];selected=[];decision.textContent=summary.textContent=compare.textContent='';output.replaceChildren();
    try{
      const v=limits(),symbols=[...new Set(tickers.value.toUpperCase().split(',').map(s=>s.trim()))];
      if(symbols.length>10||symbols.some(s=>!tickerRE.test(s)))throw Error('Enter up to ten comma-separated tickers.');
      const raw=[],errors=[];
      for(const ticker of symbols){
        try{
          const get=expiration=>api('market/chain?'+new URLSearchParams({symbol:ticker,includeClosed:'true',marketOnly:'true',...(expiration?{expiration}:{})}),'GET',signal);
          const first=await get();let earnings;
          try{earnings=(await api('market/overview?includeClosed=true&symbols='+encodeURIComponent(ticker),'GET',signal)).quotes?.[0]?.earnings;}catch{}
          for(const e of first.expirations.filter(e=>e.dte>=v.from&&e.dte<=v.to)){
            if(signal.aborted)return;
            status.textContent='Scanning '+ticker+' · '+e.date;
            try{const chain=e.date===first.expiration?first:await get(e.date);
              if(chain.symbol!==ticker||chain.expiration!==e.date)throw Error('Mismatched chain');
              raw.push(...(side.value==='CALL'?chain.calls:chain.puts).map(c=>({...chainContract(chain,c,side.value),earnings:earnings?.date && earnings.date<=e.date?earnings.date+' ('+earnings.status+')':null})));
            }catch(err){errors.push(ticker+' '+e.date+' '+err.message);}
          }
        }catch(err){errors.push(ticker+' '+err.message);}
      }
      if(id!==generation)return;
      finish(raw,v);status.textContent=errors.length?'Partial scan: '+errors.join('; '):'Scan complete. Gross returns before fees.';
    }catch(err){if(id===generation)status.textContent=err.message;}
  }
  side.onchange=()=>{manual.hidden=side.value==='CALL';void run();};
  form.onsubmit=e=>{e.preventDefault();void run();};
  apply.onclick=()=>{try{if(!reviewed.checked)throw Error('Review and confirm the snapshot first.');const raw=parseRows(csv.value),v=limits();generation++;active?.abort();finish(raw,v);status.textContent='Manual snapshot only · gross returns before fees.';}catch(e){status.textContent=e.message;}};
  account.onchange=()=>{void loadHistory();};sort.onchange=render;
  function setAccounts(list){accounts=list;const previous=account.value;account.replaceChildren(new Option('Unselected',''));for(const a of list)account.add(new Option(accountLabel(a.account),a.account_id));if(list.some(a=>a.account_id===previous))account.value=previous;void loadHistory();}
  setAccounts([]);
  return {run:(symbol,target)=>{side.value='PUT';manual.hidden=false;return run(symbol,target);},setAccounts,reset(){generation++;clearTimeout(expiryTimer);active?.abort();rows=[];selected=[];setAccounts([]);output.replaceChildren();decision.textContent=summary.textContent=status.textContent=compare.textContent=csv.value='';reviewed.checked=false;}};
}
