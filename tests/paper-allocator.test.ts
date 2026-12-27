import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {PRESETS, TBILL_BENCHMARK, allocate, crisisMagnet, eligibleProfit, emptyPlan, guardBullPut, spend, splitProfit, validWeights} from '../public/components/profitAllocator.js';
// @ts-ignore Browser ES module
import {createPaperLedger} from '../public/paperLedger.js';

const day = '2026-12-14';
test('only closed realized profit above the high-water mark is eligible, after losses are recovered', () => {
  const book = createPaperLedger();
  const put = {id:'P1', ticker:'NVDA', kind:'PUT', strike:50, bid:1, spot:52, contracts:1, expiration:'2027-01-15'};
  assert.ok(book.record(put));
  // An open credit, its reserve and the reserve's release are not profit.
  assert.equal(book.snapshot().realized, 0);
  const rolled = book.close('P1', .4, day, {id:'P2', ticker:'NVDA', kind:'PUT', strike:50, bid:1.2, ask:1.25, expiration:'2027-02-19'});
  assert.equal(rolled.pnl, 60); // the old leg closed: $100 − $40
  assert.equal(book.snapshot().realized, 60); // the new $120 roll credit stays open
  let plan = emptyPlan();
  const realized = Math.round(book.snapshot().realized * 100);
  plan = allocate(plan, realized, PRESETS['Balanced Hybrid']);
  assert.deepEqual([plan.highWater, plan.allocated, eligibleProfit(realized, plan.highWater)], [6000, 6000, 0]);
  assert.equal(allocate(plan, realized, PRESETS['Cash Sweep']), null);
  // A $25 loss must be earned back before anything new is eligible.
  assert.equal(eligibleProfit(realized - 2500, plan.highWater), 0);
  assert.equal(eligibleProfit(realized + 1000, plan.highWater), 1000);
});

test('four sleeves round down to the cent and the residual goes to T-bills', () => {
  assert.deepEqual(splitProfit(10001, PRESETS['Balanced Hybrid']), {etf:3000, bullCall:2000, bullPut:1000, tbills:4001});
  assert.deepEqual(splitProfit(7, {tbills:1, etf:33, bullCall:33, bullPut:33}), {etf:2, bullCall:2, bullPut:2, tbills:1});
  assert.equal(splitProfit(100, {tbills:50, etf:50, bullCall:1, bullPut:0}), null);
  assert.ok(Object.values(PRESETS).every(validWeights));
  assert.deepEqual(PRESETS['Cash Sweep'], {tbills:100, etf:0, bullCall:0, bullPut:0});
  assert.match(TBILL_BENCHMARK.label, /4\.39% .*DGS3MO.*assumed cash-carry benchmark/);
  const plan = allocate(emptyPlan(), 50000, PRESETS['Wheel + Bull Call Upside']);
  assert.deepEqual(plan.sleeves, {tbills:20000, etf:15000, bullCall:15000, bullPut:0});
  assert.equal(spend(plan, 'bullCall', 15001), null);
  assert.equal(spend(plan, 'bullCall', 15000).sleeves.bullCall, 0);
});

test('bull call debit spread: exact debit, no reserve, and atomic close P&L', () => {
  const book = createPaperLedger();
  const spread = {id:'S1', ticker:'SPY', strategy:'bull-call-spread', expiration:'2027-01-15', contracts:2,
    long:{strike:600, ask:12.4}, short:{strike:620, bid:4.15}};
  assert.equal(book.openSpread({...spread, long:{strike:620, ask:4}, short:{strike:600, bid:12}}), false);
  const t = book.openSpread(spread);
  assert.deepEqual([t.maxLoss, t.maxProfit], [1650, 2350]); // debit $8.25 × 200
  let s = book.snapshot();
  assert.deepEqual([s.cash, s.reserved, s.net, s.spreads.length, s.trades.length], [98350, 0, 100000, 1, 0]);
  assert.deepEqual(book.closeSpread('S1', -1100, day), {type:'Closed', date:day, amount:-2200, pnl:550});
  s = book.snapshot();
  assert.deepEqual([s.cash, s.realized, s.net, s.spreads.length], [100550, 550, 100550, 0]);
  assert.equal(book.closeSpread('S1', -1100, day), false);
});

test('guarded bull put: IVR ≥ 50, 2% spread cap, 20% assignment stop and the Crisis Magnet', () => {
  const base = {net:10_000_000, proposedMaxLoss:40_000, proposedAssignment:1_000_000};
  assert.deepEqual(guardBullPut({...base, ivRank:62}), {ok:true, park:false, reasons:[]});
  assert.deepEqual(guardBullPut({...base, ivRank:null}).reasons, ['IV Rank unknown · budget parked in cash']);
  assert.equal(guardBullPut({...base, ivRank:49}).ok, false);
  assert.deepEqual(guardBullPut({...base, ivRank:70, openSpreadMaxLoss:170_000}).reasons, ['Spread max loss over 2% of net liquidity']);
  assert.deepEqual(guardBullPut({...base, ivRank:70, assignedStock:1_100_000}).reasons, ['Assigned stock over 20% of net liquidity']);
  assert.equal(crisisMagnet({shortPuts:1, bullPuts:1}), true);
  assert.equal(crisisMagnet({assignedShares:100, bullPuts:1}), true);
  assert.equal(crisisMagnet({shortPuts:2, bullPuts:0}), false);
  assert.equal(crisisMagnet({bullPuts:3}), false);
});
