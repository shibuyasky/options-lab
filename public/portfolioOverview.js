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
  const grid = node('div', undefined, 'overview-kpis m-kpi-grid-2');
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

const sumKnown = values => values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) : null;
const moved = p => Math.abs(p.change) >= .005;

export function groupHoldings(positions) {
  const groups = new Map(), small = [];
  const options = positions.filter(p => p.isOption);
  for (const p of positions) {
    const dust = !p.isOption && p.currency === 'USD' && p.value != null && Math.abs(p.value) < 25 &&
      !options.some(o => o.owner === p.owner && o.ticker === p.ticker);
    if (p.crypto || dust) { small.push(p); continue; }
    const key = JSON.stringify([p.ticker, p.currency]);
    const group = groups.get(key) ?? {key, ticker:p.ticker, currency:p.currency, shares:[], options:[]};
    (p.isOption ? group.options : group.shares).push(p);
    groups.set(key, group);
  }
  const main = [];
  for (const g of groups.values()) {
    const legs = [...g.shares, ...g.options];
    const units = sumKnown(g.shares.map(p => p.units));
    const value = sumKnown(legs.map(p => p.value));
    let lots = 0, free = 0, covered = 0, unknown = false;
    const accounts = [...new Set(legs.map(p => p.owner))];
    const stocks = [];
    for (const owner of accounts) {
      const shares = g.shares.filter(p => p.owner === owner);
      const calls = options.filter(p => p.ticker === g.ticker && p.owner === owner && p.optionKind !== 'PUT' && !(p.units > 0));
      const locked = sumKnown(calls.map(p => p.units < 0 && p.size > 0 ? -p.units * p.size : null));
      const qty = sumKnown(shares.map(p => p.units));
      const count = Math.floor(Math.max(0, qty) / 100);
      const available = locked == null ? 0 : Math.floor(Math.max(0, qty - locked) / 100);
      if (count && locked == null) unknown = true;
      lots += count;
      free += available;
      covered += Math.min(count, Math.floor((locked ?? 0) / 100));
      if (shares.length) {
        const book = sumKnown(shares.map(p => p.book));
        stocks.push({...shares[0], units:qty, basis:qty && book != null ? book / qty : null,
          value:sumKnown(shares.map(p => p.value)), free:available});
      }
    }
    const book = sumKnown(g.shares.map(p => p.book));
    main.push({...g, units, value, lots, free, covered, unknown, stocks, legs,
      basis:units && book != null ? book / units : null, pnl:sumKnown(legs.map(p => p.pnl)),
      account:accounts.length === 1 ? legs[0].account : accounts.length + ' accounts',
      dte:Math.min(...g.options.map(p => Number.isFinite(p.dte) ? p.dte : Infinity))});
  }
  return {main, small};
}

/** `short` is the label a phone row has room for. */
function holdingMetric(label, text, tone = '', short) {
  const cell = node('div', undefined, 'holding-metric'), name = node('small', short ? undefined : label);
  if (short) name.append(node('span', label, 'wide-label'), node('span', short, 'phone-only'));
  cell.append(name, node('span', text, tone));
  return cell;
}

/** An option stays actionable until the closing bell on its expiration day, when its calendar DTE is already 0. */
export function holdingChoices(p, now = Date.now()) {
  const valid = p.isOption && p.currency === 'USD' && p.size === 100 && Number.isInteger(p.units) && p.units !== 0 &&
    expiryDays(p.expiry, now) > 0 && p.strike > 0 && ['CALL', 'PUT'].includes(p.optionKind) && /^[A-Z][A-Z0-9.\-]{0,14}$/.test(p.ticker);
  return valid ? ['Roll', ...(p.units < 0 ? ['Stats', 'Manage'] : []), 'Close', 'Hedge'] :
    p.kind === 'equity' && p.currency === 'USD' && p.free ? ['Sell CC', 'Hedge'] : ['Hedge'];
}

