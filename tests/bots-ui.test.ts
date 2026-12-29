import assert from 'node:assert/strict';
import {test} from 'node:test';
// @ts-ignore Browser ES module
import {settlementBadge, unrealizedProfit, weekName} from '../public/components/leaderboardView.js';

test('a finished week without one settled contract is not called Winners', () => {
  const week = {week_start: '2026-12-21', week_end: '2026-12-25', snapshot_mode: 'settled', current: false};
  const name = (more: object) => weekName({...week, ...more});
  assert.equal(name({summary_stats: {settledCount: 0, winnersCount: 0}}), 'Dec 21–25 · Not settled');
  assert.equal(name({summary_stats: {settledCount: 3, winnersCount: 1}}), 'Dec 21–25 · Winners ✓');
  assert.equal(name({summary_stats: {winnersCount: 40}}), 'Dec 21–25 · Winners ✓', 'an old archive without the count keeps its label');
  assert.equal(name({snapshot_mode: 'active', summary_stats: null}), 'Dec 21–25 · Not settled');
});

test('the badge claims a settlement only for what has settled', () => {
  assert.deepEqual(settlementBadge({settledCount: 0, trackedCount: 150, carriedOverCount: 150}), ['Open · Awaiting Expiry', 'amber']);
  assert.deepEqual(settlementBadge({settledCount: 32, trackedCount: 150, carriedOverCount: 118}), ['Partially Settled (32/150)', 'amber']);
  assert.deepEqual(settlementBadge({settledCount: 150, trackedCount: 150, carriedOverCount: 0}), ['Verified Live Settlement', 'up']);
});

test('an open contract shows an estimate at its week-end mark, and a settled one never does', () => {
  const row = {outcome_status: 'carried_over', strategy: 'csp', entry_mark: 2, exit_mark: 1.5, entry_stock_price: 100, exit_stock_price: 97};
  assert.equal(unrealizedProfit(row), 50);
  assert.equal(unrealizedProfit({...row, strategy: 'cc'}), -250, 'the shares count too, as they will at expiration');
  assert.equal(unrealizedProfit({...row, exit_mark: null}), null);
  assert.equal(unrealizedProfit({...row, outcome_status: 'won_expired_otm'}), null);
});
