import {z} from 'zod';
import {blackScholes, normalCdf} from './blackScholes.ts';
import {optionDte} from '../market-date.ts';

const structures = {
  'covered-call': [['short', 'call']],
  'cash-secured-put': [['short', 'put']],
  'bull-put-spread': [['long', 'put'], ['short', 'put']],
  'bear-call-spread': [['short', 'call'], ['long', 'call']],
  'iron-condor': [['long', 'put'], ['short', 'put'], ['short', 'call'], ['long', 'call']],
  'collar': [['long', 'put'], ['short', 'call']],
} as const;

export type PayoffStrategy = keyof typeof structures;
export interface PayoffInput {
  strategy: PayoffStrategy;
  dte: number;
  contracts: number;
  stockBasis?: number;
  legs: {strike: number; premium: number}[];
}

interface PayoffPoint {price: number; profitLoss: number}
interface BreakEvenRange {from: number; to: number | null}

export class PayoffInputError extends Error {}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PayoffInputError('Expected an object.');
  return value as Record<string, unknown>;
}

function numeric(value: unknown, label: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
      (integer && !Number.isInteger(value))) {
    throw new PayoffInputError(`${label} must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}.`);
  }
  return value;
}

function parsePayoffInput(body: unknown): PayoffInput {
  const input = record(body);
  const strategy = input.strategy;
  if (typeof strategy !== 'string' || !Object.hasOwn(structures, strategy)) {
    throw new PayoffInputError('Select a supported strategy.');
  }
  const key = strategy as PayoffStrategy;
  const dte = numeric(input.dte, 'Days to expiration', 1, 3650, true);
  const contracts = numeric(input.contracts, 'Contracts per leg', 1, 10000, true);
  const stockBasis = key === 'covered-call' || key === 'collar'
    ? numeric(input.stockBasis, 'Stock cost per share', 0, 1000000) : undefined;
  if (!Array.isArray(input.legs) || input.legs.length !== structures[key].length) {
    throw new PayoffInputError(`Enter ${structures[key].length} option leg(s) for this strategy.`);
  }
  const legs = Array.from(input.legs, (value, index) => {
    const leg = record(value);
    return {
      strike: numeric(leg.strike, `Leg ${index + 1} strike`, 0.0001, 1000000),
      premium: numeric(leg.premium, `Leg ${index + 1} premium per share`, 0, 1000000),
    };
  });
  if (legs.some((leg, i) => i > 0 && (key === 'collar'
    ? leg.strike < legs[i - 1].strike : leg.strike <= legs[i - 1].strike))) {
    throw new PayoffInputError(key === 'collar' ? 'The long put strike must be at or below the short call strike.'
      : 'Enter the option strikes in ascending order.');
  }
  return {strategy: key, dte, contracts, stockBasis, legs};
}

/**
 * Expiration P/L for one underlying and expiration, with 100 shares per contract.
 * Legs are supplied in ascending strike order with positive premiums per share.
 * Values omit fees, dividends, financing and early exercise.
 */
