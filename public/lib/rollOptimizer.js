// Ranks later contracts for an open short put or covered call. Pure display logic; it never trades.
const MAX_DELTA = .40, MAX_SPREAD_PCT = 25 + 1e-9; // $0.35 by $0.45 is 25% but computes as 25.000000000000007.
const MAX_DTE = 60; // Defending or selling time inside the scanner window. Only a repair may go further out.
const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
const cents = v => Math.round(v * 100) / 100;
const usd = v => '$' + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const LABELS = {defensive: 'Defend the strike', 'time-yield': 'Collect more time', repair: 'Repair the breakeven'};

/** maxDebitPct: the most a defensive roll may cost, as a percentage of the held strike. */
export function optimizeRoll(held, chain, {spot, now, maxDebitPct = .5}) {
  const call = held.kind === 'CALL', warnings = [], rollCandidates = [], unavailable = {};
  const stop = reason => ({rollCandidates: [], warnings, unavailable: {defensive: reason, 'time-yield': reason, repair: reason}});
  const today = new Date(now).toLocaleDateString('en-CA', {timeZone: 'America/New_York'});
  const lots = held.lockedLotEntries ?? [];

  if (held.expiration < today) return stop('This contract has already expired.');
  if (!positive(spot) || !positive(held.strike) || !positive(held.contracts)) return stop('The stock price or the held contract could not be read.');
  if (call ? spot > held.strike : spot < held.strike) warnings.push('This contract is in the money and can be assigned before you roll.');
  if (!positive(held.ask)) return stop('No fresh ask to buy this contract back.');
  if (call && (!lots.length || !lots.every(positive))) return stop('Purchase prices of the covering shares are unknown, so no safe call strike can be set.');
  const floor = call ? Math.max(...lots) : null;

  const stale = chain.filter(q => !q.fresh).length;
  if (stale) warnings.push(stale + (stale === 1 ? ' stale quote was' : ' stale quotes were') + ' ignored.');
  // No premium history: count this contract's own credit, the least the cycle has collected.
  const collected = held.netPremiumPerShare ?? held.entryCredit;
  const options = chain.filter(q => q.fresh && positive(q.strike) && positive(q.bid) && positive(q.ask) && q.ask >= q.bid &&
    200 * (q.ask - q.bid) / (q.ask + q.bid) <= MAX_SPREAD_PCT && q.expiration > held.expiration && q.dte > held.dte &&
    typeof q.delta === 'number' && Math.abs(q.delta) <= MAX_DELTA &&
    (call ? q.strike >= Math.max(held.strike, floor) : q.strike <= held.strike)).map(q => {
    const net = cents(q.bid - held.ask), days = q.dte - held.dte;
    const basis = call ? lots.reduce((sum, entry) => sum + entry, 0) / lots.length : q.strike;
    return {q, net, days, better: Math.abs(q.strike - held.strike), annual: net / (call ? spot : q.strike) * 365 / days * 100,
      breakeven: Number.isFinite(collected) ? cents(basis - collected - net) : null};
  });
  if (!options.length) return stop('No later contract passed the checks: fresh two-sided quote, delta at most 0.40, spread at most 25%' +
    (call ? ' and a strike at or above ' + usd(floor) : '') + '.');

  function choose(style, list, order, reason) {
    const best = [...list].sort((a, b) => order(a, b) || a.days - b.days || a.q.strike - b.q.strike)[0];
    if (!best) { unavailable[style] = reason; return; }
    const {q, net, days, better, annual, breakeven} = best;
    const reasons = [(net < 0 ? 'Costs ' : 'Collects ') + usd(net) + ' per share after buying back at the ask',
      'Adds ' + days + (days === 1 ? ' day' : ' days')];
    if (better) reasons.push('Moves the strike ' + usd(better) + (call ? ' higher' : ' lower'));
    if (breakeven !== null) reasons.push('New breakeven ' + usd(breakeven));
    if (!(q.openInterest >= 100)) reasons.push('Low or unknown open interest: the fill may be harder');
    rollCandidates.push({style, label: LABELS[style], strike: q.strike, expiration: q.expiration, dte: q.dte, netPerShare: net,
      netCredit: cents(net * 100 * held.contracts), incrementalDte: days, incrementalAnnualizedPct: annual, newBreakeven: breakeven,
      collateralDelta: call ? 0 : cents((q.strike - held.strike) * 100 * held.contracts), delta: q.delta, reasons});
  }
  const near = options.filter(o => o.q.dte <= MAX_DTE), limit = held.strike * maxDebitPct / 100;
  // A free roll beats a paid one. Among free rolls take the safest strike, among paid ones the cheapest.
  choose('defensive', near.filter(o => o.better > 0 && o.net >= -limit),
    (a, b) => (b.net >= 0) - (a.net >= 0) || (a.net >= 0 ? b.better - a.better : 0) || b.net - a.net,
    'No safer strike within 60 days costs less than ' + usd(limit) + ' per share.');
  choose('time-yield', near.filter(o => o.better === 0 && o.days >= 7 && o.days <= 21 && o.net > 0), (a, b) => b.annual - a.annual,
    call && floor > held.strike ? 'The same strike is below the highest purchase price of the covering shares.' : 'The same strike 7 to 21 days later does not pay more than the buyback costs.');
  choose('repair', options.filter(o => o.net > 0 && o.breakeven !== null), (a, b) => a.breakeven - b.breakeven,
    Number.isFinite(collected) ? 'No later contract lowers the breakeven for a net credit.' : 'The premium collected so far is unknown, so a new breakeven cannot be worked out.');
  return {rollCandidates, unavailable, warnings};
}
