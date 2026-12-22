import {accountLabel} from './formatters.js';
import {badge, cashCell, dataTable, dateLabel, emptyState, metricGrid, money, node, number, skeleton, timeLabel} from './ui.js';
import {calendarDays, expiryDays} from './components/optionMath.js';
import {liveNetLiquidity, startPortfolioMarks} from './portfolioMarks.js';
import {SHOCKS, stressShortPuts} from './components/stressTest.js';
import {expiryCalendar, stressView} from './components/cockpit.js';

const svgNs = 'http://www.w3.org/2000/svg';
const finite = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const signed = value => value == null ? '—' : (value > 0 ? '+' : '') + number(Math.round(value * 100) / 100);
const pct = value => value == null ? '—' : value.toFixed(1) + '%';

export function trendLine(data, label, {width = 240, height = 54, timeScale = false, stepped = false} = {}) {
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'portfolio-trend');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  const values = data.map(point => point.value);
  if (!values.length) return svg;
  const min = Math.min(...values), max = Math.max(...values), start = data[0].time, end = data.at(-1).time;
  const points = data.map((point, index) => {
    const x = data.length === 1 ? width - 5 : 5 + (width - 10) * (timeScale && end > start ?
      (point.time - start) / (end - start) : index / (data.length - 1));
    const y = max === min ? height / 2 : 5 + (height - 10) * (max - point.value) / (max - min);
    return [x, y];
  });
  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute('class', 'trend-stroke');
  path.setAttribute('d', points.map(([x, y], index) => index === 0 ? 'M' + x + ' ' + y :
    stepped ? 'H' + x + 'V' + y : 'L' + x + ' ' + y).join(' '));
  const dot = document.createElementNS(svgNs, 'circle');
  dot.setAttribute('cx', points.at(-1)[0]);
  dot.setAttribute('cy', points.at(-1)[1]);
  dot.setAttribute('r', '3.1');
  svg.append(path, dot);
  return svg;
}

function overviewKpis(usd, snapshots, brokerAsOf = null) {
  const grid = node('div', undefined, 'overview-kpis');
  for (const [key, label, value, display] of [
    ['netLiquidity', 'Synced net liquidity', usd?.netLiquidity, money],
    ['optionsBuyingPower', 'Buying power', usd?.optionsBuyingPower, money],
    ['cashReservePct', 'Cash reserve', usd?.cashReservePct, pct],
    ['dailyThetaDecay', 'Daily theta', usd?.dailyThetaDecay, money],
  ]) {
    const tile = node('article', undefined, 'overview-kpi');
    const data = snapshots.filter(point => Number.isFinite(point[key])).map(point => ({value: point[key], time: point.time}));
    const trend = value == null ? 'Snapshot unavailable' : data.length < 2 ? 'Latest sync' : data.length + ' snapshots this session';
    if (key === 'netLiquidity' && value != null) {
      const asOf = brokerAsOf ? 'Broker as of ' + timeLabel(brokerAsOf) : 'Broker time unknown';
      tile.append(node('h3', label), node('strong', display(value)), node('small', asOf));
      tile.dataset.source = 'broker';
    } else tile.append(node('h3', label), node('strong', display(value)), node('small', trend));
    if (value != null && data.length > 1) {
      tile.append(trendLine(data, label + ' · ' + data.map(point => display(point.value)).join(', ')));
    }
    grid.append(tile);
  }
  return grid;
}

