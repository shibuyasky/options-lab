// Wheel quality scoring for cash-secured puts and covered calls.
// Pure functions shared by the Wheel terminal and its tests. The server copy in
// src/services/wheelScore.ts must stay numerically identical (tests/wheelScore.test.ts checks parity).
import {chainContract, rankPuts} from '../csp.js';

export const GOOD_SCORE = 65;
export const TARGET_30D = {low: 5, high: 10};
// IV Rank outside this band is flagged, never blocked: as a gate it did not help on real quotes (docs/obsidian/research/11-ivr-gate-real-quotes-results.md).
export const IVR_BAND = {low: 30, high: 70};
export const ivrInBand = ivRank => Number.isFinite(ivRank) && ivRank >= IVR_BAND.low && ivRank <= IVR_BAND.high;
export const DELTA_BAND = {low: 0.15, high: 0.30};
export const WEIGHTS = {delta: 35, efficiency: 45, liquidity: 20};

const finite = value => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Raw contract return: credit as a percentage of collateral, for the life of the contract. */
export function contractReturnPct(credit, collateral) {
  return finite(credit) && finite(collateral) && collateral > 0 && credit >= 0 ? 100 * credit / collateral : null;
}

/** return30dPct = (Credit / Collateral) * (30 / DTE) * 100 */
export function return30dPct(credit, collateral, dte) {
  const raw = contractReturnPct(credit, collateral);
  return raw !== null && finite(dte) && dte > 0 ? raw * 30 / dte : null;
}

/** Bid-ask spread as a percentage of the midpoint. */
export function spreadPct(bid, ask) {
  return finite(bid) && finite(ask) && bid >= 0 && ask > 0 && ask >= bid ? 200 * (ask - bid) / (ask + bid) : null;
}

// Safety delta band: full credit inside 0.15-0.30; far-OTM keeps most credit (yield scoring covers the low premium);
// every 0.01 of delta above 0.30 costs 2.5 points.
function deltaPoints(absDelta) {
  if (!finite(absDelta) || absDelta < 0) return 0;
  if (absDelta > DELTA_BAND.high) return Math.max(0, WEIGHTS.delta - (absDelta - DELTA_BAND.high) * 250);
  if (absDelta >= DELTA_BAND.low) return WEIGHTS.delta;
  return 25 + 10 * absDelta / DELTA_BAND.low;
}

// Capital and time efficiency: full credit for 5-10% per 30 days, nothing at or below half the floor,
// and a taper above 10% because rich premium usually prices in event or tail risk.
function efficiencyPoints(pct30) {
  if (!finite(pct30) || pct30 <= 0) return 0;
  const {low, high} = TARGET_30D;
  if (pct30 < low) return WEIGHTS.efficiency * clamp((pct30 - low / 2) / (low / 2), 0, 1);
  if (pct30 <= high) return WEIGHTS.efficiency;
  return Math.max(15, WEIGHTS.efficiency - (pct30 - high) * 5);
}

// Liquidity: 10 points for a tight spread (<=5% of mid, zero by 25%), 5 for open interest, 5 for volume.
function liquidityPoints(spread, openInterest, volume) {
  const spreadPoints = finite(spread) && spread >= 0 ? 10 * clamp((25 - spread) / 20, 0, 1) : 0;
  const oiPoints = finite(openInterest) ? (openInterest >= 100 ? 5 : openInterest >= 10 ? 2.5 : 0) : 0;
  const volumePoints = finite(volume) ? (volume >= 25 ? 5 : volume >= 1 ? 2.5 : 0) : 0;
  return spreadPoints + oiPoints + volumePoints;
}

/**
 * Score one contract 0-100.
 * @param {{absDelta:number, return30dPct:number|null, spreadPct:number|null, openInterest:number|null, volume:number|null}} input
 */
export function wheelScore({absDelta, return30dPct: pct30, spreadPct: spread, openInterest, volume}) {
  const parts = {
    delta: deltaPoints(absDelta),
    efficiency: efficiencyPoints(pct30),
    liquidity: liquidityPoints(spread, openInterest, volume),
  };
  const flags = [];
  if (!finite(absDelta)) flags.push('delta-unknown');
  else if (absDelta > DELTA_BAND.high) flags.push('assignment-risk');
  if (!finite(spread)) flags.push('no-quote');
  else if (spread > 10) flags.push('wide-spread');
  if (!(finite(openInterest) && openInterest >= 10) || !(finite(volume) && volume >= 1)) flags.push('low-liquidity');
  if (!finite(pct30) || pct30 < TARGET_30D.low) flags.push('poor-yield');
  else if (pct30 > TARGET_30D.high) flags.push('rich-yield');
  return {score: Math.round(clamp(parts.delta + parts.efficiency + parts.liquidity, 0, 100)), parts, flags};
}