/** `label` tells apart the buttons of two contracts on one ticker, which share a name. */
function holdingActions(p, onAction, label) {
  const actions = node('div', undefined, 'holding-actions');
  const choices = holdingChoices(p);
  const menu = node('div', undefined, 'holding-menu');
  menu.popover = 'auto';
  const more = node('button', '···');
  more.type = 'button';
  more.setAttribute('aria-label', 'More actions ' + p.ticker);
  more.popoverTargetElement = menu;
  menu.ontoggle = () => {
    if (!menu.matches(':popover-open')) return;
    const box = more.getBoundingClientRect();
    menu.style.left = Math.max(6, box.right - menu.offsetWidth) + 'px';
    menu.style.top = Math.max(6, Math.min(innerHeight - menu.offsetHeight - 6,
      box.bottom + menu.offsetHeight + 8 < innerHeight ? box.bottom + 4 : box.top - menu.offsetHeight - 4)) + 'px';
  };
  for (const [i, action] of [...choices, 'Inspect'].entries()) {
    const button = node('button', action);
    button.type = 'button';
    button.setAttribute('aria-label', action + ' ' + p.ticker);
    button.onclick = () => {
      if (menu.matches(':popover-open')) { menu.hidePopover(); more.focus(); }
      onAction(action, p);
    };
    (i ? menu : actions).append(button);
  }
  actions.append(more, menu);
  if (label) {
    label.id = 'holding-' + p.index;
    for (const button of actions.querySelectorAll('button')) button.setAttribute('aria-describedby', label.id);
  }
  return actions;
}

function trackHolding(row, legs, movedOnly, cell = row) {
  const changes = legs.filter(moved);
  row.dataset.tracked = '1';
  row.dataset.moves = String(changes.length);
  if (changes.length) {
    row.dataset.moved = '1';
    const change = changes.reduce((total, p) => total + p.change, 0), up = change > 0;
    // A covered call can cancel out its shares: the row moved, but its value did not.
    if (Math.abs(change) < .005) return;
    row.classList.add(up ? 'pos-tick-up' : 'pos-tick-down');
    const tag = node('small', (up ? '▲ ' : '▼ ') + money(Math.abs(change), changes[0].currency), 'pos-delta-tag ' + (up ? 'pos-delta-up' : 'pos-delta-down'));
    tag.title = 'Change in market value since last broker sync';
    cell.append(tag);
  } else if (movedOnly()) row.classList.add('pos-unmoved-hidden');
}

const tone = value => value > 0 ? 'holding-gain' : value < 0 ? 'holding-loss' : '';
function contractRow(p, onAction, movedOnly) {
  const row = node('div', undefined, 'holding-line holding-contract');
  const label = node('div', undefined, 'holding-contract-label');
  const side = p.units < 0 ? 'Short ' : p.units > 0 ? 'Long ' : '';
  const kind = p.optionKind === 'CALL' ? 'Call' : p.optionKind === 'PUT' ? 'Put' : 'Option';
  const date = dateLabel(p.expiry);
  label.append(node('strong', side + kind + ' ' + money(p.strike, p.currency) + ' · ' + date),
    badge(!Number.isFinite(p.dte) ? '—' : p.dte < 0 ? 'Expired' : !p.dte ? 'Expires today' : p.dte + ' DTE',
      p.dte <= 7 ? 'warning' : ''), node('small', p.ticker + ' · ' + p.account));
  const mark = p.units && p.size > 0 && p.value != null ? Math.abs(p.value / (p.units * p.size)) : null;
  const actions = holdingActions(p, onAction, label), marked = holdingMetric('Broker mark', money(mark, p.currency), '', 'Mark');
  row.dataset.key = p.key;
  row.append(label, holdingMetric('Qty', number(p.units)), holdingMetric(p.units < 0 ? 'Avg credit' : 'Avg cost',
    money(p.basis == null ? null : Math.abs(p.basis), p.currency)), marked,
    holdingMetric('Option P&L', money(p.pnl, p.currency), tone(p.pnl)), actions);
  const stats = actions.querySelector('[aria-label^="Stats "]');
  if (stats) {
    row.classList.add('inspectable');
    row.onclick = e => { if (!e.target.closest('button,a,input,select,summary,[popover]')) stats.click(); };
  }
  trackHolding(row, [p], movedOnly, marked);
  return row;
}

