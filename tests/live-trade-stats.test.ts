import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error browser module without types
import {parseInspect, rollChoices, syncedTrade, tradeStats} from '../public/components/tradeStatsDrawer.js';
// @ts-expect-error browser module without types
import {pricedAt} from '../public/components/priceNegotiator.js';
// @ts-expect-error browser module without types
import {negotiatedFill} from '../public/paperDesk.js';

const now = Date.parse('2026-12-10T16:00:00Z');
const call = {ticker: 'FIGR', kind: 'CALL', strike: 29, expiration: '2026-12-24', contracts: 1, entry: .45, basis: 25};
const quote = {bid: .3, ask: .6, spot: 27, delta: .28, deltaSource: 'estimated_bs'};
const near = (actual: number, expected: number, tolerance: number) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' is not ' + expected);

test('sample covered call: every stat matches the hand calculation', () => {
  const s = tradeStats(call, quote, now);
  assert.equal(s.dte, 14);
  near(s.entryCredit, 45, .05); near(s.mark, .45, .005); near(s.openPnl, 0, .05); near(s.pctCaptured, 0, .1);
  near(s.pnlAtAsk, -15, .05);
  near(s.cushion, 2, .05); near(s.cushionPct, 7.407, .1);
  near(s.probOtm, 72, .1); assert.equal(s.deltaEstimated, true);
  near(s.termReturnPct, 1.6667, .1); near(s.monthlyPct, 3.5714, .1);
  near(s.breakeven, 24.55, .05); near(s.maxProfit, 445, .05);
  assert.equal(s.edge.atFill, false, 'today’s quote is never presented as the quote at the fill');
  near(s.edge.vsBid, 15, .05); near(s.edge.vsMid, 0, .05); near(s.edge.position, 50, .1);
  assert.equal(s.next.key, 'track');
});

test('a known fill quote replaces today’s quote, and dollars cover every contract', () => {
  const s = tradeStats({...call, contracts: 3, fillBid: .4, fillAsk: .5}, {...quote, bid: .1, ask: .14}, now);
  assert.equal(s.edge.atFill, true);
  near(s.edge.vsBid, 15, .05); near(s.entryCredit, 135, .05); near(s.openPnl, 99, .05); near(s.pctCaptured, 73.33, .1);
  assert.equal(s.next.key, 'profit');
});

test('cash-secured put measures yield on the strike and cushion below the stock', () => {
  const s = tradeStats({...call, kind: 'PUT', strike: 25, entry: .5, basis: null}, {...quote, delta: -.2}, now);
  near(s.cushion, 2, .05); near(s.termReturnPct, 2, .1); near(s.breakeven, 24.5, .05); near(s.maxProfit, 50, .05); near(s.probOtm, 80, .1);
});

test('a tested strike outranks the profit window, and an expired contract outranks both', () => {
  assert.equal(tradeStats(call, {...quote, spot: 28.8}, now).next.key, 'roll');
  assert.equal(tradeStats(call, {...quote, spot: 30}, now).next.key, 'roll');
  assert.equal(tradeStats({...call, expiration: '2026-12-04'}, quote, now).next.key, 'expired');
});

test('missing inputs stay unknown instead of becoming zero', () => {
  const none = tradeStats(call, null, now);
  for (const key of ['mark', 'openPnl', 'pctCaptured', 'cushion', 'delta', 'probOtm', 'termReturnPct', 'edge']) assert.equal(none[key], null, key);
  assert.equal(none.next.key, 'unknown');
  assert.equal(tradeStats({...call, entry: null}, quote, now).openPnl, null);
  const spotBasis = tradeStats({...call, basis: null}, quote, now);
  assert.equal(spotBasis.basisSource, 'today’s price');
});

test('inspect links accept only a complete, real contract', () => {
  assert.deepEqual(parseInspect('figr:2026-12-24:29:c:0.45'), {ticker: 'FIGR', expiration: '2026-12-24', strike: 29, kind: 'CALL', entry: .45, contracts: 1, source: 'manual'});
  assert.equal(parseInspect('FIGR:2026-12-24:29:P:0.45:2').contracts, 2);
  for (const bad of [null, '', 'FIGR', 'FIGR:2026-02-31:29:C:0.45', 'FIGR:2026-12-24:0:C:0.45', 'FIGR:2026-12-24:29:X:0.45', 'FIGR:2026-12-24:29:C:0', 'FIGR:2026-12-24:29:C:0.45:0',
    '<img>:2026-12-24:29:C:0.45', 'FIGR:2026-12-24:29:C:0.45&x=1']) assert.equal(parseInspect(bad), null, String(bad));
});

