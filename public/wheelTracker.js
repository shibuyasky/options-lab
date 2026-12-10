import {accountLabel} from './formatters.js';
import {badge, busy, dateLabel, emptyState, feedback, metricGrid, money, node, number, skeleton} from './ui.js';
import {trendLine} from './portfolioOverview.js';

const stages={
  put_open:'Short put open', shares_held:'Assigned shares', call_open:'Covered call open',
  put_expired:'Put expired', put_closed:'Put bought back', called_away:'Shares called away',
};
const percent=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:1});
const pipeline = ['CSP open', 'Assigned shares', 'CC open', 'Called away / rolled'];
const stageIndex = {put_open: 0, shares_held: 1, call_open: 2, called_away: 3, put_expired: 0, put_closed: 0};

export function setupWheelTracker(api) {
  const refresh=document.getElementById('refresh-wheel');
  const status=document.getElementById('wheel-status');
  const results=document.getElementById('wheel-results');
  let request;

  function cycleCard(cycle) {
    const account = accountLabel({...cycle.account, id: cycle.accountId});
    const stage = stageIndex[cycle.status];
    const item = node('article', undefined, 'surface wheel-card');
    const header = node('header', undefined, 'proposal-topline');
    const title = node('div');
    title.append(node('h3', cycle.ticker), node('p', account + ' · Started ' + dateLabel(cycle.startedAt)));
    const badges = node('div', undefined, 'cell-badges');
    badges.append(badge(stages[cycle.status] ?? 'Unknown stage', cycle.closedAt ? '' : 'positive'));
    if (cycle.positionsMatch === false) badges.append(badge('Check positions', 'warning'));
    header.append(title, badges);
    const steps = node('ol', undefined, 'wheel-pipeline');
    pipeline.forEach((label, index) => {
      const step = node('li');
      step.append(node('span', String(index + 1)), node('strong', label));
      if (index === stage) step.setAttribute('aria-current', 'step');
      else if (index < stage || (index === 3 && cycle.rolledContracts > 0)) step.dataset.complete = 'true';
      steps.append(step);
    });
    item.append(header, steps);
    if (cycle.rawCostBasis != null && cycle.adjustedCostBasis != null) {
      const raw = cycle.rawCostBasis;
      const adjusted = cycle.adjustedCostBasis;
      const basis = node('section', undefined, 'wheel-basis');
      const units = cycle.currency;
      const change = raw - adjusted;
      const track = node('div', undefined, 'basis-track');
      track.setAttribute('aria-hidden', 'true');
      const fill = node('span');
      const domain = Math.max(raw, adjusted, .01);
      fill.style.width = Math.round(100 * Math.max(0, adjusted) / domain) + '%';
      const rawMark = node('i');
      rawMark.style.left = Math.round(100 * Math.max(0, raw) / domain) + '%';
      track.dataset.tone = change >= 0 ? 'positive' : 'negative';
      track.append(fill, rawMark);
      basis.append(node('h4', 'Cost basis per share'), track, metricGrid([
        ['Raw basis', money(raw, units)], ['Adjusted break-even', money(adjusted, units)],
        [change >= 0 ? 'Basis reduction' : 'Basis increase', money(Math.abs(change), units), change >= 0 ? 'positive' : 'negative'],
      ]));
      item.append(basis);
    }
    const stats = metricGrid([
      ['Net premium', money(cycle.netPremium, cycle.currency)], ['Shares', number(cycle.shares)],
      ['Annualized yield', cycle.annualizedYield == null ? '—' : percent.format(cycle.annualizedYield)],
      ['Contracts rolled', number(cycle.rolledContracts)],
    ]);
    const trackCycle = node('button', cycle.tracked ? 'Exclude cycle' : 'Track again');
    trackCycle.type = 'button';
    trackCycle.setAttribute('aria-label', trackCycle.textContent + ' for ' + cycle.ticker + ' in ' + account);
    trackCycle.addEventListener('click', () =>
      run('PATCH', {accountId: cycle.accountId, cycleId: cycle.id, tracked: !cycle.tracked}, trackCycle));
    item.append(stats, trackCycle);
    return item;
  }

  function render({connected, cycles, premiumTotals, premiumHistory = []}, method) {
    const active = cycles.filter(c => c.tracked && !c.closedAt);
    const closed = cycles.filter(c => c.tracked && c.closedAt);
    const excluded = cycles.filter(c => !c.tracked);
    results.replaceChildren(metricGrid([['Active cycles', number(active.length)], ['Closed cycles', number(closed.length)],
      ...premiumTotals.map(p => ['Net premium · ' + p.currency, money(p.netPremium, p.currency)])]));
    if (premiumHistory.length) {
      const chart = node('section', undefined, 'surface premium-history');
      chart.append(node('h2', 'Cumulative premium harvested'));
      for (const {currency, points} of premiumHistory) {
        const first = points[0], last = points.at(-1);
        const total = node('p', money(last.netPremium, currency) + ' · ' + currency, 'risk-reading');
        const from = Date.parse(first.date) - 86_400_000;
        const series = [{time: from, value: 0}, ...points.map(row => ({time: Date.parse(row.date), value: row.netPremium}))];
        const dates = node('div', undefined, 'delta-scale');
        dates.append(node('span', dateLabel(first.date)), node('span', dateLabel(last.date)));
        chart.append(total, trendLine(series, 'Cumulative ' + currency + ' net premium through ' + dateLabel(last.date) +
          ' is ' + money(last.netPremium, currency), {width: 600, height: 132, timeScale: true, stepped: true}), dates);
      }
      results.append(chart);
    }
    if (active.length) {
      const section = node('section', undefined, 'result-stack');
      section.append(node('h2', 'Active Wheel cycles'), ...active.map(cycleCard));
      results.append(section);
    }
    else results.append(emptyState('No active cycles', !connected ? 'Sync a brokerage account to get started.' :
      method === 'POST' ? 'No active Wheel cycles were found in available transactions.' : 'Import brokerage transactions to update the ledger.'));
    for (const [title, entries] of [['Closed cycles', closed], ['Excluded cycles', excluded]]) {
      if (!entries.length) continue;
      const details = node('details');
      details.className = 'manual-drawer';
      details.append(node('summary', title + ' (' + entries.length + ')'), ...entries.map(cycleCard));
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
