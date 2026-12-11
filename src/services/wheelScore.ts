// Server copy of the Wheel quality score in public/components/wheelScore.js.
// The two must stay numerically identical; tests/wheelScore.test.ts checks parity across a grid of inputs.

export const GOOD_SCORE = 65;
export const TARGET_30D = {low: 5, high: 10} as const;
export const DELTA_BAND = {low: 0.15, high: 0.30} as const;
export const WEIGHTS = {delta: 35, efficiency: 45, liquidity: 20} as const;

export type WheelFlag = 'delta-unknown' | 'assignment-risk' | 'no-quote' | 'wide-spread' | 'low-liquidity' | 'poor-yield' | 'rich-yield';
export type WheelScoreInput = {
  absDelta: number; return30dPct: number | null; spreadPct: number | null; openInterest: number | null; volume: number | null;
};
export type WheelScore = {score: number; parts: {delta: number; efficiency: number; liquidity: number}; flags: WheelFlag[]};

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function contractReturnPct(credit: number, collateral: number) {
  return finite(credit) && finite(collateral) && collateral > 0 && credit >= 0 ? 100 * credit / collateral : null;
}

/** return30dPct = (Credit / Collateral) * (30 / DTE) * 100 */
export function return30dPct(credit: number, collateral: number, dte: number) {
  const raw = contractReturnPct(credit, collateral);
  return raw !== null && finite(dte) && dte > 0 ? raw * 30 / dte : null;
}

export function spreadPct(bid: number | null, ask: number | null) {
  return finite(bid) && finite(ask) && bid >= 0 && ask > 0 && ask >= bid ? 200 * (ask - bid) / (ask + bid) : null;
}

function deltaPoints(absDelta: number) {
  if (!finite(absDelta) || absDelta < 0) return 0;
  if (absDelta > DELTA_BAND.high) return Math.max(0, WEIGHTS.delta - (absDelta - DELTA_BAND.high) * 250);
  if (absDelta >= DELTA_BAND.low) return WEIGHTS.delta;
  return 25 + 10 * absDelta / DELTA_BAND.low;
}

function efficiencyPoints(pct30: number | null) {
  if (!finite(pct30) || pct30 <= 0) return 0;
  const {low, high} = TARGET_30D;
  if (pct30 < low) return WEIGHTS.efficiency * clamp((pct30 - low / 2) / (low / 2), 0, 1);
  if (pct30 <= high) return WEIGHTS.efficiency;
  return Math.max(15, WEIGHTS.efficiency - (pct30 - high) * 5);
}

function liquidityPoints(spread: number | null, openInterest: number | null, volume: number | null) {
  const spreadPoints = finite(spread) && spread >= 0 ? 10 * clamp((25 - spread) / 20, 0, 1) : 0;
  const oiPoints = finite(openInterest) ? (openInterest >= 100 ? 5 : openInterest >= 10 ? 2.5 : 0) : 0;
  const volumePoints = finite(volume) ? (volume >= 25 ? 5 : volume >= 1 ? 2.5 : 0) : 0;
  return spreadPoints + oiPoints + volumePoints;
}

export function wheelScore({absDelta, return30dPct: pct30, spreadPct: spread, openInterest, volume}: WheelScoreInput): WheelScore {
  const parts = {
    delta: deltaPoints(absDelta),
    efficiency: efficiencyPoints(pct30),
    liquidity: liquidityPoints(spread, openInterest, volume),
  };
  const flags: WheelFlag[] = [];
  if (!finite(absDelta)) flags.push('delta-unknown');
  else if (absDelta > DELTA_BAND.high) flags.push('assignment-risk');
  if (!finite(spread)) flags.push('no-quote');
  else if (spread > 10) flags.push('wide-spread');
  if (!(finite(openInterest) && openInterest >= 10) || !(finite(volume) && volume >= 1)) flags.push('low-liquidity');
  if (!finite(pct30) || pct30 < TARGET_30D.low) flags.push('poor-yield');
  else if (pct30 > TARGET_30D.high) flags.push('rich-yield');
  return {score: Math.round(clamp(parts.delta + parts.efficiency + parts.liquidity, 0, 100)), parts, flags};
}
