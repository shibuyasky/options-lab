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
        if (chain.symbol !== first.symbol || chain.expiration !== date || chain.dataSource === 'simulated' && first.dataSource !== 'simulated') throw Error();
        chains.push(chain);
      } catch { signal.throwIfAborted(); missing.push(date); }
    }
  }
  await Promise.all([worker(), worker()]);
  return {chains: chains.sort((a,b) => a.expiration.localeCompare(b.expiration)), missing: missing.sort(), total: dates.length};
}

export function wheelDecision(chains, side, now = Date.now(), costBasis = null) {
  const rows = chains.flatMap(chain => rateContracts(chain, side, now).map(row => ({...row, provider:chain.provider})));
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

export function termTarget(row) {
  return [TARGET_30D.low, TARGET_30D.high].map(rate => row.collateral * rate / 100 * row.dte / 30);
}
