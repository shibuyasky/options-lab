import {marketSession} from './components/sessionHours.js';
import {money, node} from './ui.js';
import {accountLabel} from './formatters.js';

export function markHoldings(accounts, quotes, now = Date.now()) {
  const closed = marketSession(now).state !== 'open';
  const prices = new Map(quotes.map(q => [q.symbol, q]));
  return accounts.flatMap(a => a.positions.map(p => {
    const option = p.kind === 'option';
    const q = prices.get(option ? String(p.symbol ?? '').replaceAll(' ', '') : p.ticker);
    const age = now - Date.parse(q?.asOf);
    const price = option ? (Number.isFinite(q?.bid) && Number.isFinite(q?.ask) && q.bid >= 0 && q.ask >= q.bid && q.ask > 0 ? (q.bid + q.ask) / 2 : null) : q?.price;
    const multiplier = option ? Number(p.multiplier) : 1;
    const eligible = ['equity', 'option'].includes(p.kind) && p.currency === 'USD' &&
      p.quantity != null && String(p.quantity).trim() !== '' && Number.isFinite(Number(p.quantity)) &&
      ['live', 'delayed'].includes(q?.dataSource) && Number.isFinite(price) && price > 0 &&
      Number.isFinite(multiplier) && multiplier > 0 &&
      age >= -5000 && age <= (q?.dataSource === 'live' ? 120000 : 20 * 60 * 1000);
    const amount = Number(p.quantity) * multiplier;
    const value = eligible ? amount * price : null;
    const basis = String(p.averageCost ?? '').trim() ? Math.abs(Number(p.averageCost)) : NaN;
    return {account:accountLabel(a.account), ticker:p.symbol ?? p.ticker, value,
      option:option && p.currency === 'USD', stock:p.kind === 'equity' && p.currency === 'USD',
      day:eligible && Number.isFinite(q.previousClose) && q.previousClose > 0 ? (price - q.previousClose) * amount : null,
      pnl:eligible && Number.isFinite(basis) ? value - basis * amount : null,
      provider:q?.provider, closed:!!q && (q.marketState ? q.marketState !== 'open' : closed),
      until:eligible ? Date.parse(q.asOf) + (q.dataSource === 'live' ? 120000 : 1200000) : null,
      asOf:eligible ? q.asOf : null, source:eligible ? q.dataSource : 'unavailable'};
  }));
}

// Moves the broker-reported net liquidity by how far live-marked holdings have moved since the sync.
// An underlying is repriced only when every one of its legs (shares and options) has a fresh mark:
// repricing stock while its covered call or hedge keeps a stale value would skew the total.
// Underlyings that are not fully marked keep their synced value.
export function liveNetLiquidity(brokerNet, accounts, rows, currency = 'USD') {
  if (!Number.isFinite(brokerNet) || !Array.isArray(rows)) return null;
  const groups = new Map();
  let index = 0, total = 0;
  for (const account of accounts) {
    for (const position of account.positions) {
      const row = rows[index++];
      if (position.currency !== currency) continue;
      total++;
      const key = String(position.ticker ?? '').trim().toUpperCase() || 'position#' + index;
      const group = groups.get(key) ?? {change: 0, legs: 0, complete: true, latest: null};
      groups.set(key, group);
      group.legs++;
      const synced = position.marketValue == null || String(position.marketValue).trim() === '' ? NaN : Number(position.marketValue);
      if (row?.value == null || !Number.isFinite(row.value) || !Number.isFinite(synced)) { group.complete = false; continue; }
      group.change += row.value - synced;
      if (row.asOf && (!group.latest || Date.parse(row.asOf) > Date.parse(group.latest))) group.latest = row.asOf;
    }
  }
  let change = 0, marked = 0, latest = null;
  for (const group of groups.values()) {
    if (!group.complete) continue;
    change += group.change;
    marked += group.legs;
    if (group.latest && (!latest || Date.parse(group.latest) > Date.parse(latest))) latest = group.latest;
  }
  return marked ? {value: brokerNet + change, change, marked, total, asOf: latest} : null;
}

