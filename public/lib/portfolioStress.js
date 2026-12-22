// What a market-wide drop does to equity and to the cash needed for assignment. Pure display logic; it never trades.
export const STRESS_SHOCKS = [-0.05, -0.10, -0.15, -0.20];
const finite = v => typeof v === 'number' && Number.isFinite(v);
const cents = v => Math.round(v * 100) / 100;
const name = p => p.type === 'stock' ? p.ticker : [p.ticker, '$' + p.strike, p.kind.toLowerCase(), p.expiration].join(' ');
const intrinsic = (p, price) => Math.max(0, p.kind === 'PUT' ? p.strike - price : price - p.strike);

export function stressPortfolio({cash, positions}) {
  const missing = new Set(finite(cash) ? [] : ['Cash balance']);
  const cashAvailable = finite(cash) ? cash : 0;
  const priced = positions.filter(p => {
    const known = finite(p.spot) && p.spot > 0 && (p.type === 'stock' ? finite(p.shares) : finite(p.strike) && finite(p.contracts));
    if (!known || (p.type === 'option' && !finite(p.mark))) missing.add(name(p));
    return known;
  });
  const equity = (price, option) => priced.reduce((sum, p) =>
    sum + (p.type === 'stock' ? p.shares * price(p) : -p.contracts * 100 * option(p)), cashAvailable);
  // Without a mark, today's cost to close is taken as intrinsic only, which can overstate the loss but never hide it.
  const before = equity(p => p.spot, p => finite(p.mark) ? p.mark : intrinsic(p, p.spot));
  const scenarios = STRESS_SHOCKS.map(shockPct => {
    const price = p => Math.round(p.spot * (1 + shockPct) * 1e6) / 1e6;
    const netEquity = cents(equity(price, p => intrinsic(p, price(p)))), equityChange = cents(netEquity - before);
    const itm = priced.filter(p => p.type === 'option' && p.contracts > 0 && intrinsic(p, price(p)) > 0);
    const total = kind => itm.filter(p => p.kind === kind).reduce((sum, p) => sum + p.contracts, 0);
    const assignmentCash = cents(itm.filter(p => p.kind === 'PUT').reduce((sum, p) => sum + p.strike * 100 * p.contracts, 0));
    const cashAfter = cents(cashAvailable - assignmentCash);
    return {shockPct, netEquity, equityChange, equityChangePct: before > 0 ? equityChange / before * 100 : null,
      putsItm: total('PUT'), callsItm: total('CALL'), assignmentCash, cashAvailable, cashAfter, status: cashAfter < 0 ? 'deficit' : 'surplus'};
  });
  const assumptions = ['Every ticker falls by the same percentage at once.', 'Options are worth only their intrinsic value after the drop.',
    'Cash is the gross balance, which already holds the collateral for open puts.', 'Every put in the money is assigned; proceeds from called-away shares are not counted.'];
  if (missing.size) assumptions.push('Positions without a full price are listed separately, so the real loss could be larger.');
  return {scenarios, missing: [...missing], assumptions};
}

/** Short options grouped by expiration, soonest first. */
export function expiryConcentration(positions) {
  const groups = new Map();
  for (const p of positions) {
    if (p.type !== 'option' || !(p.contracts > 0)) continue;
    const group = groups.get(p.expiration) ?? {expiration: p.expiration, dte: p.dte, contracts: 0, putCollateral: 0, tickers: []};
    group.contracts += p.contracts;
    if (p.kind === 'PUT') group.putCollateral = cents(group.putCollateral + p.strike * 100 * p.contracts);
    if (!group.tickers.includes(p.ticker)) group.tickers.push(p.ticker);
    groups.set(p.expiration, group);
  }
  return [...groups.values()].sort((a, b) => a.expiration.localeCompare(b.expiration));
}
