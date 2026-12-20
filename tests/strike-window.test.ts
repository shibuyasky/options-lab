import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseStrikeLimit, sliceChain, strikeWindow} from '../src/services/strikeWindow.ts';
// @ts-ignore Browser module
import {preferredStrikeLimit, setStrikeLimit, windowLabel} from '../public/components/strikeWindow.js';

const spy = Array.from({length: 140}, (_, i) => 500 + i * 2.5); // $500 … $847.50

test('SPY at $728.41 with 20 strikes is centered on $727.50 and leaves out $500 and $850', () => {
  const w = strikeWindow([...spy, 850], 728.41, 20);
  assert.equal(w.displayedStrikes, 20);
  assert.equal(w.totalAvailableStrikes, 141);
  assert.equal(w.atmStrike, 727.5);
  assert.deepEqual([w.strikes[0], w.strikes.at(-1)], [705, 752.5], '10 at or below ATM, 10 above');
  assert.ok(!w.strikes.includes(850) && !w.strikes.includes(500));
  assert.equal(windowLabel(w), '20 of 141 · ATM $727.5');
});

test('every count, edge clamping, and empty or single-strike chains', () => {
  for (const n of [10, 20, 30, 40] as const) {
    const w = strikeWindow(spy, 728.41, n);
    assert.equal(w.strikes.length, n);
    assert.equal(w.strikes.filter(s => s <= 727.5).length, n / 2);
  }
  assert.equal(strikeWindow(spy, 728.41, 'all').strikes.length, 140);
  assert.deepEqual(strikeWindow(spy, 400, 10).strikes, spy.slice(0, 10), 'spot below the chain: lowest 10');
  assert.deepEqual(strikeWindow(spy, 2000, 10).strikes, spy.slice(-10), 'spot above the chain: highest 10');
  assert.deepEqual(strikeWindow(spy, 502, 10).strikes, spy.slice(0, 10), 'near the bottom edge: shifted up');
  const empty = strikeWindow([], 728.41, 20);
  assert.deepEqual([empty.strikes, empty.displayedStrikes, empty.atmStrike], [[], 0, null]);
  const one = strikeWindow([700], 728.41, 20);
  assert.deepEqual([one.strikes, one.atmStrike], [[700], 700]);
  const noSpot = strikeWindow(spy, NaN, 10);
  assert.equal(noSpot.strikes.length, 10);
  assert.equal(noSpot.spotPrice, null);
  assert.ok(!JSON.stringify([empty, one, noSpot]).includes('NaN'));
});

test('the API parameter and chain slicing', () => {
  assert.deepEqual(['10', '40', 'all', 'ALL', undefined, '15', 'x'].map(parseStrikeLimit), [10, 40, 'all', 'all', undefined, null, null]);
  const contract = (strike: number) => ({strike});
  const chain = {spot: 728.41, calls: spy.map(contract), puts: spy.map(contract)};
  const sliced = sliceChain(chain, 10);
  assert.equal(sliced.calls.length, 10);
  assert.equal(sliced.puts.length, 10);
  assert.deepEqual(sliced.strikeWindow, {strikeLimit: 10, displayedStrikes: 10, totalAvailableStrikes: 140, atmStrike: 727.5, spotPrice: 728.41});
});

test('desktop defaults to 20 and phones to 10; a pick persists, All only for this page load', () => {
  const store = new Map<string, string>();
  const storage = {getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }};
  assert.equal(preferredStrikeLimit(storage, false), 20);
  assert.equal(preferredStrikeLimit(storage, true), 10);
  setStrikeLimit(30, storage);
  assert.equal(preferredStrikeLimit(storage, true), 30);
  setStrikeLimit('all', storage);
  assert.equal(preferredStrikeLimit(storage, false), 'all');
  assert.equal(store.get('ol-strike-count'), '30', 'All is never saved');
  setStrikeLimit(40, storage);
  assert.equal(preferredStrikeLimit(storage, false), 40);
});