const sum = values => values.length && values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) : null;
const eastern = new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York', hour:'numeric', minute:'2-digit', second:'2-digit'});
const clock = stamp => stamp ? eastern.format(new Date(stamp)) + ' ET' : '—';

export function markSummary(brokerNet, accounts, rows) {
  const live = liveNetLiquidity(brokerNet, accounts, rows);
  const valid = rows.filter(r => r.asOf);
  const options = rows.filter(r => r.option);
  const stocks = rows.filter(r => r.stock);
  const delayed = valid.filter(r => r.source === 'delayed');
  const providers = [...new Set(delayed.map(r => r.provider?.replace('Yahoo Finance', 'Yahoo')))];
  const status = rows.some(r => r.closed) && valid.every(r => r.closed) ? 'Market Closed' :
    !valid.length ? 'Unavailable' : delayed.length ? 'Delayed' +
      (providers.length === 1 && providers[0] ? ' · ' + providers[0] : '') : 'Live';
  const asOf = valid.map(r => Date.parse(r.asOf));
  const day = sum([...stocks, ...options].map(r => r.day));
  const sharesOnly = day == null && options.length > 0;
  return {live, status, time:asOf.length ? clock(Math.min(...asOf)) : '—',
    day:sharesOnly ? sum(stocks.map(r => r.day)) : day, sharesOnly,
    optionValue:sum(options.map(r => r.value)), optionPnl:sum(options.map(r => r.pnl))};
}

function summaryCards(summary) {
  const {live, status, time, day, sharesOnly, optionValue, optionPnl} = summary;
  const card = (label, value, note) => {
    const item = node('div', undefined, 'estimate-card');
    item.append(node('small', label), typeof value === 'string' ? node('strong', value) : value, node('small', note));
    return item;
  };
  return [
    card('Live Est. Portfolio Value', money(live?.value), money(live?.change) + ' vs broker sync' +
      (live && live.marked < live.total ? ' · partial' : '')),
    card('Estimated Day Move', money(day), sharesOnly ? 'Shares only · vs prior close' : 'USD holdings · vs prior close'),
    card('Open Options Value', money(optionValue), 'Est. P&L ' + money(optionPnl)),
    card('Quote Freshness', node('span', status, 'badge'), time)
  ];
}

