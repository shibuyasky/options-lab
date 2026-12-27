// Wheel profit reinvestment. Pure: integer cents in and out.
// Only closed-cycle realized profit is spendable, through a high-water mark: open roll credits, unrealized
// stock gains and released put collateral never are, and a later loss must be earned back before more is.
export const SLEEVES = ['tbills','etf','bullCall','bullPut'];
export const SLEEVE_LABELS = {tbills:'T-Bills / Cash Reserve', etf:'Core Index ETF', bullCall:'Bull Call Debit Spread', bullPut:'Guarded Bull Put Credit Spread'};
export const PRESETS = Object.freeze({
  'Cash Sweep':{tbills:100, etf:0, bullCall:0, bullPut:0},
  'Core Compounder':{tbills:50, etf:50, bullCall:0, bullPut:0},
  'Wheel + Bull Call Upside':{tbills:40, etf:30, bullCall:30, bullPut:0},
  'Balanced Hybrid':{tbills:40, etf:30, bullCall:20, bullPut:10},
});
// An assumed cash-carry benchmark for the T-bill sleeve, shown only: never added to P&L.
export const TBILL_BENCHMARK = Object.freeze({ratePct:4.39, series:'FRED DGS3MO', asOf:'2026-12-14',
  label:'3-month Treasury 4.39% (FRED DGS3MO, Dec 14, 2026) · assumed cash-carry benchmark'});

export const eligibleProfit = (realized, highWater) => Math.max(0, realized - highWater);

export function validWeights(w) {
  return SLEEVES.every(k => Number.isInteger(w?.[k]) && w[k] >= 0 && w[k] <= 100) &&
    SLEEVES.reduce((n,k) => n + w[k],0) === 100;
}

// Floor every risk sleeve to the cent; the rounding residual always lands in T-bills.
export function splitProfit(cents, w) {
  if (!validWeights(w) || !Number.isSafeInteger(cents) || cents < 0) return null;
  const out = {};
  for (const k of SLEEVES.slice(1)) out[k] = Math.floor(cents * w[k] / 100);
  out.tbills = cents - out.etf - out.bullCall - out.bullPut;
  return out;
}

export const emptyPlan = () => ({highWater:0, allocated:0, sleeves:{tbills:0, etf:0, bullCall:0, bullPut:0}});

// Move all currently eligible profit into the sleeves and raise the high-water mark by the same amount.
export function allocate(plan, realized, w) {
  const amount = eligibleProfit(realized,plan.highWater), split = splitProfit(amount,w);
  if (!split || !amount) return null;
  const sleeves = {...plan.sleeves};
  for (const k of SLEEVES) sleeves[k] += split[k];
  return {highWater:plan.highWater + amount, allocated:plan.allocated + amount, sleeves};
}

// Spend from one sleeve (an ETF buy or a spread's debit / max loss); never below zero.
export function spend(plan, sleeve, cents) {
  if (!SLEEVES.includes(sleeve) || !Number.isSafeInteger(cents) || cents <= 0 || plan.sleeves[sleeve] < cents) return null;
  return {...plan, sleeves:{...plan.sleeves, [sleeve]:plan.sleeves[sleeve] - cents}};
}

// Guarded bull put: a known IV Rank of at least 50, aggregate spread max loss within 2% of net liquidity,
// and assigned-stock value (current plus this spread's short put) within 20%. Unknown IVR parks the budget in cash.
export function guardBullPut({ivRank, net, openSpreadMaxLoss = 0, proposedMaxLoss, assignedStock = 0, proposedAssignment}) {
  const reasons = [];
  const park = !Number.isFinite(ivRank);
  if (park) reasons.push('IV Rank unknown · budget parked in cash');
  else if (ivRank < 50) reasons.push('IV Rank ' + ivRank + ' < 50');
  if (openSpreadMaxLoss + proposedMaxLoss > Math.floor(net * 2 / 100)) reasons.push('Spread max loss over 2% of net liquidity');
  if (assignedStock + proposedAssignment > Math.floor(net * 20 / 100)) reasons.push('Assigned stock over 20% of net liquidity');
  return {ok:!reasons.length, park, reasons};
}

// Core short puts or assigned shares plus bull put spreads all lose together in a selloff.
export const crisisMagnet = ({shortPuts = 0, assignedShares = 0, bullPuts = 0}) => bullPuts > 0 && (shortPuts > 0 || assignedShares > 0);
