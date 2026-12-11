// Covered Call Ceiling & Roll Playbook.
// Browser copy of the playbook helpers in src/services/wheelScore.ts. The two must stay numerically identical;
// tests/wheelScore.test.ts checks parity. Prices are per share except `premium`, which is the credit for one
// contract (bid x 100), as produced by wheelScore.js rateContracts().

const finite = value => typeof value === 'number' && Number.isFinite(value);

export const SHARES_PER_CONTRACT = 100;
export const CEILING_DTE = {min: 21, max: 45};
/** A call counts toward a ceiling when its |delta| is within this distance of the ceiling's target. */
export const CEILING_TOLERANCE = 0.08;
/** A standard monthly expiration beats a weekly whose delta is up to this much closer to the target. */
export const MONTHLY_DELTA_ALLOWANCE = 0.03;
export const CEILINGS = [
  {key: 'low', label: 'Low ceiling', targetDelta: 0.45, hint: 'Max income; shares are the most likely to be called away.'},
  {key: 'medium', label: 'Medium ceiling', targetDelta: 0.28, hint: 'Balanced premium and room for the stock to rise.'},
  {key: 'high', label: 'High ceiling', targetDelta: 0.16, hint: 'Max upside kept; the least premium.'},
];
export const IV_BANDS = {low: 0.20, high: 0.65};
export const ASSIGNMENT_RISK = {maxDte: 2, minExtrinsic: 0.15};
export const ROLL_WAIT_DTE = 45;

export const premiumPerShare = row => finite(row?.premium) && row.premium >= 0 ? row.premium / SHARES_PER_CONTRACT : null;

/** Effective Break-Even = Cost Basis (or Spot) - Premium, per share. */
export function effectiveBreakEven(costBasis, premium) {
  return finite(costBasis) && costBasis > 0 && finite(premium) && premium >= 0 ? costBasis - premium : null;
}

/** FOMO Point = Strike + Premium, per share: above it, holding the shares would have paid more than the call. */
export function fomoPoint(strike, premium) {
  return finite(strike) && strike > 0 && finite(premium) && premium >= 0 ? strike + premium : null;
}

/** IV (decimal): below 20% Low IV (Skip), 20-65% Healthy IV (Prime), above 65% Elevated IV (Caution). */
export function ivQuality(iv) {
  if (!finite(iv) || iv < 0) return null;
  if (iv < IV_BANDS.low) return {key: 'low', label: 'Low IV (Skip)', tone: 'bad', detail: 'IV under 20% pays too little premium for the upside you cap.'};
  if (iv <= IV_BANDS.high) return {key: 'prime', label: 'Healthy IV (Prime)', tone: 'good', detail: 'IV between 20% and 65% is the covered-call sweet spot.'};
  return {key: 'caution', label: 'Elevated IV (Caution)', tone: 'warn', detail: 'IV above 65% usually means the market expects a big move or an event.'};
}

/** Intrinsic = max(0, Spot - Strike) for a call, per share. */
export function callIntrinsic(spot, strike) {
  return finite(spot) && spot > 0 && finite(strike) && strike > 0 ? Math.max(0, spot - strike) : null;
}

/** Mark = bid-ask midpoint, or the bid when there is no usable ask. Null without a positive bid. */
export function optionMark(bid, ask) {
  if (!finite(bid) || bid <= 0) return null;
  return finite(ask) && ask >= bid ? (bid + ask) / 2 : bid;
}

/** Extrinsic = max(0, Mark - Intrinsic), per share. Null when either input is unknown: a missing quote is not evidence time value is gone. */
export function extrinsicPerShare(row) {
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
export function rollGuardrail(row) {
  if (!row) return null;
  const intrinsic = finite(row.intrinsic) ? row.intrinsic : callIntrinsic(row.spot, row.strike);
  if (intrinsic === null || intrinsic <= 0) return null;
  const extrinsic = extrinsicPerShare(row);
  const dte = finite(row.dte) ? row.dte : null;
  if ((dte !== null && dte <= ASSIGNMENT_RISK.maxDte) || (extrinsic !== null && extrinsic < ASSIGNMENT_RISK.minExtrinsic)) {
    const why = dte !== null && dte <= ASSIGNMENT_RISK.maxDte ? dte + ' DTE' : '$' + extrinsic.toFixed(2) + '/sh of time value left';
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
export function isStandardMonthly(expiration) {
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
export function selectCeilings(rows) {
  const picks = new Map();
  for (const row of rows ?? []) {
    if (!finite(row.delta) || !finite(row.dte) || row.dte < CEILING_DTE.min || row.dte > CEILING_DTE.max) continue;
    if (!finite(row.premium) || !(finite(row.bid) && row.bid > 0)) continue;
    const intrinsic = finite(row.intrinsic) ? row.intrinsic : callIntrinsic(row.spot, row.strike);
    if (intrinsic !== 0) continue;
    const abs = Math.abs(row.delta);
    let nearest = null;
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
export function ceilingPlan(row, {costBasis, spot} = {}) {
  const premium = premiumPerShare(row);
  const useCost = finite(costBasis) && costBasis > 0;
  const basis = useCost ? costBasis : finite(spot) && spot > 0 ? spot : null;
  return {
    premium,
    basis,
    basisSource: useCost ? 'cost' : basis !== null ? 'spot' : null,
    breakEven: effectiveBreakEven(basis, premium),
    fomo: fomoPoint(row?.strike, premium),
    upsidePct: finite(spot) && spot > 0 && finite(row?.strike) ? 100 * (row.strike - spot) / spot : null,
    monthly: isStandardMonthly(row?.expiration),
    iv: ivQuality(row?.iv),
    guardrail: rollGuardrail(row),
  };
}

/** ITM calls that trip a roll guardrail: most urgent first (assignment risk, roll, wait), then nearest expiry. */
export function rollChecks(rows) {
  const order = {'assignment-risk': 0, roll: 1, wait: 2};
  return (rows ?? []).map(row => ({row, guardrail: rollGuardrail(row)})).filter(item => item.guardrail !== null)
    .sort((a, b) => order[a.guardrail.key] - order[b.guardrail.key] || (a.row.dte ?? 0) - (b.row.dte ?? 0) || a.row.strike - b.row.strike);
}