function riskPanels(telemetry, usd) {
  const grid = node('div', undefined, 'overview-risk');
  const delta = node('section', undefined, 'surface delta-panel');
  const greeks = node('section', undefined, 'surface greeks-panel');
  const net = telemetry?.betaWeightedSpyDelta ?? null;
  const exposure = net != null && telemetry.spyPrice && usd?.netLiquidity > 0 ? 100 * net * telemetry.spyPrice / usd.netLiquidity : null;
  delta.append(node('h2', 'Beta-weighted SPY delta'),
    node('p', net == null ? 'Awaiting market data' : signed(net) + ' SPY shares', 'risk-reading'));
  if (exposure != null) {
    const bar = node('div', undefined, 'delta-gauge');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', 'Beta-weighted exposure ' + pct(exposure) + ' of USD net liquidity');
    const needle = node('span');
    needle.style.left = Math.max(0, Math.min(100, 50 + exposure / 4)) + '%';
    bar.append(needle);
    const scale = node('div', undefined, 'delta-scale');
    scale.append(...['−200%', '0%', '+200%'].map(value => node('span', value)));
    delta.append(bar, scale, node('p', pct(exposure) + ' of USD net liquidity', 'builder-note'));
  }
  if (telemetry?.missingBetaTickers?.length) delta.append(node('p',
    'Partial estimate · missing coverage for ' + telemetry.missingBetaTickers.join(', '), 'builder-note'));
  greeks.append(node('h2', 'Net Greeks · USD'), metricGrid([
    ['Delta', signed(usd?.greeks?.delta)], ['Gamma', signed(usd?.greeks?.gamma)],
    ['Theta / day', money(usd?.greeks?.theta)], ['Vega / IV point', money(usd?.greeks?.vega)],
  ]));
  if (usd?.unestimatedOptionPositions) greeks.append(node('p',
    usd.unestimatedOptionPositions + ' option positions excluded from Greek estimates.', 'builder-note'));
  grid.append(delta, greeks);
  return grid;
}