test('roll choices never roll down a call or offer a strike in the money', () => {
  const row = (strike: number, bid: number, delta: number) => ({quoteAt:new Date(now).toISOString(),expiration: '2027-01-15', strike, bid, ask: bid + .1, delta, multiplier: 100});
  const chain = {dataSource:'live',provider:'Fixture',retrievedAt:new Date(now).toISOString(),asOf:new Date(now).toISOString(),spot: 29.5, calls: [row(28, 2, .6), row(29, 1.5, .5), row(31, 1, .35), row(33, .5, .2), row(34, 0, .1)], puts: []};
  const choices = rollChoices(call, {bid: .9, ask: 1}, [chain], now);
  assert.deepEqual(choices.map((c: any) => c.row.strike), [31, 33]);
  assert.ok(choices[0].credit.natural <= choices[0].credit.target);
  near(choices[0].credit.natural, 0, .005);
});

test('paper fills at the chosen limit, keeps the real bid, and refuses prices outside the quote', () => {
  const trade = {bid: .3, ask: .6, strike: 29};
  assert.deepEqual(negotiatedFill(trade, .45), {...trade, bid: .45, limit: .45, quotedBid: .3});
  assert.equal(negotiatedFill(trade, undefined).bid, .3);
  for (const bad of [.29, .61, .455, NaN, -1]) assert.equal(negotiatedFill(trade, bad), null, String(bad));
});

test('a contract without a bid keeps its credit and yields unknown', () => {
  const row = pricedAt({bid: null, ask: .6, spot: 27, strike: 29, dte: 14, kind: 'CALL', premium: null}, null);
  assert.deepEqual([row.limit, row.premium, row.actual, row.monthly], [null, null, null, null]);
});

test('synced matching adds split positions and never borrows another account’s share cost', () => {
  const option = (quantity: string, averageCost: string) => ({kind: 'option', ticker: 'FIGR', putCall: 'CALL', strike: '29', expiration: '2026-12-24', quantity, averageCost, currency: 'USD', multiplier: 100});
  const shares = (averageCost: string) => ({kind: 'equity', ticker: 'FIGR', quantity: '100', averageCost, currency: 'USD'});
  const account = (id: string, positions: object[]) => ({account_id: id, account: {id, name: 'Sample ' + id}, positions});
  const one = account('a', [option('-1', '0.45'), shares('25')]), rich = account('b', [shares('40')]);
  assert.equal(syncedTrade([one, rich], call).basis, 25);
  assert.equal(syncedTrade([one, rich], call).trade.entry, .45);
  const both = syncedTrade([one, account('c', [option('-3', '0.65'), shares('27')])], call);
  assert.equal(both.trade.contracts, 4); near(both.trade.entry, .6, 1e-9); assert.equal(both.basis, 26); assert.equal(both.trade.account, '2 accounts');
  assert.equal(syncedTrade([one, rich], {...call, accountId: 'b'}).trade, null);
  assert.deepEqual(syncedTrade([one, rich], {...call, strike: 31}), {basis: null, trade: null});
  assert.deepEqual(syncedTrade([rich], {...call, strike: 31}), {basis: 40, trade: null});
});

test('the chance to expire worthless comes from IV, and falls back to delta without one', async () => {
  // @ts-ignore Browser module
  const {probOtm} = await import('../public/components/optionMath.js');
  const put = {kind: 'PUT', spot: 100, strike: 95, dte: 30, delta: -.31};
  near(probOtm({...put, iv: 3}), 36, 1); near(probOtm({...put, iv: .4}), 66, 1);
  near(probOtm({...put, iv: 3}) + probOtm({...put, kind: 'CALL', iv: 3}), 100, 1e-9);
  for (const bad of [{}, {iv: 0}, {iv: .4, dte: 0}]) near(probOtm({...put, ...bad}), 69, 1e-9);
  assert.equal(probOtm({...put, delta: null}), null);
  near(tradeStats(call, {...quote, iv: 3}, now).probOtm, probOtm({kind: 'CALL', spot: 27, strike: call.strike, dte: 14, iv: 3}), 1e-9);
});
