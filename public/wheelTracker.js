import {accountLabel,currency,quantity} from './formatters.js';

const stages={
  put_open:'Short put open', shares_held:'Assigned shares', call_open:'Covered call open',
  put_expired:'Put expired', put_closed:'Put bought back', called_away:'Shares called away',
};
const percent=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:1});

export function setupWheelTracker(api,portfolioTable) {
  const refresh=document.getElementById('refresh-wheel');
  const status=document.getElementById('wheel-status');
  const results=document.getElementById('wheel-results');
  let request;

  function makeTable(title,cycles,active) {
    const headers=['Ticker','Account','Stage'];
    if(active) headers.push('Shares','Raw cost / share','Adjusted break-even / share');
    headers.push('Net premium','Annualized yield','Contracts rolled','Tracking');
    const rows=cycles.map(cycle=>{
      const label=stages[cycle.status];
      const stage=cycle.positionsMatch===false?label+' · Check positions':label;
      const basis=active?[quantity(cycle.shares),
        cycle.rawCostBasis===null?'—':currency(cycle.rawCostBasis,cycle.currency),
        cycle.adjustedCostBasis===null?'—':currency(cycle.adjustedCostBasis,cycle.currency)]:[];
      return [cycle.ticker,accountLabel({...cycle.account,id:cycle.accountId}),stage,...basis,
        currency(cycle.netPremium,cycle.currency),percent.format(cycle.annualizedYield),quantity(cycle.rolledContracts),''];
    });
    const table=portfolioTable(title,headers,rows);
    table.querySelectorAll('tbody tr').forEach((row,index)=>{
      const {ticker,accountId,account,id,tracked}=cycles[index];
      const button=document.createElement('button');
      button.type='button';
      button.textContent=tracked?'Exclude':'Track again';
      button.setAttribute('aria-label',`${button.textContent} ${ticker} cycle in ${accountLabel({...account,id:accountId})}`);
      button.addEventListener('click',()=>run('PATCH',{accountId,cycleId:id,tracked:!tracked}));
      row.lastElementChild.append(button);
    });
    const scroller=document.createElement('div');
    scroller.className='wheel-table-scroll';
    scroller.tabIndex=0;
    scroller.setAttribute('role','region');
    scroller.setAttribute('aria-label',title);
    const element=table.querySelector('table');
    element.replaceWith(scroller);
    scroller.append(element);
    return table;
  }

  function render({connected,cycles,premiumTotals},method) {
    results.replaceChildren();
    const active=cycles.filter(c=>c.tracked&&!c.closedAt);
    const closed=cycles.filter(c=>c.tracked&&c.closedAt);
    const excluded=cycles.filter(c=>!c.tracked);
    status.textContent=active.length?`${active.length} active wheel${active.length===1?'':'s'}`
      :cycles.length?'No active wheels.'
      :!connected?'Sync a brokerage account to get started.'
      :method==='POST'?'No Wheel cycles found in available transactions.':'Refresh to import brokerage transactions.';
    if(premiumTotals.length) {
      const total=document.createElement('p');
      total.className='wheel-premium';
      total.textContent='Total net premium harvested '+premiumTotals
        .map(p=>`${currency(p.netPremium,p.currency)} ${p.currency}`).join(' · ');
      results.append(total);
    }
    if(active.length) results.append(makeTable('Active wheels',active,true));
    for(const [title,entries] of [['Closed cycles',closed],['Excluded cycles',excluded]]) {
      if(!entries.length) continue;
      const details=document.createElement('details');
      const summary=document.createElement('summary');
      summary.textContent=`${title} (${entries.length})`;
      details.append(summary,makeTable(title,entries,false));
      // The summary provides the visible heading for this table.
      details.querySelector('h3').remove();
      results.append(details);
    }
  }

  async function run(method='GET',body) {
    if(request) return;
    const controller=new AbortController();
    request=controller;
    refresh.disabled=true;
    results.querySelectorAll('button').forEach(button=>{button.disabled=true;});
    status.textContent=method==='POST'?'Importing brokerage transactions…':'Loading Wheel ledger…';
    try {
      const {data}=await api('wheel',method,controller.signal,body);
      if(request===controller) render(data,method);
    } catch(error) {
      if(request===controller) status.textContent=error.message;
    } finally {
      if(request===controller) {
        request=null;
        refresh.disabled=false;
        results.querySelectorAll('button').forEach(button=>{button.disabled=false;});
      }
    }
  }

  refresh.addEventListener('click',()=>run('POST'));
  return {load:()=>run(),reset:()=>{
    request?.abort();
    request=null;
    refresh.disabled=false;
    status.textContent='';
    results.replaceChildren();
  }};
}