function holdingsTable(accounts, onAction, previous, movedOnly, view) {
  const panel = node('section', undefined, 'surface holdings-panel');
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Filter tickers or accounts';
  search.setAttribute('aria-label', 'Filter holdings');
  const types = node('select');
  types.setAttribute('aria-label', 'Holding type');
  for (const [value, label] of [['all', 'All holdings'], ['equity', 'Equity positions'], ['option', 'Option positions']]) {
    const option = node('option', label);
    option.value = value;
    types.append(option);
  }
  const sort = node('select');
  sort.setAttribute('aria-label', 'Sort holdings');
  for (const [value, label] of [['ticker', 'Sort by ticker'], ['dte', 'Nearest expiration'], ['pnl', 'Highest unrealized P&L']]) {
    const option = node('option', label);
    option.value = value;
    sort.append(option);
  }
  search.value = view.search;
  types.value = view.type;
  sort.value = view.sort;
  const controls = node('div', undefined, 'holdings-filters');
  const inspect = node('button', 'Inspect any trade');
  inspect.type = 'button';
  inspect.title = 'See stats for a short option your broker has not synced yet';
  inspect.onclick = () => onAction('Inspect');
  controls.append(search, types, sort, inspect);
  const table = node('div');
  panel.append(node('h2', 'Position & Option Holdings'), controls, table);
  const now = Date.now();
  const positions = accounts.flatMap(({account, account_id, positions}) => positions.map(position => {
    const {kind, quantity, averageCost, currency, marketValue, strike, expiration, multiplier, putCall} = position;
    const ticker = String(position.ticker ?? '').trim().toUpperCase();
    const isOption = kind === 'option';
    const units = finite(quantity), basis = finite(averageCost), value = finite(marketValue);
    const size = isOption ? finite(multiplier) : 1;
    const book = basis != null && units != null && size > 0 ? Math.abs(basis) * units * size : null;
    const pnl = value != null && book != null ? value - book : null;
    const dte = isOption && expiration ? expiryDays(expiration, now) : NaN;
    return {ticker, account: accountLabel(account), accountId: account_id, kind, isOption, units, value, basis,
      size, strike: finite(strike), optionKind: String(putCall ?? '').toUpperCase(), expiry: expiration, dte, pnl, book, currency};
  }));
  for (const p of positions) {
    const key = JSON.stringify([p.accountId, p.ticker, p.kind, p.optionKind, p.strike, p.expiry, p.currency]);
    const prior = previous.get(key);
    p.change = Number.isFinite(prior) && Number.isFinite(p.value) ? p.value - prior : null;
    p.key = key;
  }
  previous.clear();
  for (const p of positions) previous.set(p.key, p.value);
  function render() {
    Object.assign(view, {search: search.value, type: types.value, sort: sort.value});
    const filter = search.value.trim().toUpperCase();
    const matches = positions.filter(item => (item.ticker.includes(filter) || item.account.toUpperCase().includes(filter)) &&
      (types.value === 'all' || (types.value === 'option') === item.isOption));
    // Compare amounts only within each currency.
    matches.sort((a, b) => (sort.value === 'pnl' ? String(a.currency).localeCompare(String(b.currency)) ||
      (b.pnl ?? -Infinity) - (a.pnl ?? -Infinity) :
      sort.value === 'dte' ? (Number.isFinite(a.dte) ? a.dte : Infinity) - (Number.isFinite(b.dte) ? b.dte : Infinity) :
      0) || a.ticker.localeCompare(b.ticker));
    const rows = matches.map(p => {
      const identity = node('div', undefined, 'holding-name');
      identity.append(node('strong', p.ticker || 'Unknown'), node('small', p.account));
      const contract = p.isOption ? [p.optionKind === 'CALL' ? 'Call' : p.optionKind === 'PUT' ? 'Put' : 'Option',
        money(p.strike, p.currency), dateLabel(p.expiry)].join(' · ') : p.kind.replaceAll('_', ' ');
      const dte = Number.isFinite(p.dte) ? badge(p.dte <= 0 ? 'Expired' : Math.ceil(p.dte) + ' DTE',
        p.dte <= 7 ? 'warning' : '') : '—';
      const profit = node('div', undefined, 'holding-pnl');
      profit.append(node('span', money(p.pnl, p.currency)));
      if (p.pnl != null && Math.abs(p.book) > 0) {
        profit.dataset.tone = p.pnl >= 0 ? 'positive' : 'negative';
        const bar = node('span', undefined, 'holding-pnl-bar');
        const fill = node('span');
        fill.style.width = Math.min(100, 100 * Math.abs(p.pnl / p.book)) + '%';
        bar.append(fill);
        bar.setAttribute('aria-hidden', 'true');
        profit.title = pct(100 * p.pnl / Math.abs(p.book)) + ' of entry value';
        profit.append(bar);
      }
      const actions = node('div', undefined, 'holding-actions');
      const valid = p.currency === 'USD' && p.size === 100 && Number.isInteger(p.units) && p.units !== 0 && p.dte > 0 && p.strike > 0 &&
        ['CALL', 'PUT'].includes(p.optionKind) && /^[A-Z][A-Z0-9.\-]{0,14}$/.test(p.ticker);
      const reserved = positions.filter(other => other.accountId === p.accountId && other.ticker === p.ticker &&
        other.optionKind === 'CALL' && other.units < 0).reduce((total, call) => total - call.units * (call.size || Infinity), 0);
      const canCover = p.kind === 'equity' && p.currency === 'USD' && p.units - reserved >= 100;
      const choices = valid ? [...(p.units < 0 ? ['Stats', 'Manage'] : []), 'Roll', 'Close', 'Hedge'] : canCover ? ['Sell CC', 'Hedge'] : ['Hedge'];
      for (const action of choices) {
        const button = node('button', action);
        button.type = 'button';
        button.setAttribute('aria-label', action + ' ' + p.ticker);
        button.onclick = () => onAction(action, p);
        actions.append(button);
      }
      const value = node('span', money(p.value, p.currency));
      if (Math.abs(p.change) >= .005) {
        const tick = node('small', (p.change > 0 ? '▲ ' : '▼ ') + money(Math.abs(p.change), p.currency),
          'pos-delta-tag ' + (p.change > 0 ? 'pos-delta-up' : 'pos-delta-down'));
        tick.title = 'Change in market value since last broker sync';
        value.append(tick);
      }
      return [identity, contract, number(p.units), money(p.basis, p.currency), value, profit, dte, actions];
    });
    table.replaceChildren(rows.length ? dataTable('Synced holdings',
      ['Ticker', 'Position', 'Quantity', 'Avg. cost', 'Market value', 'Unrealized P&L', 'Expiry', 'Actions'], rows,
      {level: 'h3', numeric: [2, 3, 4, 5]}) : emptyState('No matching holdings', 'Change the filters to see other positions.', 'h3',
      ['Reset filters', () => { search.value = ''; types.value = 'all'; render(); }]));
    table.querySelectorAll('tbody tr').forEach((row, index) => {
      const stats = row.querySelector('button[aria-label^="Stats "]');
      if (stats) {
        row.classList.add('inspectable');
        row.onclick = e => { if (!e.target.closest('button,a,input,select,summary')) stats.click(); };
      }
      const change = matches[index].change;
      row.dataset.tracked = '1';
      if (Math.abs(change) >= .005) {
        row.dataset.moved = '1';
        row.classList.add(change > 0 ? 'pos-tick-up' : 'pos-tick-down');
      } else if (movedOnly()) row.classList.add('pos-unmoved-hidden');
    });
  }
  search.addEventListener('input', render);
  types.addEventListener('change', render);
  sort.addEventListener('change', render);
  render();
  return panel;
}