export function calculatePayoff(input: PayoffInput | Record<string, unknown>) {
  const {strategy, dte, contracts, stockBasis, legs} = parsePayoffInput(input);
  const position = structures[strategy].map(([side, kind], index) => ({
    ...legs[index], kind, quantity: side === 'long' ? 1 : -1,
  }));
  const shares = contracts * 100;
  const credit = position.reduce((sum, leg) => sum - leg.quantity * leg.premium, 0);
  const payoffPerShare = (price: number) => {
    const stock = stockBasis === undefined ? 0 : price - stockBasis;
    const intrinsic = position.reduce((sum, {kind, strike, quantity}) =>
      sum + quantity * Math.max(0, kind === 'call' ? price - strike : strike - price), 0);
    const payoff = stock + intrinsic + credit;
    const tolerance = Math.max(Math.abs(stock), Math.abs(intrinsic), Math.abs(credit)) * Number.EPSILON * 4;
    return Math.abs(payoff) <= tolerance ? 0 : payoff;
  };
  // Every supported position is piecewise linear and flat after the highest strike.
  const prices = [...new Set([0, ...legs.map(leg => leg.strike)])];
  const points: PayoffPoint[] = prices.map(price => ({price, profitLoss: payoffPerShare(price) * shares}));
  const best = Math.max(...points.map(point => point.profitLoss));
  const maxLoss = Math.max(0, -Math.min(...points.map(point => point.profitLoss)));
  const breakEvens: number[] = [];
  const breakEvenRanges: BreakEvenRange[] = [];
  for (const [i, left] of points.entries()) {
    const right = points[i + 1];
    if (left.profitLoss === 0 && (!right || right.profitLoss === 0)) {
      const to = right?.price ?? null;
      const previous = breakEvenRanges.at(-1);
      if (previous?.to === left.price) previous.to = to;
      else breakEvenRanges.push({from: left.price, to});
    } else if (left.profitLoss === 0 && points[i - 1]?.profitLoss !== 0) {
      breakEvens.push(left.price);
    } else if (right && left.profitLoss !== 0 && right.profitLoss !== 0 &&
      (left.profitLoss < 0) !== (right.profitLoss < 0)) {
      breakEvens.push(left.price - left.profitLoss * (right.price - left.price) / (right.profitLoss - left.profitLoss));
    }
  }

  // Cash-secured puts reserve strike less premium. Stock positions use net stock
  // cost, and defined-risk spreads use maximum loss. ROC is simple annualization.
  const capital = stockBasis !== undefined ? (stockBasis - credit) * shares
    : strategy === 'cash-secured-put' ? (legs[0].strike - credit) * shares : maxLoss;
  const annualizedRoc = capital > 0 ? best / capital * 365 / dte : null;
  return {
    maxProfit: Math.max(0, best), maxLoss, breakEvens, breakEvenRanges, points,
    capital: Math.max(0, capital),
    annualizedRoc: Number.isFinite(annualizedRoc) ? annualizedRoc : null,
  };
}

export const scenarioPayoffSchema = z.strictObject({
  underlyingPrice: z.number().min(0.0001).max(1_000_000),
  impliedVolatility: z.number().min(0.0001).max(5).default(0.30),
  riskFreeRate: z.number().min(-0.25).max(0.25).default(0.04),
  stock: z.strictObject({
    shares: z.int().min(1).max(1_000_000),
    costBasis: z.number().min(0).max(1_000_000),
  }).optional(),
  legs: z.array(z.strictObject({
    side: z.enum(['long', 'short']),
    kind: z.enum(['call', 'put']),
    strike: z.number().min(0.0001).max(1_000_000),
    premium: z.number().min(0).max(1_000_000),
    contracts: z.int().min(1).max(10_000).default(1),
    dte: z.number().min(0.000001).max(3650).optional(),
    expiration: z.iso.date().optional(),
    impliedVolatility: z.number().min(0.0001).max(5).optional(),
  }).refine(leg => (leg.dte === undefined) !== (leg.expiration === undefined), {
    message: 'Supply either dte or expiration for each leg.',
  })).min(1).max(4),
  scenario: z.strictObject({
    underlyingPriceShiftPct: z.number().min(-99.99).max(1000).default(0),
    ivShiftPts: z.number().min(-500).max(500).default(0),
    daysForward: z.number().min(0).max(3650).default(0),
  }).default({underlyingPriceShiftPct: 0, ivShiftPts: 0, daysForward: 0}),
});

type ScenarioGreeks = {delta: number; gamma: number; theta: number; vega: number; rho: number};
type ExpirationPoint = {price: number; profitLoss: number};
const greekKeys = ['delta', 'gamma', 'theta', 'vega', 'rho'] as const;

function bisect(left: number, right: number, value: (price: number) => number) {
  const negative = value(left) < 0;
  for (let i = 0; i < 64; i++) {
    const mid = left + (right - left) / 2;
    const result = value(mid);
    if (result === 0 || mid === left || mid === right) return mid;
    if ((result < 0) === negative) left = mid;
    else right = mid;
  }
  return left + (right - left) / 2;
}

