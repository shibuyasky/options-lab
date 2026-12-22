import {latestRequest} from './lib/safeFetch.js';
import {accountLabel} from './formatters.js';
import {badge, busy, dateLabel, emptyState, feedback, metricGrid, money, node, number, skeleton} from './ui.js';
import {trendLine} from './portfolioOverview.js';
import {breakevenLadder} from './components/wheelLadder.js';
import {lifecyclePill} from './components/cockpit.js';

const stages={
  put_open:'Short put open', shares_held:'Assigned shares', call_open:'Covered call open',
  put_expired:'Put expired', put_closed:'Put bought back', called_away:'Shares called away',
};
const percent=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:1});
const stageIndex = {put_open: 0, shares_held: 1, call_open: 2, called_away: 3, put_expired: 3, put_closed: 3};

export function ledgerKpis(data, now = Date.now()) {
  const tracked = data?.cycles?.filter(c => c.tracked && c.currency === 'USD');
  if (!data?.connected || !tracked || (data.cycles.length && !tracked.length) || tracked.some(c=>!c.closedAt && c.positionsMatch !== true)) {
    return {active:null, realized:null};
  }
  const closed = tracked.filter(c => c.closedAt &&
    Date.parse(c.closedAt) > now - 30 * 86400000 && Date.parse(c.closedAt) <= now);
  return {active:tracked.filter(c=>!c.closedAt).length,
    realized:closed.every(c=>Number.isFinite(c.netPremium))
      ? closed.reduce((total,c)=>total+c.netPremium,0) : null};
}

