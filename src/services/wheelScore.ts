// Server copy of the Wheel quality score in public/components/wheelScore.js.
// The two must stay numerically identical; tests/wheelScore.test.ts checks parity across a grid of inputs.

export const GOOD_SCORE = 65;
export const TARGET_30D = {low: 5, high: 10} as const;
// IV Rank outside this band is flagged, never blocked: as a gate it did not help on real quotes (docs/obsidian/research/11-ivr-gate-real-quotes-results.md).
export const IVR_BAND = {low: 30, high: 70} as const;
export const ivrInBand = (ivRank: number | null | undefined): ivRank is number =>
  typeof ivRank === 'number' && Number.isFinite(ivRank) && ivRank >= IVR_BAND.low && ivRank <= IVR_BAND.high;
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

// ---------------------------------------------------------------------------------------------
// Covered Call Ceiling & Roll Playbook. Server copy of public/components/coveredCallPlaybook.js;
// tests/wheelScore.test.ts checks the two stay numerically identical.
// Prices are per share except `premium`, which is the credit for one contract (bid x 100).
// ---------------------------------------------------------------------------------------------

export const SHARES_PER_CONTRACT = 100;
export const CEILING_DTE = {min: 21, max: 45} as const;
/** A call counts toward a ceiling when its |delta| is within this distance of the ceiling's target. */
export const CEILING_TOLERANCE = 0.08;
/** A standard monthly expiration beats a weekly whose delta is up to this much closer to the target. */
export const MONTHLY_DELTA_ALLOWANCE = 0.03;
export type CeilingKey = 'low' | 'medium' | 'high';
export const CEILINGS: readonly {key: CeilingKey; label: string; targetDelta: number; hint: string}[] = [
  {key: 'low', label: 'Low ceiling', targetDelta: 0.45, hint: 'Max income; shares are the most likely to be called away.'},
  {key: 'medium', label: 'Medium ceiling', targetDelta: 0.28, hint: 'Balanced premium and room for the stock to rise.'},
  {key: 'high', label: 'High ceiling', targetDelta: 0.16, hint: 'Max upside kept; the least premium.'},
];
export const IV_BANDS = {low: 0.20, high: 0.65} as const;
export const ASSIGNMENT_RISK = {maxDte: 2, minExtrinsic: 0.15} as const;
export const ROLL_WAIT_DTE = 45;

export type IvQuality = {key: 'low' | 'prime' | 'caution'; label: string; tone: 'good' | 'warn' | 'bad'; detail: string};
export type RollGuardrail = {key: 'assignment-risk' | 'wait' | 'roll'; label: string; tone: 'good' | 'warn' | 'bad'; detail: string};
export type PlaybookCall = {
  strike: number; delta?: number | null; dte?: number | null; expiration?: string; bid?: number | null; ask?: number | null;
  premium?: number | null; intrinsic?: number | null; spot?: number | null; iv?: number | null; score?: number; reasons?: string[];
};

export const premiumPerShare = (row: {premium?: number | null} | null | undefined) =>
  finite(row?.premium) && row.premium >= 0 ? row.premium / SHARES_PER_CONTRACT : null;

/** Effective Break-Even = Cost Basis (or Spot) - Premium, per share. */
export function effectiveBreakEven(costBasis: number | null | undefined, premium: number | null | undefined) {
  return finite(costBasis) && costBasis > 0 && finite(premium) && premium >= 0 ? costBasis - premium : null;
}

/** FOMO Point = Strike + Premium, per share: above it, holding the shares would have paid more than the call. */
export function fomoPoint(strike: number | null | undefined, premium: number | null | undefined) {
  return finite(strike) && strike > 0 && finite(premium) && premium >= 0 ? strike + premium : null;
}

/** IV (decimal): below 20% Low IV (Skip), 20-65% Healthy IV (Prime), above 65% Elevated IV (Caution). */
export function ivQuality(iv: number | null | undefined): IvQuality | null {
  if (!finite(iv) || iv < 0) return null;
  if (iv < IV_BANDS.low) return {key: 'low', label: 'Low IV (Skip)', tone: 'bad', detail: 'IV under 20% pays too little premium for the upside you cap.'};
  if (iv <= IV_BANDS.high) return {key: 'prime', label: 'Healthy IV (Prime)', tone: 'good', detail: 'IV between 20% and 65% is the covered-call sweet spot.'};
  return {key: 'caution', label: 'Elevated IV (Caution)', tone: 'warn', detail: 'IV above 65% usually means the market expects a big move or an event.'};
}

