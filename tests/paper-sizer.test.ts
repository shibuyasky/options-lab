import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {GUARDRAILS, sizeCoveredCall, sizeCsp, sizeSpread, sizeStock} from '../public/components/paperSizer.js';

const net = 10_000_000, cash = 10_000_000; // $100,000.00 in cents

test('cash-secured puts size to the 20% ticker cap and report the 25% warning line', () => {
  const csp = sizeCsp({strike:118, net, cash});
  assert.equal(csp.recommended, 1); // 2 × $11,800 = 23.6% > 20%
  assert.equal(csp.maxBeforeWarning, 2); // 3 contracts = 35.4% ≥ 25%
  assert.equal(csp.text, 'Recommended: 1 contract ($11,800 reserve · 11.8% of $100,000; 2 contracts = 23.6%)');
  assert.equal(sizeCsp({strike:50, net, cash}).recommended, 4); // $20,000 = exactly 20%
  // Existing exposure and the 10% cash buffer both shrink the budget.
  assert.equal(sizeCsp({strike:50, net, cash, exposure:1_000_000}).recommended, 2);
  assert.equal(sizeCsp({strike:50, net, cash:1_500_000}).recommended, 1); // $15k cash − $10k buffer
  assert.equal(sizeCsp({strike:150, net, cash:1_000_000}).recommended, 0);
  assert.equal(GUARDRAILS.maxTickerPct, 20);
});

test('covered calls size to whole unlocked lots and refuse sub-basis strikes unless flagged as repair', () => {
  assert.equal(sizeCoveredCall({unlockedShares:250, strike:60, basis:55}).recommended, 2);
  assert.equal(sizeCoveredCall({unlockedShares:99, strike:60, basis:55}).recommended, 0);
  assert.equal(sizeCoveredCall({unlockedShares:300, strike:50, basis:55}).recommended, 0);
  const repair = sizeCoveredCall({unlockedShares:300, strike:50, basis:55, repair:true});
  assert.deepEqual([repair.recommended, repair.repair], [3, true]);
});

test('stock purchases round to Wheel lots under the cap and say how many calls they enable', () => {
  const s = sizeStock({price:55, net, cash});
  assert.deepEqual([s.affordable, s.recommendedShares, s.enablesCalls, s.maxShares], [363, 300, 3, 1818]);
  const odd = sizeStock({price:250, net, cash});
  assert.deepEqual([odd.affordable, odd.recommendedShares, odd.enablesCalls], [80, 80, 0]);
  assert.equal(sizeStock({price:55, net, cash, unlockedShares:50}).enablesCalls, 3);
});

test('profit-funded spreads size from the sleeve and report the exact shortfall', () => {
  const call = sizeSpread({strategy:'bull-call-spread', perContract:42_000, sleeve:100_000, cash});
  assert.deepEqual([call.recommended, call.binding], [2, 'sleeve']);
  const short = sizeSpread({strategy:'bull-call-spread', perContract:42_000, sleeve:30_000, cash});
  assert.deepEqual([short.recommended, short.shortfall, short.text], [0, 12_000, 'Need $120 more realized profit for 1 spread']);
  // Bull put: 2% of $100k = $2,000 aggregate max loss, $1,500 already open.
  const put = sizeSpread({strategy:'bull-put-spread', perContract:40_000, sleeve:500_000, cash, net, openSpreadMaxLoss:150_000});
  assert.deepEqual([put.recommended, put.binding], [1, 'risk']);
  const capped = sizeSpread({strategy:'bull-put-spread', perContract:40_000, sleeve:500_000, cash, net, openSpreadMaxLoss:190_000});
  assert.deepEqual([capped.recommended, capped.shortfall], [0, 30_000]);
});
