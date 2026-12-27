import {ticketHeader} from './components/strategyHeader.js';
import {node, money, metricGrid, dataTable} from './ui.js';
import {tickerForm} from './tickerSuggest.js';
import {loadChain} from './components/chainData.js';
import {calendarDays,marketDay} from './components/optionMath.js';
import {sizeContracts,sizeShares} from './paperSizer.js';
import {allocate,bucketRoom,creditBlock,presets,TBILL} from './profitAllocator.js';
import {readIvRanks} from './components/wheelRadar.js';
import {vertical} from './paperLedger.js';
import {estimatedDelta} from './csp.js';
import {reviewValues} from './contractReview.js';

const el=id=>document.getElementById('paper-'+id);
const time=t=>new Date(t).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET';
function button(text,click){
  const b=node('button',text);
  b.type='button';
  b.onclick=click;
  return b;
}
const pct=n=>Number.isFinite(n)?n.toFixed(2)+'%':'—';
const amount=n=>Number.isFinite(n)?money(n):'—';
const strategies=['PUT','CALL','CALL','PUT','CALL','PUT'];
export function setupPanels({paper,api,active,render,onPositionChange,checkPaper}) {
  const tabs=[...document.querySelectorAll('[data-paper]')], pages=[...document.querySelectorAll('[data-desk]')];
  const symbol=el('symbol'), shares=el('shares'), side=el('side'), order=el('order'), unit=el('unit'), limit=el('limit');
  const strategy=el('strategy'), expiry=el('expiry'), dialog=el('payoff'), outcome=el('outcome');
  let page,options=false,request,quote,chain,sort=0,direction=1,weights=[...presets['Cash Sweep']],stageBudget,stockBudget;
  function clear(){
    request?.abort();
    quote=chain=null;
    el('contracts').replaceChildren();
    expiry.replaceChildren();
    el('quote').textContent='';
    el('impact').replaceChildren();
    el('chart').disabled=el('buy').disabled=true;
  }
  // Phones scroll the desk tabs sideways. The observer covers a bar that was still hidden when the page was chosen.
  function showTab(){
    const bar=document.querySelector('.pd-tabs'),on=bar?.querySelector('[aria-pressed=true]');
    if(on?.offsetWidth) bar.scrollLeft+=on.getBoundingClientRect().left-bar.getBoundingClientRect().left-(bar.clientWidth-on.offsetWidth)/2;
  }
  if(globalThis.ResizeObserver) new ResizeObserver(showTab).observe(document.querySelector('.pd-tabs'));
  function go(key,write=true){
    key=key.split('?')[0];
    if(!tabs.some(t=>t.dataset.paper===key)) key='positions';
    if(page==='trade' && key!=='trade') clear();
    page=key;
    for(const t of tabs) t.setAttribute('aria-pressed',String(t.dataset.paper===key));
    for(const section of pages) section.hidden=section.dataset.desk!==key;
    showTab();
    if(write && location.hash.split('?')[0]!=='#paper/'+key) history.replaceState(null,'','#paper/'+key);
    sessionStorage.setItem('paper-page',key);
    // The page scrolls as a whole now; bring the desk tabs back into view if a switch happens below them.
    const bar=document.querySelector('.pd-tabs');
    if(write&&bar.getBoundingClientRect().top<0)bar.scrollIntoView({block:'start'});
    if(key==='journal') render();
    if(key==='reinvest'){plan();void estimates()}
  }
  for(const t of tabs)t.onclick=()=>go(t.dataset.paper);
  window.addEventListener('hashchange',()=>{if(active() && location.hash.startsWith('#paper/'))go(location.hash.slice(7),false)});
  function mode(value){
    clear();
    stockBudget=null;
    options=value;
    el('stock-dialog').hidden=value;
    el('search').hidden=!value;
    el('stocks').setAttribute('aria-pressed',String(!value));
    el('options').setAttribute('aria-pressed',String(value));
    if(symbol.value) el('lookup').requestSubmit();
  }
  el('stocks').onclick=()=>mode(false);
  el('options').onclick=()=>mode(true);
  function trade(ticker='',index=-1,sell=false,budget){
    go('trade');
    symbol.value=ticker;
    shares.value='100';
    unit.selectedIndex=order.selectedIndex=0;
    side.selectedIndex=Number(sell);
    stageBudget=budget;
    strategy.selectedIndex=Math.max(index,0);
    for(const key of ['min','max','delta'])el(key).value='';
    el('otm').selectedIndex=0;
    mode(index>=0);
    impact();
    symbol.focus();
  }
  function done(ticker,text){
    onPositionChange(ticker);
    render();
    outcome.replaceChildren(node('span',text+' · '+time(Date.now())),button('View position',()=>go('positions')));
    if(paper.snapshot().holdings.some(h=>h.ticker===ticker&&h.available))
      outcome.append(button('Sell Covered Call',()=>trade(ticker,1)));
  }
  for(const ticker of ['SPY','QQQ','NVDA','AAPL','TSLA','COIN','AMD'])
    el('chips').append(button(ticker,()=>{clear();symbol.value=ticker;el('lookup').requestSubmit()}));
  const suggest=button('Suggested');
  function impact(){
    el('limit-label').hidden=!order.selectedIndex;
    const sell=side.selectedIndex===1;
    el('buy').textContent=sell?'Sell shares':'Buy shares';
    suggest.hidden=sell||!quote||stockBudget!=null;
    shares.step=unit.selectedIndex?'.01':'1';
    if(!quote)return;
    const price=quote.price, a=paper.snapshot(), h=a.holdings.find(h=>h.ticker===quote.symbol);
    const count=unit.selectedIndex?Math.floor(Math.round(+shares.value*100)/Math.round(price*100)):+shares.value;
    const fit=sizeShares(quote.symbol,price,a);
    suggest.textContent='Suggested '+fit.count+' sh'+(fit.calls?' · '+fit.calls+' CC lot'+(fit.calls===1?'':'s'):'');
    suggest.disabled=!fit.count;
    const qty=count*(sell?-1:1),cost=qty*price,after=(h?.shares??0)+qty;
    const valid=Number.isSafeInteger(count)&&count>0&&(sell||stockBudget==null||cost<=Math.min(stockBudget,a.sweep)+.000001)&&cost<=a.power+.000001&&after>=(h?.lockedShares??0);
    const crosses=!order.selectedIndex || (+limit.value>0 && limit.checkValidity() && (sell?+limit.value<=price:+limit.value>=price));
    el('impact').replaceChildren(metricGrid([[sell?'Est. proceeds':'Est. cost',amount(Math.abs(cost))],['Cash after trade',amount(a.power-cost)],
      ['Ticker weight',pct(100*after*price/a.net)],['Covered calls unlocked',Math.max(0,Math.floor((after-(h?.lockedShares??0))/100))]]),
      node('p',!valid?'Check cash, whole shares and locks.':!crosses?'Limit does not cross spot. No resting order.':count+' whole shares · simulated fill at spot'));
    el('buy').disabled=!valid||!crosses;
    return qty;
  }
  suggest.title='Keeps the ticker within 20% of net and 10% of net in cash';
  suggest.onclick=()=>{if(!quote)return;shares.value=sizeShares(quote.symbol,quote.price,paper.snapshot()).count;unit.selectedIndex=0;impact()};
  for(const field of [side,order,unit,limit,shares])field.oninput=field.onchange=impact;
  for(const [label,n] of [['25 sh',25],['100 sh · 1 CC lot',100],['10%',.1],['20%',.2],['Max',1]])
    el('sizes').append(button(label,()=>{
      if(!quote){el('quote').textContent='Get a stock quote first.';return}
      const a=paper.snapshot(),h=a.holdings.find(h=>h.ticker===quote.symbol);
      const max=side.selectedIndex?(h?h.shares-h.lockedShares:0):a.power/quote.price;
      shares.value=n>1?n:Math.floor(max*n);
      unit.selectedIndex=0;
      impact();
    }));
  el('sizes').append(suggest);
  el('buy').onclick=()=>{
    const qty=impact();
    if(!active()||!quote||quote.symbol!==symbol.value||el('buy').disabled||Date.now()>quote.until||
       !paper.stock(quote.symbol,qty,quote.price,stockBudget)){
      el('quote').textContent='Refresh the quote and check cash or free shares.';return;
    }
    done(symbol.value,(qty>0?'Bought ':'Sold ')+Math.abs(qty)+' '+symbol.value+' at '+money(quote.price));
    impact();
  };
  async function optionChain(symbol,signal,expiration){
    const reported=el('source').value==='reported';
    const c=await loadChain({api,mode:reported?'live':'paper',symbol,signal,expiration});
    if(reported && c.dataSource==='live'){
      const rank=(await readIvRanks([symbol],signal,api)).get(symbol);
      return {...c,ivRank:Number.isFinite(rank)?rank:null};
    }
    return c;
  }
  async function lookup(ticker,date,auto=false,closing){
    if(!auto){clear();stockBudget=null}
    request?.abort();
    request=new AbortController();
    const {signal}=request;
    symbol.value=ticker;
    if(!auto)el('quote').textContent='Loading '+ticker+'…';
    try{
      if(options){
        const c=await optionChain(ticker,signal,date);
        if(signal.aborted)return;
        chain=c;
        for(const {date} of c.expirations){
          const d=calendarDays(date,Date.now());
          if(d>=0&&d<=365)expiry.add(new Option(date+' · '+d+' DTE',date));
        }
        expiry.value=c.expiration;
        el('quote').textContent=ticker+' · '+money(c.spot)+' · '+c.provider+' · '+c.dataSource+' · '+time(c.asOf);
        renderChain(closing);
        return;
      }
      const tape=await api('market/tape?symbols='+encodeURIComponent(ticker),'GET',signal);
      if(signal.aborted)return;
      const row=tape.quotes.find(q=>q.symbol===ticker);
      if(!(row?.price>0&&Number.isFinite(row.price)&&Number.isFinite(Date.parse(row.asOf))))throw Error();
      const stamp=Date.parse(row.asOf),live=(row.dataSource??tape.dataSource)==='live';
      if(live&&(stamp>Date.now()+5000||stamp<Date.now()-120000))throw Error();
      quote={...row,price:Math.round(row.price*100)/100,until:Math.min(Date.now()+60000,live?stamp+120000:Infinity)};
      el('quote').textContent=[ticker,money(quote.price),amount(row.price-row.previousClose),pct(row.pctChange),'Low '+amount(row.dayLow),'High '+amount(row.dayHigh),'Prev '+amount(row.previousClose),row.dataSource??tape.dataSource,time(row.asOf)].join(' · ');
      el('chart').disabled=false;
      if(stageBudget!=null){stockBudget=stageBudget;shares.value=Math.floor(stageBudget/quote.price);stageBudget=null}
      impact();
    }catch(e){
      if(signal.aborted)return;
      stageBudget=null;clear();
      el('quote').textContent='Quote unavailable for '+ticker+'. '+(options?'Check the Market Scanner source or switch to Practice Model.':'Try another symbol.');
    }
  }
  symbol.addEventListener('input',clear);
  tickerForm(el('lookup'),symbol,ticker=>lookup(ticker),{note:text=>el('quote').textContent=text});
  let refreshing=false;
  // A slow quote finishes before the next refresh starts; otherwise each tick would cancel the one before it.
  setInterval(()=>{if(!refreshing&&active()&&page==='trade'&&!options&&quote&&el('auto').checked&&!document.hidden&&document.getElementById('main-content').dataset.stack==='paper'){refreshing=true;void lookup(quote.symbol,null,true).finally(()=>{refreshing=false;});}},5000);
  expiry.onchange=()=>lookup(symbol.value,expiry.value);
  for(const field of [strategy,el('delta'),el('min'),el('max'),el('otm')])field.onchange=()=>renderChain();
  function draftFor(c,r,other,qty){
    const legs=[r,other].filter(Boolean).map((leg,i)=>({...leg,qty,side:i?'sell':'buy',source:c.dataSource}));
    return {symbol:c.symbol,snapshot:c,legs,ivRank:c.ivRank};
  }
  function allocation(){
    return weights.every(v=>Number.isInteger(v)&&v>=0)&&weights.reduce((a,b)=>a+b,0)===100?weights:'Cash Sweep';
  }
  function renderChain(closing){
    if(!chain)return;
    const c=chain, idx=strategy.selectedIndex,kind=strategies[idx],short=idx<2,verticalOrder=idx>=4;
    const pool=[...(kind==='CALL'?c.calls:c.puts)].sort((a,b)=>a.strike-b.strike);
    const a=paper.snapshot(),dte=calendarDays(c.expiration,Date.now());
    const records=[];
    for(const [i,r] of pool.entries()){
      const itm=kind==='CALL'?r.strike<c.spot:r.strike>c.spot;
      if(r.strike<+el('min').value || (el('max').value && r.strike>+el('max').value)||
        (el('delta').value&&Math.abs(r.delta)>+el('delta').value)||
        (el('otm').selectedIndex && itm!==(el('otm').selectedIndex===1)))continue;
      const other=verticalOrder?(closing?pool.find(q=>q.strike===closing.high):pool[i+1]):null;
      const row={...r,ticker:c.symbol,source:c.dataSource,provider:c.provider,spot:c.spot,asOf:c.asOf,retrievedAt:c.retrievedAt,
        freshUntil:Math.min(...[r.quoteAt,c.asOf,c.retrievedAt].map(Date.parse))+120000};
      const draft=qty=>draftFor(c,r,other,qty);
      const spread=verticalOrder&&other?vertical(draft(1)):null;
      if(verticalOrder&&!spread)continue;
      const cost=short?(idx===0?r.strike*100:c.spot*100):spread?spread.loss/100:r.ask*100;
      const rec=short?sizeContracts(row,a).count:spread?Math.floor(bucketRoom(a,allocation(),c.ivRank,idx===4?2:3).room/spread.loss):cost>0?Math.floor(Math.min(a.net*.2,a.power)/cost):0;
      const allowed=short?Boolean(checkPaper(row,a)):rec>0;
      const monthly=dte>0&&short?r.bid*100/cost*3000:null;
      const values=[r.strike,r.bid,r.ask,(r.ask+r.bid)/2,r.delta,r.iv,monthly,cost,rec];
      const open=()=>ticket({c,r,other,row,short,spread,kind,cost,rec,draft,closing});
      if(closing&&r.strike===closing.low){open();return}
      const b=button(money(r.strike)+(other?' / '+money(other.strike):''),open);
      b.dataset.eligible=String(allowed);
      b.dataset.strike=r.strike;
      b.dataset.bid=r.bid;
      b.dataset.cost=cost;
      records.push({values,open,allowed,cells:[b,amount(r.bid),amount(r.ask),amount(values[3]),r.delta==null?'—':r.delta.toFixed(3)+(estimatedDelta(r)?' est.':''),pct(r.iv*100),pct(monthly),amount(cost),rec,c.dataSource]});
    }
    if(closing){outcome.textContent='Matching contracts unavailable. Refresh the chain.';return}
    const headers=['Strike','Bid','Ask','Mid','Delta','IV','30d yield','Risk / cost','Rec. qty','Source'];
    const table=dataTable(strategy.value,headers,records.sort((a,b)=>direction*(a.values[sort]-b.values[sort])).map(r=>r.cells));
    table.querySelectorAll('thead th').forEach((th,i)=>{
      if(i<9)th.replaceChildren(button(headers[i]+(i===sort?direction===1?' ↑':' ↓':''),()=>{
        direction=i===sort?-direction:1;sort=i;renderChain();
      }));
    });
    table.querySelectorAll('tbody tr').forEach((tr,i)=>tr.onclick=e=>{if(!e.target.closest('button'))records[i]?.open()});
    const none=node('p','No matches. Adjust expiration, strategy or filters. ');
    const reset=button('Reset filters',()=>{
      // Back to the page's own defaults for the delta, strike and OTM filters.
      for(const f of [el('delta'),el('min'),el('max'),el('otm')])f.value=f.tagName==='SELECT'?([...f.options].find(o=>o.defaultSelected)??f.options[0])?.value??'':f.defaultValue;
      renderChain();
    });
    none.append(reset);
    el('contracts').replaceChildren(records.length?table:none);
    if(stageBudget!=null){
      const best=records.filter(v=>v.allowed).sort((x,y)=>Math.abs(x.values[0]-c.spot)-Math.abs(y.values[0]-c.spot))[0];
      stageBudget=null;
      if(best)best.open();else el('quote').append(' · No affordable eligible spread for this expiry.');
    }
  }
  function ticket({c,r,other,row,short,spread,kind,cost,rec,draft,closing}){
    const count=node('input'), preview=node('div'), status=node('p');
    count.type='number';count.min='1';count.value=closing?.contracts??Math.max(1,rec);count.disabled=!!closing;
    count.setAttribute('aria-label','Contracts');
    const submit=button(closing?'Close position':'Execute Paper Trade',()=>{
      const contracts=Number(count.value);
      if(!active()||!count.checkValidity()||!Number.isSafeInteger(contracts)||chain!==c)return;
      const account=paper.snapshot();
      let ok=false;
      if(short){
        const t=checkPaper({...row,contracts},account);
        if(t)ok=paper.record({...t,id:'P-'+(account.journal.length+1),opened:marketDay(Date.now()),confirmedAt:new Date().toISOString(),mark:r.ask,markAt:r.quoteAt,review:true,profit:true});
      }else{
        const key=spread?.key??[c.symbol,kind,c.expiration,r.strike].join(' / ');
        const existing=account.spreads.find(p=>!p.closed&&p.key===key);
        if((existing??null)===(closing??null))ok=paper.spread(draft(contracts),allocation());
      }
      if(!ok){status.textContent='Trade blocked. Check quote age, locks, cash, open contracts and realized profit budget.';return}
      dialog.close();
      done(c.symbol,(closing?'Closed ':'Filled ')+contracts+' × '+c.symbol+' '+strategy.value+' '+money(r.strike));
      go('positions');
    });
    const head=node('div'), footer=node('footer',undefined,'ticket-footer');
    footer.append(submit,button('Cancel',()=>dialog.close()));
    const multi = spread ? (closing?'CLOSE SPREAD':'OPEN SPREAD') : closing?'SELL TO CLOSE':'BUY TO OPEN';
    function update(){
      const q=+count.value,a=paper.snapshot(),call=kind==='CALL',premium=short?r.bid:spread?spread.cost/100:r.ask;
      if(short && Number.isSafeInteger(q) && q>0) {
        const ticket=ticketHeader({...row,kind,contracts:q,dte:calendarDays(c.expiration,Date.now())},a,()=>dialog.close());
        head.replaceChildren(ticket.header,ticket.obligation);
      } else {
        const close=button('×',()=>dialog.close());
        close.className='review-close';
        close.setAttribute('aria-label','Close ticket');
        head.replaceChildren(close,node('h2',short?'Enter contract quantity':multi+' · '+strategy.value+' · Paper'),
          node('p',c.symbol+' · '+c.expiration+' · '+money(r.strike)+(other?' / '+money(other.strike):'')));
      }
      const basis=(short&&call&&Number.isSafeInteger(q)&&q>0?reviewValues({...row,contracts:q},a).basis:null)??a.holdings.find(h=>h.ticker===c.symbol)?.basis??c.spot;
      const be=short&&call?basis-premium:r.strike+(call?1:-1)*premium;
      const profit=spread?(other.strike-r.strike)*100-cost:short?100*(premium+(call?r.strike-basis:0)):call?Infinity:100*(r.strike-premium);
      const loss=short?100*be:cost;
      const change=closing?((closing.reserve/q+(spread?spread.mark:r.bid*10000))/100):short?(call?0:-cost)+r.bid*100:-cost;
      preview.replaceChildren(metricGrid(closing?[['Closing P&L',amount(change*q-closing.reserve/100-closing.cost/100)],['Buying power after',amount(a.power+change*q)]]:[['Breakeven',money(spread&&!call?other.strike+premium:be)],['Max profit',profit===Infinity?'Unlimited':amount(profit*q)],['Max loss',amount(loss*q)],['Buying power after',amount(a.power+change*q)]]));
      submit.disabled=!Number.isSafeInteger(q)||q<1||!!(short&&!checkPaper({...row,contracts:q},a));
      status.textContent=submit.disabled?'Check Wheel gates · 1–45 DTE, monthly yield (puts 5–10%, calls up to 10%), |Δ| ≤ 0.30, liquidity, cash and free shares.':spread?'Realized profits only. Both legs execute together.':'Simulated fill · no broker order';
    }
    count.oninput=update;
    dialog.replaceChildren(head,node('small',c.dataSource+' · Paper simulation'),node('span','Contracts '),count,preview,status,footer);
    update();dialog.showModal();
  }
  function closePosition(p){
    trade('',p.long?(p.kind==='CALL'?2:3):(p.kind==='CALL'?4:5));
    el('source').value=p.source==='simulated'?'paper':'reported';
    void lookup(p.ticker,p.expiration,false,p);
  }
  const names=['T-Bills / Cash ('+TBILL.rate+'%)','Core Index ETF (SPY)','Bull Call Debit Spread','Guarded Bull Put Spread'];
  for(const [name,list] of Object.entries(presets))el('presets').append(button(name,()=>{
    weights=[...list];inputs.forEach((v,i)=>v.value=weights[i]);plan();
  }));
  const inputs=names.map((name,i)=>{
    const label=node('label',name),field=node('input');
    field.type='number';field.min=0;field.max=100;field.value=weights[i];
    field.oninput=()=>{weights=inputs.map(input=>input.valueAsNumber);plan()};
    label.append(field);el('weights').append(label);el('bar').append(node('span'));
    return field;
  });
  let sampleChain;
  function plan(){
    const sample=el('sample').checked,a=paper.snapshot();
    const sum=weights.reduce((x,y)=>x+y,0),valid=sum===100&&weights.every(n=>Number.isInteger(n)&&n>=0);
    el('total').textContent=(Number.isFinite(sum)?sum:0)+'% · '+(valid?(sample?'Sample only · cannot fund orders':'Eligible '+money(a.sweep)):'Set whole percentages totaling 100%');
    [...el('bar').children].forEach((v,i)=>v.style.width=(valid?weights[i]:0)+'%');
    el('buckets').replaceChildren();
    if(!valid)return;
    const pool=sample?{...a,sweep:2500,power:2500,distributed:0,spreads:[]}:a, ivr=sampleChain?.ivRank;
    const budgets=allocate(pool,weights,ivr), blocked=creditBlock(pool,ivr);
    names.forEach((name,i)=>{
      const box=node('section',undefined,'data-card');
      box.append(node('h3',name+' · '+money(budgets[i])));
      if(i===0)box.append(node('p','Cash reserve · '+TBILL.source+' · shown only, never added to P&L'));
      if(i===3)box.append(node('p','IVR ≥ 50 · ≤ 2% max loss · '+(blocked?'Blocked · '+blocked+' · kept in cash':'Eligible')+(a.trades.some(t=>t.kind==='PUT')||a.holdings.length?' · Crisis Magnet · overlapping downside':''),'impact-warning'));
      if(i>0){
        let cost=sampleChain?.spot;
        if(i>=2&&sampleChain){
          const rows=i===2?sampleChain.calls:sampleChain.puts;
          const quotes=rows.slice(1).map((r,j)=>vertical(draftFor(sampleChain,rows[j],r,1))).filter(Boolean);
          quotes.sort((a,b)=>Math.abs(a.low-a.spot)-Math.abs(b.low-b.spot));
          cost=(quotes.find(q=>q.loss<=budgets[i]*100)??quotes.sort((a,b)=>a.loss-b.loss)[0])?.loss/100;
        }
        const {room,reason}=bucketRoom(pool,weights,ivr,i), each=Math.round(cost*100), qty=each>0?Math.floor(room/each):0;
        if(room<Math.round(budgets[i]*100))box.append(node('p',money(room/100)+' free after open spreads'));
        if(i<3||!blocked)box.append(node('p',cost>0?(qty?qty+(i===1?' share':' contract')+(qty===1?'':'s')+' · SPY estimate':'Need '+money((each-room)/100)+' more '+reason+' for one '+(i===1?'share':'contract')):'SPY estimate unavailable'));
        const b=button('Stage Trade →',()=>trade('SPY',i===1?-1:i+2,false,room/100));
        b.disabled=sample||!qty;box.append(b);
      }
      el('buckets').append(box);
    });
  }
  el('sample').onchange=plan;
  async function estimates(){
    try{sampleChain=await optionChain('SPY',new AbortController().signal)}
    catch{sampleChain=null}
    if(page==='reinvest')plan();
  }

  return {trade,go,closePosition,get value(){return weights},reset(){
    stageBudget=sampleChain=null;clear();dialog.close();symbol.value='';outcome.replaceChildren();el('sample').checked=false;
    inputs.forEach((v,i)=>v.value=weights[i]=presets['Cash Sweep'][i]);
    mode(false);
    if(active())go(location.hash.split('/')[1]||sessionStorage.getItem('paper-page')||'positions',false);
  }};
}
