import {dataTable, money, node} from './ui.js';
import {accountLabel} from './formatters.js';

export function markHoldings(accounts, quotes, now = Date.now()) {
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
    return {account: accountLabel(a.account), ticker: p.symbol ?? p.ticker,
      value: eligible ? Number(p.quantity) * multiplier * price : null,
      asOf: eligible ? q.asOf : null, source: eligible ? q.dataSource : 'unavailable'};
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

let optionsResumeAt = 0;
export function startPortfolioMarks(root, accounts, onRows, optionQuotes) {
  let stopped = false, timer, request, delay = 5000;
  let previous = [];
  const symbols = [...new Set(accounts.flatMap(a => a.positions.filter(p => p.kind === 'equity' && p.currency === 'USD')
    .map(p => p.ticker).filter(s => /^[A-Z][A-Z0-9.\-]{0,14}$/.test(s))))];
  const status = node('p', 'Fetching market prices…');
  const options = [...new Set(accounts.flatMap(a => a.positions.filter(p => p.kind === 'option' && p.currency === 'USD')
    .map(p => String(p.symbol ?? '').replaceAll(' ', '')).filter(s => /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(s))))];
  const table = node('div');
  root.append(node('h2', 'Market-priced holdings estimates'), node('p',
    'Stock values use last trades; option estimates use the bid/ask midpoint, which is not a guaranteed execution price. Cash and quantities remain broker-confirmed snapshots. Quote times and feeds are shown; stale prices are excluded.'), status, table);
  async function poll() {
    if (stopped) return;
    // Nobody can see the table: skip the request, and clear the estimate so an old one is never shown as current.
    if (document.hidden || !root.getClientRects().length) { onRows?.(null); timer = setTimeout(poll, document.hidden ? 15000 : 5000); return; }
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
      const rows = markHoldings(accounts, quotes);
      table.replaceChildren(dataTable('Price estimates', ['Account', 'Holding', 'Estimated value', 'Quote time', 'Feed'],
        rows.map((r, index) => {
          const cell = node('span', money(r.value));
          const prior = previous[index]?.value;
          if (Number.isFinite(prior) && Number.isFinite(r.value) && Math.abs(r.value - prior) >= .005) {
            const up = r.value > prior;
            const tick = node('small', (up ? '▲ ' : '▼ ') + money(Math.abs(r.value - prior)),
              'pos-delta-tag ' + (up ? 'pos-delta-up' : 'pos-delta-down'));
            tick.title = 'Estimated change since the preceding quote';
            cell.append(tick);
            cell.dataset.tick = up ? 'up' : 'down';
          }
          return [r.account, r.ticker, cell, r.asOf ? new Date(r.asOf).toLocaleString() : '—', r.source];
        }), {numeric: [2]}));
      previous = rows;
      status.textContent = 'Checked ' + new Date().toLocaleTimeString() + ' · refresh every 5 seconds' + optionError;
      onRows?.(rows);
    } catch (error) {
      if (request.signal.aborted) error = request.signal.reason;
      if (error?.name === 'AbortError') return;
      if (!stopped) { table.replaceChildren(); onRows?.(null); status.textContent = 'Market prices unavailable: ' + error.message + ' Retrying automatically; broker snapshots remain below.'; }
    } finally {
      clearTimeout(timeout);
      if (!stopped) timer = setTimeout(poll, delay);
    }
  }
  void poll();
  return () => { stopped = true; clearTimeout(timer); request?.abort(); };
}
