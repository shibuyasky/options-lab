import assert from 'node:assert/strict';
import {test} from 'node:test';
import {calculatePayoff, calculateScenarioPayoff, PayoffInputError} from '../src/services/payoffEngine.ts';
import {blackScholes, normalCdf} from '../src/services/blackScholes.ts';
import type {PayoffInput} from '../src/services/payoffEngine.ts';

function payoff(strategy: PayoffInput['strategy'], quotes: [number, number][], stockBasis?: number,
  contracts = 1, dte = 30) {
  return calculatePayoff({strategy, dte, contracts, stockBasis,
    legs: quotes.map(([strike, premium]) => ({strike, premium}))});
}

function summary(strategy: PayoffInput['strategy'], quotes: [number, number][],
  expected: {maxProfit: number; maxLoss: number; breakEvens: number[]; capital: number}, stockBasis?: number) {
  const {maxProfit, maxLoss, breakEvens, breakEvenRanges, capital, annualizedRoc} = payoff(strategy, quotes, stockBasis);
  assert.deepEqual({maxProfit, maxLoss, breakEvens, capital}, expected);
  assert.deepEqual(breakEvenRanges, []);
  assert.ok(Math.abs(annualizedRoc! - expected.maxProfit / expected.capital * 365 / 30) < 1e-12);
}

test('covered call includes the stock downside and caps the gain at the short strike', () => {
  summary('covered-call', [[105, 2]], {maxProfit: 700, maxLoss: 9800, breakEvens: [98], capital: 9800}, 100);
  assert.deepEqual(payoff('covered-call', [[105, 2]], 100).points,
    [{price: 0, profitLoss: -9800}, {price: 105, profitLoss: 700}]);
});

test('cash-secured put reserves the strike less premium and scales with contracts', () => {
  summary('cash-secured-put', [[95, 2]], {maxProfit: 200, maxLoss: 9300, breakEvens: [93], capital: 9300});
  const two = payoff('cash-secured-put', [[95, 2]], undefined, 2);
  assert.equal(two.maxLoss, 18600);
  assert.equal(two.maxProfit, 400);
  assert.deepEqual(two.breakEvens, [93]);
  assert.equal(two.annualizedRoc, payoff('cash-secured-put', [[95, 2]]).annualizedRoc);
});

test('bull put spread reaches maximum loss at the long put and profits above the short put', () => {
  summary('bull-put-spread', [[90, .5], [95, 2]],
    {maxProfit: 150, maxLoss: 350, breakEvens: [93.5], capital: 350});
  assert.deepEqual(payoff('bull-put-spread', [[90, .5], [95, 2]]).points.map(p => p.profitLoss), [-350, -350, 150]);
});

test('bear call spread reaches maximum loss at the long call and profits below the short call', () => {
  summary('bear-call-spread', [[105, 2], [110, .5]],
    {maxProfit: 150, maxLoss: 350, breakEvens: [106.5], capital: 350});
  assert.deepEqual(payoff('bear-call-spread', [[105, 2], [110, .5]]).points.map(p => p.profitLoss), [150, 150, -350]);
});

test('iron condor finds two break-evens and uses the larger wing loss for ROC', () => {
  const quotes: [number, number][] = [[90, .5], [95, 1.5], [105, 1.5], [113, .5]];
  summary('iron-condor', quotes, {maxProfit: 200, maxLoss: 600, breakEvens: [93, 107], capital: 600});
  assert.deepEqual(payoff('iron-condor', quotes).points.map(p => p.profitLoss), [-300, -300, 200, 200, -600]);
});

test('collar includes stock and a net debit or credit in its floor, cap, and break-even', () => {
  summary('collar', [[95, 2], [105, 1.5]],
    {maxProfit: 450, maxLoss: 550, breakEvens: [100.5], capital: 10050}, 100);
  summary('collar', [[95, 1.5], [105, 2]],
    {maxProfit: 550, maxLoss: 450, breakEvens: [99.5], capital: 9950}, 100);
});

