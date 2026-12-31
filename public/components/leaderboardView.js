import {strategyChip,ticketHeader} from './strategyHeader.js';
import {latestRequest,readJson,pause} from '../lib/safeFetch.js';
import {money,node} from '../ui.js';
import {badgeLabel,scoreButton} from './scoreBreakdown.js';
import {explainLeaderboardRow} from '../lib/wheelScoreV2.js';
import {calendarDays} from './optionMath.js';
import {decisionPanel} from '../contractReview.js';
import {priceNegotiator} from './priceNegotiator.js';
import {createTradingChart,fetchChart} from './tradingChart.js';

const fields = {
  rank_index:'#',ticker:'Ticker',stock_price:'Stock Price',day_change_pct:'% Day',strike:'Strike',
  expiration_date:'Expiry',dte:'DTE',mark_price:'Mark',roc_pct:'ROC %',annualized_yield_pct:'Ann. Yield',
  otm_pct:'% OTM',delta:'Delta',iv_pct:'IV %',open_interest:'OI',days_to_er:'Days to ER',wheel_score:'Wheel Score'
};
const columns=[['rank_index'],['ticker'],['stock_price','day_change_pct'],['strike','expiration_date','dte'],
  ['mark_price'],['roc_pct','annualized_yield_pct'],['otm_pct','delta'],['iv_pct','open_interest'],['days_to_er'],['wheel_score']];
// Where each cell sits in the phone card (mobile.css), and its label there. Desktop ignores both.
const place=(tr,cells)=>{tr.className='m-card';[...tr.cells].forEach((td,i)=>{[td.className,td.dataset.label='']=cells[i];});
  tr.cells[0].classList.toggle('m-card-rank-long',tr.cells[0].textContent.trim().length>2);};
const cardCells=[['m-card-head m-card-rank'],['m-card-head'],['m-card-meta'],['m-card-sub'],['m-card-grid-4','Mark'],['m-card-grid-4','ROC / Ann'],
  ['m-card-grid-4','OTM / Δ'],['m-card-split'],['m-card-meta'],['m-card-score'],['m-card-actions']];
const outcomeCells=[['m-card-head m-card-rank'],['m-card-head'],['m-card-sub'],['m-card-grid-4','Entry → Exit'],['m-card-meta'],['m-card-grid-4','Profit / 1x'],
  ['m-card-grid-4','ROC / Ann'],['m-card-grid-4','OTM / Δ'],['m-card-meta'],['m-card-actions']];
// Finished weeks swap the forward-looking columns for what actually happened.
const outcomeFields={rank_index:'#',ticker:'Ticker',stock_price:'Mon → Fri Close',exit_stock_price:'Exit stock price',strike:'Contract',expiration_date:'Expiry',
  entry_mark:'Entry',exit_mark:'Exit',decay_pct:'Time Decay',realized_profit_per_contract:'Profit / Contract',
  realized_roc_pct:'Realized ROC',realized_annualized_yield_pct:'Ann. Yield',otm_pct:'OTM Cushion',delta:'Entry Δ',outcome_status:'Outcome',
  iv_pct:'IV %',open_interest:'OI',wheel_score:'Wheel Score'};
const outcomeColumns=[['rank_index'],['ticker','stock_price'],['strike','expiration_date'],['entry_mark','exit_mark'],['decay_pct'],
  ['realized_profit_per_contract'],['realized_roc_pct','realized_annualized_yield_pct'],['otm_pct','delta'],['outcome_status']];
const outcomes={won_expired_otm:['Expired OTM · Won','up'],won_called_away:['Called Away · Max Profit','teal'],
  won_theta_decay:['Theta Decay · Won','teal'],carried_over:['Open','amber'],assigned_or_loss:['Assigned / Loss','down'],pending:['Open','muted']};
const limits={minStockPrice:'Min stock $',maxStockPrice:'Max stock $',minStrike:'Min strike $',maxStrike:'Max strike $',
  minOi:'Min OI',minAnnualYield:'Min ann. yield %',maxDelta:'Max |Δ|',minDte:'Min DTE',maxDte:'Max DTE'};
const defaults={minOi:25,minAnnualYield:12,maxDelta:'0.45',excludeEarningsInDte:true,strategy:'csp',sortBy:'wheel_score',sortDir:'desc',pageSize:20};
const settledDefaults={strategy:'csp',sortBy:'realized_roc_pct',sortDir:'desc',pageSize:20,winnersOnly:'true'};
// No contract has expired: every row is still open, so the winners list would be empty. The server applies the same defaults.
const awaitingDefaults={...settledDefaults,sortBy:'wheel_score',winnersOnly:'false'};
const settledFilters=['minStockPrice','maxStockPrice','minStrike','maxStrike','search'];
const shortDate=value=>new Date(value).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const pct=x=>x==null?'—':x.toFixed(2)+'%';
const signed=x=>(x>0?'+':'')+pct(x);
const tone=x=>x>0?'up':x<0?'down':'';
/** What a live-tracked week may claim. An archive without the counts was fully settled. */
export const settlementBadge=({settledCount,trackedCount,carriedOverCount}={})=>!carriedOverCount?['Verified Live Settlement','up']:
  settledCount?['Partially Settled ('+settledCount+'/'+trackedCount+')','amber']:['Open · Awaiting Expiry','amber'];
/** An open contract at its week-end mark, per contract. A covered call counts its shares, as its final result will. */
export const unrealizedProfit=r=>r.outcome_status!=='carried_over' || r.entry_mark==null || r.exit_mark==null ? null :
  (r.entry_mark-r.exit_mark+(r.strategy==='cc'?r.exit_stock_price-r.entry_stock_price:0))*100;
const box=(cls,...items)=>{
  const el=node('div',undefined,cls);
  el.append(...items);
  return el;
};
function button(label,click,cls=''){
  const b=node('button',label,cls);
  b.type='button';
  b.onclick=click;
  return b;
}
function select(title,items,change){
  const el=node('select');
  el.setAttribute('aria-label',title);
  for(const [value,text] of items) el.add(new Option(text,value));
  el.onchange=()=>change(el.value);
  return el;
}

