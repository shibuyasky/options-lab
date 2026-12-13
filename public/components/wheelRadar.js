import {scanWheelDates, wheelDecision} from './wheelSearch.js';

const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
export const RADAR_MAX = 20;

/** Unique, valid tickers from free text (comma, space or newline separated), capped at RADAR_MAX. */
export function parseWatchlist(text) {
  const words = [...new Set(String(text).toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  const valid = words.filter(word => tickerPattern.test(word));
  return {tickers: valid.slice(0, RADAR_MAX), invalid: words.filter(word => !tickerPattern.test(word)), dropped: Math.max(0, valid.length - RADAR_MAX)};
}

/**
 * One ticker's Radar verdict, at `now`. A pick needs the Wheel match (IV Rank 30–70 or unknown with a warning, |Δ| ≤ 0.30, 1–45 DTE, score ≥ 65)
 * from a live quote still inside its 2-minute window; without one the ticker is "not ranked", never a pick.
 */
export function radarVerdict(decision, now) {
  if (!decision.rows.some(row => row.source === 'live' && row.freshUntil > now)) return {status: 'stale'};
  if (decision.gateNote) return {status: 'gated', note: decision.gateNote};
  const pick = decision.match;
  if (pick && !(pick.source === 'live' && pick.freshUntil > now)) return {status: 'stale'};
  return pick ? {status: 'pick', row: pick, ...(decision.ivWarning ? {note: decision.ivWarning} : {})} : {status: 'none'};
}

/** A rate-limit answer from the API or the market feed behind it. */
export const rateLimited = error => error?.status === 429 || /rate limit/i.test(error?.message ?? '');

/** Picks first, by 30-day yield then score; then tickers without a pick, in watchlist order. */
export function radarRank(results, now) {
  // A ticker with unloaded expirations is never "none" or a pick: the in-target put could be in a missing one.
  const rated = results.map((result, order) => ({...result, order, ...(result.limited ? {status: 'limited'} : !result.decision ? {status: 'error'} :
    result.missing ? {status: 'partial'} : radarVerdict(result.decision, now))}));
  const picks = rated.filter(r => r.status === 'pick').sort((a, b) => b.row.monthly - a.row.monthly || b.row.score - a.row.score || a.order - b.order);
  return [...picks, ...rated.filter(r => r.status !== 'pick').sort((a, b) => a.order - b.order)];
}

/** Scan each ticker's 0–45 DTE puts, two tickers at a time (each scan loads two expirations at a time).
 * A rate limit stops new tickers; the rest are reported as limited instead of each failing in turn. */
export async function scanRadar(tickers, load, signal, onResult, ivRanks = new Map()) {
  let index = 0, limited = false;
  const report = result => { signal.throwIfAborted(); onResult(result); };
  async function worker() {
    while (index < tickers.length && !limited) {
      signal.throwIfAborted();
      const ticker = tickers[index++];
      let result;
      try {
        let throttled = false;
        const loadOne = date => load(ticker, date).catch(error => { throttled ||= rateLimited(error); throw error; });
        const first = await loadOne(null);
        const scan = await scanWheelDates(first, loadOne, signal);
        limited ||= throttled;
        result = {ticker, decision: wheelDecision(scan.chains, 'PUT', Date.now(), null, {ivRank: ivRanks.get(ticker) ?? null}), missing: scan.missing.length};
      } catch (error) {
        signal.throwIfAborted();
        limited ||= rateLimited(error);
        result = {ticker, error: true};
      }
      report(result);
    }
  }
  await Promise.all([worker(), worker()]);
  for (const ticker of tickers.slice(index)) report({ticker, limited: true});
}
