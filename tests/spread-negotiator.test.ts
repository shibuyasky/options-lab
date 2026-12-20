import assert from 'node:assert/strict';
import test from 'node:test';
import * as server from '../src/services/spreadNegotiator.ts';
// @ts-ignore Browser ES module
import * as client from '../public/components/spreadNegotiator.js';

const {negotiate, limitMetrics, stepPrice, snapPrice, fillOdds, rollCredit} = server;
const busy = {openInterest: 500, volume: 100};
const near = (actual: number | null, expected: number, tolerance: number, label: string) =>
  assert.ok(actual !== null && Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' vs ' + expected);

test('a $0.30 × $0.60 sale walks nickel rungs and never defaults to the full ask', () => {
  const n = negotiate({bid: .30, ask: .60, side: 'sell_to_open', ...busy});
  assert.deepEqual([n.tick, n.start, n.target, n.limit, n.natural], [.05, .50, .45, .35, .30]);
  assert.ok(n.rungs.every(r => r.price < .60));
  assert.deepEqual(n.rungs.map(r => r.odds.label), ['Patient', 'Moderate', 'High']);
  assert.match(n.playbook, /Try \$0\.50 first; if unfilled after 30–60s, walk down \$0\.05 to \$0\.45 sweet spot\. Don’t settle for \$0\.30 bid/);
  assert.match(n.warnings.join(' '), /Very wide.*full ask \(\$0\.60\)/);
  assert.equal(n.quality.label, 'Very wide');
});

test('$0.45 against a $0.30 bid is +$15.00 and +50%', () => {
  const m = limitMetrics(.45, {bid: .30, ask: .60, kind: 'CALL', spot: 27, strike: 29, avgCostBasis: 25, dte: 7});
  assert.deepEqual([m.total, m.extraDollarsVsNatural, m.breakeven, m.maxProfit], [45, 15, 24.55, 445]);
  near(m.pctBoostVsNatural, 50, .1, 'boost');
  near(m.termReturnPct, 100 * .45 / 27, .1, 'term');
  near(m.monthlyPct, 100 * .45 / 27 * 30 / 7, .1, 'pace');
  assert.equal(limitMetrics(.45, {bid: .30, ask: .60, spot: 27, strike: 29, contracts: 2}).extraDollarsVsNatural, 30);
  const put = limitMetrics(.45, {bid: .30, ask: .60, kind: 'PUT', spot: 27, strike: 25, dte: 30});
  assert.deepEqual([put.breakeven, put.maxProfit], [24.55, 45]);
  near(put.monthlyPct, 1.8, .1, 'put pace on reserved cash');
});

test('thin trading leans the target toward the side that fills', () => {
  assert.equal(negotiate({bid: .30, ask: .60, openInterest: 3, volume: 0}).target, .40);
  assert.equal(negotiate({bid: .30, ask: .60, side: 'buy_to_close', openInterest: 3, volume: 0}).target, .50);
  assert.equal(negotiate({bid: .30, ask: .60}).target, .45, 'unknown liquidity stays at the middle');
});

test('penny quotes use $0.01 ticks, and higher prices use nickels or dimes', () => {
  const penny = negotiate({bid: 1.80, ask: 1.84, ...busy});
  assert.deepEqual([penny.tick, penny.start, penny.target, penny.limit], [.01, 1.83, 1.82, 1.81]);
  assert.equal(negotiate({bid: 4.10, ask: 4.50, ...busy}).tick, .10);
  assert.equal(negotiate({bid: 4.15, ask: 4.50, ...busy}).tick, .05);
  assert.equal(stepPrice(2.95, 1, 2.80, 3.40), 3);
  assert.equal(stepPrice(3, 1, 2.80, 3.40), 3.1);
  assert.equal(stepPrice(3, -1, 2.80, 3.40), 2.95);
  assert.equal(stepPrice(.60, 1, .30, .60), .60);
  assert.equal(snapPrice(.47, .30, .60), .45);
  assert.equal(snapPrice(9, .30, .60), .60);
});

