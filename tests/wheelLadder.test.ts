import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser ES module
import {breakevenLadder} from '../public/components/wheelLadder.js';

const cycle = {rawCostBasis: 120, adjustedCostBasis: 114.35};

test('ladder steps: original basis, premium, adjusted break-even, price, protective strike', () => {
  const ladder = breakevenLadder(cycle, {price: 117.2, dataSource: 'live'});
  assert.deepEqual(ladder.steps.map((s: {key: string; value: number | null}) => [s.key, s.value]),
    [['original', 120], ['premium', 5.65], ['adjusted', 114.35], ['spot', 117.2], ['protect', 120]]);
  assert.equal(ladder.position.tone, 'warning');
});

test('ladder position: above basis, underwater, and no simulated or missing price', () => {
  assert.equal(breakevenLadder(cycle, {price: 125, dataSource: 'close'}).position.tone, 'positive');
  assert.equal(breakevenLadder(cycle, {price: 100, dataSource: 'delayed'}).position.tone, 'negative');
  const simulated = breakevenLadder(cycle, {price: 125, dataSource: 'simulated'});
  assert.equal(simulated.spot, null);
  assert.equal(simulated.position, null);
  assert.equal(breakevenLadder(cycle, null).spot, null);
  assert.equal(breakevenLadder(cycle, {price: Number.NaN, dataSource: 'live'}).spot, null);
});

test('ladder rejects cycles without shares and handles premium losses', () => {
  for (const bad of [null, {}, {rawCostBasis: null, adjustedCostBasis: 1}, {rawCostBasis: 0, adjustedCostBasis: 0}, {rawCostBasis: 50, adjustedCostBasis: Number.NaN}])
    assert.equal(breakevenLadder(bad, null), null);
  const loss = breakevenLadder({rawCostBasis: 50, adjustedCostBasis: 51.25}, null);
  assert.equal(loss.premiumPerShare, -1.25);
  assert.equal(loss.breakEven, 51.25);
  assert.equal(loss.protect, 51.25, 'a premium loss raises the protective strike');
  assert.equal(breakevenLadder({rawCostBasis: 50, adjustedCostBasis: 51.25}, {price: 50.5, dataSource: 'live'}).position.tone, 'negative');
});
