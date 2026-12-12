import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser ES module
import {SHOCKS, stressShortPuts} from '../public/components/stressTest.js';

const put = (over = {}) => ({ticker: 'NVDA', isOption: true, optionKind: 'PUT', units: -2, size: 100, strike: 120, dte: 7, value: -392, currency: 'USD', ...over});
const prices = new Map([['NVDA', {price: 130, dataSource: 'live'}], ['AMD', {price: 100, dataSource: 'close'}], ['SIM', {price: 50, dataSource: 'simulated'}]]);

test('a 10% shock pushes a 120 put ITM on a 130 stock and reserves strike x 100 x contracts', () => {
  const result = stressShortPuts([put()], prices, 0.10);
  assert.equal(result.itmCount, 1);
  assert.equal(result.cashRequired, 24000);
  assert.equal(result.puts[0].shocked, 117);
  assert.equal(result.putLoss, 600, '(120 - 117) x 100 x 2');
  assert.equal(result.netImpact, -600);
  assert.equal(stressShortPuts([put()], prices, 0.05).itmCount, 0, '123.50 stays above 120');
});

test('equities fall by the shock, already-ITM puts count only extra intrinsic, simulated and missing prices are unpriced', () => {
  const positions = [put({ticker: 'AMD', strike: 105, units: -1}), {ticker: 'AMD', isOption: false, units: 100, value: 10000, currency: 'USD'},
    put({ticker: 'SIM'}), put({ticker: 'MISSING'}), {ticker: 'X', isOption: false, value: null, currency: 'USD'}];
  const result = stressShortPuts(positions, prices, 0.20);
  assert.equal(result.puts[0].alreadyItm, true);
  assert.equal(result.putLoss, 2000, '(105 - 80) - (105 - 100) = 20 x 100');
  assert.equal(result.equityLoss, 2000);
  assert.equal(result.netImpact, -4000);
  assert.deepEqual(result.unpriced, ['MISSING', 'SIM']);
  assert.equal(result.equityUnpriced, 1);
});

test('ignores long puts, calls, expired and non-USD positions, and rejects bad shocks', () => {
  const ignored = [put({units: 2}), put({optionKind: 'CALL'}), put({dte: -1}), put({currency: 'CAD'}), null];
  const result = stressShortPuts(ignored, prices, 0.20);
  assert.deepEqual([result.puts.length, result.cashRequired, result.netImpact], [0, 0, 0]);
  for (const bad of [0, -0.1, 1, Number.NaN]) assert.throws(() => stressShortPuts([], prices, bad), RangeError);
  assert.deepEqual(SHOCKS, [0.05, 0.10, 0.20]);
});

test('shortfalls are per account, expiring-today puts count, unmodelled puts are listed', () => {
  const positions = [put({accountId: 'a', units: -1}), put({accountId: 'b', units: -1, ticker: 'AMD', strike: 95}),
    put({accountId: 'a', dte: 0.2, units: -1}), put({accountId: 'a', size: null}), put({accountId: 'a', dte: Number.NaN}), put({accountId: 'a', dte: -1})];
  const result = stressShortPuts(positions, prices, 0.20, new Map([['a', 20000], ['b', 50000]]));
  assert.equal(result.puts.length, 3, 'expiring-today put is still open; expired one is ignored');
  assert.deepEqual(result.skipped.map((row: {reason: string}) => row.reason), ['contract size unknown', 'expiration unknown']);
  assert.deepEqual(result.shortfalls, [{accountId: 'a', required: 24000, cash: 20000, short: 4000}], 'account b covers its own put');
  assert.equal(result.puts[0].source, 'live');
  assert.deepEqual(stressShortPuts([put({accountId: 'c'})], prices, 0.2).shortfalls, [{accountId: 'c', required: 24000, cash: null, short: null}]);
});