function expiryBreakEvens(points: ExpirationPoint[], tailSlope: number, linear: boolean,
  value: (price: number) => number) {
  const breakEvens: number[] = [];
  const breakEvenRanges: BreakEvenRange[] = [];
  if (linear) {
    for (const [i, left] of points.entries()) {
      const right = points[i + 1];
      if (left.profitLoss !== 0 || (right ? right.profitLoss !== 0 : tailSlope !== 0)) continue;
      const to = right?.price ?? null;
      const previous = breakEvenRanges.at(-1);
      if (previous?.to === left.price) previous.to = to;
      else breakEvenRanges.push({from: left.price, to});
    }
  }
  for (const [i, left] of points.entries()) {
    const right = points[i + 1];
    if (left.profitLoss === 0 && !breakEvenRanges.some(range =>
      range.from <= left.price && (range.to === null || left.price <= range.to))) {
      breakEvens.push(left.price);
    }
    if (right && left.profitLoss * right.profitLoss < 0) {
      breakEvens.push(linear
        ? left.price - left.profitLoss * (right.price - left.price) / (right.profitLoss - left.profitLoss)
        : bisect(left.price, right.price, value));
    }
  }
  const last = points.at(-1)!;
  if (linear && last.profitLoss * tailSlope < 0) breakEvens.push(last.price - last.profitLoss / tailSlope);
  return {breakEvens, breakEvenRanges};
}