test('a buyback mirrors the ladder from the bid side', () => {
  const n = negotiate({bid: .30, ask: .60, side: 'buy_to_close', ...busy});
  assert.deepEqual([n.start, n.target, n.limit, n.natural], [.40, .45, .55, .60]);
  assert.ok(n.rungs.every(r => r.price < .60));
  assert.match(n.playbook, /walk up \$0\.05 to \$0\.45/);
  assert.equal(limitMetrics(.45, {bid: .30, ask: .60, side: 'buy_to_close'}).extraDollarsVsNatural, 15);
  assert.equal(fillOdds(.60, .30, .60, 'buy_to_close').label, 'Instant');
  assert.equal(fillOdds(.30, .30, .60, 'buy_to_close').label, 'Unlikely at Bid');
  assert.equal(negotiate({bid: 0, ask: .05, side: 'buy_to_close'}).target, null);
});

test('bad quotes give an honest warning, never a price', () => {
  for (const [quote, pattern] of [[{bid: 0, ask: .10}, /No bid/], [{bid: .60, ask: .30}, /Crossed/], [{bid: null, ask: .30}, /No usable/],
    [{bid: NaN, ask: .30}, /No usable/], [{bid: 0, ask: 0}, /No usable/]] as const) {
    const n = negotiate(quote);
    assert.equal(n.ok, false);
    assert.deepEqual([n.start, n.target, n.limit, n.rungs.length], [null, null, null, 0]);
    assert.match(n.warnings[0], pattern);
  }
  const missing = limitMetrics(.45, {bid: 0, ask: .60});
  assert.deepEqual([missing.pctBoostVsNatural, missing.termReturnPct, missing.breakeven, missing.maxProfit], [null, null, null, null]);
  const huge = negotiate({bid: .05, ask: 5, ...busy});
  assert.ok(huge.ok && huge.target! < 5 && /Very wide/.test(huge.warnings[0]));
});

test('a roll nets the buyback target against the new sale target', () => {
  assert.deepEqual(rollCredit({bid: .30, ask: .60, ...busy}, {bid: .80, ask: 1.10, ...busy}), {target: .50, natural: .20});
  assert.equal(rollCredit({bid: .30, ask: .60}, {bid: 0, ask: .10}), null);
});

test('every rung is a tradable price in order, and browser and server agree', () => {
  for (const side of ['sell_to_open', 'buy_to_close'] as const) for (const step of [1, 5, 10]) for (let bid = 0; bid <= 400; bid += step * 3) for (const ticks of [0, 1, 2, 3, 4, 7, 20, 61]) {
    const quote = {bid: bid / 100, ask: (bid + ticks * step) / 100, side, openInterest: bid % 2 ? 10 : 900, volume: 5}, n = negotiate(quote), text = JSON.stringify(quote);
    assert.deepEqual(client.negotiate(quote), n, text);
    if (!n.ok) continue;
    const [start, target, limit] = n.rungs.map(r => Math.round(r.price * 100)), sign = side === 'sell_to_open' ? 1 : -1;
    assert.ok((start - target) * sign >= 0 && (target - limit) * sign >= 0, text + ' order ' + [start, target, limit]);
    for (const price of [start, target, limit]) {
      assert.ok(price >= Math.min(bid, 400) && price <= bid + ticks * step, text);
      assert.deepEqual(client.limitMetrics(price / 100, {...quote, spot: 27, strike: 29, dte: 7}), limitMetrics(price / 100, {...quote, spot: 27, strike: 29, dte: 7}));
      assert.equal(client.stepPrice(price / 100, 1, quote.bid, quote.ask), stepPrice(price / 100, 1, quote.bid, quote.ask));
    }
    if (ticks > 1) assert.notEqual(target, side === 'sell_to_open' ? bid + ticks * step : bid, text + ' target is the far side');
  }
});

test('a sale mid rounds down to a tradable tick, as the trade ticket uses it (MATH-12)', () => {
  assert.equal(client.snapPrice((3.05 + 3.20) / 2, 3.05, 3.20, 'down'), 3.10);
  assert.equal(client.snapPrice((1.00 + 1.15) / 2, 1.00, 1.15, 'down'), 1.05);
});
