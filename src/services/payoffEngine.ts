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
