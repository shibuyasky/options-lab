import {rateContracts, GOOD_SCORE, TARGET_30D} from './wheelScore.js';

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
        if (chain.symbol !== first.symbol || chain.expiration !== date ||
          chain.dataSource !== first.dataSource || chain.reviewAt !== first.reviewAt ||
          chain.provider !== first.provider || (!chain.calls?.length && !chain.puts?.length)) throw Error();
        chains.push(chain);
      } catch { signal.throwIfAborted(); missing.push(date); }
    }
  }
  await Promise.all([worker(), worker()]);
  return {chains: chains.sort((a,b) => a.expiration.localeCompare(b.expiration)), missing: missing.sort(), total: dates.length};
}

export function wheelDecision(chains, side, now = Date.now(), costBasis = null) {
  const rows = chains.flatMap(chain => rateContracts(chain, side, now).map(row => {
    if (chain.provider === 'Robinhood' && chain.dataSource === 'live' &&
        !(Math.abs(now - Date.parse(chain.asOf)) <= 120000)) {
      row.reasons.push('Underlying trade older than two minutes');
      row.score = Math.min(row.score, 44);
    }
    return {...row, provider:chain.provider};
  }));
  for(const row of rows){
    if(side==='CALL' && Number.isFinite(costBasis) && row.strike<costBasis){
      row.reasons.push('Call strike below your entered share cost basis');
      row.score=Math.min(row.score,44);
    }
  }
  const eligible = rows.filter(r => !r.reasons.length && r.dte > 0 && r.dte <= 45);
  eligible.sort((a,b) => a.gap-b.gap || b.score-a.score || a.spread-b.spread || a.expiration.localeCompare(b.expiration) || a.strike-b.strike);
  const match = eligible.find(r => r.gap === 0 && r.score >= GOOD_SCORE);
  const closest = match ? null : eligible[0];
  return {rows, match, closest};
}

// Use the closing clock only for an explicitly historical comparison. The normal
// decision path rejects the close source. Never pass this result to a ticket.
export function closingComparison(chains, side, costBasis) {
  const reviewAt = chains[0]?.reviewAt;
  const clock = Date.parse(reviewAt);
  const valid = t => clock - Date.parse(t) >= 0 && clock - Date.parse(t) <= 120000;
  const snapshots = chains.filter(c => c.provider === 'Robinhood' && c.dataSource === 'close' &&
    c.reviewAt === reviewAt && valid(c.asOf)).map(c => ({
      ...c, dataSource:'manual', calls:c.calls.filter(q=>valid(q.quoteAt)), puts:c.puts.filter(q=>valid(q.quoteAt)),
    }));
  const {rows,match,closest} = wheelDecision(snapshots,side,clock,costBasis);
  for (const row of rows) row.source = 'historical close';
  return {rows,match,closest};
}

export function termTarget(row) {
  return [TARGET_30D.low, TARGET_30D.high].map(rate => row.collateral * rate / 100 * row.dte / 30);
}