/** Market-shock estimate: how many short puts go in the money, cash to take assignment, and the net liquidity hit. */
function stressPanel(accounts, view) {
  const now = Date.now();
  const positions = accounts.flatMap(({account_id, positions}) => positions.map(p => ({
    accountId: account_id, ticker: String(p.ticker ?? '').trim().toUpperCase(), isOption: p.kind === 'option', optionKind: String(p.putCall ?? '').toUpperCase(),
    units: finite(p.quantity), size: p.kind === 'option' ? finite(p.multiplier) : 1, strike: finite(p.strike), expiration: p.expiration,
    dte: p.kind === 'option' && p.expiration ? expiryDays(p.expiration, now) : NaN, value: finite(p.marketValue), currency: p.currency})));
  const shortPuts = positions.filter(p => p.isOption && p.optionKind === 'PUT' && p.units < 0 && p.currency === 'USD');
  const cash = new Map(accounts.map(item => [item.account_id, (item.balances ?? []).filter(b => b.currency === 'USD').map(b => finite(b.cash))
    .reduce((total, value, index) => value == null || (index && total == null) ? null : (total ?? 0) + value, null)]));
  const names = new Map(accounts.map(item => [item.account_id, accountLabel(item.account)]));
  const panel = node('section', undefined, 'surface stress-panel');
  const controller = new AbortController();
  let prices = null;
  panel.setAttribute('aria-label', 'Market shock stress test');
  const overview = node('div', undefined, 'stress-pair');
  panel.append(node('h2', 'Stress test · market shock'), overview);
  const book = positions.filter(p => p.currency === 'USD' && finite(p.units) && p.units !== 0 && (!p.isOption || p.dte >= 0));
  const balances = [...cash.values()], total = balances.length && balances.every(value => value !== null) ? balances.reduce((sum, value) => sum + value, 0) : null;
  function drawOverview() {
    const spot = p => {
      const quote = prices?.get(p.ticker), stock = book.find(q => !q.isOption && q.ticker === p.ticker);
      return quote?.dataSource !== 'simulated' && quote?.price > 0 ? quote.price : stock && finite(stock.value) ? stock.value / stock.units : null;
    };
    const standard = book.filter(p => !p.isOption || p.size === 100), rows = standard.map(p => p.isOption
      ? {type: 'option', ticker: p.ticker, kind: p.optionKind, strike: p.strike, expiration: p.expiration, dte: calendarDays(p.expiration, now), contracts: -p.units, mark: finite(p.value) ? Math.abs(p.value / (p.units * 100)) : null, spot: spot(p)}
      : {type: 'stock', ticker: p.ticker, shares: p.units, spot: spot(p)});
    overview.replaceChildren(prices ? stressView({cash: total, positions: rows, notes: [accounts.length > 1 ? 'All USD accounts are added together here. One account can still be short while the total is not; the check below is per account.' : '',
      standard.length < book.length ? (book.length - standard.length) + ' non-standard contracts are left out.' : ''].filter(Boolean)}) : skeleton(), expiryCalendar(rows));
  }
  if (!shortPuts.length) {
    panel.append(node('p', 'No open USD short puts. The shock check covers cash-secured puts that could be assigned.', 'builder-note'));
    if (!book.some(p => p.isOption)) { prices = new Map(); drawOverview(); return {panel, stop() {}}; }
  }
  const switcher = node('div', undefined, 'stress-switch');
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', 'Market shock size');
  const output = node('div');
  const announce = node('p', '', 'sr-only');
  announce.setAttribute('aria-live', 'polite');
  if (shortPuts.length) panel.append(node('h3', 'Puts by account'), switcher, announce, output);
  let shock = view.shock;
  for (const value of SHOCKS) {
    const button = node('button', '−' + Math.round(value * 100) + '%');
    button.type = 'button';
    button.dataset.shock = String(value);
    button.onclick = () => { view.shock = shock = value; draw(); };
    switcher.append(button);
  }
  function draw() {
    drawOverview();
    if (!shortPuts.length) return;
    for (const button of switcher.querySelectorAll('button')) {
      const on = Number(button.dataset.shock) === shock;
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('button-primary', on);
    }
    if (!prices) { output.replaceChildren(node('p', 'Fetching prices for ' + new Set(shortPuts.map(p => p.ticker)).size + ' put underlyings…', 'builder-note')); return; }
    const result = stressShortPuts(positions, prices, shock, cash);
    const short = result.shortfalls.filter(row => row.short > 0);
    const total = result.puts.length + result.skipped.length + result.unpricedPuts;
    output.replaceChildren(metricGrid([
      ['Short puts in the money', number(result.itmCount) + ' of ' + number(total)],
      ['Cash to take assignment', money(result.cashRequired), short.length ? 'negative' : ''],
      ['Projected net liquidity impact', money(result.netImpact), result.netImpact < 0 ? 'negative' : ''],
    ]));
    announce.textContent = 'At a ' + Math.round(shock * 100) + '% drop, ' + result.itmCount + ' of ' + total + ' short puts are in the money; assignment needs ' + money(result.cashRequired) + '.';
    for (const row of short) output.append(node('p', (names.get(row.accountId) ?? 'An account') + ' would need ' + money(row.short) +
      ' more than its synced USD cash (' + (row.cash < 0 ? 'margin debit ' + money(-row.cash) : money(row.cash)) + ') to take assignment.', 'builder-note stress-warning'));
    for (const row of result.shortfalls.filter(row => row.short === null)) output.append(node('p', (names.get(row.accountId) ?? 'An account') +
      ' has no synced USD cash figure, so its ' + money(row.required) + ' assignment need cannot be checked.', 'builder-note'));
    const hit = result.puts.filter(put => put.itm);
    if (hit.length) output.append(dataTable('Puts in the money after a ' + Math.round(shock * 100) + '% drop',
      ['Ticker', 'Strike', 'Contracts', 'Price used', 'After shock', 'Cash if assigned'],
      hit.map(put => [put.ticker + (put.alreadyItm ? ' · already ITM' : ''), money(put.strike), number(put.contracts),
        money(put.price) + ' · ' + (put.source ?? 'source unknown') + (put.asOf ? ' ' + timeLabel(put.asOf) : ''), money(put.shocked), money(put.cash)]),
      {level: 'h3', numeric: [1, 2, 4, 5]}));
    if (result.skipped.length) output.append(node('p', 'Not modelled: ' + result.skipped.map(row => row.ticker + ' (' + row.reason + ')').join(', ') + '.', 'builder-note'));
    if (result.unpriced.length) output.append(node('p', 'Not priced, left out: ' + result.unpriced.join(', ') + '. Only real quotes are used.', 'builder-note'));
    output.append(node('p', 'Estimate: all USD stocks fall ' + Math.round(shock * 100) + '%; short puts are valued at intrinsic value. Time value, long options and short-call gains are ignored, so the loss is overstated.', 'builder-note'));
  }
  (async () => {
    const tickers = [...new Set(book.filter(p => p.isOption).map(p => p.ticker))].filter(t => /^[A-Z][A-Z0-9.\-]{0,14}$/.test(t));
    const next = new Map();
    for (let i = 0; i < tickers.length; i += 10) {
      try {
        const response = await fetch('/api/market/overview?' + new URLSearchParams({includeClosed: 'true', symbols: tickers.slice(i, i + 10).join(',')}),
          {cache: 'no-store', signal: controller.signal});
        const data = await response.json();
        if (response.ok && Array.isArray(data.quotes)) for (const quote of data.quotes) if (quote?.symbol) next.set(quote.symbol, quote);
      } catch { if (controller.signal.aborted) return; }
    }
    prices = next;
    draw();
  })();
  draw();
  return {panel, stop: () => controller.abort()};
}