test('flat zero segments, boundary roots and positions without a break-even are represented', () => {
  const put = payoff('cash-secured-put', [[95, 0]]);
  assert.deepEqual(put.breakEvens, []);
  assert.deepEqual(put.breakEvenRanges, [{from: 95, to: null}]);
  const flat = payoff('collar', [[100, 1.4], [100, 1.4]], 100);
  assert.deepEqual(flat.breakEvenRanges, [{from: 0, to: null}]);
  const call = payoff('bear-call-spread', [[105, 1.5], [110, 1.5]]);
  assert.deepEqual(call.breakEvenRanges, [{from: 0, to: 105}]);
  const condor = payoff('iron-condor', [[90, 1], [95, 1], [105, 1], [110, 1]]);
  assert.deepEqual(condor.breakEvenRanges, [{from: 95, to: 105}]);
  const loses = payoff('covered-call', [[95, 2]], 100);
  assert.deepEqual(loses.breakEvens, []);
  assert.equal(loses.maxProfit, 0);
  assert.ok(loses.annualizedRoc! < 0);
  assert.deepEqual(payoff('cash-secured-put', [[95, 95]]).breakEvens, [0]);
  assert.equal(payoff('cash-secured-put', [[95, 95]]).annualizedRoc, null);
});

test('payoff rejects malformed legs, invalid numeric inputs, and crossed strikes', () => {
  const valid = {strategy: 'collar', dte: 30, contracts: 1, stockBasis: 100,
    legs: [{strike: 95, premium: 2}, {strike: 105, premium: 1}]};
  for (const input of [{strategy: 'unknown'}, {dte: 0}, {contracts: 1.5}, {stockBasis: undefined},
    {legs: [{}]}, {legs: [{strike: 105, premium: 2}, {strike: 95, premium: 1}]},
    {legs: [{strike: 95, premium: Infinity}, {strike: 105, premium: 1}]}]) {
    assert.throws(() => calculatePayoff({...valid, ...input}), PayoffInputError, JSON.stringify(input));
  }
  assert.throws(() => payoff('iron-condor', [[90, 1], [105, 2], [95, 2], [110, 1]]), /ascending/);
  assert.throws(() => payoff('bear-call-spread', [[105, 2], [105, 1]]), /ascending/);
});

test('a small positive premium is preserved and does not create a flat break-even range', () => {
  const modeled = payoff('cash-secured-put', [[0.0001, 1e-10]]);
  assert.equal(modeled.maxProfit, 1e-8);
  assert.deepEqual(modeled.breakEvenRanges, []);
  assert.ok(Math.abs(modeled.breakEvens[0] - 0.0000999999) < 1e-17);
  assert.ok(Number.isFinite(modeled.annualizedRoc));
});

const leg = (side: 'long' | 'short', kind: 'call' | 'put', strike: number, premium: number, dte = 30, contracts = 1) =>
  ({side, kind, strike, premium, dte, contracts});

function scenario(legs: ReturnType<typeof leg>[], overrides: Record<string, unknown> = {}) {
  return calculateScenarioPayoff({underlyingPrice: 100, impliedVolatility: 0.30, riskFreeRate: 0, legs, ...overrides});
}

function near(actual: number, expected: number, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
}

test('scenario iron condor computes exact roots and risk-neutral probability outside the chart sampling', () => {
  const result = scenario([leg('long', 'put', 85, 1), leg('short', 'put', 90, 2),
    leg('short', 'call', 110, 2), leg('long', 'call', 115, 1)]);
  assert.equal(result.points.length, 120);
  assert.deepEqual(result.breakEvens, [88, 112]);
  assert.deepEqual(result.breakEvenRanges, []);
  assert.equal(result.netCredit, 200);
  assert.equal(result.netDebit, 0);
  assert.equal(result.maxProfit, 200);
  assert.equal(result.maxLoss, 300);
  assert.equal(result.buyingPower, 300);
  near(result.annualizedRoc!, (200 / 300) * (365 / 30));
  const d = (price: number) => (Math.log(price / 100) + 0.30 ** 2 / 2 * 30 / 365) / (0.30 * Math.sqrt(30 / 365));
  near(result.probabilityOfProfit, normalCdf(d(112)) - normalCdf(d(88)));
  assert.ok(result.greeks.theta > 0);
  assert.ok(result.greeks.vega < 0);
});