export function expiryDisplay(r,now=Date.now()){
  return {days:r.historical ? r.dte : Math.max(0,calendarDays(r.expiration_date,now)),title:(r.snapshotDte ?? r.dte)+' DTE at snapshot'};
}

function openDetail(r,account,chartOnly,stage){
  const expiry=expiryDisplay(r);
  const paper=!!account?.trades;
  const controller=new AbortController();
  const put=r.strategy==='csp';
  const dialog=node('dialog',undefined,'contract-review lb-detail'+(chartOnly?' lb-chart':''));
  const title=(chartOnly?'Chart':'Review Ticket')+' · '+r.ticker+' '+money(r.strike)+(put?' Put':' Call');
  dialog.setAttribute('aria-label',title);
  dialog.dataset.owner=paper?'paper':'live';
  const close=button('×',()=>dialog.close(),'review-close');
  close.setAttribute('aria-label','Close chart');
  if(chartOnly){
    const subtitle=node('p',r.source+' · '+r.expiration_date+' · '+(r.outcome_status && r.exit_mark!=null?'Finished week · ':expiry.days+' DTE · ')+(stage?'Paper draft':paper?'Archive review only':'Live review only'));
    subtitle.title=expiry.title;
    dialog.append(box('lb-line',node('h2',title),close),subtitle);
  }
  let chart;
  const cover=put?null:account?.coverLots?.(r.ticker,r.strike,1);
  const basis=cover?cover.reduce((sum,{lot,count})=>sum+lot.basis*count,0)/10000:undefined;
  if(chartOnly){
    dialog.firstChild.prepend(strategyChip(put?'PUT':'CALL'));
    const breakeven=(put?r.strike:basis??r.stock_price)-r.mark_price;
    dialog.append(node('p','Strike '+money(r.strike)+' · Breakeven '+money(breakeven)+' at mark'+
      (put?'':basis!=null?' using Paper basis':' assuming purchase at snapshot spot')));
    // A finished week also shows the stock's high and low while the contract was open.
    const range=r.week_high_price!=null && r.week_low_price!=null ? [{price:+r.week_high_price,title:'Week high'},{price:+r.week_low_price,title:'Week low'}] : [];
    chart=createTradingChart({fetchBars:fetchChart,strikes:()=>[{price:r.strike,title:'Strike'},{price:breakeven,title:'Breakeven'},...range]});
    if(range.length) dialog.append(node('p','Range while open '+money(r.week_low_price)+' – '+money(r.week_high_price)));
    dialog.append(chart.root);
  } else {
    const trade={...r,dte:expiry.days,kind:put?'PUT':'CALL',spot:r.stock_price,expiration:r.expiration_date,
      openInterest:r.open_interest,deltaSource:r.delta_source,reviewOnly:true};
    const ticket=ticketHeader(trade,account,()=>dialog.close());
    ticket.title.title=expiry.title;
    dialog.setAttribute('aria-label','Review Ticket · '+ticket.label);
    const impact=node('div');
    function update(limit) {
      ticket.update(limit);
      const panel=decisionPanel(trade,!put && paper && !cover?null:account,trade.dte,{limit,basis});
      const details=panel.querySelector('details');
      details.open=impact.querySelector('details')?.open ?? false;
      details.append(node('p',put?'One put reserves '+money(r.strike*100)+' before credit.':
        'One covered call commits 100 shares worth '+money(r.stock_price*100)+' at snapshot spot.'));
      impact.replaceChildren(panel);
    }
    const negotiator=priceNegotiator({...trade,avgCostBasis:basis},{price:r.bid,onPrice:update});
    update(negotiator.price);
    const footer=node('footer',undefined,'ticket-footer');
    const quoteName=r.isEstimated?'Live Est. · stock live, option estimated from the snapshot chain':r.pricingSource==='live'?'Live quote':'Snapshot quote';
    const message=node('p',quoteName+(stage?' · Verify current Paper quote before staging':paper?' · Archive review only':' · Live review only'),'ticket-info');
    message.setAttribute('role','status');
    dialog.append(ticket.header,ticket.obligation,message,node('small',(r.company_name?r.company_name+' · ':'')+r.source+' · '+(r.delta_source==='estimated_bs'?'Est. Δ ':'Δ ')+r.delta.toFixed(3)));
    if(!put && basis!=null) dialog.append(node('small','Eligible Paper basis '+money(basis)));
    if(stage){
      const submit=button('Check quote & stage Paper order',async()=>{
        submit.disabled=true;
        message.textContent='Checking current quote, Wheel limits and coverage…';
        try {
          const open=await stage(trade,controller.signal);
          if (!dialog.open || controller.signal.aborted) return;
          if (open) { dialog.close(); open(); return; }
          message.textContent='No eligible Paper quote. Check the expiry, delta, yield, liquidity and account coverage.';
        } catch {
          message.textContent='Current quote unavailable. No order staged.';
        } finally {submit.disabled=false;}
      },'button-primary');
      footer.append(submit);
    } else {
      const review=button(paper?'Archive review only':'Review Only (Live)',null,'button-primary');
      review.disabled=true;
      footer.append(review);
    }
    if(negotiator.copy) footer.append(negotiator.copy);
    dialog.append(negotiator.root,node('p',r.reason_summary),impact,footer);
  }
  document.body.append(dialog);
  dialog.onclose=()=>{controller.abort();chart?.destroy();dialog.remove();};
  dialog.showModal();
  void chart?.load(r.ticker);
}

function deltaHint(r){
  const model=r.delta_source==='estimated_bs'||r.isEstimated;
  return [model?'Black–Scholes estimate':'Reported delta',Math.abs(r.delta)>.30?'Above 0.30 · Higher assignment risk':''].filter(Boolean).join(' · ');
}