export function setupWheelTracker(api, onLedger = ()=>{}, {onStats} = {}) {
  const refresh=document.getElementById('refresh-wheel');
  const status=document.getElementById('wheel-status');
  const results=document.getElementById('wheel-results');
  const ledgerRequests = latestRequest(), quoteRequests = latestRequest();
  let pendingMethod, quotes = new Map(), requested = new Set();
  const priced = cycle => cycle.tracked && !cycle.closedAt && cycle.currency === 'USD' && /^[A-Z][A-Z0-9.-]{0,14}$/.test(cycle.ticker);

  function ladderSection(cycle) {
    // Market quotes are USD; a cycle in another currency never gets one.
    const quote = cycle.currency === 'USD' ? quotes.get(cycle.ticker) : null;
    const ladder = breakevenLadder(cycle, quote);
    if (!ladder) return null;
    const units = cycle.currency;
    const section = node('section', undefined, 'wheel-ladder');
    section.dataset.ticker = cycle.ticker;
    section.append(node('h4', 'Breakeven ladder'));
    const prices = ladder.steps.filter(step => !step.delta && step.value !== null).map(step => step.value);
    const low = Math.min(...prices), span = Math.max(...prices) - low || 1;
    const list = node('ol', undefined, 'wheel-ladder-steps');
    for (const step of ladder.steps) {
      const item = node('li');
      item.dataset.step = step.key;
      const value = step.value === null
        ? (cycle.currency !== 'USD' ? 'No ' + cycle.currency + ' quote' : quote === undefined && requested.has(cycle.ticker) ? 'Loading…'
          : quote?.dataSource === 'simulated' ? 'Simulated · not shown' : 'Unavailable')
        : step.delta ? (step.value >= 0 ? '−' : '+') + money(Math.abs(step.value), units) : money(step.value, units);
      item.append(node('span', step.label), node('strong', value));
      if (!step.delta && step.value !== null) {
        const bar = node('i');
        bar.setAttribute('aria-hidden', 'true');
        bar.style.width = Math.max(4, Math.round(100 * (step.value - low) / span)) + '%';
        item.append(bar);
      }
      list.append(item);
    }
    section.append(list);
    if (ladder.spot !== null && quote) section.append(node('p', quote.provider + ' · ' + quote.dataSource +
      (quote.asOf ? ' · ' + new Date(quote.asOf).toLocaleString('en-US', {timeZone: 'America/New_York'}) + ' ET' : ' · quote time unavailable'), 'wheel-ladder-source'));
    if (ladder.position) section.append(node('p', ladder.position.text, 'wheel-ladder-note wheel-ladder-' + ladder.position.tone));
    else section.append(node('p', 'Sell calls at or above ' + money(ladder.protect, units) + ' to protect your share cost.', 'wheel-ladder-note'));
    return section;
  }

  async function loadQuotes(cycles) {
    const tickers = [...new Set(cycles.filter(c => priced(c) && c.rawCostBasis != null).map(c => c.ticker))];
    const controller = quoteRequests.start();
    requested = new Set(tickers);
    if (!tickers.length) return;
    const next = new Map();
    for (let i = 0; i < tickers.length; i += 10) {
      const batch = tickers.slice(i, i + 10);
      try {
        const {quotes: rows = []} = await api('market/overview?includeClosed=true&symbols=' + encodeURIComponent(batch.join(',')), 'GET', controller.signal);
        if (!controller.current()) return;
        for (const ticker of batch) next.set(ticker, rows.find(row => row?.symbol === ticker) ?? null);
      } catch (error) {
        if (controller.ignore(error)) return;
        for (const ticker of batch) next.set(ticker, null);
      }
    }
    if (!controller.current()) return;
    quotes = next;
    for (const cell of results.querySelectorAll('[data-pnl]')) {
      const cycle = cycles.find(c => c.accountId + '|' + c.id === cell.dataset.pnl);
      if (cycle) paintPnl(cycle, cell.parentElement);
    }
    for (const old of results.querySelectorAll('.wheel-ladder')) {
      const cycle = cycles.find(c => c.accountId + '|' + c.id === old.dataset.cycle);
      const fresh = cycle && ladderSection(cycle);
      if (fresh) { fresh.dataset.cycle = old.dataset.cycle; old.replaceWith(fresh); }
    }
  }

  /** Shares only: the ledger holds no option marks, so a cycle with an open contract stays unknown instead of half right. */
  function paintPnl(cycle, box) {
    const quote = cycle.currency === 'USD' ? quotes.get(cycle.ticker) : null, cell = box.lastElementChild;
    const known = !cycle.openOptions?.length && cycle.shares > 0 && Number.isFinite(cycle.rawCostBasis) && quote?.price > 0 && quote.dataSource !== 'simulated';
    cell.dataset.pnl = cycle.accountId + '|' + cycle.id;
    cell.title = known ? 'Shares only, at the ' + quote.dataSource + ' price' : 'Unknown until a share cost and a market price are available; open contracts show theirs under Stats.';
    cell.querySelector('strong, dd').textContent = known ? money(cycle.shares * (quote.price - cycle.rawCostBasis)) : '—';
  }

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
    item.append(header, lifecyclePill(stage ?? 0));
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
      const ladder = ladderSection(cycle);
      if (ladder && cycle.tracked && !cycle.closedAt) { ladder.dataset.cycle = cycle.accountId + '|' + cycle.id; item.append(ladder); }
    }
    const stats = metricGrid([
      ['Net premium', money(cycle.netPremium, cycle.currency)], ['Shares', number(cycle.shares)],
      ['Annualized yield', cycle.annualizedYield == null ? '—' : percent.format(cycle.annualizedYield)],
      ['Contracts rolled', number(cycle.rolledContracts)], ...(cycle.closedAt ? [] : [['Unrealized P&L', '—']]),
    ]);
    if (!cycle.closedAt) paintPnl(cycle, stats);
    const trackCycle = node('button', cycle.tracked ? 'Exclude cycle' : 'Track again');
    trackCycle.type = 'button';
    trackCycle.setAttribute('aria-label', trackCycle.textContent + ' for ' + cycle.ticker + ' in ' + account);
    trackCycle.addEventListener('click', () =>
      run('PATCH', {accountId: cycle.accountId, cycleId: cycle.id, tracked: !cycle.tracked}, trackCycle));
    const legs = node('div', undefined, 'wheel-open-legs');
    if (onStats && cycle.tracked && !cycle.closedAt && cycle.currency === 'USD') for (const leg of cycle.openOptions ?? []) {
      if (leg.multiplier !== 100) continue;
      const line = node('div'), name = [leg.kind === 'CALL' ? 'Call' : 'Put', money(leg.strike), dateLabel(leg.expiration)].join(' · ');
      const button = node('button', 'Stats');
      button.type = 'button';
      button.setAttribute('aria-label', 'Stats for ' + cycle.ticker + ' ' + name);
      button.onclick = () => onStats({ticker: cycle.ticker, accountId: cycle.accountId, account, kind: leg.kind, strike: leg.strike, expiration: leg.expiration, contracts: leg.contracts});
      line.append(node('span', name + ' · ' + leg.contracts + (leg.contracts === 1 ? ' contract' : ' contracts')), button);
      line.classList.add('inspectable');
      line.onclick = event => { if (!event.target.closest('button')) button.click(); };
      legs.append(line);
    }
    item.append(stats, ...(legs.childElementCount ? [legs] : []), trackCycle);
    return item;
  }

  function render({connected, cycles, premiumTotals, premiumHistory = []}, method) {
    const active = cycles.filter(c => c.tracked && !c.closedAt);
    const closed = cycles.filter(c => c.tracked && c.closedAt);
    const excluded = cycles.filter(c => !c.tracked);
    // A sync redraws the ledger; keep the lists the user opened.
    const opened = new Set([...results.querySelectorAll('details[open]')].map(details => details.dataset.section));
    results.replaceChildren(metricGrid([['All tracked currencies · closed cycles', number(closed.length)],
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
      details.dataset.section = title;
      details.open = opened.has(title);
      details.append(node('summary', title + ' (' + entries.length + ')'), ...entries.map(cycleCard));
      results.append(details);
    }
  }

  async function run(method = 'GET', body, trigger) {
    if (pendingMethod && (pendingMethod !== 'GET' || method !== 'GET')) return;
    pendingMethod = method;
    const controller = ledgerRequests.start();
    refresh.disabled = true;
    results.querySelectorAll('button').forEach(button => { button.disabled = true; });
    busy(results, true);
    if (!results.childElementCount) results.append(skeleton());
    feedback(status, method === 'POST' ? 'Importing brokerage transactions…' :
      method === 'PATCH' ? 'Updating cycle tracking…' : 'Loading the Wheel ledger…', 'loading');
    try {
      const {data} = await api('wheel', method, controller.signal, body);
      if (!controller.current()) return;
      quotes = new Map();
      requested = new Set(data.cycles.filter(c => priced(c) && c.rawCostBasis != null).map(c => c.ticker));
      render(data, method);
      onLedger(ledgerKpis(data));
      void loadQuotes(data.cycles);
      feedback(status, method === 'POST' ? 'Wheel ledger updated.' : method === 'PATCH' ? 'Cycle tracking updated.' : '', 'success');
    } catch (error) {
      if (controller.ignore(error)) return;
      onLedger(ledgerKpis(null));
      results.querySelector('.skeleton')?.remove();
      feedback(status, error.message, 'error');
    } finally {
      if (controller.current()) {
        pendingMethod = null;
        refresh.disabled = false;
        busy(results, false);
        results.querySelectorAll('button').forEach(button => { button.disabled = false; });
        if (trigger && document.activeElement === document.body) (trigger.isConnected ? trigger : refresh).focus();
      }
    }
  }
  refresh.addEventListener('click',()=>run('POST', undefined, refresh));
  return {load:()=>run(),reset:()=>{
    onLedger(ledgerKpis(null));
    ledgerRequests.cancel();
    quoteRequests.cancel();
    quotes = new Map();
    pendingMethod=null;
    refresh.disabled=false;
    feedback(status);
    busy(results, false);
    results.replaceChildren();
  }};
}
