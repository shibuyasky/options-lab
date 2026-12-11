import {dataTable, money, node} from './ui.js';
import {accountLabel} from './formatters.js';

export function markHoldings(accounts, quotes, now = Date.now()) {
  const prices = new Map(quotes.map(q => [q.symbol, q]));
  return accounts.flatMap(a => a.positions.map(p => {
    const q = prices.get(p.ticker);
    const age = now - Date.parse(q?.asOf);
    const eligible = p.kind === 'equity' && p.currency === 'USD' &&
      p.quantity != null && String(p.quantity).trim() !== '' && Number.isFinite(Number(p.quantity)) &&
      ['live', 'delayed'].includes(q?.dataSource) && Number.isFinite(q?.price) && q.price > 0 &&
      age >= -5000 && age <= 20 * 60 * 1000;
    return {account: accountLabel(a.account), ticker: p.symbol ?? p.ticker,
      value: eligible ? Number(p.quantity) * q.price : null,
      asOf: eligible ? q.asOf : null, source: eligible ? q.dataSource : 'unavailable'};
  }));
}

export function startPortfolioMarks(root, accounts) {
  let stopped = false, timer, request;
  const symbols = [...new Set(accounts.flatMap(a => a.positions.filter(p => p.kind === 'equity' && p.currency === 'USD')
    .map(p => p.ticker).filter(s => /^[A-Z][A-Z0-9.\-]{0,14}$/.test(s))))];
  const status = node('p', 'Fetching market prices…');
  const table = node('div');
  root.append(node('h2', 'Market-priced holdings estimates'), node('p',
    'Prices refresh automatically. Cash, quantities and options remain broker-confirmed snapshots. Delayed quotes are labeled; unavailable or stale prices are excluded.'), status, table);
  async function poll() {
    if (stopped) return;
    if (document.hidden) { timer = setTimeout(poll, 15000); return; }
    request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 10000);
    try {
      const quotes = [];
      for (let i = 0; i < symbols.length; i += 10) {
        const response = await fetch('/api/market/tape?' + new URLSearchParams({symbols: symbols.slice(i, i + 10).join(',')}),
          {cache: 'no-store', signal: request.signal});
        if (!response.ok) throw new Error('Market feed unavailable');
        const data = await response.json();
        if (!Array.isArray(data.quotes)) throw new Error('Invalid quote response');
        quotes.push(...data.quotes);
      }
      if (stopped) return;
      const rows = markHoldings(accounts, quotes);
      table.replaceChildren(dataTable('Price estimates', ['Account', 'Holding', 'Estimated value', 'Quote time', 'Feed'],
        rows.map(r => [r.account, r.ticker, money(r.value), r.asOf ? new Date(r.asOf).toLocaleString() : '—', r.source])));
      status.textContent = 'Checked ' + new Date().toLocaleTimeString() + ' · refresh every 15 seconds';
    } catch {
      if (!stopped) { table.replaceChildren(); status.textContent = 'Market prices unavailable. Retrying automatically; broker snapshots remain below.'; }
    } finally {
      clearTimeout(timeout);
      if (!stopped) timer = setTimeout(poll, 15000);
    }
  }
  void poll();
  return () => { stopped = true; clearTimeout(timer); request?.abort(); };
}
