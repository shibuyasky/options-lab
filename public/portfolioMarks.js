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

export function startPortfolioMarks(root, accounts) {
  let stopped = false, timer, request;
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
    if (document.hidden) { timer = setTimeout(poll, 15000); return; }
    request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 10000);
    try {
      const quotes = [];
      for (let i = 0; i < symbols.length; i += 10) {
        const response = await fetch('/api/market/tape?' + new URLSearchParams({symbols: symbols.slice(i, i + 10).join(',')}),
          {cache: 'no-store', signal: request.signal});
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Market feed unavailable');
        if (!Array.isArray(data.quotes)) throw new Error('Invalid quote response');
        quotes.push(...data.quotes);
      }
      let optionError = '';
      if (options.length) {
        try {
          for (let i = 0; i < options.length; i += 100) {
            const response = await fetch('/api/market/option-quotes?' + new URLSearchParams({symbols: options.slice(i, i + 100).join(',')}),
              {cache: 'no-store', signal: request.signal});
            const data = await response.json();
            if (!response.ok || !Array.isArray(data.quotes)) throw new Error(data.error || 'Options quotes unavailable');
            quotes.push(...data.quotes);
          }
        } catch (error) { optionError = ' · ' + error.message; }
      }
      if (stopped) return;
      const rows = markHoldings(accounts, quotes);
      table.replaceChildren(dataTable('Price estimates', ['Account', 'Holding', 'Estimated value', 'Quote time', 'Feed'],
        rows.map(r => [r.account, r.ticker, money(r.value), r.asOf ? new Date(r.asOf).toLocaleString() : '—', r.source])));
      status.textContent = 'Checked ' + new Date().toLocaleTimeString() + ' · refresh every 5 seconds' + optionError;
    } catch (error) {
      if (!stopped) { table.replaceChildren(); status.textContent = 'Market prices unavailable: ' + error.message + ' Retrying automatically; broker snapshots remain below.'; }
    } finally {
      clearTimeout(timeout);
      if (!stopped) timer = setTimeout(poll, 5000);
    }
  }
  void poll();
  return () => { stopped = true; clearTimeout(timer); request?.abort(); };
}
