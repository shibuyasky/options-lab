import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blackScholes} from '../src/services/blackScholes.ts';
import {optionDte} from '../src/services/optionChainProvider.ts';

const inputs = {spot: 100, strike: 100, years: 1, volatility: 0.2, riskFreeRate: 0.05};
const close = (actual: number, expected: number, tolerance = 0.00002) =>
  assert(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);

test('Black–Scholes prices and Greeks match a reference call and put', () => {
  const call = blackScholes('CALL', inputs);
  const put = blackScholes('PUT', inputs);
  for (const [key, expected] of Object.entries({price: 10.450584, delta: 0.636831, gamma: 0.018762,
    theta: -0.017573, vega: 0.375240, rho: 0.532325}) as [keyof typeof call, number][]) {
    close(call[key], expected);
  }
  close(put.price, 5.573526);
  close(put.delta, -0.363169);
  close(put.theta, -0.004542);
  close(put.rho, -0.418905);
  close(call.price - put.price, inputs.spot - inputs.strike * Math.exp(-inputs.riskFreeRate * inputs.years));
  assert.equal(call.gamma, put.gamma);
  assert.equal(call.vega, put.vega);
});

test('Black–Scholes rejects unusable inputs and handles a negative rate', () => {
  for (const overrides of [{years: 0}, {volatility: 0}, {spot: -1}, {strike: NaN}, {riskFreeRate: Infinity}]) {
    assert.throws(() => blackScholes('PUT', {...inputs, ...overrides}), RangeError);
  }
  assert(blackScholes('PUT', {...inputs, riskFreeRate: -0.01}).price > 0);
});

test('option DTE uses 4 p.m. New York market close in winter and summer', () => {
  assert.equal(optionDte('2026-01-16', Date.UTC(2026, 0, 16, 21)), 0);
  assert.equal(optionDte('2026-07-17', Date.UTC(2026, 6, 17, 20)), 0);
  assert(Number.isNaN(optionDte('2026-02-30', Date.UTC(2026, 0, 1))));
});
