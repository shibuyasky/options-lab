import type {Kind} from './liveOptionEstimator.js';

/** Intrinsic value per share at expiration, before premiums. */
export function optionPayoff(kind: Kind, spot: number, strike: number) {
  if ((kind !== 'PUT' && kind !== 'CALL') || !Number.isFinite(spot) || spot < 0 ||
      !Number.isFinite(strike) || strike <= 0) throw new RangeError('Invalid option or underlying');
  return Math.max(0, kind === 'PUT' ? strike - spot : spot - strike);
}

/** Profit per share for one leg, before fees. Premium is always quoted positively. */
export function optionProfit(kind: Kind, side: 'long' | 'short', spot: number, strike: number, premium: number) {
  if (!Number.isFinite(premium) || premium < 0 || (side !== 'long' && side !== 'short')) {
    throw new RangeError('Invalid premium or side');
  }
  const profit = optionPayoff(kind, spot, strike) - premium;
  return side === 'long' || profit === 0 ? profit : -profit;
}
