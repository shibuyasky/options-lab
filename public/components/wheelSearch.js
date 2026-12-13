import {rateContracts, GOOD_SCORE, TARGET_30D, IVR_BAND, ivrInBand} from './wheelScore.js';
import {chainIv, expectedMove} from './chainData.js';
import {calendarDays} from './optionMath.js';

/** ATM IV per scanned expiration (1–45 DTE), nearest first. Inverted = front IV more than 5% above the back:
 * options price an event before the back month. Display only. */
export function termStructure(chains, now = Date.now()) {
  const points = chains.map(chain => ({expiration: chain.expiration, dte: calendarDays(chain.expiration, now), iv: chainIv(chain)}))
    .filter(p => p.iv > 0 && p.dte > 0 && p.dte <= 45).sort((a, b) => a.dte - b.dte);
  return {points, inverted: points.length >= 2 && points[0].iv > points.at(-1).iv * 1.05};
}

/** Strike distance from spot in 1σ expected moves to expiration (that expiry's ATM IV). Positive = out of the money.
 * Display only: never part of the score or the pick. Null without IV or at 0 DTE. */
export function moveSigma(row, atmIv) {
  const move = expectedMove(row.spot, atmIv, row.dte);
  return move > 0 && row.strike > 0 ? (row.kind === 'CALL' ? row.strike - row.spot : row.spot - row.strike) / move : null;
}

/** True when `chain` can sit in a scan built from `ref` (same symbol, feed and review time). */
export const sameFeed = (chain, ref) => chain.symbol === ref.symbol && chain.dataSource === ref.dataSource &&
  chain.reviewAt === ref.reviewAt && chain.provider === ref.provider;

/** The scan with `fresh` in place of its expiration, or null when `fresh` comes from another feed (rescan). */
export function withFreshChain(scan, fresh) {
  if (scan?.chains?.length && !sameFeed(fresh, scan.chains[0])) return null;
  if (!scan?.chains?.some(item => item.expiration === fresh.expiration)) return scan;
  return {...scan, chains: scan.chains.map(item => item.expiration === fresh.expiration ? fresh : item)};
}

export async function scanWheelDates(first, load, signal) {
  const dates = [...new Set(first.expirations.filter(e => e.dte >= 0 && e.dte <= 45).map(e => e.date))].sort();
  const chains = [], missing = [];
  let index = 0;
  async function worker() {
    while (index < dates.length) {
      signal.throwIfAborted();
      const date = dates[index++];
      try {
        const chain = first.expiration === date ? first : await load(date);
        if (!sameFeed(chain, first) || chain.expiration !== date || (!chain.calls?.length && !chain.puts?.length)) throw Error();
        chains.push(chain);
      } catch { signal.throwIfAborted(); missing.push(date); }
    }
  }
  await Promise.all([worker(), worker()]);
  return {chains: chains.sort((a,b) => a.expiration.localeCompare(b.expiration)), missing: missing.sort(), total: dates.length};
}

/**
 * The pick needs IV Rank 30–70 for the ticker (fail closed when unknown) and score >= GOOD_SCORE; 30-day yield
 * still feeds the score but no longer gates. Calls below the cost basis are excluded, except a repair call:
 * shares under water (spot < basis) and strike at or above the adjusted break-even (basis - net premium per share).
 */
export function wheelDecision(chains, side, now = Date.now(), costBasis = null, {ivRank = null, premium = null} = {}) {
  const rows = chains.flatMap(chain => {
    const atmIv = chainIv(chain);
    return rateContracts(chain, side, now).map(row => Object.assign(row, {sigma: moveSigma(row, atmIv)}));
  });
  const breakEven = Number.isFinite(costBasis) && Number.isFinite(premium) && premium > 0 ? costBasis - premium : null;
  for(const row of rows){
    if(side==='CALL' && Number.isFinite(costBasis) && row.strike<costBasis){
      const underwater = breakEven !== null && row.spot < costBasis;
      if (underwater && row.strike >= breakEven) { row.repair = true; continue; }
      row.reasons.push(underwater ? 'Call strike below your adjusted break-even' : 'Call strike below your entered share cost basis');
      row.score=Math.min(row.score,44);
    }
  }
  const gateNote = !Number.isFinite(ivRank) ? 'IV Rank unavailable' : ivrInBand(ivRank) ? null :
    'IV Rank ' + Math.round(ivRank) + ' outside ' + IVR_BAND.low + '–' + IVR_BAND.high;
  const eligible = rows.filter(r => !r.reasons.length && r.dte > 0 && r.dte <= 45);
  eligible.sort((a,b) => b.score-a.score || a.gap-b.gap || a.spread-b.spread || a.expiration.localeCompare(b.expiration) || a.strike-b.strike);
  const match = gateNote ? undefined : eligible.find(r => r.score >= GOOD_SCORE);
  const closest = match ? null : eligible[0];
  return {rows, match, closest, gateNote};
}

// Use the closing clock only for an explicitly historical comparison. The normal
// decision path rejects the close source. Never pass this result to a ticket.
export function closingComparison(chains, side, costBasis, gate = {}) {
  const reviewAt = chains[0]?.reviewAt;
  const clock = Date.parse(reviewAt);
  const valid = t => clock - Date.parse(t) >= 0 && clock - Date.parse(t) <= 120000;
  const snapshots = chains.filter(c => c.provider === 'Robinhood' && c.dataSource === 'close' &&
    c.reviewAt === reviewAt && valid(c.asOf)).map(c => ({
      ...c, dataSource:'manual', calls:c.calls.filter(q=>valid(q.quoteAt)), puts:c.puts.filter(q=>valid(q.quoteAt)),
    }));
  const decision = wheelDecision(snapshots,side,clock,costBasis,gate);
  for (const row of decision.rows) row.source = 'historical close';
  return decision;
}

export function termTarget(row) {
  return [TARGET_30D.low, TARGET_30D.high].map(rate => row.collateral * rate / 100 * row.dte / 30);
}