function holdingsTable(accounts, onAction, previous, movedOnly, view) {
  const panel = node('section', undefined, 'surface holdings-panel');
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Filter tickers or accounts';
  search.setAttribute('aria-label', 'Filter holdings');
  const types = node('select');
  types.setAttribute('aria-label', 'Holding type');
  for (const [value, label] of [['all', 'All holdings'], ['equity', 'Equity positions'], ['option', 'Option positions'], ['small', 'Crypto & Small Balances']]) {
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
  const positions = accounts.flatMap(({account, account_id, positions}, owner) => positions.map(position => {
    const {kind, quantity, averageCost, currency, marketValue, strike, expiration, multiplier, putCall} = position;
    const ticker = String(position.ticker ?? '').trim().toUpperCase();
    const isOption = kind === 'option';
    const units = finite(quantity), basis = finite(averageCost), value = finite(marketValue);
    const size = isOption ? finite(multiplier) : 1;
    const book = basis != null && units != null && size > 0 ? Math.abs(basis) * units * size : null;
    const pnl = value != null && book != null ? value - book : null;
    const dte = isOption && expiration ? calendarDays(expiration, now) : NaN;
    const crypto = !isOption && /crypto|digital asset/i.test([kind, account?.name, account?.type].join(' '));
    return {ticker, owner, crypto, account: accountLabel(account), accountId: account_id, kind, isOption, units, value, basis,
      size, strike: finite(strike), optionKind: String(putCall ?? '').toUpperCase(), expiry: expiration, dte, pnl, book, currency};
  }));
  for (const p of positions) {
    const key = JSON.stringify([p.accountId ?? p.owner, p.ticker, p.kind, p.optionKind, p.strike, p.expiry, p.currency]);
    const prior = previous.get(key);
    p.change = Number.isFinite(prior) && Number.isFinite(p.value) ? p.value - prior : null;
    p.key = key;
  }
  previous.clear();
  for (const p of positions) previous.set(p.key, p.value);
  const indexed = positions.map((p, index) => ({...p, index}));
  let marks = null;
  const dayCells = new Map();
  function updateDays(rows) {
    marks = rows;
    for (const [cell, g] of dayCells) {
      const day = sumKnown(g.shares.map(p => rows?.[p.index]?.day));
      cell.replaceChildren(node('span', 'Shares ', 'wide-label'), 'today ' + money(day, g.currency));
      cell.className = tone(day);
    }
  }
  function parent(g) {
    const group = node('article', undefined, 'holding-group');
    const row = node('div', undefined, 'holding-line holding-parent');
    const identity = node('div', undefined, 'holding-identity');
    const label = node('div', undefined, 'holding-name');
    const ticker = node('strong', g.ticker || 'Unknown');
    ticker.setAttribute('role', 'heading');
    ticker.ariaLevel = 3;
    label.append(ticker, node('small', g.account));
    row.dataset.key = g.key;
    const children = node('div', undefined, 'holding-legs');
    if (g.stocks.length > 1) for (const stock of g.stocks) {
      const item = node('div', undefined, 'holding-account');
      const name = node('span', stock.account + ' · ' + number(stock.units) + ' shares');
      item.dataset.key = stock.key;
      item.append(name, holdingActions(stock, onAction, name));
      children.append(item);
    }
    if (types.value !== 'equity') for (const p of g.options) children.append(contractRow(p, onAction, movedOnly));
    if (children.childElementCount) {
      const toggle = node('button', '›', 'holding-chevron');
      toggle.type = 'button';
      toggle.setAttribute('aria-label', 'Toggle holdings ' + g.ticker);
      function expand(show) {
        children.hidden = !show;
        toggle.setAttribute('aria-expanded', String(show));
        if (show) view.collapsed.delete(g.key); else view.collapsed.add(g.key);
      }
      toggle.onclick = () => expand(children.hidden);
      expand(!view.collapsed.has(g.key));
      identity.append(toggle);
    }
    identity.append(label);
    if (g.lots) label.append(badge(g.unknown ? 'Coverage unknown' : g.covered + '/' + g.lots + ' covered' + (g.free ? ' · ' + g.free + ' free' : ''),
      g.free ? 'positive' : ''));
    const value = holdingMetric('Current value', money(g.value, g.currency), '', 'Value');
    value.title = 'Broker value including options';
    if (g.shares.length) {
      const day = node('small');
      dayCells.set(day, g);
      value.append(day);
    }
    row.append(identity, holdingMetric('Shares', number(g.units)), holdingMetric('Avg cost', money(g.basis, g.currency)),
      value, holdingMetric('Net unrealized', money(g.pnl, g.currency), tone(g.pnl), 'P&L'));
    if (g.stocks.length === 1) row.append(holdingActions(g.stocks[0], onAction));
    trackHolding(row, g.legs, movedOnly, value);
    row.dataset.moves = String((types.value === 'equity' ? g.legs : g.shares).filter(moved).length);
    group.append(row, children);
    return group;
  }
  function render() {
    Object.assign(view, {search: search.value, type: types.value, sort: sort.value});
    const filter = search.value.trim().toUpperCase();
    const {main, small} = groupHoldings(indexed.filter(p => p.ticker.includes(filter) || p.account.toUpperCase().includes(filter)));
    const groups = main.filter(g => types.value === 'all' || (types.value === 'option' && g.options.length) ||
      (types.value === 'equity' && g.shares.length));
    groups.sort((a, b) => (sort.value === 'pnl' ? String(a.currency).localeCompare(String(b.currency)) ||
      (b.pnl ?? -Infinity) - (a.pnl ?? -Infinity) : sort.value === 'dte' ? a.dte - b.dte : 0) || a.ticker.localeCompare(b.ticker));
    dayCells.clear();
    table.replaceChildren(...groups.map(parent));
    updateDays(marks);
    if (small.length && ['all', 'small'].includes(types.value)) {
      const dust = node('details', undefined, 'holding-small');
      const total = sumKnown(small.map(p => p.currency === 'USD' ? p.value : null));
      dust.append(node('summary', 'Crypto & Small Balances (' + money(total) + ' · ' + small.length +
        (small.length === 1 ? ' position)' : ' positions)')));
      dust.open = types.value === 'small' || view.smallOpen;
      dust.ontoggle = () => { if (dust.isConnected && types.value === 'all') view.smallOpen = dust.open; };
      for (const p of small) {
        const row = node('div', undefined, 'holding-account');
        row.append(node('span', (p.ticker || 'Unknown') + ' · ' + p.account + ' · ' + number(p.units)), node('strong', money(p.value, p.currency)));
        trackHolding(row, [p], movedOnly);
        dust.append(row);
      }
      table.append(dust);
    }
    if (!table.childElementCount) table.append(emptyState('No matching holdings', 'Change the filters to see other positions.', 'h3',
      ['Reset filters', () => { search.value = ''; types.value = 'all'; render(); }]));
  }
  search.addEventListener('input', render);
  types.addEventListener('change', render);
  sort.addEventListener('change', render);
  render();
  return {panel, updateDays};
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
  const fresh = () => ({search: '', type: 'all', sort: 'ticker', collapsed: new Set(), smallOpen:false, shock: SHOCKS[1], accountsOpen: false});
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
      onLiveNet?.(null);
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
      const rowKey = focused && document.activeElement.closest('[data-key]')?.dataset.key;
      stopStress = stress.stop;
      const holdings = holdingsTable(accounts, onAction, previous, movedOnly, view);
      root.replaceChildren(holdings.panel, stress.panel, marks, accountsDetails);
      if (focused) {
        const scope = [...root.querySelectorAll('[data-key]')].find(row => row.dataset.key === rowKey) ?? (rowKey ? null : root);
        const target = [...scope?.querySelectorAll('[aria-label]') ?? []].find(element => element.getAttribute('aria-label') === focused);
        // The menu is closed after a redraw, so its button takes the focus.
        (target?.closest('[popover]')?.previousElementSibling ?? target)?.focus();
      }
      stopMarks = startPortfolioMarks(marks, accounts, rows => { current.rows = rows; holdings.updateDays(rows); paint(); }, optionQuotes, current.usd.netLiquidity, view);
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
