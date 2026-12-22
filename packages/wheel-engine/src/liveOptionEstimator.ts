import {blackScholes, riskFreeRate} from './blackScholes.ts';

// Moves the last chain quote with a live stock price between chain refreshes. Display and screening only:
// estimated marks must never be written to Monday entry marks or settlement.

export type Kind = 'PUT' | 'CALL';
export interface AnchorQuote {
  kind: Kind; strike: number; bid: number; ask: number;
  delta?: number | null; gamma?: number | null; theta?: number | null; iv?: number | null;
}
export interface ChainAnchor {
  isRealtime: boolean;
  anchorSpotPrice: number;
  /** Years to expiry at the chain capture and now. */
  yearsAtAnchor: number;
  yearsNow: number;
  anchorSessionDate?: string;
  sessionDate?: string;
  calendarDte?: number;
}
export interface Estimate {
  bid: number; ask: number; mark: number; delta: number | null;
  pricingSource: 'live' | 'live_estimated';
  isEstimated: boolean;
  method: 'pass_through' | 'delta_gamma' | 'black_scholes';
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// Standard option ticks: $0.01 under $3, $0.05 above (penny-pilot names quote finer; this rounds conservatively).
const tick = (price: number) => price < 3 ? .01 : .05;
const round = (price: number, way: 'near' | 'up' | 'down' = 'near') => {
  const t = tick(price), n = price / t, f = way === 'up' ? Math.ceil(n - 1e-9) : way === 'down' ? Math.floor(n + 1e-9) : Math.round(n);
  return Math.round(f * t * 100) / 100;
};
const price = (kind: Kind, spot: number, strike: number, years: number, iv: number) =>
  blackScholes(kind, {spot, strike, years, volatility: iv, riskFreeRate});

/** Implied volatility from a mark by bisection, or null when the mark is outside the model's range. */
export function impliedVol(kind: Kind, spot: number, strike: number, years: number, mark: number) {
  let lo = .01, hi = 5;
  const at = (iv: number) => price(kind, spot, strike, years, iv).price;
  if (!(mark > at(lo) && mark < at(hi))) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) > mark) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

/** Returns null when the anchor cannot support an estimate (crossed, zero or missing quote, no live spot). */
export function estimateMark(q: AnchorQuote, chain: ChainAnchor, spotLive: number): Estimate | null {
  const {kind, strike, bid, ask} = q, put = kind === 'PUT';
  if (![bid, ask, strike, spotLive, chain.anchorSpotPrice].every(finite) || bid < 0 || ask <= 0 || bid > ask || strike <= 0 || spotLive <= 0 || chain.anchorSpotPrice <= 0) return null;
  const mark0 = (bid + ask) / 2;
  // A real-time chain is already the market: hand it back untouched.
  if (chain.isRealtime) return {bid, ask, mark: mark0, delta: finite(q.delta) ? q.delta : null, pricingSource: 'live', isEstimated: false, method: 'pass_through'};
  if (chain.anchorSessionDate !== chain.sessionDate ||
      ![chain.yearsAtAnchor, chain.yearsNow].every(t => finite(t) && t > 0) ||
      !((chain.calendarDte ?? chain.yearsNow * 365) >= 1)) return null;
  // Never manufacture a market across a very wide spread. A zero bid stays zero.
  if (bid > 0 && (ask - bid) / mark0 > .20) return null;
  const elapsedDays = Math.max(0, (chain.yearsAtAnchor - chain.yearsNow) * 365);
  const s0 = chain.anchorSpotPrice, dS = spotLive - s0, movePct = Math.abs(dS / s0);
  let raw: number, delta: number | null, method: Estimate['method'];
  if (movePct <= .025 && finite(q.delta) && finite(q.gamma) && q.gamma >= 0 &&
      (elapsedDays === 0 || finite(q.theta))) {
    // Theta is the signed change in option value per calendar day.
    raw = mark0 + q.delta * dS + .5 * q.gamma * dS * dS + (q.theta ?? 0) * elapsedDays;
    delta = Math.round((q.delta + q.gamma * dS) * 1e12) / 1e12;
    method = 'delta_gamma';
  } else {
    const iv = finite(q.iv) && q.iv > 0 ? q.iv : impliedVol(kind, s0, strike, chain.yearsAtAnchor, mark0);
    if (iv === null) return null;
    const anchorModel = price(kind, s0, strike, chain.yearsAtAnchor, iv), now = price(kind, spotLive, strike, chain.yearsNow, iv);
    // Keep the anchor's model-vs-market gap at dS = 0 (no jump), fading it as the move grows.
    const damp = 1 / (1 + (movePct / .05) ** 2);
    raw = now.price + (mark0 - anchorModel.price) * damp;
    delta = now.delta;
    method = 'black_scholes';
  }
  if (!finite(raw) || !finite(delta)) return null;
  const intrinsic = Math.max(0, put ? strike - spotLive : spotLive - strike);
  const low = round(Math.max(.01, intrinsic), 'up'), high = Math.max(low, round(put ? strike : spotLive, 'down'));
  if (high > (put ? strike : spotLive)) return null; // No valid tick inside the bounds.
  const mark = clamp(round(clamp(raw, low, high)), low, high);
  const half = (ask - bid) / 2;
  const estBid = bid === 0 ? 0 : Math.min(mark, Math.max(low, round(mark - half, 'down')));
  const estAsk = Math.min(high, Math.max(mark, round(mark + half, 'up')));
  if (delta !== null) delta = put ? clamp(delta, -.99, -.01) : clamp(delta, .01, .99);
  return {bid: estBid, ask: estAsk, mark, delta, pricingSource: 'live_estimated', isEstimated: true, method};
}