/** Intrinsic = max(0, Spot - Strike) for a call, per share. */
export function callIntrinsic(spot: number | null | undefined, strike: number | null | undefined) {
  return finite(spot) && spot > 0 && finite(strike) && strike > 0 ? Math.max(0, spot - strike) : null;
}

/** Mark = bid-ask midpoint, or the bid when there is no usable ask. Null without a positive bid. */
export function optionMark(bid: number | null | undefined, ask: number | null | undefined) {
  if (!finite(bid) || bid <= 0) return null;
  return finite(ask) && ask >= bid ? (bid + ask) / 2 : bid;
}

/** Extrinsic = max(0, Mark - Intrinsic), per share. Null when either input is unknown: a missing quote is not evidence time value is gone. */
export function extrinsicPerShare(row: PlaybookCall | null | undefined) {
  if (!row) return null;
  const intrinsic = finite(row.intrinsic) ? row.intrinsic : callIntrinsic(row.spot, row.strike);
  const mark = optionMark(row.bid, row.ask);
  return intrinsic === null || mark === null ? null : Math.max(0, mark - intrinsic);
}

/**
 * ITM roll guardrail for a short call. Null when out of the money or moneyness is unknown.
 * 1. ITM and (DTE <= 2 or extrinsic < $0.15/sh): high early-assignment risk.
 * 2. ITM and DTE > 45: wait; rolling this early usually costs a net debit.
 * 3. Otherwise ITM: roll up and out to 21-45 DTE for a net credit, never down in strike for upfront cash.
 */
export function rollGuardrail(row: PlaybookCall | null | undefined): RollGuardrail | null {
  if (!row) return null;
  const intrinsic = finite(row.intrinsic) ? row.intrinsic : callIntrinsic(row.spot, row.strike);
  if (intrinsic === null || intrinsic <= 0) return null;
  const extrinsic = extrinsicPerShare(row);
  const dte = finite(row.dte) ? row.dte : null;
  if ((dte !== null && dte <= ASSIGNMENT_RISK.maxDte) || (extrinsic !== null && extrinsic < ASSIGNMENT_RISK.minExtrinsic)) {
    const why = dte !== null && dte <= ASSIGNMENT_RISK.maxDte ? dte + ' DTE' : '$' + extrinsic!.toFixed(2) + '/sh of time value left';
    return {key: 'assignment-risk', tone: 'bad', label: 'High early-assignment risk',
      detail: 'In the money with ' + why + ': expect assignment soon. Roll up and out now for a net credit, or be ready to deliver shares.'};
  }
  if (dte !== null && dte > ROLL_WAIT_DTE) {
    return {key: 'wait', tone: 'warn', label: 'Wait before rolling',
      detail: 'In the money but ' + dte + ' DTE: time value still guards against early assignment. Rolling this early usually costs a net debit, so wait.'};
  }
  return {key: 'roll', tone: 'good', label: 'Roll up and out for a credit',
    detail: 'In the money: roll up and out to ' + CEILING_DTE.min + '–' + CEILING_DTE.max + ' DTE for a net credit. Don\'t roll down in strike for upfront cash; that locks in the loss on your shares.'};
}

/** Standard monthly expiration: the third Friday of the month (YYYY-MM-DD). Holiday-shifted Thursday expirations are not detected. */
export function isStandardMonthly(expiration: string | null | undefined) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(expiration ?? '');
  if (!match) return false;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, day));
  return date.getUTCDate() === day && date.getUTCDay() === 5 && day >= 15 && day <= 21;
}

/**
 * Pick one out-of-the-money call per ceiling from 21-45 DTE contracts with a bid. Each call is matched to its
 * nearest ceiling target (within CEILING_TOLERANCE), so no call fills two ceilings. Within a ceiling, calls that
 * pass every quote check win; then the closest delta, where a standard monthly gets MONTHLY_DELTA_ALLOWANCE of
 * credit; then the higher Wheel score.
 */