let optionsResumeAt = 0;
export function startPortfolioMarks(root, accounts, onRows, optionQuotes, brokerNet, view = {}) {
  let stopped = false, timer, request, delay = 5000;
  let previous = [];
  const symbols = [...new Set(accounts.flatMap(a => a.positions.filter(p => p.kind === 'equity' && p.currency === 'USD')
    .map(p => p.ticker).filter(s => /^[A-Z][A-Z0-9.\-]{0,14}$/.test(s))))];
  const status = node('p', 'Fetching market prices…');
  const options = [...new Set(accounts.flatMap(a => a.positions.filter(p => p.kind === 'option' && p.currency === 'USD')
    .map(p => String(p.symbol ?? '').replaceAll(' ', '')).filter(s => /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(s))))];
  const table = node('div');
  const cards = node('div', undefined, 'estimate-cards');
  const details = node('details', undefined, 'estimate-details');
  details.open = view.quotesOpen ?? false;
  details.ontoggle = () => { if (details.isConnected) view.quotesOpen = details.open; };
  details.append(node('summary', 'Details & quote sources'), node('p',
    'USD estimates use last stock trades and option bid/ask midpoints. These are indicative prices. Cash and quantities come from the broker. An underlying keeps its synced value if any leg lacks a fresh quote. Day move uses previous closes. Crypto is excluded from day move. Times show the oldest available quote in ET.'), status, table);
  root.append(node('h2', 'Market-Priced Holding Estimates'), cards, details);
  let expiry;
  function display(quotes, message) {
    clearTimeout(expiry);
    const now = Date.now();
    const rows = markHoldings(accounts, quotes ?? [], now);
    const summary = markSummary(brokerNet, accounts, rows);
    cards.replaceChildren(...summaryCards(summary));
    const missing = rows.filter(r => r.value == null).length;
    status.textContent = message + (missing ? ' · ' + missing + ' missing, unsupported or stale' : '') +
      (summary.live ? ' · ' + summary.live.marked + ' of ' + summary.live.total + ' USD holdings repriced' : '');
    table.replaceChildren(...rows.map((r, index) => {
      const line = node('div', undefined, 'estimate-line');
      const cell = node('strong', money(r.value));
      const prior = previous[index]?.value;
      if (Number.isFinite(prior) && Number.isFinite(r.value) && Math.abs(r.value - prior) >= .005) {
        const up = r.value > prior;
        const tick = node('small', (up ? '▲ ' : '▼ ') + money(Math.abs(r.value - prior)),
          'pos-delta-tag ' + (up ? 'pos-delta-up' : 'pos-delta-down'));
        tick.title = 'Estimated change since the preceding quote';
        cell.append(tick);
      }
      line.append(node('span', r.ticker + ' · ' + r.account), cell,
        node('small', [r.source, r.provider, clock(r.asOf)].filter(Boolean).join(' · ')));
      return line;
    }));
    previous = rows;
    onRows?.(quotes ? rows : null);
    const deadline = Math.min(...rows.map(r => r.until ?? Infinity));
    if (Number.isFinite(deadline)) expiry = setTimeout(() => display(quotes, message), Math.max(1, deadline - Date.now() + 1));
  }
  cards.append(...summaryCards(markSummary(brokerNet, accounts, [])));
  async function poll() {
    if (stopped) return;
    // Nobody can see the table: skip the request, and clear the estimate so an old one is never shown as current.
    if (document.hidden || !root.getClientRects().length) { display(null, 'Waiting for prices'); timer = setTimeout(poll, document.hidden ? 15000 : 5000); return; }
    delay = 5000;
    request = new AbortController();
    const timeout = setTimeout(() => request.abort(new DOMException('Quote refresh timed out', 'TimeoutError')), 10000);
    try {
      const quotes = [];
      for (let i = 0; i < symbols.length; i += 10) {
        const response = await fetch('/api/market/tape?' + new URLSearchParams({symbols: symbols.slice(i, i + 10).join(',')}),
          {cache: 'no-store', signal: request.signal});
        if (response.status === 429) {
          // Honour the server's cool-down instead of retrying in five seconds.
          const retry = response.headers.get('Retry-After');
          delay = Math.max(5000, (Number(retry) || 60) * 1000);
        }
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Market feed unavailable');
        if (!Array.isArray(data.quotes)) throw new Error('Invalid quote response');
        quotes.push(...data.quotes);
      }
      let optionError = '';
      if (optionQuotes === true && options.length && Date.now() >= optionsResumeAt) {
        try {
          for (let i = 0; i < options.length; i += 100) {
            const response = await fetch('/api/market/option-quotes?' + new URLSearchParams({symbols: options.slice(i, i + 100).join(',')}),
              {cache: 'no-store', signal: request.signal});
            if ([429,503].includes(response.status)) {
              const retry = response.headers.get('Retry-After');
              optionsResumeAt = Date.now() + Math.max(60000, Number(retry)*1000 || Date.parse(retry)-Date.now() || 0);
              throw Error('Options quotes cooling down');
            }
            const data = await response.json();
            if (!response.ok || !Array.isArray(data.quotes)) throw new Error(data.error || 'Options quotes unavailable');
            quotes.push(...data.quotes);
          }
        } catch (error) {
          request.signal.throwIfAborted();
          if (error?.name === 'AbortError') return;
          optionError = ' · ' + error.message;
        }
      }
      request.signal.throwIfAborted();
      if (stopped) return;
      display(quotes, 'Checked ' + clock(Date.now()) + ' · refresh every 5 seconds' + optionError);
    } catch (error) {
      if (request.signal.aborted) error = request.signal.reason;
      if (error?.name === 'AbortError') return;
      if (!stopped) display(null, 'Market prices unavailable · ' + error.message + ' · Retrying automatically');
    } finally {
      clearTimeout(timeout);
      if (!stopped) timer = setTimeout(poll, delay);
    }
  }
  void poll();
  return () => { stopped = true; clearTimeout(expiry); clearTimeout(timer); request?.abort(); };
}
