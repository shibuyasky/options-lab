export const riskFreeRate = 0.04;
const normalDensity = (x: number) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);

export function normalCdf(x: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = normalDensity(x) * t * (0.319381530 + t * (-0.356563782 +
    t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x < 0 ? tail : 1 - tail;
}

export interface BlackScholesInputs {
  spot: number;
  strike: number;
  years: number;
  volatility: number;
  riskFreeRate: number;
}

// European vanilla options with zero dividends, on a 365-day year.
// Theta is per day. Vega and rho are per one percentage point.
export function blackScholes(kind: 'CALL' | 'PUT', {
  spot, strike, years, volatility, riskFreeRate,
}: BlackScholesInputs) {
  if (![spot, strike, years, volatility, riskFreeRate].every(Number.isFinite) ||
      spot <= 0 || strike <= 0 || years <= 0 || volatility <= 0) {
    throw new RangeError('Black–Scholes requires a positive spot, strike, term, and volatility');
  }

  const rootTime = Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (riskFreeRate + volatility ** 2 / 2) * years) / (volatility * rootTime);
  const d2 = d1 - volatility * rootTime;
  const discount = Math.exp(-riskFreeRate * years);
  const direction = kind === 'CALL' ? 1 : -1;
  const nd1 = normalCdf(direction * d1);
  const nd2 = normalCdf(direction * d2);
  const density = normalDensity(d1);
  return {
    price: Math.max(0, direction * (spot * nd1 - strike * discount * nd2)),
    delta: direction * nd1,
    gamma: density / (spot * volatility * rootTime),
    theta: (-spot * density * volatility / (2 * rootTime) - direction * riskFreeRate * strike * discount * nd2) / 365,
    vega: spot * density * rootTime / 100,
    rho: direction * strike * years * discount * nd2 / 100,
  };
}
