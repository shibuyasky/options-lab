import {accountLabel} from './formatters.js';
import {badge, dataTable, dateLabel, emptyState, metricGrid, money, node, number, timeLabel} from './ui.js';
import {expiryDays} from './components/optionMath.js';
import {liveNetLiquidity, startPortfolioMarks} from './portfolioMarks.js';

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

function overviewKpis(usd, snapshots, live = null, brokerAsOf = null) {
  const grid = node('div', undefined, 'overview-kpis');
  for (const [key, label, value, display] of [
    ['netLiquidity', 'Net liquidity', usd?.netLiquidity, money],
    ['optionsBuyingPower', 'Options buying power', usd?.optionsBuyingPower, money],
    ['cashReservePct', 'Cash reserve', usd?.cashReservePct, pct],
    ['dailyThetaDecay', 'Daily theta', usd?.dailyThetaDecay, money],
  ]) {
    const tile = node('article', undefined, 'overview-kpi');
    const data = snapshots.filter(point => Number.isFinite(point[key])).map(point => ({value: point[key], time: point.time}));
    const trend = value == null ? 'Snapshot unavailable' : data.length < 2 ? 'Latest sync' : data.length + ' snapshots this session';
    if (key === 'netLiquidity' && value != null) {
      // Broker balances are only as fresh as the last sync; live marks move the figure between syncs.
      const broker = 'Broker ' + money(value) + (brokerAsOf ? ' as of ' + dateLabel(brokerAsOf) + ' ' + timeLabel(brokerAsOf) : '');
      tile.append(node('h3', label), node('strong', display(live ? live.value : value)), node('small', live
        ? 'Market estimate · ' + live.marked + ' of ' + live.total + ' holdings repriced · ' + broker : trend + ' · ' + broker));
      tile.dataset.source = live ? 'live' : 'broker';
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

function holdingsTable(accounts, onAction, previous, movedOnly) {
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
  const controls = node('div', undefined, 'holdings-filters');
  controls.append(search, types, sort);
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
      const choices = valid ? ['Roll', 'Close', 'Hedge'] : canCover ? ['Sell CC', 'Hedge'] : ['Hedge'];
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
      {level: 'h3', numeric: [2, 3, 4, 5]}) : emptyState('No matching holdings', 'Change the filters to see other positions.', 'h3'));
    table.querySelectorAll('tbody tr').forEach((row, index) => {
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

export function setupPortfolioOverview(root, onAction, onLiveNet, movedOnly = () => false) {
  const riskRoot = document.getElementById('overview-risk');
  const previous = new Map();
  const history = [];
  let risk;
  let stopMarks;
  let current = {accounts: [], telemetry: null, usd: null, rows: null};
  // Oldest broker balance or position time across USD accounts: the broker figure is no fresher than this.
  const brokerAsOf = accounts => accounts.filter(item => item.balances?.some(balance => balance.currency === 'USD'))
    .flatMap(item => {
      const freshness = item.account?.dataFreshness;
      return freshness ? [freshness.balancesAsOf, freshness.positionsAsOf] : [item.synced_at];
    }).filter(Boolean)
    .map(value => new Date(value)).filter(date => Number.isFinite(date.getTime())).sort((a, b) => a - b)[0] ?? null;
  function paint() {
    const live = liveNetLiquidity(current.usd?.netLiquidity ?? NaN, current.accounts, current.rows);
    onLiveNet?.(live);
    // Quotes can arrive before telemetry; keep the panel empty until there is a broker figure to show.
    if (!risk || !current.telemetry) return;
    risk.replaceChildren(overviewKpis(current.usd, history, live, brokerAsOf(current.accounts)),
      riskPanels(current.telemetry, current.usd));
  }
  return {
    render(accounts, empty) {
      stopMarks?.();
      risk = node('div', undefined, 'overview-live-risk');
      current = {accounts, telemetry: null, usd: null, rows: null};
      riskRoot.replaceChildren();
      if (!accounts.length) {
        previous.clear();
        root.replaceChildren(empty);
        return;
      }
      risk.append(overviewKpis(null, []), riskPanels(null, null));
      const accountsDetails = node('details', undefined, 'overview-accounts');
      accountsDetails.append(node('summary', 'Connected accounts & balances'), dataTable('Synced account balances',
        ['Account', 'Currency', 'Cash', 'Buying power', 'Last sync'],
        accounts.flatMap(item => item.balances.length ? item.balances.map(balance =>
          [accountLabel(item.account), balance.currency, money(balance.cash, balance.currency),
            money(balance.optionsBuyingPower ?? balance.buyingPower, balance.currency), timeLabel(item.synced_at)]) :
          [[accountLabel(item.account), '—', '—', '—', timeLabel(item.synced_at)]]),
        {level: 'h3', numeric: [2, 3]}));
      const marks = node('section', undefined, 'surface');
      riskRoot.append(risk);
      root.replaceChildren(holdingsTable(accounts, onAction, previous, movedOnly), marks, accountsDetails);
      stopMarks = startPortfolioMarks(marks, accounts, rows => { current.rows = rows; paint(); });
    },
    telemetry(telemetry, snapshotTime) {
      const usd = telemetry?.currencies.find(row => row.currency === 'USD');
      if (usd && Number.isFinite(snapshotTime)) {
        if (history.at(-1)?.time === snapshotTime) history.pop();
        history.push({...usd, time: snapshotTime});
        if (history.length > 30) history.shift();
      }
      current.telemetry = telemetry;
      current.usd = usd;
      paint();
    },
    reset() {
      riskRoot.replaceChildren();
      previous.clear();
      stopMarks?.(); history.length = 0; risk = null; current = {accounts: [], telemetry: null, usd: null, rows: null};
      onLiveNet?.(null);
    },
  };
}
