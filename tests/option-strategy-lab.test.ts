import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {blackScholes} from '../src/services/blackScholes.ts';
// @ts-ignore Browser JavaScript module.
import {analyzeStrategy} from '../public/components/strategyAnalytics.js';
// @ts-ignore Browser JavaScript module.
import {selectPreset} from '../public/components/strategyPresets.js';

const leg = (kind: 'CALL' | 'PUT', side: 'buy' | 'sell', strike: number, limit: number, days = 30) =>
  ({kind, side, strike, limit, days, qty: 1, iv: .25, expiration: days === 30 ? '2027-01-15' : '2027-02-12'});
const noStock = {shares: 0, basis: 0};
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} vs ${expected}`);

test('option builder computes both exact condor break-evens and uses entry limits in P/L', () => {
  const result = analyzeStrategy([
    leg('PUT', 'buy', 90, .5), leg('PUT', 'sell', 95, 1.5),
    leg('CALL', 'sell', 105, 1.5), leg('CALL', 'buy', 110, .5),
  ], noStock, 100, .25);
  assert.equal(result.netCredit, 200);
  assert.equal(result.maxProfit, 200);
  assert.equal(result.maxLoss, 300);
  assert.equal(result.collateral, 300);
  assert.deepEqual(result.breakEvens, [93, 107]);
  close(result.expiration(94.73), 173);
  close(result.theoretical(100, 30, 0), 200);
  assert.ok(result.pop > .6 && result.pop < .7);
});

test('stock legs offset short call tail risk and cash-secured puts reserve full strike collateral', () => {
  const call = leg('CALL', 'sell', 105, 2);
  const covered = analyzeStrategy([call], {shares: 100, basis: 100}, 100, .25);
  assert.equal(covered.maxProfit, 700);
  assert.equal(covered.maxLoss, 9800);
  assert.deepEqual(covered.breakEvens, [98]);
  assert.equal(analyzeStrategy([call], noStock, 100, .25).maxLoss, Infinity);
  const put = analyzeStrategy([leg('PUT', 'sell', 95, 2)], noStock, 100, .25);
  assert.equal(put.maxLoss, 9300);
  assert.equal(put.collateral, 9500);
});

test('mixed-expiry payoff marks the later leg at first expiry and shifts volatility only in scenarios', () => {
  const result = analyzeStrategy([leg('CALL', 'sell', 100, 2), leg('CALL', 'buy', 100, 4, 58)], noStock, 100, .25);
  const input = {spot: 100, strike: 100, years: 28 / 365, volatility: .25, riskFreeRate: .04};
  assert.equal(result.mixed, true);
  assert.equal(result.firstDays, 30);
  close(result.expiration(100), 100 * blackScholes('CALL', input).price - 200);
  close(result.theoretical(100, 30, 10), 100 * blackScholes('CALL', {...input, volatility: .35}).price - 200);
  assert.equal(result.breakEvens.length, 2);
  for (const price of result.breakEvens) close(result.expiration(price), 0);
});

test('credit-spread presets skip delta targets with no quoted protective wing', () => {
  const calls = [
    {kind: 'CALL', strike: 102, delta: .45, bid: 2, ask: 2.2, iv: .25},
    {kind: 'CALL', strike: 105, delta: .25, bid: 1.3, ask: 1.5, iv: .25},
  ];
  const preset = selectPreset('bear-call-spread', {spot: 100, days: 30, calls, puts: []});
  assert.deepEqual(preset.legs, [{contract: calls[0], side: 'sell'}, {contract: calls[1], side: 'buy'}]);
});


test('both browser entry points provide the shared staging confirmation dialog', () => {
  for (const page of ['index.html', 'research/index.html']) {
    const html = readFileSync(new URL('../public/' + page, import.meta.url), 'utf8');
    for (const id of ['confirm-dialog', 'confirm-title', 'confirm-description', 'confirm-action']) {
      assert.equal(html.split('id="' + id + '"').length - 1, 1, page + ' requires ' + id);
    }
    assert.match(html, /<form method="dialog">/);
  }
});
