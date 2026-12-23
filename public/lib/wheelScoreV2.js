// Wheel score v2: the number shown on badges. Pure display and ordering logic. wheelScore.js stays the strict pick gate.
const DAY = 86400000;
const RISK_FREE = 0.04; // Same rate as riskFreeRate in marketDataEngine.ts, which the browser cannot import.
const MAX_SPREAD_PCT = 25 + 1e-9; // $0.35 by $0.45 is 25% but computes as 25.000000000000007.
const REJECT_CAP = 44;  // Below "Marginal", as in wheelScore.js.

export const FACTOR_WEIGHTS = {yield: 0.25, ivEdge: 0.20, safetyPop: 0.25, liquidity: 0.20, portfolioFit: 0.10};
export const FACTOR_LABELS = {yield: 'Yield', ivEdge: 'IV edge', safetyPop: 'Safety & POP', liquidity: 'Liquidity', portfolioFit: 'Portfolio fit'};

const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
const positive = v => num(v) !== null && v > 0 ? v : null;
const count = v => num(v) !== null && v >= 0 ? v : null;
/** 0 at `from`, 1 at `to`, clamped. `from` may be the larger one. */
const ramp = (v, from, to) => Math.min(1, Math.max(0, (v - from) / (to - from)));
const pct = (v, digits = 0) => v.toFixed(digits) + '%';
const usd = v => '$' + v.toLocaleString('en-US', {maximumFractionDigits: 2});
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const factor = (score, known, tags) => ({score: Math.min(100, Math.max(0, score)), weight: 0, known, tags});

