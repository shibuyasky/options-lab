import assert from 'node:assert/strict';
import {test} from 'node:test';
import {calculatePayoff, PayoffInputError} from '../src/services/payoffEngine.ts';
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