export function selectCeilings<T extends PlaybookCall>(rows: readonly T[] | null | undefined) {
  const picks = new Map<CeilingKey, {row: T; gap: number; rank: number; failed: number}>();
  for (const row of rows ?? []) {
    if (!finite(row.delta) || !finite(row.dte) || row.dte < CEILING_DTE.min || row.dte > CEILING_DTE.max) continue;
    if (!finite(row.premium) || !(finite(row.bid) && row.bid > 0)) continue;
    const intrinsic = finite(row.intrinsic) ? row.intrinsic : callIntrinsic(row.spot, row.strike);
    if (intrinsic !== 0) continue;
    const abs = Math.abs(row.delta);
    let nearest: {key: CeilingKey; gap: number} | null = null;
    for (const ceiling of CEILINGS) {
      const gap = Math.abs(abs - ceiling.targetDelta);
      if (gap <= CEILING_TOLERANCE + 1e-9 && (!nearest || gap < nearest.gap)) nearest = {key: ceiling.key, gap};
    }
    if (!nearest) continue;
    const candidate = {row, gap: nearest.gap, rank: nearest.gap - (isStandardMonthly(row.expiration) ? MONTHLY_DELTA_ALLOWANCE : 0),
      failed: row.reasons?.length ? 1 : 0};
    const current = picks.get(nearest.key);
    const better = !current || candidate.failed < current.failed ||
      (candidate.failed === current.failed && (candidate.rank < current.rank - 1e-9 ||
        (Math.abs(candidate.rank - current.rank) <= 1e-9 && (row.score ?? 0) > (current.row.score ?? 0))));
    if (better) picks.set(nearest.key, candidate);
  }
  return CEILINGS.map(ceiling => ({...ceiling, row: picks.get(ceiling.key)?.row ?? null}));
}

/** Numbers for one ceiling. Uses costBasis when given, otherwise spot (basisSource says which). */
export function ceilingPlan(row: PlaybookCall | null | undefined, {costBasis, spot}: {costBasis?: number | null; spot?: number | null} = {}) {
  const premium = premiumPerShare(row);
  const useCost = finite(costBasis) && costBasis > 0;
  const basis = useCost ? costBasis : finite(spot) && spot > 0 ? spot : null;
  return {
    premium,
    basis,
    basisSource: (useCost ? 'cost' : basis !== null ? 'spot' : null) as 'cost' | 'spot' | null,
    breakEven: effectiveBreakEven(basis, premium),
    fomo: fomoPoint(row?.strike, premium),
    upsidePct: finite(spot) && spot > 0 && finite(row?.strike) ? 100 * (row.strike - spot) / spot : null,
    monthly: isStandardMonthly(row?.expiration),
    iv: ivQuality(row?.iv),
    guardrail: rollGuardrail(row),
  };
}