test('scenario bull put spread respects arbitrary leg order and contract sizes', () => {
  const spread = scenario([leg('short', 'put', 95, 2, 30, 2), leg('long', 'put', 90, 1, 30, 2)]);
  assert.deepEqual(spread.breakEvens, [94]);
  assert.equal(spread.maxProfit, 200);
  assert.equal(spread.maxLoss, 800);
  assert.equal(spread.buyingPower, 800);
  assert.ok(spread.greeks.delta > 0);
  const ratio = scenario([leg('short', 'call', 110, 2, 30, 2), leg('long', 'call', 100, 5)]);
  assert.deepEqual(ratio.breakEvens, [101, 119]);
  assert.equal(ratio.maxProfit, 900);
  assert.equal(ratio.maxLoss, null);
  assert.equal(ratio.buyingPower, null);
  assert.equal(ratio.annualizedRoc, null);
});

test('scenario covered calls and collars include stock P/L, shares and entry capital', () => {
  const stock = {shares: 100, costBasis: 100};
  const covered = scenario([leg('short', 'call', 110, 2)], {stock});
  assert.deepEqual(covered.breakEvens, [98]);
  assert.equal(covered.maxProfit, 1200);
  assert.equal(covered.maxLoss, 9800);
  assert.equal(covered.buyingPower, 9800);
  assert.ok(covered.greeks.delta > 0 && covered.greeks.delta < 100);
  assert.ok(covered.greeks.rho < 0);
  const collar = scenario([leg('short', 'call', 110, 2), leg('long', 'put', 90, 3)], {stock});
  assert.deepEqual(collar.breakEvens, [101]);
  assert.equal(collar.netDebit, 100);
  assert.equal(collar.maxProfit, 900);
  assert.equal(collar.maxLoss, 1100);
  assert.equal(collar.buyingPower, 10_100);
  const flat = scenario([leg('short', 'call', 100, 3), leg('long', 'put', 100, 3)], {stock});
  assert.deepEqual(flat.breakEvens, []);
  assert.deepEqual(flat.breakEvenRanges, [{from: 0, to: null}]);
  assert.equal(flat.probabilityOfProfit, 0);
});

test('cash-secured put and long call include the correct tails and settle after expiry', () => {
  const cashSecured = scenario([leg('short', 'put', 95, 2)]);
  assert.deepEqual(cashSecured.breakEvens, [93]);
  assert.equal(cashSecured.maxProfit, 200);
  assert.equal(cashSecured.maxLoss, 9300);
  assert.equal(cashSecured.buyingPower, 9300);
  const staggeredPuts = scenario([leg('short', 'put', 95, 2), leg('short', 'put', 90, 3, 60)]);
  assert.equal(staggeredPuts.buyingPower, 18_000);
  const call = scenario([leg('long', 'call', 180, 100)], {
    scenario: {underlyingPriceShiftPct: 10, daysForward: 35},
  });
  assert.equal(call.scenarioSpot, 100 * 1.1);
  assert.equal(call.scenarioProfitLoss, -10_000);
  assert.deepEqual(call.breakEvens, [280]);
  assert.ok(call.points.at(-1)!.price > 280);
  assert.equal(call.maxProfit, null);
  assert.equal(call.maxLoss, 10_000);
  assert.equal(call.probabilityOfProfit, 0);
  assert.deepEqual(call.greeks, {delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0});
  for (const point of call.points) assert.equal(point.expirationProfitLoss, point.theoreticalProfitLoss);
});