function cell(key,r){
  const value=key==='dte'?expiryDisplay(r).days:r[key];
  let text=value, cls='';
  if(value==null){text='—';cls='muted';}
  else if(['stock_price','strike','mark_price'].includes(key)) text=money(value);
  else if(key==='day_change_pct'){text=signed(value);cls=tone(value);}
  else if(key.endsWith('_pct')) text=pct(value);
  else if(key==='expiration_date'){text=shortDate(value);cls='lb-expiration';}
  else if(key==='dte'){text=value+' DTE';cls='lb-days'+(value<=14?' lb-weekly':'');}
  else if(key==='days_to_er') text=Math.round(value)+'d';
  else if(key==='delta'){
    if(Math.abs(value)>.30) cls='lb-high-delta';
    text=(r.delta_source==='estimated_bs'||r.isEstimated?'Est. Δ ':'Δ ')+value.toFixed(2);
  }
  else if(key==='open_interest') text=value.toLocaleString('en-US');
  if(key==='wheel_score' && value!=null) cls='score-open score '+(value>=70?'up':value>=55?'cool':'caution');
  if(key==='days_to_er' && value!=null && value<=r.dte) cls='warn';
  return [text,cls];
}
export const contractKey=r=>[r.ticker,r.strategy,r.strike,r.expiration_date].join('|');
// Live ticks rewrite numbers in place, so the table never re-renders, scrolls or loses focus.
export function applyTick(tr,r,update){
  const before={...r};
  r.snapshotDte ??= r.dte;
  // Null explicitly clears a metric when a contract is no longer eligible.
  for (const key of Object.keys(update)) r[key]=update[key];
  for(const el of tr.querySelectorAll('[data-field]')){
    const key=el.dataset.field;
    if(key==='ticker' || (key!=='dte' && !(key in update))) continue;
    const [text,cls]=cell(key,r);
    if(key==='delta') el.title=deltaHint(r);
    if(key==='wheel_score'){el.title=r.reason_summary || '';if(el.ariaLabel) el.ariaLabel=badgeLabel(r.wheel_score);}
    if(key==='days_to_er') el.title=r.days_to_er==null?'No verified earnings date':'';
    if(key==='otm_pct') el.title=r.otm_pct<0?'In the money':'';
    if(el.textContent===text && el.className===cls) continue;
    el.textContent=text;
    el.className=cls;
    // data-value stays the snapshot sort key: rows keep their ranked order (no jumps); data-live is the ticked value.
    el.dataset.live=r[key]??'';
    const dir=Math.sign((r[key]??0)-(before[key]??0));
    if(dir && r[key]!=null){el.classList.add(dir>0?'tick-up':'tick-down');setTimeout(()=>el.classList.remove('tick-up','tick-down'),900);}
  }
  const mark=tr.querySelector('[data-field=mark_price]');
  if(mark) mark.title=r.spread_pct==null?'':(r.isEstimated?'Live Est. · ':'')+'Bid '+money(r.bid)+' · Ask '+money(r.ask)+' · Spread '+pct(r.spread_pct);
}
function explainRow(r){
  return {title:r.ticker+' '+money(r.strike)+(r.strategy==='csp'?' put ':' call ')+r.expiration_date,side:r.strategy==='csp'?'PUT':'CALL',v2:explainLeaderboardRow(r),score:r.wheel_score,
    // A live price moves the score without resending every input it was built from.
    missing:r.isEstimated || r.pricingSource==='live'?'The live price moved this score after the snapshot, or the row was scored with an earlier formula. Its five factors cannot be shown.':undefined};
}
function row(r,account,stage){
  const tr=node('tr');
  tr.dataset.rank=r.rank_index;
  tr.dataset.key=contractKey(r);
  const review=()=>openDetail(r,account?.(),false,stage);
  for(const group of columns){
    const td=node('td');
    for(const key of group){
      const value=r[key];
      const [text,cls]=cell(key,r);
      const el=key==='ticker'?button(text,review,'symbol'):key==='wheel_score' && value!=null?
        scoreButton(value,()=>explainRow(r),{css:cls,text}):
        node('span',text,cls);
      el.dataset.field=key;
      el.dataset.value=value??'';
      el.dataset.label=fields[key];
      if(key==='dte') el.title=expiryDisplay(r).title;
      if(key==='wheel_score') el.title=r.reason_summary;
      if(key==='days_to_er' && value==null) el.title='No verified earnings date';
      if(key==='delta') el.title=deltaHint(r);
      if(key==='mark_price') el.title='Bid '+money(r.bid)+' · Ask '+money(r.ask)+' · Spread '+pct(r.spread_pct);
      td.append(el);
      if(key==='ticker'){
        el.title=r.company_name+' · '+r.source;
        td.append(strategyChip(r.strategy==='csp'?'PUT':'CALL'),node('small',r.company_name));
      }
    }
    tr.append(td);
  }
  const actions=node('td');
  const chart=button('',()=>openDetail(r,account?.(),true),'lb-graph');
  chart.title='Open Chart';
  chart.setAttribute('aria-label','Chart '+r.ticker);
  chart.innerHTML='<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 2v16h16M5 13l4-5 3 2 6-7"/></svg>';
  actions.append(box('lb-line',button('Review',review,'lb-review'),chart));
  tr.append(actions);
  place(tr,cardCells);
  return tr;
}

const span=w=>{
  const end=shortDate(w.week_end);
  return shortDate(w.week_start)+'–'+(w.week_end.slice(5,7)===w.week_start.slice(5,7)?end.split(' ')[1]:end);
};
export const weekName=w=>w.current?'This Week · Live Picks':span(w)+(w.snapshot_mode==='settled' && w.summary_stats?.settledCount!==0?' · Winners ✓':' · Not settled');