/** ITM calls that trip a roll guardrail: most urgent first (assignment risk, roll, wait), then nearest expiry. */
export function rollChecks<T extends PlaybookCall>(rows: readonly T[] | null | undefined) {
  const order = {'assignment-risk': 0, roll: 1, wait: 2} as const;
  return (rows ?? []).map(row => ({row, guardrail: rollGuardrail(row)}))
    .filter((item): item is {row: T; guardrail: RollGuardrail} => item.guardrail !== null)
    .sort((a, b) => order[a.guardrail.key] - order[b.guardrail.key] || (a.row.dte ?? 0) - (b.row.dte ?? 0) || a.row.strike - b.row.strike);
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

/** A call within this percent below spot counts as near the money for roll planning. */
export const NEAR_ITM_PCT = 3;
const cents = (value: number) => Math.round(value * 100) / 100;
export type RollWarning = {key: 'no-quote' | 'wait' | 'source-quote' | 'down' | 'debit'; tone: 'bad' | 'warn'; detail: string};
export type RollCandidate<T extends PlaybookCall> = {
  row: T; strike: number; expiration: string; dte: number; credit: number; buyBack: number; net: number; netContract: number;
  kind: 'credit' | 'debit'; strikeGain: number; issues: string[]; upsidePct: number | null; fomo: number | null; annualizedPct: number | null;
};

export function rollSources<T extends PlaybookCall>(rows: readonly T[] | null | undefined, spot?: number | null) {
  return (rows ?? []).filter(row => {
    const price = finite(row?.spot) ? row.spot : spot;
    return finite(price) && price > 0 && finite(row?.strike) && row.strike > 0 && finite(row?.ask) && row.ask > 0 &&
      row.strike <= price * (1 + NEAR_ITM_PCT / 100);
  }).sort((a, b) => (a.dte ?? 0) - (b.dte ?? 0) || a.strike - b.strike).slice(0, 40);
}

export function rollCandidates<T extends PlaybookCall>(current: PlaybookCall | null | undefined, rows: readonly T[] | null | undefined,
  {spot}: {spot?: number | null} = {}) {
  const warnings: RollWarning[] = [];
  const price = finite(spot) && spot > 0 ? spot : finite(current?.spot) && current.spot > 0 ? current.spot : null;
  if (!current || !finite(current.strike) || !finite(current.ask) || current.ask <= 0)
    return {candidates: [] as RollCandidate<T>[], excludedDown: 0, warnings: [{key: 'no-quote', tone: 'bad', detail: 'No ask to buy back the current call, so a roll cannot be priced.'}] as RollWarning[]};
  const ask = current.ask;
  const currentDte = finite(current.dte) ? Math.max(0, current.dte) : 0;
  if (currentDte > ROLL_WAIT_DTE) warnings.push({key: 'wait', tone: 'warn',
    detail: currentDte + ' DTE remain. Time value still guards against assignment; rolling this early usually costs a net debit, so wait.'});
  let excludedDown = 0;
  const candidates: RollCandidate<T>[] = [];
  for (const row of rows ?? []) {
    if (!finite(row?.strike) || !finite(row.dte) || row.dte < CEILING_DTE.min || row.dte > CEILING_DTE.max) continue;
    if (!(typeof row.expiration === 'string' && typeof current.expiration === 'string' && row.expiration > current.expiration)) continue;
    if (!finite(row.bid) || row.bid <= 0) continue;
    if (row.strike < current.strike) { excludedDown++; continue; }
    const extraDays = row.dte - currentDte;
    if (extraDays <= 0) continue;
    const net = cents(row.bid - ask);
    candidates.push({row, strike: row.strike, expiration: row.expiration, dte: row.dte, credit: row.bid, buyBack: ask,
      net, netContract: cents(net * SHARES_PER_CONTRACT), kind: net >= 0 ? 'credit' : 'debit', strikeGain: cents(row.strike - current.strike),
      issues: [...(row.reasons ?? [])],
      upsidePct: price === null ? null : cents(100 * (row.strike - price) / price), fomo: fomoPoint(row.strike, row.bid),
      annualizedPct: price === null ? null : cents(100 * net / price * 365 / extraDays)});
  }
  // Clean quotes first: a stale or wide quote can make a roll look like a credit it would not fill at.
  candidates.sort((a, b) => Number(a.issues.length > 0) - Number(b.issues.length > 0) || (a.kind === b.kind ? 0 : a.kind === 'credit' ? -1 : 1) || b.strike - a.strike || b.net - a.net ||
    a.dte - b.dte);
  if (current.reasons?.length) warnings.push({key: 'source-quote', tone: 'warn',
    detail: 'The buy-back price fails a quote check: ' + current.reasons[0].replace(/\.$/, '') + '. Re-check the ask before rolling.'});
  if (excludedDown) warnings.push({key: 'down', tone: 'warn',
    detail: excludedDown + ' lower-strike calls skipped. Rolling down in strike for cash locks in the loss on your shares.'});
  if (candidates.length && candidates.every(item => item.kind === 'debit')) warnings.push({key: 'debit', tone: 'bad',
    detail: 'Every same-or-higher strike roll in ' + CEILING_DTE.min + '–' + CEILING_DTE.max + ' DTE costs a net debit. Consider letting the shares be called away.'});
  return {candidates: candidates.slice(0, 8), excludedDown, warnings};
}