test('calendar values the back leg at the front expiry and solves two break-even prices', () => {
  for (const kind of ['call', 'put'] as const) {
    const legs = [leg('short', kind, 100, 2.5), leg('long', kind, 100, 4.5, 60)];
    const calendar = scenario(legs, {scenario: {daysForward: 30}});
    const option = (spot: number) => blackScholes(kind === 'call' ? 'CALL' : 'PUT',
      {spot, strike: 100, years: 30 / 365, volatility: 0.30, riskFreeRate: 0});
    near(calendar.maxProfit!, (option(100).price - 2) * 100);
    assert.equal(calendar.maxLoss, 200);
    assert.equal(calendar.buyingPower, 200);
    assert.equal(calendar.expirationHorizonDays, 30);
    assert.equal(calendar.breakEvens.length, 2);
    assert.ok(calendar.breakEvens[0] < 100 && calendar.breakEvens[1] > 100);
    for (const root of calendar.breakEvens) {
      const front = Math.max(0, kind === 'call' ? root - 100 : 100 - root);
      near(option(root).price - front, 2);
    }
    near(calendar.greeks.vega, option(100).vega * 100);
    assert.equal(calendar.probabilityOfProfit, 1);
    near(calendar.scenarioProfitLoss, calendar.maxProfit!);
    for (const point of calendar.points) near(point.expirationProfitLoss, point.theoreticalProfitLoss);
  }
});

test('diagonal scenarios apply spot, IV and time shocks independently of the baseline curve', () => {
  const legs = [leg('short', 'call', 105, 1.5), leg('long', 'call', 100, 4, 60)];
  const result = scenario(legs, {scenario: {underlyingPriceShiftPct: 5, ivShiftPts: 7, daysForward: 10}});
  near(result.scenarioSpot, 105);
  const options = [[100, 50, 1], [105, 20, -1]].map(([strike, days, sign]) => ({
    sign, value: blackScholes('CALL', {strike, spot: 105, years: days / 365, volatility: .37, riskFreeRate: 0}),
  }));
  near(result.scenarioProfitLoss, (options[0].value.price - options[1].value.price - 2.5) * 100);
  for (const key of ['delta', 'gamma', 'vega', 'theta', 'rho'] as const) {
    near(result.greeks[key], options.reduce((sum, {value, sign}) => sum + value[key] * sign * 100, 0));
  }
  const point = result.points[60];
  const baseline = (strike: number, days: number) => blackScholes('CALL',
    {spot: point.price, strike, years: days / 365, volatility: .30, riskFreeRate: 0}).price;
  near(point.t0ProfitLoss, (baseline(100, 60) - baseline(105, 30) - 2.5) * 100);
  assert.equal(result.breakEvens.length, 1);
  assert.equal(result.maxLoss, 250);
  assert.ok(result.maxProfit! > 250);
  assert.ok(result.probabilityOfProfit > 0 && result.probabilityOfProfit < 1);
  const reverse = scenario([leg('long', 'call', 105, 1.5), leg('short', 'call', 100, 4, 60)]);
  assert.equal(reverse.buyingPower, null);
});

test('scenario validation enforces complete signed legs, future maturities and usable shocked volatility', () => {
  const now = Date.parse('2026-12-10T21:00:00Z');
  const dated = {side: 'long', kind: 'put', strike: 100, premium: 1, expiration: '2026-12-18'};
  assert.equal(calculateScenarioPayoff({underlyingPrice: 100, legs: [dated]}, now).expirationHorizonDays, 8);
  for (const invalid of [
    {legs: []}, {legs: Array(5).fill(dated)}, {legs: [{...dated, dte: 1}]},
    {legs: [{...dated, expiration: '2026-12-01'}]}, {legs: [{...dated, side: 'buy'}]},
    {legs: [{...dated, contracts: 0}]}, {scenario: {ivShiftPts: -30}}, {scenario: {unknown: 5}},
  ]) {
    assert.throws(() => calculateScenarioPayoff({underlyingPrice: 100, legs: [dated], ...invalid}, now), PayoffInputError);
  }
});
