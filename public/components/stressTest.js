// Portfolio market-shock estimate for Wheel accounts. Pure function; Portfolio Overview renders it.
// Model: every USD stock falls by the shock. Short puts are valued at intrinsic value at the shocked price,
// so the impact counts only intrinsic value they gain. Time value, long options and short-call gains are
// ignored, which overstates the loss. Prices must be real quotes; simulated prices are never used.

export const SHOCKS = [0.05, 0.10, 0.20];
const finite = value => typeof value === 'number' && Number.isFinite(value);
const cents = value => Math.round(value * 100) / 100;

/**
 * positions: [{ticker, accountId, isOption, optionKind, units, size, strike, dte, value, currency}]
 * prices: Map ticker -> {price, dataSource, asOf}
 * cash: optional Map accountId -> USD cash. Assignment draws on the account that holds the put, so shortfalls are per account.
 */
export function stressShortPuts(positions, prices, shock, cash = new Map()) {
  if (!finite(shock) || shock <= 0 || shock >= 1) throw new RangeError('Shock must be between 0 and 1.');
  const puts = [], unpriced = new Set(), skipped = [], byAccount = new Map();
  let unpricedPuts = 0, equityLoss = 0, equityUnpriced = 0, intrinsicGain = 0, cashRequired = 0;
  for (const p of positions ?? []) {
    if (p?.currency !== 'USD') continue;
    if (!p.isOption) {
      if (finite(p.value) && p.value > 0) equityLoss += p.value * shock;
      else if (p.value == null) equityUnpriced++;
      continue;
    }
    if (p.optionKind !== 'PUT' || !finite(p.units) || p.units >= 0) continue;
    // Count, never silently drop, a short put that cannot be modelled; expiring-today puts are still open.
    const problem = !finite(p.size) || p.size <= 0 ? 'contract size unknown' : !finite(p.strike) || p.strike <= 0 ? 'strike unknown'
      : !finite(p.dte) ? 'expiration unknown' : p.dte < 0 ? null : '';
    if (problem === null) continue;
    if (problem) { skipped.push({ticker: p.ticker, reason: problem}); continue; }
    const quote = prices?.get(p.ticker);
    const price = quote && quote.dataSource !== 'simulated' && finite(quote.price) && quote.price > 0 ? quote.price : null;
    if (price === null) { unpriced.add(p.ticker); unpricedPuts++; continue; }
    const contracts = Math.abs(p.units), shocked = price * (1 - shock);
    const itm = shocked < p.strike;
    const gain = (Math.max(0, p.strike - shocked) - Math.max(0, p.strike - price)) * p.size * contracts;
    const cash = itm ? p.strike * p.size * contracts : 0;
    intrinsicGain += gain;
    cashRequired += cash;
    if (cash) byAccount.set(p.accountId ?? '', (byAccount.get(p.accountId ?? '') ?? 0) + cash);
    puts.push({accountId: p.accountId ?? null, source: quote.dataSource ?? null, asOf: quote.asOf ?? null, ticker: p.ticker, strike: p.strike, contracts, price, shocked: cents(shocked), itm,
      alreadyItm: price < p.strike, cash: cents(cash), loss: cents(gain)});
  }
  puts.sort((a, b) => Number(b.itm) - Number(a.itm) || b.cash - a.cash || a.ticker.localeCompare(b.ticker));
  return {shock, puts, itmCount: puts.filter(put => put.itm).length, cashRequired: cents(cashRequired),
    equityLoss: cents(equityLoss), putLoss: cents(intrinsicGain), netImpact: cents(-(equityLoss + intrinsicGain)) || 0,
    unpriced: [...unpriced].sort(), unpricedPuts, equityUnpriced, skipped,
    shortfalls: [...byAccount].map(([accountId, required]) => {
      const available = cash.get(accountId);
      return {accountId, required: cents(required), cash: finite(available) ? available : null,
        short: finite(available) ? cents(Math.max(0, required - available)) : null};
    }).filter(row => row.short !== 0)};
}
