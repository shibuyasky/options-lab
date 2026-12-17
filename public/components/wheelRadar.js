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
  const rated = results.map((result, order) => ({order, ...result, ...(result.limited ? {status: 'limited'} : !result.decision ? {status: 'error'} :
    result.missing ? {status: 'partial'} : radarVerdict(result.decision, now))}));
  const picks = rated.filter(r => r.status === 'pick').sort((a, b) => b.row.monthly - a.row.monthly || b.row.score - a.row.score || a.order - b.order);
  return [...picks, ...rated.filter(r => r.status !== 'pick').sort((a, b) => a.order - b.order)];
}

// All workers share the longest server cooldown. Abort also cancels pending sleeps.
export function radarRequests(signal, cooldown = {resumeAt:0}) {
  async function ready() {
    signal.throwIfAborted();
    while (cooldown.resumeAt > Date.now()) {
      await new Promise((resolve,reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => {
          signal.removeEventListener('abort',abort);
          resolve();
        },cooldown.resumeAt - Date.now());
        signal.addEventListener('abort',abort,{once:true});
      });
      signal.throwIfAborted();
    }
  }
  return async load => {
    for (let attempt=0; ; attempt++) {
      await ready();
      signal.throwIfAborted();
      try { return await load(); }
      catch (error) {
        if (!rateLimited(error)) throw error;
        const seconds = Number(error.retryAfter);
        const wait = Number.isFinite(seconds) && seconds > 0 ? seconds : 60;
        cooldown.resumeAt = Math.max(cooldown.resumeAt,Date.now()+Math.ceil(wait*1000));
        if (attempt >= 1) throw error;
      }
    }
  };
}

export async function readIvRanks(tickers, signal, api, cooldown, liveMarks) {
  const request = radarRequests(signal, cooldown);
  const ivRanks = new Map();
  for (let i = 0; i < tickers.length; i += 10) {
    try {
      const quotes = (await request(() => api('market/overview?includeClosed=true&symbols=' + encodeURIComponent(tickers.slice(i, i + 10).join(',')), 'GET', signal))).quotes ?? [];
      for (const quote of quotes) {
        if (quote.analyticsSource !== 'simulated') ivRanks.set(quote.symbol, quote.ivRank);
        if (quote.dataSource === 'live') liveMarks?.set(quote.symbol, quote);
      }
    } catch (error) {
      signal.throwIfAborted();
      if (rateLimited(error)) for (const ticker of tickers.slice(i,i+10)) ivRanks.set(ticker,{rateLimited:true});
    }
  }
  return ivRanks;
}

/** Two tickers at a time. A repeated throttle affects only that request. */
export async function scanRadar(tickers, load, signal, onResult, ivRanks = new Map(), cooldown) {
  const request = radarRequests(signal, cooldown);
  let index = 0;
  async function worker() {
    while (index < tickers.length) {
      signal.throwIfAborted();
      const order = index++, ticker = tickers[order];
      if (ivRanks.get(ticker)?.rateLimited) {
        onResult({ticker,order,rateLimited:true,limited:true});
        continue;
      }
      let result;
      try {
        const loadOne = date => request(() => load(ticker,date));
        const first = await loadOne(null);
        const scan = await scanWheelDates(first, loadOne, signal, 45, true);
        result = {ticker, decision: wheelDecision(scan.chains, 'PUT', Date.now(), null, {ivRank: ivRanks.get(ticker) ?? null}), limited: scan.limited, missing: scan.missing.length};
      } catch (error) {
        signal.throwIfAborted();
        result = {ticker, error:true, limited:rateLimited(error)};
      }
      signal.throwIfAborted();
      onResult({...result,order});
    }
  }
  await Promise.all([worker(), worker()]);
}
