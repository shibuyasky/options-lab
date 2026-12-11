// Covered Call Ceiling & Roll Playbook.
// Pure functions used by the Wheel terminal and tests/coveredCallPlaybook.test.ts.
// Rows are the rated contracts from wheelScore.js rateContracts(): premium is the credit for one
// contract (bid x 100), intrinsic is per share, iv is a decimal, dte is calendar days.

const finite = value => typeof value === 'number' && Number.isFinite(value);

export const SHARES_PER_CONTRACT = 100;
export const CEILING_DTE = {min: 21, max: 45};
/** A call counts toward a ceiling when its |delta| is within this distance of the ceiling's target. */
export const CEILING_TOLERANCE = 0.08;
export const CEILINGS = [
  {key: 'low', label: 'Low ceiling', targetDelta: 0.45, hint: 'Most premium; shares are the most likely to be called away.'},
  {key: 'medium', label: 'Medium ceiling', targetDelta: 0.28, hint: 'Balanced premium and room for the stock to rise.'},
  {key: 'high', label: 'High ceiling', targetDelta: 0.16, hint: 'Least premium; the most upside kept before shares are called.'},
];
export const IV_BANDS = {low: 0.20, high: 0.65};
export const ASSIGNMENT_RISK = {maxDte: 2, minExtrinsic: 0.15};
export const ROLL_WAIT_DTE = 45;

export const premiumPerShare = row => finite(row?.premium) && row.premium >= 0 ? row.premium / SHARES_PER_CONTRACT : null;

/** Effective Break-Even = Cost Basis - Premium (per share). */
export function effectiveBreakEven(costBasis, premium) {
  return finite(costBasis) && costBasis > 0 && finite(premium) && premium >= 0 ? costBasis - premium : null;
}

/** FOMO Point = Strike + Premium (per share): above this price, holding the shares would have paid more than the call. */
export function fomoPoint(strike, premium) {
  return finite(strike) && strike > 0 && finite(premium) && premium >= 0 ? strike + premium : null;
}

/** IV (decimal) below 20% is Low/Skip, 20-65% is Prime, above 65% is Caution. */
export function ivBadge(iv) {
  if (!finite(iv) || iv < 0) return null;
  if (iv < IV_BANDS.low) return {key: 'low', label: 'Low IV · Skip', tone: 'bad', detail: 'IV under 20% pays too little premium for the upside you cap.'};
  if (iv <= IV_BANDS.high) return {key: 'prime', label: 'Prime IV', tone: 'good', detail: 'IV between 20% and 65% is the covered-call sweet spot.'};
  return {key: 'caution', label: 'Caution · High IV', tone: 'warn', detail: 'IV above 65% usually means the market expects a big move or an event.'};
}

/**
 * Time value per share: option mid (or bid when there is no usable ask) minus intrinsic value.
 * Null without a positive bid: a missing quote is not evidence that time value is gone.
 */
export function extrinsicPerShare(row) {
  const {bid, ask, intrinsic} = row ?? {};
  if (!finite(intrinsic) || !finite(bid) || bid <= 0) return null;
  const mark = finite(ask) && ask >= bid ? (bid + ask) / 2 : bid;
  return Math.max(0, mark - intrinsic);
}

/**
 * ITM roll guardrail for a short call. Returns null when the call is out of the money,
 * its moneyness is unknown, or no rule applies.
 */
export function rollGuardrail(row) {
  if (!finite(row?.intrinsic) || row.intrinsic <= 0) return null;
  const extrinsic = extrinsicPerShare(row);
  const dte = finite(row.dte) ? row.dte : null;
  if ((dte !== null && dte <= ASSIGNMENT_RISK.maxDte) || (extrinsic !== null && extrinsic < ASSIGNMENT_RISK.minExtrinsic)) {
    const why = dte !== null && dte <= ASSIGNMENT_RISK.maxDte ? dte + ' DTE' : '$' + extrinsic.toFixed(2) + '/sh of time value left';
    return {key: 'assignment-risk', tone: 'bad', label: 'High early-assignment risk',
      detail: 'In the money with ' + why + ': expect assignment soon. Roll now or be ready to deliver shares.'};
  }
  if (dte !== null && dte > ROLL_WAIT_DTE) {
    return {key: 'wait', tone: 'warn', label: 'Wait before rolling',
      detail: 'In the money but ' + dte + ' DTE: time value still guards against early assignment. Rolling this early usually costs a debit, so wait.'};
  }
  return null;
}

/**
 * Pick one out-of-the-money call per ceiling from 21-45 DTE contracts. Each call is matched to its nearest
 * ceiling target (within CEILING_TOLERANCE), so no call fills two ceilings. Within a ceiling, calls that pass
 * every quote check win, then the closest delta, then the higher Wheel score.
 */
export function selectCeilings(rows) {
  const picks = new Map();
  for (const row of rows ?? []) {
    if (!finite(row.delta) || !finite(row.dte) || row.dte < CEILING_DTE.min || row.dte > CEILING_DTE.max) continue;
    if (!finite(row.premium) || !(row.bid > 0) || row.intrinsic !== 0) continue;
    const abs = Math.abs(row.delta);
    let nearest = null;
    for (const ceiling of CEILINGS) {
      const gap = Math.abs(abs - ceiling.targetDelta);
      if (gap <= CEILING_TOLERANCE + 1e-9 && (!nearest || gap < nearest.gap)) nearest = {ceiling, gap};
    }
    if (!nearest) continue;
    const candidate = {row, gap: nearest.gap, failed: row.reasons?.length ? 1 : 0};
    const current = picks.get(nearest.ceiling.key);
    const better = !current || candidate.failed < current.failed ||
      (candidate.failed === current.failed && (candidate.gap < current.gap - 1e-9 ||
        (Math.abs(candidate.gap - current.gap) <= 1e-9 && (row.score ?? 0) > (current.row.score ?? 0))));
    if (better) picks.set(nearest.ceiling.key, candidate);
  }
  return CEILINGS.map(ceiling => ({...ceiling, row: picks.get(ceiling.key)?.row ?? null}));
}

/**
 * Numbers for one ceiling card. Uses costBasis when given, otherwise today's spot as a stand-in
 * (basisSource tells the UI which one it used).
 */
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
    iv: ivBadge(row?.iv),
    guardrail: rollGuardrail(row),
  };
}

/** ITM calls in the chain that trip a roll guardrail, most urgent first. */
export function rollChecks(rows) {
  const order = {'assignment-risk': 0, wait: 1};
  return (rows ?? []).map(row => ({row, guardrail: rollGuardrail(row)})).filter(item => item.guardrail)
    .sort((a, b) => order[a.guardrail.key] - order[b.guardrail.key] || (a.row.dte ?? 0) - (b.row.dte ?? 0) || a.row.strike - b.row.strike);
}