export function scoreTier(score) {
  return score >= 80 ? 'Prime' : score >= GOOD_SCORE ? 'Good' : score >= 45 ? 'Marginal' : 'Avoid';
}

export const scoreTone = score => score >= GOOD_SCORE ? 'good' : score >= 45 ? 'warn' : 'bad';

const money = value => (value < 0 ? '-$' : '$') + Math.abs(value).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const pct = value => finite(value) ? value.toFixed(2) + '%' : 'unknown';
const contractName = (row, side) => money(row.strike) + ' ' + (side === 'PUT' ? 'put' : 'call') + ' expiring ' + row.expiration;

/** Two plain-English sentences on why this is the contract to take. */
export function explainBest(row, side) {
  const collateral = side === 'PUT' ? 'reserved cash' : 'covering shares';
  const first = 'The ' + contractName(row, side) + ' pays ' + money(row.premium) + ' on ' + money(row.collateral) + ' of ' + collateral +
    ', a ' + pct(row.actual) + ' contract return that works out to ' + pct(row.monthly) + ' per 30 days' +
    (row.flags.includes('poor-yield') ? ', a thin premium for the capital' : row.flags.includes('rich-yield') ? ', rich enough that the market may expect a big move' : '') + '.';
  const thin = row.flags.includes('wide-spread') || row.flags.includes('low-liquidity');
  const second = 'Its ' + Math.abs(row.delta).toFixed(2) + (row.deltaSource === 'estimated_bs' ? ' estimated' : '') + ' delta ' +
    (row.flags.includes('assignment-risk') ? 'is above the 0.30 safety line' : 'sits in the safety band') + ' and the ' +
    pct(row.spread) + ' bid-ask spread with ' + (row.openInterest ?? 0).toLocaleString('en-US') + ' open interest ' + (thin ? 'make a fill near the quote less certain.' : 'means a fill near the quote is realistic.');
  return first + ' ' + second;
}

const flaws = {
  'assignment-risk': row => 'its ' + Math.abs(row.delta).toFixed(2) + ' delta is above the 0.30 safety line, so assignment is more likely than the premium pays for',
  'no-quote': () => 'it has no usable two-sided quote, so the credit shown may not be fillable',
  'wide-spread': row => 'the ' + pct(row.spread) + ' bid-ask spread means you give up a large share of the credit just to get filled',
  'low-liquidity': row => 'open interest of ' + (row.openInterest ?? 0) + ' and volume of ' + (row.volume ?? 0) + ' make it hard to enter or exit at a fair price',
  'poor-yield': row => 'it earns only ' + pct(row.monthly) + ' per 30 days, a thin premium for the capital it ties up',
  'rich-yield': row => 'its ' + pct(row.monthly) + ' per 30 days is unusually rich, which usually means the market expects a big move',
  'delta-unknown': () => 'it has no reported delta, so its assignment risk cannot be judged',
};
const flawOrder = ['assignment-risk', 'no-quote', 'wide-spread', 'low-liquidity', 'poor-yield', 'rich-yield', 'delta-unknown'];

/** Two plain-English sentences on why to avoid this contract, or only the first when `brief`. */
export function explainWorst(row, side, brief = false) {
  const found = flawOrder.filter(flag => row.flags.includes(flag));
  const primary = found[0] ? flaws[found[0]](row) : (row.reasons?.[0] ?? 'it scores poorly on delta, yield and liquidity').replace(/^./, c => c.toLowerCase());
  const secondary = found[1] ? 'On top of that, ' + flaws[found[1]](row) + '.' :
    row.reasons?.length ? 'It also fails a quote check: ' + row.reasons[0].replace(/\.$/, '') + '.' :
    'Of every priced contract here it has the lowest strict gate score, so other strikes give a better trade-off.';
  return 'Skip the ' + contractName(row, side) + ' (strict gate ' + row.score + '): ' + primary + '.' + (brief ? '' : ' ' + secondary);
}

/**
 * Dollar outcome for one contract at expiration under three scenarios.
 * A covered call that is called away is measured against the original cost basis when one is given,
 * otherwise against today's share price. The adverse case is always a mark-to-market move from today.
 */