function outcomeRow(r,account,scan){
  const tr=node('tr');
  tr.dataset.rank=r.rank_index;
  const chart=()=>openDetail(r,account?.(),true);
  const cell=(...items)=>{const td=node('td');td.append(...items);tr.append(td);};
  const part=(key,text,cls='',title='',value=r[key])=>{
    const el=key==='ticker'?button(text,chart,'symbol'):node('span',text,cls);
    el.dataset.field=key;el.dataset.value=value??'';el.dataset.label=outcomeFields[key];
    if(title) el.title=title;
    return el;
  };
  const gain=x=>(x<0?'-':'+')+'$'+Math.abs(x).toLocaleString('en-US',{maximumFractionDigits:0});
  const close=r.exit_stock_price, entry=r.entry_stock_price;
  cell(part('rank_index',r.rank_index));
  const prices=part('stock_price',money(entry)+' → '+money(close),'','Stock at entry → real close at expiry or week end',close);
  if(close!=null) prices.append(' ',node('span','('+signed((close/entry-1)*100)+')',tone(close-entry)));
  cell(part('ticker',r.ticker,'',r.company_name),strategyChip(r.strategy==='csp'?'PUT':'CALL'),prices);
  cell(part('strike',money(r.strike)+(r.strategy==='csp'?' Put':' Call')),part('expiration_date',shortDate(r.expiration_date)));
  // One line per pair: entry and exit stay separately sortable.
  const open=r.outcome_status==='carried_over', estimate=unrealizedProfit(r);
  cell(part('entry_mark',money(r.entry_mark),'',r.reason_summary),
    part('exit_mark',open?r.exit_mark==null?'Open':'→ '+money(r.exit_mark)+' Est.':'→ '+money(r.exit_mark),'',r.reason_summary));
  cell(part('decay_pct',r.decay_pct==null?'—':Math.round(r.decay_pct)+'% Decay','lb-tag '+(r.decay_pct>0?'up':'down'),
    open?'Value lost so far, at the week-end mark':''));
  cell(part('realized_profit_per_contract',estimate!==null?gain(estimate)+' Unrealized':r.realized_profit_per_contract==null?'—':gain(r.realized_profit_per_contract),
    open?'muted':tone(r.realized_profit_per_contract),
    open?'Still open: settles at expiration. The estimate uses the week-end mark'+(r.strategy==='cc'?' and the shares’ move':'')+'.':r.strategy==='cc'?'Premium plus the shares’ move, capped at the strike':''));
  cell(part('realized_roc_pct',signed(r.realized_roc_pct),tone(r.realized_roc_pct)),
    part('realized_annualized_yield_pct',pct(r.realized_annualized_yield_pct),'','Simple annualization of a few days. Not a forecast.'));
  cell(part('otm_pct',pct(r.otm_pct),'','Distance from the stock price to the strike at entry'),
    part('delta',(r.delta_source==='estimated_bs'?'Est. Δ ':'Δ ')+r.delta.toFixed(2)));
  const [label,cls]=outcomes[r.outcome_status];
  cell(part('outcome_status',label+(open?' · Exp '+shortDate(r.expiration_date):''),'lb-tag '+cls));
  const view=button('Chart',chart,'lb-review');
  view.setAttribute('aria-label','Chart '+r.ticker);
  const current=button('Scan Current',()=>scan(r.ticker,r.strategy==='csp'?'PUT':'CALL'),'lb-scan');
  current.setAttribute('aria-label','Scan current '+r.ticker+' contracts');
  cell(box('lb-line',view,current));
  place(tr,outcomeCells);
  return tr;
}

// One active query per board. A duplicate must not abort the request it needs.
export function leaderboardRequests(){
  const requests=latestRequest();
  let pending;
  return {
    start(key){
      if(pending?.key===key) return null;
      pending={...requests.start(),key};
      return pending;
    },
    finish(request){if(request===pending) pending=null;},
    cancel(){pending=null;requests.cancel();}
  };
}

