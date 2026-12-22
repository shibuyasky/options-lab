import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileWheelCycles, wheelMetrics, calendarDte, marketDate, chainDte, sessionHours,
  optionProfit, optionPayoff, estimateMark, putCycleResults} from 'options-wheel-engine';

const put = {kind: 'PUT', strike: 100, expiration: '2026-03-20', multiplier: 100};
const lower = {...put, strike: 90};
const call = {...put, kind: 'CALL', strike: 105, expiration: '2026-04-17'};
const fill = (id, date, action, contract, netPremium, extra = {}) =>
  ({id, ticker: 'XYZ', currency: 'USD', date, action, contract, contracts: 1, netPremium, ...extra});
const start = fill('a', '2026-03-02', 'open', put, 200);

test('CSP expiration books premium once, honors corrections and ignores voids', () => {
  const end = fill('b', put.expiration, 'expire', put, 0);
  const cycles = reconcileWheelCycles([start, end, end, {...start, netPremium: 175}]);
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0].capital, 10000);
  assert.equal(cycles[0].status, 'put_expired');
  assert.deepEqual([...putCycleResults(cycles)], [['b', 175]]);
  assert.deepEqual(reconcileWheelCycles([start, {...start, voided: true}]), []);
  assert.equal(wheelMetrics(reconcileWheelCycles([start])[0], Date.parse('2026-03-02T22:00Z')).annualizedYield, null);
});

test('two assigned strikes, partial call-away and whole-cycle break-even', () => {
  const events = [start, fill('b', start.date, 'open', lower, 100),
    fill('c', put.expiration, 'assign', put, 0), fill('d', lower.expiration, 'assign', lower, 0),
    fill('e', '2026-03-23', 'open', call, 50), fill('f', call.expiration, 'assign', call, 0)];
  const [cycle] = reconcileWheelCycles(events);
  assert.deepEqual(reconcileWheelCycles(events.toReversed()), [cycle]);
  assert.equal(cycle.shares, 100);
  assert.equal(cycle.shareCost, 9500);
  assert.equal(cycle.realizedStock, 1000);
  assert.equal(cycle.netPremium, 350);
  assert.equal(wheelMetrics(cycle, Date.parse('2026-04-17T20:00Z')).adjustedCostBasis, 81.5);
});

test('only assigned shares can secure a call', () => {
  const [c] = reconcileWheelCycles([start, fill('b', put.expiration, 'assign', put, 0),
    fill('c', '2026-03-23', 'open', call, 150, {contracts: 2})]);
  assert.equal(c.openOptions[0].contracts, 1);
  assert.equal(c.netPremium, 275);
  assert.equal(c.status, 'call_open');
});

test('only an explicit linked roll releases the first reserve atomically', () => {
  const close = fill('c', '2026-03-10', 'close', put, -40);
  const open = fill('o', close.date, 'open', lower, 70);
  const [plain] = reconcileWheelCycles([start, close, open]);
  assert.equal(plain.capital, 19000);
  assert.equal(plain.rolledContracts, 0);
  const [roll] = reconcileWheelCycles([start, {...open, comboId: '1'}, {...close, comboId: '1'}]);
  assert.equal(roll.capital, 10000);
  assert.equal(roll.netPremium, 230);
  assert.equal(roll.rolledContracts, 1);
  assert.equal(roll.openOptions[0].strike, 90);
});

test('Eastern calendar days span DST, with no holiday or invalid expiration', () => {
  const now = Date.parse('2026-03-08T04:30Z');
  assert.equal(marketDate(now), '2026-03-07');
  assert.equal(calendarDte('2026-03-09', now), 2);
  for (const d of ['2026-02-30', '2026-04-03', '2026-07-03', '2026-11-26', '2026-03-08']) {
    assert.ok(Number.isNaN(calendarDte(d, now)));
  }
});

test('regular and early closes use the eligible ETF extension only', () => {
  for (const [date, utc] of [['2026-07-06', '20'], ['2026-11-27', '18'], ['2026-12-24', '18']]) {
    const close = Date.parse(date + 'T' + utc + ':00:00Z');
    assert.equal(sessionHours(Date.parse(date)).close, utc === '20' ? 16 : 13);
    assert.equal(chainDte(date, close, 'AAPL'), 0);
    assert.equal(chainDte(date, close + 900000, 'spy'), 0);
    assert.equal(calendarDte(date, close), 0);
  }
});

test('expiration payoff and premium are per share', () => {
  assert.equal(optionPayoff('PUT', 0, 90), 90);
  assert.equal(optionProfit('CALL', 'short', 105, 100, 2), -3);
  assert.equal(optionProfit('PUT', 'long', 85, 90, 1), 4);
  assert.throws(() => optionPayoff('CALL', -1, 2), RangeError);
});

const quote = {kind: 'CALL', strike: 100, bid: 2, ask: 2.2, delta: .5, gamma: .1};
const chain = {isRealtime: false, anchorSpotPrice: 100, yearsAtAnchor: .1, yearsNow: .1,
  anchorSessionDate: '2026-03-02', sessionDate: '2026-03-02'};
test('bounded Delta-Gamma marks remain estimates, even at extreme gamma', () => {
  const m = estimateMark(quote, chain, 101);
  assert.equal(m.method, 'delta_gamma');
  assert.equal(m.mark, 2.65);
  assert.equal(m.delta, .6);
  assert.equal(m.isEstimated, true);
  const high = estimateMark({...quote, gamma: 500}, chain, 102);
  assert.equal(high.mark, 102);
  assert.equal(high.delta, .99);
  assert.ok(high.bid <= high.mark && high.ask >= high.mark && high.ask <= 102);
  assert.equal(estimateMark({...quote, iv: .25}, chain, 104).method, 'black_scholes');
});
test('no estimates across sessions, on zero DTE, or for crossed or wide markets', () => {
  assert.equal(estimateMark(quote, {...chain, sessionDate: '2026-03-03'}, 101), null);
  assert.equal(estimateMark(quote, {...chain, calendarDte: 0}, 101), null);
  assert.equal(estimateMark({...quote, bid: 3}, chain, 101), null);
  assert.equal(estimateMark({...quote, bid: 1}, chain, 101), null);
});

test('replay rejects invalid lots and ambiguous local times', () => {
  for (const bad of [{contracts: -1}, {netPremium: Infinity}, {date: '2026-02-30'}, {date: '2026-03-02T12:00'}]) {
    assert.throws(() => reconcileWheelCycles([{...start, ...bad}]), RangeError);
  }
});

test('equivalent UTC midnight timestamps keep linked legs together', () => {
  const next = fill('o', '2026-03-10', 'open', lower, 70, {comboId: 'pair'});
  for (const date of ['2026-03-10T00:00:00Z', '2026-03-10T00:00:00.000Z', '2026-03-09T20:00:00-04:00']) {
    const close = fill('c', date, 'close', put, -40, {comboId: 'pair'});
    const result = reconcileWheelCycles([start, close, next]);
    assert.equal(result.length, 1);
    assert.equal(result[0].rolledContracts, 1);
  }
});

test('malformed link, strike and void fields cannot understate exposure', () => {
  for (const bad of [{comboId: '  '}, {comboId: 1}, {voided: 'false'}, {contract: {...put, strike: '100'}}]) {
    assert.throws(() => reconcileWheelCycles([{...start, ...bad}]), RangeError);
  }
});
