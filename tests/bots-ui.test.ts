import assert from 'node:assert/strict';
import {test} from 'node:test';
// @ts-ignore Browser ES module
import {weekName} from '../public/components/leaderboardView.js';

test('a finished week without one settled contract is not called Winners', () => {
  const week = {week_start: '2026-12-21', week_end: '2026-12-25', snapshot_mode: 'settled', current: false};
  const name = (more: object) => weekName({...week, ...more});
  assert.equal(name({summary_stats: {settledCount: 0, winnersCount: 0}}), 'Dec 21–25 · Not settled');
  assert.equal(name({summary_stats: {settledCount: 3, winnersCount: 1}}), 'Dec 21–25 · Winners ✓');
  assert.equal(name({summary_stats: {winnersCount: 40}}), 'Dec 21–25 · Winners ✓', 'an old archive without the count keeps its label');
  assert.equal(name({snapshot_mode: 'active', summary_stats: null}), 'Dec 21–25 · Not settled');
});