/** scan(ticker, kind) opens the Options Scanner on current contracts. */
export function setupLeaderboard(root,account,stage,scan,liveAccount){
  const hash='#leaderboard';
  const requests=leaderboardRequests(), cache=new Map();
  let params,visible=false,settled=false,displayed;
  // The same choice as the server: the requested week, or the newest.
  const awaiting=()=>!!(archive.find(w=>w.week_start===params.get('week')) ?? archive[0])?.awaiting_expiry;
  const base=()=>!settled?defaults:awaiting()?awaitingDefaults:settledDefaults;
  const value=k=>params.get(k)??String(base()[k]??'');
  function update(changes,debounce=false){
    for(const [key,v] of Object.entries({page:1,...changes})){
      if(v==='' || String(v)===String(base()[key])) params.delete(key);
      else params.set(key,String(v));
    }
    params.sort();
    history.replaceState(null,'',hash+'?'+params);
    void load(debounce);
  }
  const direction=()=>value('sortDir')==='desc'?'asc':'desc';
  const sortBy=k=>update({sortBy:k,sortDir:k===value('sortBy')?direction():'desc'});
  const strategy=box('lb-line segmented');
  for(const [key,title] of [['csp','Short Puts (CSPs)'],['cc','Covered Calls (CCs)']]){
    const b=button(title,()=>update({strategy:key,expiry:''}));
    b.dataset.strategy=key;
    strategy.append(b);
  }
  let archive=[];
  // Sorts and research filters mean different things on a finished week, so they reset when the kind of week changes.
  function openWeek(week){
    const next=archive.find(w=>w.week_start===week) ?? archive[0];
    const finished=next?.snapshot_mode==='settled';
    const reset=finished===settled && !!next?.awaiting_expiry===awaiting()?{}:
      Object.fromEntries(['sortBy','sortDir','winnersOnly',...Object.keys(inputs).filter(k=>!settledFilters.includes(k))].map(k=>[k,'']));
    // Keep the visible table and its column headings together until the page commits.
    settled=finished;
    update({...reset,expiry:'',week:next?.current?'':week});
  }
  const weeks=select('Week',[],openWeek);
  const tabs=box('lb-line lb-weeks');
  tabs.setAttribute('role','group');
  tabs.setAttribute('aria-label','Leaderboard week');
  const note=node('small'),scorecard=box('lb-scorecard');
  const pulse=box('lb-pulse'),stamp=box('lb-line muted'),liveBadge=node('span','','lb-tag lb-live-badge');
  liveBadge.hidden=true;
  let tickTimer=0,tickController=null,tickRows=new Map(),autoSync=true,blockedUntil=0;
  const archiveTag=node('span','Weekly Archive','lb-tag'),syncTime=node('small','Last sync —');
  const auto=button('Auto-Sync',()=>{
    autoSync=!autoSync;
    auto.setAttribute('aria-pressed',String(autoSync));
    if(autoSync) void tick();
    else {stopTicks();if(!liveBadge.hidden) showBadge(...paused);}
  });
  auto.setAttribute('aria-pressed','true');
  // aria-disabled, not disabled: a tick every 15 s must not drop keyboard focus from the button.
  const syncNow=button('Sync Now',()=>{
    if(syncNow.getAttribute('aria-disabled')==='true') return;
    if(Date.now()<blockedUntil) syncTime.textContent='Too many requests. Try again in a minute.';
    else void tick();
  });
  const paused=['Paused · Prices not updating','','Turn Auto-Sync on, or use Sync Now.'];
  const syncBar=box('lb-line lb-sync muted',auto,syncNow,syncTime);
  archiveTag.hidden=syncBar.hidden=weeks.hidden=true; // nothing to show until the first page arrives
  const info=box('lb-info',box('lb-line',node('h2','Weekly Leaderboard'),archiveTag),
    strategy,weeks,pulse,stamp,syncBar,note);
  const inputs={};
  function field(key,label,type){
    const input=node('input');
    inputs[key]=input;
    input.type=type;
    input.name=key;
    input.setAttribute('aria-label',label);
    if(type==='checkbox') input.onchange=()=>update({[key]:input.checked});
    else {
      if(type==='number'){input.min='0';input.step='any';input.placeholder='Any';}
      else input.placeholder='Ticker or company';
      input.oninput=()=>update({[key]:input.value},true);
    }
    const wrapper=node('label',type==='number'?label:undefined);
    wrapper.append(input);
    if(type==='checkbox') wrapper.append(label);
    if(!settledFilters.includes(key)) wrapper.dataset.liveOnly='';
    return wrapper;
  }
  const horizons=box('lb-line lb-horizons');
  horizons.dataset.liveOnly='';
  horizons.setAttribute('role','group');
  horizons.setAttribute('aria-label','Days to expiration');
  for(const [name,min,max] of [['All (1–45d)','',''],['Weekly (1–14d)','1','14'],['Mid (15–30d)','15','30'],['Monthly (31–45d)','31','45']]){
    const choice=button(name,()=>update({minDte:min,maxDte:max,expiry:''}));
    choice.dataset.minDte=min;
    choice.dataset.maxDte=max;
    horizons.append(choice);
  }
  const expiry=select('Expiration date',[],date=>update({expiry:date,minDte:'',maxDte:''}));
  horizons.append(expiry);
  const presets=box('lb-line lb-presets');
  presets.setAttribute('role','group');
  presets.setAttribute('aria-label','Maximum absolute delta');
  for(const [name,maxDelta] of [['Strict Wheel','0.30'],['Expanded Yield','0.45']]){
    const choice=button(name+' (Δ ≤ '+maxDelta+')',()=>update({maxDelta}));
    choice.dataset.maxDelta=maxDelta;
    presets.append(choice);
  }
  const ranges=box('lb-line lb-ranges',horizons,presets);
  ranges.dataset.liveOnly='';
  const pills=box('lb-line');
  for(const [name,min,max] of [['All','',''],['Under $50','','49.99'],['$50–$150','50','150'],['$150+','150','']]){
    const b=button(name,()=>update({minStockPrice:min,maxStockPrice:max}));
    b.dataset.min=min;b.dataset.max=max;pills.append(b);
  }
  const criteria=box('lb-criteria',pills,box('lb-inputs',...Object.entries(limits).map(([key,label])=>field(key,label,'number'))),
    box('lb-line',field('excludeEarningsInDte','Exclude ER Inside DTE','checkbox'),field('excludeEarnings31d','Exclude ER in Next 31d','checkbox')),
    box('lb-line',field('search','Search','search'),button('Reset Filters',()=>update(Object.fromEntries([...Object.keys(inputs),'expiry'].map(k=>[k,'']))))));
  const hiddenCount=node('span','','lb-er-count');
  hiddenCount.setAttribute('aria-live','polite');
  inputs.excludeEarningsInDte.parentElement.append(hiddenCount);
  // The closed drawer still says how many filters are on.
  const labelFilters=()=>{
    const on=[...Object.keys(inputs),'expiry'].filter(k=>params?.has(k) && !(settled && !settledFilters.includes(k))).length;
    filters.textContent='Filters'+(on?' ('+on+')':'')+(filters.getAttribute('aria-expanded')==='true'?' ▴':' ▾');
  };
  const filters=button('Filters ▾',()=>{
    const expanded=filters.getAttribute('aria-expanded')!=='true';
    filters.setAttribute('aria-expanded',String(expanded));
    labelFilters();
  },'phone-only lb-filters');
  inputs.maxDelta.max='0.45';
  inputs.minOi.min='25';
  inputs.minDte.min=inputs.maxDte.min='1';
  inputs.minDte.max=inputs.maxDte.max='45';
  criteria.id=root.id+'-filters';
  filters.setAttribute('aria-controls',criteria.id);
  filters.setAttribute('aria-expanded','false');
  const sort=select('Sort by',[],sortBy);
  const arrow=button('',()=>update({sortDir:direction()}));
  arrow.setAttribute('aria-label','Reverse sort direction');
  const caption=node('strong');
  const shown=box('lb-line segmented lb-shown');
  shown.dataset.settledOnly='';
  for(const [key,title] of [['true','Winners Only'],['false','Show All Tracked']]){
    const b=button(title,()=>update({winnersOnly:key}));
    b.dataset.winners=key;
    shown.append(b);
  }
  const spinner=node('span',undefined,'lb-spinner');
  spinner.setAttribute('aria-hidden','true');
  const toolbar=box('lb-line lb-toolbar',caption,shown,box('lb-line',node('span','Sort by','lb-sort-word'),spinner),sort,arrow);
  const table=node('table'), head=table.createTHead().insertRow(), body=table.createTBody();
  function layout(){
    root.dataset.mode=settled?'settled':'active';
    sort.replaceChildren(...Object.entries(settled?outcomeFields:fields).map(([k,text])=>new Option(text,k)));
    head.replaceChildren();
    for(const group of settled?outcomeColumns:columns){
      const th=node('th');
      for(const k of group){
        const b=button((settled?outcomeFields:fields)[k],()=>sortBy(k));
        b.dataset.sort=k;
        th.append(b);
      }
      head.append(th);
    }
    head.append(node('th','Action'));
    note.textContent=settled?'Finished week, priced at real closing prices. Winners are listed by default once contracts expire; Show All Tracked adds losses and contracts still open. Past results do not predict the next week.':
      'Wheel Score v2 ranks snapshot bids across 1–45 DTE. ROC and annualized yield use the midpoint. Holdings are excluded. ER dates may be estimates. Unknown dates (—) stay visible.';
  }
  layout();
  const status=node('p');
  status.setAttribute('role','status');
  const footer=box('lb-line lb-footer');
  const tableBox=box('lb-table',table);
  tableBox.hidden=true;
  root.append(tabs,box('lb-top',info,filters,criteria),ranges,scorecard,toolbar,status,tableBox,footer);

  function sync(){
    for(const [k,input] of Object.entries(inputs)){
      if(input.type==='checkbox') input.checked=value(k)==='true';
      else if(document.activeElement!==input) input.value=value(k);
    }
    for(const b of horizons.querySelectorAll('button')) b.setAttribute('aria-pressed',
      String(!value('expiry') && b.dataset.minDte===value('minDte') && b.dataset.maxDte===value('maxDte')));
    for(const b of presets.children) b.setAttribute('aria-pressed',String(Number(value('maxDelta'))===Number(b.dataset.maxDelta)));
    expiry.value=value('expiry');
    labelFilters();
    for(const b of pills.children) b.setAttribute('aria-pressed',String(b.dataset.min===value('minStockPrice') && b.dataset.max===value('maxStockPrice')));
    for(const b of strategy.children) b.setAttribute('aria-pressed',String(value('strategy')===b.dataset.strategy));
    for(const b of shown.children) b.setAttribute('aria-pressed',String(value('winnersOnly')===b.dataset.winners));
    sort.value=value('sortBy');
    arrow.textContent=value('sortDir')==='asc'?'↑':'↓';
    for(const b of head.querySelectorAll('button')){
      const active=b.dataset.sort===sort.value;
      b.textContent=(root.dataset.mode==='settled'?outcomeFields:fields)[b.dataset.sort]+(active?' '+arrow.textContent:'');
      b.setAttribute('aria-pressed',String(active));
    }
  }
  function render({snapshot:s,marketContext:m,rows,pagination:p,availableWeeks,expirations=[],earningsHidden=0}){
    archive=availableWeeks;
    expiry.replaceChildren(new Option('All expirations',''),...expirations.map(date=>new Option(shortDate(date),date)));
    if(value('expiry') && !expirations.includes(value('expiry'))) expiry.add(new Option(shortDate(value('expiry')),value('expiry')));
    settled=s?.snapshot_mode==='settled';
    if(root.dataset.mode!==(settled?'settled':'active')) layout();
    sync();
    hiddenCount.textContent=!settled && inputs.excludeEarningsInDte.checked?'(+'+earningsHidden+' hidden)':'';
    weeks.replaceChildren(...archive.map(w=>new Option(w.current?'This Week · '+span(w):w.label,w.week_start)));
    if(s) weeks.value=s.week_start;
    // Newest four as buttons. Older weeks stay in the Week list, and the open one is always shown.
    tabs.replaceChildren(...archive.filter((w,i)=>i<4 || w.week_start===s?.week_start).map(w=>{
      const b=button(weekName(w),()=>openWeek(w.week_start),w.current?'lb-live':'');
      b.setAttribute('aria-label',weekName(w));
      b.replaceChildren(node('span',weekName(w),'wide-label'),node('span',w.current?'This Week':span(w),'phone-only'));
      b.dataset.week=w.week_start;
      b.setAttribute('aria-pressed',String(w.week_start===s?.week_start));
      return b;
    }));
    const stats=settled?s.summary_stats_json:null, share=x=>x==null?'—':(Math.round(x*10)/10)+'%';
    scorecard.replaceChildren(...(stats?[
      ['Weekly Win Rate',share(stats.winRatePct),'Winners ÷ settled contracts, losses included. Contracts still open are left out until they expire.',
        stats.winnersCount+'/'+(stats.settledCount??stats.trackedCount)+' settled'+(stats.carriedOverCount?' · '+stats.carriedOverCount+' carried over':'')],
      ['Winning Contracts',String(stats.winnersCount),'Puts that expired out of the money, and covered calls whose position made money: premium plus the shares\u2019 move, capped at the strike. The archive keeps the top 50 winners and the largest losses.',
        (stats.expiredOtmWins??stats.winnersCount)+' expired OTM · '+(stats.calledAwayWins??0)+' called away'],
      ['Avg Time Decay Captured',share(stats.avgDecayPct),'Average over winning contracts only.','Winners only'],
      ['Top Realized ROC',signed(stats.topRealizedYieldPct),'Best single contract. The average covers every settled contract, losses included.','All settled: '+signed(stats.avgRealizedRocPct)+' avg'],
    ]:[]).map(([label,text,title,sub])=>{const el=box('',label,node('strong',text),node('small',sub));el.title=title;return el;}));
    pulse.replaceChildren();
    for(const [key,name] of [['sp500','S&P 500'],['nasdaq','Nasdaq'],['vix','VIX']]){
      const change=m?.[key+'Pct'];
      pulse.append(box('',name,node('strong',m?.[key]?.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})??'—'),
        node('span',signed(change),tone(change))));
    }
    stamp.replaceChildren();
    if(settled){
      const live=s.settlement_source==='live_tracked';
      const [state,color]=live?settlementBadge(stats??{}):['Dec Backfill · Real Market Close (Est. Mon Entry)',''];
      const tag=node('span',state,('lb-tag '+color).trim());
      tag.title=live?'Entry quotes captured during the week, settled at the real close. Contracts still open at week end use the closing option quote, or a Black–Scholes mark at the real close.':
        'Closing stock prices are real. Monday premiums are Black–Scholes estimates from 20-day realized volatility, because no option quotes were recorded. Weeks from Dec 21 track live quotes end to end.';
      stamp.append(tag,'Index moves are for the week');
    } else if(s){
      const time=new Date(s.refreshed_at).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'});
      stamp.append(node('span',s.data_source,s.status==='sample'?'lb-tag warn':'lb-tag'),
        'Last refreshed '+time+' ET'+(s.status.startsWith('partial')?' · Partial scan':'')+(s.status.includes('mixed')?' · Mixed feeds':''));
    }
    caption.textContent=(s?.universe_count??0)+' symbols · '+p.totalItems+(settled && value('winnersOnly')!=='false'?' winners':' contracts');
    const current=!!s && availableWeeks.some(w=>w.current && w.week_start===s.week_start);
    const prepare=current && s.status!=='sample' ? stage : null;
    // Copies: live ticks change these rows, never the cached snapshot page.
    if(!settled) stamp.append(node('span',current?'DTE today (ET) · Amber Δ above 0.30 signals higher assignment risk':'DTE at snapshot'));
    const shown=rows.map(r=>({...r,historical:!current && !settled}));
    body.replaceChildren(...shown.map(r=>settled?outcomeRow(r,account,scan):row(r,account ?? liveAccount,prepare)));
    tickRows=current && !settled ? new Map(shown.map((r,i)=>[contractKey(r),[body.rows[i],r]])) : new Map();
    syncBar.hidden=!current || settled;
    archiveTag.hidden=current && !settled;
    weeks.hidden=tableBox.hidden=false;
    stopTicks();
    syncTime.textContent='Last sync —'; // these are snapshot prices again
    if(tickRows.size && autoSync) tickTimer=setTimeout(tick,1000);
    else liveBadge.hidden=true;
    const waiting=settled && awaiting() ? stats?.carriedOverCount : 0;
    status.textContent=!waiting?rows.length?'':'No matches. Try resetting your filters.':
      value('winnersOnly')==='true'?'0 contracts have expired yet, so there are no winners. Show All Tracked lists the '+waiting+' carried-over contracts.':
      p.totalItems===waiting?'0 contracts have expired yet — showing all '+waiting+' carried-over contracts until their expiration dates.':
      '0 contracts have expired yet — showing '+p.totalItems+' of '+waiting+' carried-over contracts.';
    if(!s) status.replaceChildren('That week is unavailable. ',button('Open latest week',()=>update({week:''})));
    const {page,pageSize,totalPages,totalItems}=p;
    const controls=box('lb-line');
    function link(label,n){
      const b=button(label,()=>update({page:n}));
      b.disabled=n<1||n>totalPages;
      if(/^\d+$/.test(label)) b.className='wide-label';
      if(n===page) b.setAttribute('aria-current','page');
      controls.append(b);
    }
    link('Previous',page-1);
    controls.lastChild.replaceChildren(node('span','Previous','wide-label'),node('span','Prev','phone-only'));
    controls.append(node('span',page+' / '+Math.max(1,totalPages),'phone-only'));
    let last=0;
    for(let i=1;i<=totalPages;i++){
      if(i!==1 && i!==totalPages && Math.abs(page-i)>2 && !(page<4&&i<=5)) continue;
      if(last && last<i-1) controls.append(node('span','…','wide-label'));
      link(String(i),i);last=i;
    }
    link('Next',page+1);
    const size=select('Per page',[[20,'20'],[50,'50']],pageSize=>update({pageSize}));
    size.value=pageSize;
    footer.replaceChildren(node('span','Showing '+(totalItems?(page-1)*pageSize+1:0)+'–'+Math.min(page*pageSize,totalItems)+' of '+totalItems+(!settled?' ranked contracts':value('winnersOnly')==='false'?' tracked contracts':' winning contracts')),controls,'Per page',size);
    root.dataset.week=s?.week_start??'';
    root.dataset.page=page;
    root.dataset.source=s?.data_source??'';
    root.dataset.strategy=s?.strategy??'';
    displayed=new URLSearchParams(params);
  }
  function stopTicks(){clearTimeout(tickTimer);tickController?.abort();tickController=null;syncNow.removeAttribute('aria-disabled');}
  function showBadge(text,cls,title){
    liveBadge.textContent=text;
    liveBadge.className='lb-tag lb-live-badge '+cls;
    liveBadge.title=title;
    liveBadge.hidden=false;
    if(!liveBadge.isConnected) stamp.append(liveBadge);
  }
  function badge(data){
    const time=new Date(data.chainCapturedAt).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/New_York'});
    showBadge(...data.marketSession!=='open'?['Market Closed · Last Close','',' Live ticks resume at the next open.']:
      !autoSync?paused:
      data.pricingMode==='live'?['● Live '+(data.chainProvider==='Alpaca'?'OPRA':'Broker'),'up','Real-time option quotes.']:
      data.pricingMode==='live_estimated'?['● Live Est. · Delayed Chain','cool','Live stock price via '+data.spotProvider+' + option estimate anchored to '+time+' ET chain. Snaps automatically to real quotes on chain sync or live feed.']:
      ['Delayed','','No live stock price available right now.']);
  }
  // Every 15 s while This Week is on screen, the tab is visible and the market is open. Failures keep the last numbers.
  async function tick(){
    stopTicks();
    if(!visible || document.hidden || !tickRows.size) return;
    const controller=tickController=new AbortController();
    syncNow.setAttribute('aria-disabled','true');
    let next=15_000, moved=false;
    try {
      const query=new URLSearchParams(params);
      if(!query.has('page')) query.set('page','1');
      if(!query.has('pageSize')) query.set('pageSize','20');
      const response=await fetch('/api/leaderboard/live-quotes?'+query,{method:'POST',signal:controller.signal,headers:{Accept:'application/json'}});
      if(controller!==tickController) return;
      if(response.status===404) return; // the week rolled over: nothing to tick
      if(response.status===429){next=60_000;blockedUntil=Date.now()+next;}
      else if(response.ok){
        const data=await response.json();
        if(controller!==tickController) return;
        badge(data);
        for(const [key,update] of Object.entries(data.updatesByContractKey??{})){
          const hit=tickRows.get(key);
          if(hit){applyTick(hit[0],hit[1],update);moved=true;}
        }
        // Only a response that priced a row counts as a sync.
        const at=new Date(data.syncedAt??''), time=Number.isFinite(+at)?at.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',second:'2-digit',timeZone:'America/New_York'})+' ET':'—';
        syncTime.textContent=moved?'Last sync '+time:'No new prices · checked '+time;
        if(data.marketSession!=='open') next=300_000; // closed: a slow check so ticks resume at the open
      }
      if(!response.ok) syncTime.textContent=response.status===429?'Too many requests. Try again in a minute.':'Sync failed. Prices unchanged.';
    } catch(error) {
      if(error?.name==='AbortError' || controller!==tickController) return;
      syncTime.textContent='Sync failed. Prices unchanged.';
    } finally {
      if(controller===tickController) syncNow.removeAttribute('aria-disabled');
    }
    if(controller===tickController && autoSync) tickTimer=setTimeout(tick,next);
  }
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) stopTicks(); else if(tickRows.size && visible && autoSync) void tick(); });
  async function load(debounce=false){
    const query=new URLSearchParams(params);
    // Keep the interactive table paged by 20. The public archive API defaults to 50.
    if(!query.has('page')) query.set('page','1');
    if(!query.has('pageSize')) query.set('pageSize','20');
    query.sort();
    const key=query.toString();
    const request=requests.start(key);
    if(!request) return;
    stopTicks();
    sync();
    body.inert=true;
    root.setAttribute('aria-busy','true');
    status.textContent=body.rows.length?'':'Loading weekly snapshot…';
    try {
      if(debounce) await pause(200,request.signal);
      if(!request.current()) return;
      const hit=cache.get(key);
      if(hit && hit.until>Date.now()) return render(hit.data);
      cache.delete(key);
      const data=await readJson('/api/leaderboard?'+key,request,()=>{
        status.textContent='Too many requests — retrying...';
      });
      if(!request.current()) return;
      render(data); // The page already includes availableWeeks from the same snapshot.
      if(data.snapshot){
        const ttl=data.snapshot.snapshot_mode==='settled' && query.has('week') ? 600_000 : 60_000;
        if(cache.size>=64) cache.delete(cache.keys().next().value);
        cache.set(key,{data,until:Date.now()+ttl});
      }
    } catch(error) {
      if(!request.current()) return;
      const retryParams=params, retryMode=settled;
      if(displayed){
        params=new URLSearchParams(displayed);
        settled=root.dataset.mode==='settled';
        history.replaceState(null,'',hash+(params.size?'?'+params:''));
        sync();
        weeks.value=root.dataset.week;
        // The old rows are still on screen, so keep them ticking.
        if(autoSync && visible && tickRows.size) tickTimer=setTimeout(tick,15_000);
      }
      if(error?.name==='AbortError'){status.textContent='';return;}
      const message=error.status===429?'Too many requests. Please try again shortly. ':'Snapshot unavailable. ';
      status.replaceChildren(message,button('Retry',()=>{
        params=retryParams;
        settled=retryMode;
        history.replaceState(null,'',hash+(params.size?'?'+params:''));
        void load();
      }));
    } finally {
      requests.finish(request);
      if(request.current()){
        root.setAttribute('aria-busy','false');
        body.inert=false;
      }
    }
  }
  function activate(){
    const container=root.closest('#workspace,#paper-workspace');
    if(root.hidden || container?.hidden){
      if(params) root.ownerDocument.querySelector('.lb-detail[open][data-owner="'+(account?'paper':'live')+'"]')?.close();
      visible=false;
      stopTicks();
      requests.cancel();
      root.setAttribute('aria-busy','false');
      if(params && !account && !container?.hidden && location.hash.split('?')[0]===hash) history.replaceState(null,'',location.pathname+location.search);
      return;
    }
    if(visible && location.hash===hash+(params?.size?'?'+params:'')) return;
    visible=true;
    // Coming back from another tab keeps the last sort, filters and page.
    if(location.hash.split('?')[0]===hash) params=new URLSearchParams(location.hash.split('?')[1]);
    else history.replaceState(null,'',hash+(params?.size?'?'+params:''));
    params??=new URLSearchParams();
    void load();
  }
  const observer=new MutationObserver(activate);
  const options={attributes:true,attributeFilter:['hidden']};
  observer.observe(root,options);
  const container=root.closest('#workspace,#paper-workspace');
  if(container) observer.observe(container,options);
}
