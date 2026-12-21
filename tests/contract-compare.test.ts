import assert from 'node:assert/strict';
import {test} from 'node:test';
// @ts-ignore Browser module
import {chartRange, yTicks} from '../public/components/contractCompare.js';

test('compare chart keeps 18% headroom above max profit and never stacks $0 on the profit label', () => {
  // A short put: +$121 max profit, about -$4,875 at a 35% drop.
  const range = chartRange([121, 121, -4875, 121]);
  assert.equal(range.top, 121);
  assert.equal(range.bottom, -4875);
  assert.ok(range.max - range.top >= .18 * (range.top - range.bottom) - 1e-9);
  const height = 184, y = (v: number) => 30 + (range.max - v) / (range.max - range.min) * height;
  const ticks = yTicks(range.top, range.bottom, y);
  assert.ok(ticks.includes(0), '$0 is always on the axis');
  assert.ok(ticks.includes(-4875), 'the worst loss is labelled');
  assert.ok(!ticks.includes(121), 'max profit is a separate tag, not an axis label');
  const px = ticks.map(y).sort((a: number, b: number) => a - b);
  for (let i = 1; i < px.length; i++) assert.ok(px[i] - px[i - 1] >= 18, 'labels at least 18 px apart');
  assert.deepEqual(ticks.filter((t: number) => t !== 0 && t !== -4875).every((t: number) => t % 250 === 0), true, 'steps are rounded');
});

test('compare chart ticks survive a flat, all-profit or tiny chart', () => {
  const flat = chartRange([0, 0]);
  assert.ok(flat.max > flat.min, 'no zero span');
  assert.deepEqual(yTicks(0, 0, () => 50), [0]);
  const profit = chartRange([300, 50]);
  const y = (v: number) => (profit.max - v) / (profit.max - profit.min) * 60;
  const ticks = yTicks(profit.top, profit.bottom, y);
  assert.ok(ticks.includes(0));
  const px = ticks.map(y).sort((a: number, b: number) => a - b);
  for (let i = 1; i < px.length; i++) assert.ok(px[i] - px[i - 1] >= 18);
});
