import {accountLabel} from './formatters.js';
import {badge, busy, emptyState, feedback, metricGrid, money, node, number, skeleton} from './ui.js';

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

  function makeTable(title, cycles, active, level = 'h2') {
    const headers = ['Ticker', 'Account', 'Stage'];
    if (active) headers.push('Shares', 'Raw cost / share', 'Adjusted break-even / share');
    headers.push('Net premium', 'Annualized yield', 'Contracts rolled', 'Tracking');
    const rows = cycles.map(cycle => {
      const account = accountLabel({...cycle.account, id: cycle.accountId});
      const stage = node('div', undefined, 'cell-badges');
      stage.append(badge(stages[cycle.status] ?? 'Unknown stage'));
      if (cycle.positionsMatch === false) stage.append(badge('Check positions', 'warning'));
      const basis = active ? [number(cycle.shares), money(cycle.rawCostBasis, cycle.currency),
        money(cycle.adjustedCostBasis, cycle.currency)] : [];
      const button = node('button', cycle.tracked ? 'Exclude' : 'Track again');
      button.type = 'button';
      button.setAttribute('aria-label', button.textContent + ' ' + cycle.ticker + ' cycle in ' + account);
      button.addEventListener('click', () => run('PATCH', {accountId: cycle.accountId, cycleId: cycle.id, tracked: !cycle.tracked}, button));
      return [cycle.ticker, account, stage, ...basis, money(cycle.netPremium, cycle.currency),
        cycle.annualizedYield == null ? '—' : percent.format(cycle.annualizedYield), number(cycle.rolledContracts), button];
    });
    return portfolioTable(title, headers, rows, {level, numeric: active ? [3, 4, 5, 6, 7, 8] : [3, 4, 5]});
  }

  function render({connected, cycles, premiumTotals}, method) {
    const active = cycles.filter(c => c.tracked && !c.closedAt);
    const closed = cycles.filter(c => c.tracked && c.closedAt);
    const excluded = cycles.filter(c => !c.tracked);
    results.replaceChildren(metricGrid([['Active cycles', number(active.length)], ['Closed cycles', number(closed.length)],
      ...premiumTotals.map(p => ['Net premium · ' + p.currency, money(p.netPremium, p.currency)])]));
    if (active.length) results.append(makeTable('Active wheels', active, true));
    else results.append(emptyState('No active cycles', !connected ? 'Sync a brokerage account to get started.' :
      method === 'POST' ? 'No active Wheel cycles were found in available transactions.' : 'Import brokerage transactions to update the ledger.'));
    for (const [title, entries] of [['Closed cycles', closed], ['Excluded cycles', excluded]]) {
      if (!entries.length) continue;
      const details = node('details');
      const table = makeTable(title, entries, false, 'h3');
      table.querySelector('h3').classList.add('sr-only');
      details.append(node('summary', title + ' (' + entries.length + ')'), table);
      results.append(details);
    }
  }

  async function run(method = 'GET', body, trigger) {
    if (request) return;
    const controller = new AbortController();
    request = controller;
    refresh.disabled = true;
    results.querySelectorAll('button').forEach(button => { button.disabled = true; });
    busy(results, true);
    if (!results.childElementCount) results.append(skeleton());
    feedback(status, method === 'POST' ? 'Importing brokerage transactions…' :
      method === 'PATCH' ? 'Updating cycle tracking…' : 'Loading the Wheel ledger…', 'loading');
    try {
      const {data} = await api('wheel', method, controller.signal, body);
      if (request !== controller) return;
      render(data, method);
      feedback(status, method === 'POST' ? 'Wheel ledger updated.' : method === 'PATCH' ? 'Cycle tracking updated.' : '', 'success');
    } catch (error) {
      if (request !== controller) return;
      results.querySelector('.skeleton')?.remove();
      feedback(status, error.message, 'error');
    } finally {
      if (request === controller) {
        request = null;
        refresh.disabled = false;
        busy(results, false);
        results.querySelectorAll('button').forEach(button => { button.disabled = false; });
        if (trigger && document.activeElement === document.body) (trigger.isConnected ? trigger : refresh).focus();
      }
    }
  }
  refresh.addEventListener('click',()=>run('POST', undefined, refresh));
  return {load:()=>run(),reset:()=>{
    request?.abort();
    request=null;
    refresh.disabled=false;
    feedback(status);
    busy(results, false);
    results.replaceChildren();
  }};
}