// Must stay numerically equal to normalCdf in src/services/blackScholes.ts.
function normalCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI) * t * (0.319381530 + t * (-0.356563782 +
    t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x < 0 ? tail : 1 - tail;
}

/** Risk-neutral chance that the stock ends on the seller's side of `level`: N(d2) for a put, N(-d2) for a call. */
function chanceKept(put, spot, level, dte, iv) {
  if (level <= 0) return put ? 1 : 0;
  const years = dte / 365;
  const d2 = (Math.log(spot / level) + (RISK_FREE - iv ** 2 / 2) * years) / (iv * Math.sqrt(years));
  return normalCdf(put ? d2 : -d2);
}

/** Chance that the stock trades at the strike at any time before expiry: the reflection principle, with the drift. */
function chanceTouched(put, spot, strike, dte, iv) {
  const years = dte / 365, drift = RISK_FREE - iv ** 2 / 2, root = iv * Math.sqrt(years), gap = Math.log(strike / spot), side = put ? 1 : -1;
  const mirror = normalCdf(side * (gap + drift * years) / root); // Zero here would meet an infinite exponential when IV is tiny.
  return Math.min(1, normalCdf(side * (gap - drift * years) / root) + (mirror && mirror * Math.exp(2 * drift * gap / iv ** 2)));
}

/** Whole days from `today` to an ISO date, or null when either is missing, unreadable or already past. */
function daysTo(date, today) {
  const days = date && today ? Math.round((Date.parse(date) - Date.parse(today)) / DAY) : NaN;
  return days >= 0 ? days : null;
}

function earnings({earningsDate, earningsExempt, today}, dte) {
  if (earningsExempt) return {status: 'exempt', date: null, daysTo: null, label: 'Fund: no earnings report'};
  const days = daysTo(earningsDate, today);
  if (days === null) return {status: 'unknown', date: null, daysTo: null, label: 'Earnings date unknown'};
  const overlap = days <= dte;
  return {status: overlap ? 'overlap' : 'clear', date: earningsDate, daysTo: days,
    label: overlap ? 'Earnings in ' + plural(days, 'day') + ', before expiry' : 'Expires before earnings'};
}

function yieldFactor({bid, ask, dte, collateral, itm, iv}) {
  if (itm || !bid || !collateral) return factor(0, false, [itm ? 'No yield while in the money' : 'No bid to sell into']);
  // Sellers rarely get exactly the bid: give up a tenth of the spread, or 5% of the bid when the ask is unknown.
  const fill = Math.max(0, bid - (ask === null ? bid * .05 : Math.max(0, ask - bid) * .1));
  // A week is the shortest cycle that can really be repeated, so shorter terms are not annualized any further.
  const annualize = price => price / collateral * 365 / Math.max(7, dte) * 100;
  const net = annualize(fill);
  // The tail is judged on the ask, so a wider spread can never hide it. 120% a year is about 10% per 30 days,
  // the top of the house target band. That much premium, or implied volatility above 100%, is priced for an event.
  const tail = Math.max(ramp(annualize(ask ?? bid), 120, 240), ramp(iv ?? 0, 1, 2));
  const tags = [pct(net) + ' annualized after fill cost'];
  if (tail > 0) tags.push('Premium unusually rich: event risk');
  else if (net < 12) tags.push('Thin premium for the capital');
  return factor(100 * (1 - Math.exp(-net / 25)) - 60 * tail, true, tags);
}

function ivFactor({ivRank, iv, hv, chainMedianIv, putSkew, put}) {
  const tags = [];
  let score = 50, known = false;
  // Each known reading moves the score off neutral by its own share, so one reading alone cannot reach 0 or 100.
  const add = (share, position) => { score += share * (position - .5); known = true; };
  if (ivRank !== null) {
    add(35, ramp(ivRank, 0, 70)); // Rewards rank up to the top of the 30-70 pick band.
    tags.push('IV Rank ' + ivRank.toFixed(0) + (ivRank < 30 ? ': cheap volatility' : ''));
  }
  if (iv && hv) {
    add(35, ramp(iv / hv, .8, 1.4)); // Implied normally runs about 10% above realized, so 1.1 is neutral.
    tags.push('IV ' + (iv / hv).toFixed(2) + '× realized' + (iv < hv ? ': cheap volatility' : ''));
  }
  if (iv && chainMedianIv) {
    add(15, ramp(iv / chainMedianIv, .8, 1.2));
    tags.push('IV ' + (iv / chainMedianIv).toFixed(2) + '× chain median');
  }
  if (put && putSkew !== null) {
    add(15, ramp(putSkew, 0, .10)); // 5 volatility points over at-the-money is an ordinary put skew.
    tags.push('Put skew ' + (putSkew * 100).toFixed(1) + ' points');
  }
  return factor(score, known, known ? tags : ['IV edge unknown: scored neutral']);
}

function safetyFactor(c, warning, pop, probTouch) {
  const {put, spot, strike, bid, dte, itm} = c, delta = c.delta === null ? null : Math.abs(c.delta), tags = [];
  const cushion = spot ? 100 * ((put ? spot - strike : strike - spot) + (bid ?? 0)) / spot : 0;
  // Full marks: POP 85%, touch 30% (about a 0.15 delta) and a 10% cushion. Zero: a coin flip, touch 80%, no cushion.
  let score = (pop === null ? 0 : 50 * ramp(pop, .5, .85) + 20 * ramp(probTouch, .8, .3)) + 30 * ramp(cushion, 0, 10);
  if (pop === null) tags.push('Probability of profit unknown');
  else tags.push('Est. POP ' + pct(pop * 100), 'Est. touch ' + pct(probTouch * 100));
  if (delta !== null && delta > .30) {
    score -= 15 * ramp(delta, .30, .45);
    tags.push('Delta ' + delta.toFixed(2) + ' above the 0.30 safety line');
  }
  const jump = c.gamma !== null && spot ? Math.abs(c.gamma) * spot * .05 : 0;
  if (jump > .15) {
    score -= 10 * ramp(jump, .15, .40);
    tags.push('Delta could move ' + jump.toFixed(2) + ' on a 5% stock move');
  }
  // Decay is measured against the stock price, not the bid, so a lower bid cannot look like faster decay.
  if (c.theta !== null && spot && Math.abs(c.theta) * 365 / spot < .05) {
    score -= 5;
    tags.push('Slow time decay');
  }
  if (warning.status === 'overlap') score -= 60;
  if (warning.status === 'unknown') score -= 15;
  if (warning.status === 'overlap' || warning.status === 'unknown') tags.push(warning.label);
  const exDividend = put ? null : daysTo(c.exDividendDate, c.today);
  if (exDividend !== null && exDividend > 0 && exDividend <= dte) {
    const exceeds = c.dividend !== null && c.dividend > (bid ?? 0) - (itm ? spot - strike : 0);
    score -= exceeds ? 30 : 10;
    tags.push(exceeds ? 'Dividend exceeds time value: early assignment likely' : 'Ex-dividend before expiry: early assignment risk');
  }
  return factor(score, pop !== null, tags);
}

function liquidityFactor({openInterest, volume}, spreadPct) {
  const score = (spreadPct === null ? 0 : 40 * ramp(spreadPct, 25, 5)) + 35 * ramp(openInterest ?? 0, 0, 500) + 25 * ramp(volume ?? 0, 0, 100);
  const tags = [spreadPct === null ? 'No two-sided quote' : 'Spread ' + pct(spreadPct) + ' of mark'];
  if (openInterest === null) tags.push('Open interest unknown');
  else if (openInterest < 100) tags.push('Open interest only ' + openInterest);
  if (volume === null) tags.push('Volume unknown');
  else if (volume < 10) tags.push(volume ? 'Volume only ' + volume : 'No volume today');
  return factor(score, spreadPct !== null && openInterest !== null && volume !== null, tags);
}

/** Null when nothing about the account is known. freeCash is already net of the collateral behind open puts. */
function fitFactor({put, strike}, portfolio, contracts) {
  const equity = positive(portfolio?.equity), exposure = count(portfolio?.tickerExposure), free = num(portfolio?.freeCash);
  const open = count(portfolio?.openPutCollateral), floor = positive(portfolio?.strikeFloor), coverable = portfolio?.coverable ?? null;
  if ((equity === null || exposure === null) && (put ? free === null : floor === null && coverable === null)) return null;
  const tags = [], added = put ? strike * 100 * contracts : 0; // A call sells shares the exposure already counts.
  let score = 100;
  const unknown = text => { score -= 15; tags.push(text); };
  if (equity === null || exposure === null) unknown('Ticker concentration unknown');
  else {
    const share = 100 * (exposure + added) / equity;
    if (share > 20) tags.push('Ticker would be ' + pct(share) + ' of equity');
    score -= 60 * ramp(share, 20, 50);
  }
  if (put) {
    if (free === null) unknown('Free cash unknown');
    else if (added > free) { score -= 60; tags.push('Needs ' + usd(added) + ' cash, ' + usd(Math.max(0, free)) + ' is free'); }
    else {
      const used = ((open ?? 0) + added) / ((open ?? 0) + free);
      if (used > .8) tags.push('Open puts would tie up ' + pct(used * 100) + ' of cash');
      score -= 30 * ramp(used, .5, 1);
    }
  } else {
    if (floor === null) unknown('Share cost basis unknown');
    if (coverable === null) unknown('Share coverage unknown');
    if (coverable === false || (floor !== null && strike < floor)) score = 0;
  }
  return factor(score, true, tags);
}

export function scoreContract(input) {
  const put = input.kind === 'PUT', strike = positive(input.strike), spot = positive(input.spot), dte = count(input.dte);
  const bid = positive(input.bid), ask = positive(input.ask), iv = positive(input.iv), contracts = positive(input.contracts) ?? 1;
  const itm = strike !== null && spot !== null && (put ? spot < strike : spot > strike);
  const c = {put, strike, spot, dte: dte ?? 0, bid, ask, iv, itm, delta: num(input.delta), gamma: num(input.gamma), theta: num(input.theta),
    openInterest: count(input.openInterest), volume: count(input.volume), collateral: positive(input.collateral) ?? (put ? strike : spot),
    ivRank: num(input.ivRank), hv: positive(input.hv), chainMedianIv: positive(input.chainMedianIv), putSkew: num(input.putSkew),
    exDividendDate: input.exDividendDate, dividend: positive(input.dividend), today: input.today};
  const priced = strike !== null && spot !== null, crossed = bid !== null && input.ask != null && !(input.ask >= bid);
  const spreadPct = bid !== null && ask !== null && !crossed ? 200 * (ask - bid) / (ask + bid) : null;

  const modeled = priced && iv !== null && dte >= 1, delta = c.delta === null ? null : Math.min(1, Math.abs(c.delta));
  const breakeven = priced ? (put ? strike - (bid ?? 0) : strike + (bid ?? 0)) : null;
  const pop = modeled ? chanceKept(put, spot, breakeven, dte, iv) : delta === null ? null : 1 - delta;
  // Without IV: the chance of touching a level is about twice the chance of ending past it.
  const probTouch = itm ? 1 : modeled ? chanceTouched(put, spot, strike, dte, iv) : delta === null ? null : Math.min(1, 2 * delta);

  const disqualified = [];
  if (!priced || dte === null) disqualified.push('Stock price, strike or expiration missing');
  else if (dte < 1) disqualified.push('Expires today');
  if (bid === null) disqualified.push('No bid');
  else if (bid < .05) disqualified.push('Bid under $0.05');
  if (crossed) disqualified.push('Crossed quote');
  else if (bid !== null && ask === null) disqualified.push('No ask'); // Or a missing ask would beat a wide one.
  if (spreadPct !== null && spreadPct > MAX_SPREAD_PCT) disqualified.push('Spread ' + pct(spreadPct) + ' of mark, over the 25% limit');
  if (itm) disqualified.push('In the money');
  const floor = positive(input.portfolio?.strikeFloor);
  if (!put && floor !== null && strike !== null && strike < floor) disqualified.push('Strike below your ' + usd(floor) + ' cost floor');
  if (!put && input.portfolio?.coverable === false) disqualified.push('Not enough free shares to cover');

  const earningsWarning = earnings(input, c.dte);
  const fit = strike === null ? null : fitFactor(c, input.portfolio, contracts);
  const factorBreakdown = {yield: yieldFactor(c), ivEdge: ivFactor(c), safetyPop: safetyFactor(c, earningsWarning, pop, probTouch),
    liquidity: liquidityFactor(c, spreadPct), portfolioFit: fit ?? factor(0, false, [])};
  // Without a portfolio its weight is 0 and the other weights grow to fill it, so score x weight always adds up.
  const total = fit ? 1 : 1 - FACTOR_WEIGHTS.portfolioFit;
  let sum = 0;
  for (const [key, part] of Object.entries(factorBreakdown)) {
    part.weight = key === 'portfolioFit' && !fit ? 0 : FACTOR_WEIGHTS[key] / total;
    sum += part.score * part.weight;
  }
  const otm = priced && !itm ? 100 * (put ? spot - strike : strike - spot) / spot : null;
  const termPct = bid !== null && c.collateral !== null && priced && !itm ? 100 * bid / c.collateral : null;
  return {version: 2, wheelScore: Math.round(disqualified.length ? Math.min(REJECT_CAP, sum) : sum), factorBreakdown, earningsWarning, disqualified,
    tags: Object.values(factorBreakdown).flatMap(part => part.tags),
    metrics: {annualizedPct: termPct !== null && dte >= 1 ? termPct * 365 / dte : null, termPct, pop, probTouch,
      breakeven: bid === null ? null : breakeven,
      cushionPct: bid === null || !priced ? null : 100 * (put ? spot - breakeven : breakeven - spot) / spot, otmPct: otm, spreadPct}};
}

/**
 * Rebuilds the score of a stored leaderboard row. Null when the row was scored by an older formula.
 * Gamma and theta stay out: only some feeds report them, live ticks have none, and older archives lack the columns.
 * Must build the same input as evaluateContract in src/services/leaderboardEngine.ts.
 */
export function explainLeaderboardRow(row) {
  // Raw Postgres rows carry bigint and numeric columns as text.
  const stored = key => row?.[key] == null || row[key] === '' ? null : num(Number(row[key]));
  const dte = stored('dte'), expiry = new Date(row?.expiration_date ?? NaN).getTime(), days = stored('days_to_er'), iv = stored('iv_pct');
  if (dte === null || !Number.isFinite(expiry)) return null;
  const isoDay = offset => new Date(expiry + offset * DAY).toISOString().slice(0, 10);
  const result = scoreContract({kind: row.strategy === 'csp' ? 'PUT' : 'CALL', strike: stored('strike'), spot: stored('stock_price'), dte,
    bid: stored('bid'), ask: stored('ask'), delta: stored('delta'), iv: iv === null ? null : iv / 100,
    openInterest: stored('open_interest'), volume: stored('volume'), today: isoDay(-dte), earningsDate: days === null ? null : isoDay(days - dte),
    // Only a fund is stored as safe without a later earnings date.
    earningsExempt: row.earnings_safe === true && !(days > dte)});
  return result.wheelScore === stored('wheel_score') ? result : null;
}