export function setupPortfolioOverview(root, onAction, onLiveNet, movedOnly = () => false) {
  const riskRoot = document.getElementById('overview-risk');
  const previous = new Map();
  const history = [];
  let risk;
  let stopMarks, stopStress;
  // A broker sync redraws everything below, so the user's choices live here.
  const fresh = () => ({search: '', type: 'all', sort: 'ticker', shock: SHOCKS[1], accountsOpen: false});
  let view = fresh();
  let current = {accounts: [], synced: null, usd: null, rows: null};
  function paint() {
    const live = liveNetLiquidity(current.usd?.netLiquidity ?? NaN, current.accounts, current.rows);
    onLiveNet?.(live);
  }
  return {
    render(accounts, empty, synced, optionQuotes) {
      stopMarks?.();
      stopStress?.();
      stopStress = null;
      risk = node('div', undefined, 'overview-live-risk');
      current = {accounts, synced, usd: {netLiquidity:synced?.net, optionsBuyingPower:synced?.buyingPower}, rows: null};
      riskRoot.replaceChildren();
      if (!accounts.length) {
        previous.clear();
        root.replaceChildren(empty);
        return;
      }
      risk.append(overviewKpis(current.usd, history, synced?.balancesAsOf), riskPanels(null, null));
      const accountsDetails = node('details', undefined, 'overview-accounts');
      accountsDetails.open = view.accountsOpen;
      accountsDetails.ontoggle = () => { view.accountsOpen = accountsDetails.open; };
      accountsDetails.append(node('summary', 'Connected accounts & balances'), dataTable('Synced account balances',
        ['Account', 'Currency', 'Net equity', 'Cash', 'Buying power', 'Broker as of', 'Last sync'],
        accounts.flatMap(item => item.balances.length ? item.balances.map(balance =>
          [accountLabel(item.account), balance.currency, money(balance.netValue, balance.currency), cashCell(balance.cash, balance.currency),
            money(balance.optionsBuyingPower ?? balance.buyingPower, balance.currency),
            timeLabel(item.account?.dataFreshness?.balancesAsOf), timeLabel(item.synced_at)]) :
          [[accountLabel(item.account), '—', '—', '—', '—', '—', timeLabel(item.synced_at)]]),
        {level: 'h3', numeric: [2, 3, 4]}));
      const marks = node('section', undefined, 'surface');
      riskRoot.append(risk);
      const stress = stressPanel(accounts, view);
      const focused = root.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
      stopStress = stress.stop;
      root.replaceChildren(holdingsTable(accounts, onAction, previous, movedOnly, view), stress.panel, marks, accountsDetails);
      if (focused) [...root.querySelectorAll('[aria-label]')].find(element => element.getAttribute('aria-label') === focused)?.focus();
      stopMarks = startPortfolioMarks(marks, accounts, rows => { current.rows = rows; paint(); }, optionQuotes);
    },
    telemetry(telemetry, snapshotTime) {
      const usd = {...telemetry?.currencies.find(row => row.currency === 'USD'), ...current.usd};
      if (usd && Number.isFinite(snapshotTime)) {
        if (history.at(-1)?.time === snapshotTime) history.pop();
        history.push({...usd, time: snapshotTime});
        if (history.length > 30) history.shift();
      }
      current.usd = usd;
      risk?.replaceChildren(overviewKpis(usd, history, current.synced?.balancesAsOf), riskPanels(telemetry, usd));
      paint();
    },
    reset() {
      view = fresh();
      riskRoot.replaceChildren();
      previous.clear();
      stopMarks?.(); stopStress?.(); stopStress = null; history.length = 0; risk = null; current = {accounts: [], synced: null, usd: null, rows: null};
      onLiveNet?.(null);
    },
  };
}