/** Dollar P/L uses quoted entry premiums and a 100-share contract multiplier. */
export function calculateScenarioPayoff(input: unknown, now = Date.now()) {
  const parsed = scenarioPayoffSchema.safeParse(input);
  if (!parsed.success) throw new PayoffInputError(parsed.error.issues[0].message);
  const {stock, riskFreeRate, scenario} = parsed.data;
  const shares = stock?.shares ?? 0;
  const stockCost = shares * (stock?.costBasis ?? 0);
  const spot = parsed.data.underlyingPrice * (1 + scenario.underlyingPriceShiftPct / 100);
  const legs = parsed.data.legs.map(leg => {
    const days = leg.dte ?? optionDte(leg.expiration!, now);
    if (!Number.isFinite(days) || days <= 0 || days > 3650) {
      throw new PayoffInputError('Leg expirations must be in the next 3650 days.');
    }
    const entryVolatility = leg.impliedVolatility ?? parsed.data.impliedVolatility;
    const volatility = entryVolatility + scenario.ivShiftPts / 100;
    if (volatility < 0.0001 || volatility > 10) {
      throw new PayoffInputError('Scenario implied volatility must be between 0.01% and 1000% for every leg.');
    }
    const units = leg.contracts * 100 * (leg.side === 'long' ? 1 : -1);
    const kind = leg.kind === 'call' ? 'CALL' as const : 'PUT' as const;
    return {...leg, kind, days, volatility, entryVolatility, units};
  });
  const firstExpiry = Math.min(...legs.map(leg => leg.days));
  const mixedExpirations = legs.some(leg => leg.days > firstExpiry);
  const netCredit = legs.reduce((sum, leg) => sum - leg.units * leg.premium, 0);
  const entryCash = netCredit - stockCost;
  const epsilon = 16 * Number.EPSILON * Math.max(1, stockCost + legs.reduce((sum, leg) =>
    sum + Math.abs(leg.units) * (leg.strike + leg.premium), 0));
  const strikes = [...new Set(legs.map(leg => leg.strike))].sort((a, b) => a - b);

  const profitLoss = (price: number, elapsed: number, baseline = false) => {
    let linearSlope = shares;
    let intercept = entryCash;
    let timeValue = 0;
    for (const leg of legs) {
      const years = Math.max(0, leg.days - elapsed) / 365;
      const discountedStrike = leg.strike * Math.exp(-riskFreeRate * years);
      const otmKind = price >= discountedStrike ? 'PUT' : 'CALL';
      if (leg.kind !== otmKind) {
        const signedUnits = leg.kind === 'CALL' ? leg.units : -leg.units;
        linearSlope += signedUnits;
        intercept -= signedUnits * discountedStrike;
      }
      // Put-call parity keeps offsetting linear terms exact on the far tails.
      if (years > 0 && price > 0) {
        const volatility = baseline ? leg.entryVolatility : leg.volatility;
        timeValue += leg.units * blackScholes(otmKind, {strike: leg.strike, spot: price, years, riskFreeRate, volatility}).price;
      }
    }
    const result = linearSlope * price + intercept + timeValue;
    return Math.abs(result) <= epsilon ? 0 : result;
  };
  const expirationValue = (price: number) => profitLoss(price, firstExpiry);
  const slope = (price: number, elapsed: number) => {
    let linearSlope = shares;
    let timeValueSlope = 0;
    for (const leg of legs) {
      const years = (leg.days - elapsed) / 365;
      if (years > 0 && price > 0) {
        const otmKind = price >= leg.strike * Math.exp(-riskFreeRate * years) ? 'PUT' : 'CALL';
        if (leg.kind !== otmKind) linearSlope += leg.kind === 'CALL' ? leg.units : -leg.units;
        timeValueSlope += leg.units * blackScholes(otmKind, {...leg, spot: price, years, riskFreeRate}).delta;
      } else {
        const direction = leg.kind === 'CALL' ? 1 : -1;
        linearSlope += leg.units * direction * (price === leg.strike ? 0.5 : Number(direction * (price - leg.strike) > 0));
      }
    }
    return linearSlope + timeValueSlope;
  };

  const tailSlope = legs.reduce((sum, leg) => sum + (leg.kind === 'CALL' ? leg.units : 0), shares);
  const tailIntercept = legs.reduce((sum, leg) => sum - (leg.kind === 'CALL'
    ? leg.units * leg.strike * Math.exp(-riskFreeRate * (leg.days - firstExpiry) / 365) : 0), entryCash);
  const high = Math.max(spot * 1.5, strikes.at(-1)! * 1.1);
  const low = Math.min(spot * 0.5, strikes[0] * 0.9);
  const turningPrices = [0, ...strikes];
  if (mixedExpirations) {
    // Bracket changes in delta on each smooth interval, including the low and high tails.
    const maxLogSpan = Math.min(650, Math.max(1, ...legs.map(leg => {
      const years = (leg.days - firstExpiry) / 365;
      return 12 * leg.volatility * Math.sqrt(years) + (Math.abs(riskFreeRate) + leg.volatility ** 2 / 2) * years;
    })));
    const lower = Math.min(low, strikes[0] * Math.exp(-maxLogSpan));
    const upper = Math.max(high, strikes.at(-1)! * Math.exp(maxLogSpan),
      tailSlope ? 2 * Math.abs(tailIntercept / tailSlope) : 0);
    const boundaries = [lower, ...strikes, upper];
    const nearMoney = legs.flatMap(leg => {
      const years = (leg.days - firstExpiry) / 365;
      if (years === 0) return [];
      const center = Math.log(leg.strike) - (riskFreeRate + leg.volatility ** 2 / 2) * years;
      const width = leg.volatility * Math.sqrt(years);
      return [-8, -4, -2, -1, -0.5, 0, 0.5, 1, 2, 4, 8].map(sigma => Math.exp(center + sigma * width));
    });
    const derivative = (price: number) => slope(price, firstExpiry);
    for (const [i, left] of boundaries.slice(0, -1).entries()) {
      const right = boundaries[i + 1];
      const logWidth = Math.log(right / left);
      const samples = Array.from({length: 513}, (_, j) => {
        // Stay inside the interval at strike boundaries where delta jumps.
        const fraction = Math.max(1e-12, Math.min(1 - 1e-12, j / 512));
        return left * Math.exp(logWidth * fraction);
      });
      samples.push(...nearMoney.filter(price => price > left && price < right));
      let previousPrice = left;
      let previousDelta = 0;
      for (const price of samples.sort((a, b) => a - b)) {
        const delta = derivative(price);
        if (delta === 0) continue;
        if (previousDelta * delta < 0) turningPrices.push(bisect(previousPrice, price, derivative));
        previousPrice = price;
        previousDelta = delta;
      }
    }
    // Once every live leg has reached its tail, the asymptotic line brackets any far-out root.
    turningPrices.push(upper);
  }
  const extrema = turningPrices.sort((a, b) => a - b).map(price => ({
    price, profitLoss: expirationValue(price),
  }));
  const {breakEvens, breakEvenRanges} = expiryBreakEvens(extrema, tailSlope, !mixedExpirations, expirationValue);
  // A numerically flat mixed-expiration tail can round to zero without a finite root.
  if (mixedExpirations && breakEvens.at(-1) === extrema.at(-1)!.price &&
      Math.abs(tailIntercept) <= epsilon && tailSlope === 0) breakEvens.pop();

  const limits = extrema.map(point => point.profitLoss);
  if (tailSlope === 0) limits.push(tailIntercept);
  const maxProfit = tailSlope > 0 ? null : Math.max(0, ...limits);
  const maxLoss = tailSlope < 0 ? null : Math.max(0, -Math.min(...limits));

  let reserve = stockCost - netCredit;
  if (legs.some(leg => leg.units < 0 && leg.days > firstExpiry)) {
    // Reserve across expiry groups independently when obligations remain after the first expiry.
    // Each share can cover delivery at one expiry.
    let availableShares = shares;
    const expiries = [...new Set(legs.map(leg => leg.days))].sort((a, b) => a - b);
    for (const expiry of expiries) {
      const group = legs.filter(leg => leg.days === expiry);
      const callUnits = group.reduce((sum, leg) => sum + (leg.kind === 'CALL' ? leg.units : 0), 0);
      const cover = Math.max(0, -callUnits);
      if (cover > availableShares) {
        reserve = Infinity;
        break;
      }
      availableShares -= cover;
      const settlements = [0, ...group.map(leg => leg.strike)].map(price =>
        group.reduce((sum, leg) => sum + leg.units * Math.max(0,
          leg.kind === 'CALL' ? price - leg.strike : leg.strike - price), cover * price));
      reserve -= Math.min(...settlements);
    }
  }
  const buyingPower = maxLoss !== null && Number.isFinite(reserve) ? Math.max(0, reserve, maxLoss) : null;
  const term = Math.max(0, firstExpiry - scenario.daysForward) / 365;
  const iv = parsed.data.impliedVolatility + scenario.ivShiftPts / 100;
  if (iv < 0.0001 || iv > 10) throw new PayoffInputError('Scenario base implied volatility must be between 0.01% and 1000%.');
  const cdf = (price: number) => price === 0 ? 0 : normalCdf(
    (Math.log(price / spot) - (riskFreeRate - iv ** 2 / 2) * term) / (iv * Math.sqrt(term)));
  const boundaries = [...new Set([0, ...breakEvens, ...breakEvenRanges.flatMap(range =>
    range.to === null ? [range.from] : [range.from, range.to]), ...strikes])].sort((a, b) => a - b);
  const probabilityOfProfit = term === 0 ? Number(expirationValue(spot) > 0) : boundaries.reduce((sum, from, i) => {
    const to = boundaries[i + 1];
    const sample = to === undefined ? Math.max(from * 1.1, from + spot) : from + (to - from) / 2;
    return expirationValue(sample) > 0 ? sum + (to === undefined ? 1 : cdf(to)) - cdf(from) : sum;
  }, 0);

  const greeks: ScenarioGreeks = {delta: slope(spot, scenario.daysForward), gamma: 0, theta: 0, vega: 0, rho: 0};
  for (const leg of legs) {
    const years = (leg.days - scenario.daysForward) / 365;
    if (years <= 0) continue;
    const values = blackScholes(leg.kind, {...leg, spot, years, riskFreeRate});
    for (const key of greekKeys.slice(1)) greeks[key] += leg.units * values[key];
  }

  const plotLow = Math.min(low, ...breakEvens.map(price => price * 0.95));
  const plotHigh = Math.max(high, ...breakEvens.map(price => price * 1.05));
  return {
    points: Array.from({length: 120}, (_, i) => {
      const price = plotLow + (plotHigh - plotLow) * i / 119;
      return {price, expirationProfitLoss: expirationValue(price), t0ProfitLoss: profitLoss(price, 0, true),
        theoreticalProfitLoss: profitLoss(price, scenario.daysForward)};
    }),
    breakEvens, breakEvenRanges, maxProfit, maxLoss,
    probabilityOfProfit: Math.min(1, Math.max(0, probabilityOfProfit)),
    netDebit: Math.max(0, -netCredit), netCredit: Math.max(0, netCredit), buyingPower,
    annualizedRoc: buyingPower && maxProfit !== null ? maxProfit / buyingPower * 365 / firstExpiry : null,
    greeks, scenarioSpot: spot, expirationHorizonDays: firstExpiry, scenario,
    scenarioProfitLoss: profitLoss(spot, scenario.daysForward),
    assumptions: {
      expirationCurve: 'nearest-expiration',
      metricsPrecision: mixedExpirations ? 'numerical' : 'piecewise-linear',
      settlement: 'Earlier legs settle at the scenario grid price if the target date is later than their expiry.',
      model: 'European Black-Scholes, zero dividends, no early assignment, financing or fees.',
      buyingPower: 'Estimated cash collateral. Deferred short obligations are reserved independently by expiry.',
      probability: 'Risk-neutral probability of positive P/L at the nearest expiry using scenario spot and base IV.',
    },
  };
}