export function outcomeScenarios(row, side, spot, shock = 0.20, costBasis = null) {
  const premium = row.premium;
  if (!finite(premium) || !finite(spot) || spot <= 0) return [];
  const shares = 100;
  const lowSpot = spot * (1 - shock);
  if (side === 'PUT') {
    return [
      {key: 'favorable', title: 'Stock flat or higher', pnl: premium,
        detail: 'The put expires worthless and you keep the full ' + money(premium) + ' credit.'},
      {key: 'assigned', title: 'Assigned at strike', pnl: premium,
        detail: 'You buy 100 shares for ' + money(row.strike * shares) + '; the credit lowers your cost to ' + money(row.strike - premium / shares) + ' per share.'},
      {key: 'adverse', title: 'Stock falls ' + Math.round(shock * 100) + '%', pnl: premium - Math.max(0, row.strike - lowSpot) * shares,
        detail: 'Assigned at ' + money(row.strike) + ' with shares worth ' + money(lowSpot) + '; the credit offsets part of the paper loss.'},
    ];
  }
  return [
    {key: 'favorable', title: 'Stock flat', pnl: premium,
      detail: 'The call expires worthless; you keep the ' + money(premium) + ' credit and your shares.'},
    assignedCall(row, premium, shares, spot, costBasis),
    {key: 'adverse', title: 'Stock falls ' + Math.round(shock * 100) + '%', pnl: premium - spot * shock * shares,
      detail: 'The call expires worthless, but the shares lose ' + money(spot * shock * shares) + '; the credit cushions part of it.'},
  ];
}

function assignedCall(row, premium, shares, spot, costBasis) {
  const basis = finite(costBasis) && costBasis > 0;
  const reference = basis ? costBasis : spot;
  const shareGain = (row.strike - reference) * shares;
  return {key: 'assigned', title: 'Called away at strike · vs ' + (basis ? 'cost basis' : 'today’s price'), pnl: premium + shareGain,
    basis: basis ? 'cost' : 'spot',
    detail: 'Shares sell for ' + money(row.strike * shares) + '; the credit plus ' + money(shareGain) + ' of share ' +
      (shareGain >= 0 ? 'gain' : 'loss') + ' versus ' + (basis ? 'your ' + money(costBasis) + ' cost basis.' : 'today’s ' + money(spot) + ' price. Enter your cost basis to measure against it.')};
}

/**
 * Best: highest score at or above GOOD_SCORE with no failed quote checks.
 * Worst: the lowest-scoring priced contract (a tempting but bad pick); ties go to the larger credit.
 */
export function pickBestWorst(rows) {
  const best = rows.filter(r => !r.reasons?.length && r.score >= GOOD_SCORE)
    .sort((a, b) => b.score - a.score || (b.monthly ?? 0) - (a.monthly ?? 0))[0] ?? null;
  const worst = rows.filter(r => r !== best && r.bid > 0 && finite(r.premium))
    .sort((a, b) => a.score - b.score || (b.premium ?? 0) - (a.premium ?? 0))[0] ?? null;
  return {best, worst};
}

/** Rank one side of a chain with the CSP quote checks, then attach Wheel scores. Failed checks cap a score at 44 (Avoid). */
export function rateContracts(chain, side, now = Date.now(), horizon = 45, limits) {
  const contracts = (side === 'PUT' ? chain.puts : chain.calls) ?? [];
  const rows = rankPuts(contracts.map(c => chainContract(chain,c,side)), limits, now, horizon);
  for (const row of rows) {
    const rated = wheelScore({absDelta: finite(row.delta) ? Math.abs(row.delta) : NaN, return30dPct: row.monthly,
      spreadPct: row.spread, openInterest: row.openInterest, volume: row.volume});
    row.parts = rated.parts;
    row.flags = rated.flags;
    row.rawScore = rated.score;
    row.score = row.reasons.length ? Math.min(rated.score, 44) : rated.score;
  }
  return rows.sort((a, b) => b.score - a.score || (b.monthly ?? -Infinity) - (a.monthly ?? -Infinity));
}

const isoDay = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);
/** Today's date in New York (YYYY-MM-DD), the calendar option expirations use. */
export const marketToday = (now = Date.now()) => new Date(now).toLocaleDateString('en-CA', {timeZone: 'America/New_York'});

/**
 * Earnings catalyst check for one contract. Flags a contract whose life spans the next earnings date
 * (on or after `from`, on or before expiration). Informational: it never changes the quality score.
 * Returns null when no date is known or the date falls outside the contract's window.
 */
export function earningsInWindow(expiration, earnings, from) {
  if (!isoDay(expiration) || !isoDay(earnings?.date) || !isoDay(from)) return null;
  if (earnings.date < from || earnings.date > expiration) return null;
  return {date: earnings.date, status: earnings.status ?? 'estimated', label: 'Earnings in window',
    detail: 'Earnings ' + ({confirmed: 'on ', simulated: '(simulated) '}[earnings.status] ?? 'expected ') + earnings.date + ' falls before this ' + expiration +
      ' expiration. Expect a larger move and wider quotes around the report; size for a gap through the strike.'};
}
