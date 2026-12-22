// Early Profit Velocity & Price-Shock Exit Advisor. Pure display logic for open short puts and calls; it never trades.
const DAY = 86400000;
const finite = v => typeof v === 'number' && Number.isFinite(v);
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Penny quotes land exactly on a threshold, where floating point would read 34.99999999999999%.
const tidy = v => Math.round(v * 1e9) / 1e9;
const usd = v => '$' + Math.round(v).toLocaleString('en-US');

/**
 * trade: {kind, strike, entry (credit/share), buyback (ask/share, fresh only), opened, expiration, today (YYYY-MM-DD, New York),
 * contracts, riskBasis (put strike or call share price), priorMark?}. Returns null when the inputs cannot support a number.
 */
export function earlyExit(trade, {profitTakeTargetPct = 50, shockWindowDays = 7} = {}) {
  const {entry, buyback, strike, expiration, today, contracts = 1, riskBasis = trade.kind === 'PUT' ? strike : null} = trade;
  if (!finite(entry) || entry <= 0 || !finite(buyback) || buyback <= 0 || !finite(riskBasis) || riskBasis <= 0 || !expiration || !today) return null;
  const remainingDte = Math.max(0, days(today, expiration));
  if (!Number.isFinite(remainingDte)) return null;
  const profitCapturedPct = tidy((entry - buyback) / entry * 100);
  const remainingPace30d = buyback / riskBasis * 30 / Math.max(remainingDte, 1) * 100;
  const out = {profitCapturedPct, profitUsd: (entry - buyback) * 100 * contracts, remainingDte, remainingPace30d,
    rawDaysHeld: null, daysHeld: null, originalDte: null, timeElapsedPct: null, velocityRatio: null, entryPace30d: null,
    oneDayOptionDropPct: finite(trade.priorMark) && trade.priorMark > 0 ? tidy((trade.priorMark - buyback) / trade.priorMark * 100) : null,
    signal: null, rules: [], recommendation: null, reason: ''};
  const held = trade.opened ? days(trade.opened, today) : NaN;
  // Brokers send no open date, so velocity stays unknown (shown as —) rather than guessed.
  if (!Number.isFinite(held) || held < 0) return out;
  out.rawDaysHeld = held;
  out.daysHeld = Math.max(1, held);
  out.originalDte = Math.max(1, days(trade.opened, expiration));
  out.timeElapsedPct = clamp(out.daysHeld / out.originalDte * 100, 1, 100);
  out.velocityRatio = tidy(profitCapturedPct / out.timeElapsedPct);
  out.entryPace30d = entry / riskBasis * 30 / out.originalDte * 100;
  // Under 4 DTE the expiration and assignment alerts own the contract.
  if (remainingDte < 4 || profitCapturedPct <= 0) return out;
  const long = out.originalDte >= 14, p = profitCapturedPct, drop = out.oneDayOptionDropPct;
  if (long && out.daysHeld <= 2 && p >= 35) out.rules.push('35% in 2 days');
  if (long && out.daysHeld <= shockWindowDays && p >= profitTakeTargetPct) out.rules.push(profitTakeTargetPct + '% in ' + shockWindowDays + ' days');
  if (drop !== null && drop >= 35 && p >= 40) out.rules.push('one-day drop ' + drop.toFixed(0) + '%');
  if (out.rules.length) out.signal = 'PRICE_SHOCK_EXIT';
  else if (p >= 60 && out.velocityRatio >= 1.75 && tidy(remainingPace30d) <= tidy(out.entryPace30d * .55)) {
    out.signal = 'EARLY_VELOCITY_EXIT';
    out.rules.push('60%+ at ' + out.velocityRatio.toFixed(1) + '× pace');
  }
  if (!out.signal) return out;
  const roll = p >= 35 && p < 70 && remainingDte >= 10 && tidy(remainingPace30d) < tidy(out.entryPace30d * .5);
  const close = p >= 70 || buyback <= .15 || buyback / riskBasis < .0025;
  out.recommendation = close || !roll ? 'CLOSE' : 'ROLL_OR_CLOSE';
  const when = held < 1 ? 'under a day' : held === 1 ? '1 day' : held + ' days';
  out.reason = 'Captured ' + p.toFixed(0) + '% of max profit (+' + usd(out.profitUsd) + ') in ' + when + ' (' + out.velocityRatio.toFixed(1) + '× pace). Holding ' +
    remainingDte + ' more days only pays ' + remainingPace30d.toFixed(1) + '%/30d vs. your ' + out.entryPace30d.toFixed(1) + '%/30d entry pace — ' +
    (out.recommendation === 'CLOSE' ? 'consider closing.' : 'consider closing or rolling.');
  return out;
}

/** Short label for badges: "⚡ 58% in 2d · Close/Roll". */
export const exitBadge = e => '⚡ ' + e.profitCapturedPct.toFixed(0) + '% in ' + (e.rawDaysHeld < 1 ? '<1d' : e.rawDaysHeld + 'd') + ' · ' + (e.recommendation === 'CLOSE' ? 'Close' : 'Close/Roll');
