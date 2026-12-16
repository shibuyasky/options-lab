import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser ES module
import {ariaSort, compareValues, nextSort, sortGlyph, sortRows} from '../public/components/tableSort.js';

const rows = [
  {id: 'a', strike: 105, bid: 1.2, expiration: '2027-01-15', iv: 0.31},
  {id: 'b', strike: 95, bid: null, expiration: '2026-12-18', iv: Number.NaN},
  {id: 'c', strike: 1000, bid: 12.5, expiration: '2027-02-19', iv: 0.2},
  {id: 'd', strike: 100, bid: 1.2, expiration: '2026-12-18', iv: undefined},
];
const ids = (list: {id: string}[]) => list.map(row => row.id).join('');

test('numeric columns sort by value, not formatted text ($1,000 after $105)', () => {
  assert.equal(ids(sortRows(rows, (r: {strike: number}) => r.strike, 'asc')), 'bdac');
  assert.equal(ids(sortRows(rows, (r: {strike: number}) => r.strike, 'desc')), 'cadb');
});

test('missing values stay last in both directions and ties keep their order', () => {
  assert.equal(ids(sortRows(rows, (r: {bid: number | null}) => r.bid, 'asc')), 'adcb');
  assert.equal(ids(sortRows(rows, (r: {bid: number | null}) => r.bid, 'desc')), 'cadb');
  assert.equal(ids(sortRows(rows, (r: {iv?: number}) => r.iv, 'asc')), 'cabd', 'NaN and undefined both sort last');
  assert.equal(ids(sortRows(rows, (r: {iv?: number}) => r.iv, 'desc')), 'acbd');
});

test('ISO dates sort chronologically and the input array is not mutated', () => {
  const copy = [...rows];
  assert.equal(ids(sortRows(rows, (r: {expiration: string}) => r.expiration, 'asc')), 'bdac');
  assert.deepEqual(rows, copy);
  assert.ok(compareValues('2026-12-18', '2027-01-15') < 0);
});

test('header clicks: new column ascending, same column toggles; aria-sort and glyphs follow', () => {
  let state = nextSort(null, 'strike');
  assert.deepEqual(state, {key: 'strike', dir: 'asc'});
  state = nextSort(state, 'strike');
  assert.deepEqual(state, {key: 'strike', dir: 'desc'});
  assert.deepEqual(nextSort(state, 'bid'), {key: 'bid', dir: 'asc'});
  assert.equal(ariaSort(state, 'strike'), 'descending');
  assert.equal(ariaSort(state, 'bid'), 'none');
  assert.equal(sortGlyph({key: 'bid', dir: 'asc'}, 'bid'), '↑');
  assert.equal(sortGlyph(state, 'bid'), '↕');
});

test('ranked table columns: Delta stays at index 4 and every column sorts on its real value', async () => {
  // @ts-ignore Browser ES module
  const {rankedColumns, quoteTimeLabel, feedTimes, insideMove} = await import('../public/components/wheelTerminal.js');
  for (const [sigma, inside] of [[0, true], [0.99, true], [1, false], [-0.2, false], [null, false], [undefined, false], [NaN, false]] as const) {
    assert.equal(insideMove({sigma}), inside, `insideMove(${sigma})`);
  }
  const moveText = rankedColumns().find((c: {key: string}) => c.key === 'sigma').display;
  assert.deepEqual([{sigma: null}, {sigma: -0.4}, {sigma: 0.6}, {sigma: 1.4}].map(moveText), ['—', 'ITM', '0.6σ · inside', '1.4σ']);
  const full = rankedColumns();
  assert.equal(full[4].key, 'delta', 'scripts/audit-site.mjs reads column 5');
  assert.equal(new Set(full.map((c: {key: string}) => c.key)).size, full.length, 'unique sort keys');
  // One table: Greeks live in the Option Chain view, not the finder.
  assert.deepEqual(full.map((c: {title: string}) => c.title), ['Expiration', 'Strike', 'Bid', 'Credit', 'Delta',
    'Contract return', '30-day return', 'Move (1σ)', 'Source', 'Score']);
  const feed = full.find((c: {key: string}) => c.key === 'quoteAt').display;
  assert.equal(feed({feed: 'Robinhood', stockAt: '2026-12-14T20:58:00Z', quoteAt: '2026-12-14T20:59:00Z'}).replace(/[A-Z][a-z]{2} \d+, /g, ''),
    'Robinhood · 3:58 PM ET → 3:59 PM ET', 'feed and both quote times sit beside the score');
  assert.equal(feed({}), '— · —');
  const rows = [
    {strike: 1000, bid: 12.5, ask: 12.9, premium: 1250, delta: -0.2, gamma: 0.01, theta: -0.3, vega: 0.2, iv: 0.4, spread: 3, openInterest: 1200, volume: 40, actual: 1.25, monthly: 6, sigma: 1.4, score: 80, expiration: '2027-01-15', quoteAt: '2026-12-14T20:59:00Z'},
    {strike: 95, bid: null, ask: 1, premium: null, delta: null, gamma: null, theta: null, vega: null, iv: null, spread: null, openInterest: null, volume: null, actual: null, monthly: null, sigma: null, score: 30, expiration: '2026-12-18', quoteAt: null},
    {strike: 105, bid: 1.2, ask: 1.3, premium: 120, delta: -0.3, gamma: 0.02, theta: -0.1, vega: 0.1, iv: 0.3, spread: 8, openInterest: 300, volume: 900, actual: 1.1, monthly: 9.5, sigma: 0.6, score: 70, expiration: '2026-12-31', quoteAt: '2026-12-14T15:00:00Z'},
  ];
  for (const column of full.filter((c: {key: string}) => c.key !== 'expiration' && c.key !== 'strike' && c.key !== 'ask' && c.key !== 'score')) {
    const sorted = sortRows(rows, column.value, 'asc');
    assert.equal(sorted.at(-1).strike, 95, column.key + ': missing value sorts last');
  }
  assert.deepEqual(sortRows(rows, full[1].value, 'asc').map((r: {strike: number}) => r.strike), [95, 105, 1000], 'strike $1,000 is not sorted as text');
  assert.deepEqual(sortRows(rows, full[0].value, 'desc').map((r: {strike: number}) => r.strike), [1000, 105, 95]);
  assert.equal(quoteTimeLabel('2026-12-14T20:59:00Z', Date.parse('2026-12-14T21:30:00Z')), '3:59 PM ET');
  assert.equal(quoteTimeLabel('2026-12-11T20:59:00Z', Date.parse('2026-12-14T15:00:00Z')), 'Dec 11, 3:59 PM ET');
  for (const bad of [null, undefined, '', 'not a date']) assert.equal(quoteTimeLabel(bad), '—');
  const now = Date.parse('2026-12-14T21:30:00Z');
  assert.equal(feedTimes('2026-12-14T18:46:05Z', '2026-12-14T18:46:40Z', now), '1:46 PM ET', 'same minute shows one time');
  assert.equal(feedTimes('2026-12-14T18:45:00Z', '2026-12-14T18:46:00Z', now), '1:45 PM ET → 1:46 PM ET');
  assert.doesNotMatch(feedTimes('2026-12-14T18:45:00.000Z', null, now), /\d{4}-\d{2}-\d{2}T/, 'never a raw ISO string');
});

test('quotesFresh: kept only while fresh until the next refresh, using the older timestamp', async () => {
  // @ts-ignore Browser ES module
  const {quotesFresh} = await import('../public/components/optionMath.js');
  const now = Date.parse('2026-12-14T15:00:00Z');
  const at = (ms: number) => new Date(now - ms).toISOString();
  assert.equal(quotesFresh({retrievedAt: at(60_000)}, now, 60_000), true, 'exactly 2 minutes at the next refresh');
  assert.equal(quotesFresh({retrievedAt: at(60_001)}, now, 60_000), false, 'just past the limit at the next refresh');
  assert.equal(quotesFresh({dataSource: 'live', retrievedAt: at(1_000), asOf: at(90_000)}, now, 60_000), false, 'live: old trade time wins over a fresh serve time');
  assert.equal(quotesFresh({dataSource: 'delayed', retrievedAt: at(1_000), asOf: at(900_000)}, now, 60_000), true, 'delayed feeds are not judged by last-trade time');
  assert.equal(quotesFresh({retrievedAt: at(120_000)}, now), true);
  assert.equal(quotesFresh({retrievedAt: at(120_001)}, now), false);
  for (const chain of [null, {}, {retrievedAt: 'bad', asOf: null}]) assert.equal(quotesFresh(chain, now), false);
  assert.equal(quotesFresh({retrievedAt: at(-5_000)}, now), true, 'a browser clock 5 s behind the server still counts fresh');
  assert.equal(quotesFresh({retrievedAt: at(-5_001)}, now), false, 'a quote stamped further in the future is rejected');
});

test('roll tools default to the held call, else the highest ITM/ATM strike; the takeaway is one plain sentence', async () => {
  // @ts-ignore Browser ES module
  const {defaultRollSource, rollTakeaway} = await import('../public/components/wheelTerminal.js');
  const call = (strike: number, expiration: string, dte: number) => ({strike, expiration, dte});
  const sources = [call(170, '2026-12-18', 5), call(198, '2026-12-18', 5), call(200, '2026-12-18', 5), call(203, '2027-01-15', 33)];
  assert.equal(defaultRollSource(sources, 201).strike, 200, 'nearest at/slightly ITM, not the deep $170');
  assert.equal(defaultRollSource(sources, 201, [{strike: 170, expiration: '2026-12-18'}]).strike, 170, 'the call the user holds wins');
  assert.equal(defaultRollSource([call(203, '2027-01-15', 33)], 201).strike, 203, 'only OTM: closest one');
  const item = (net: number, issues: string[] = []) => ({strike: 210, expiration: '2027-01-15', net, netContract: net * 100, kind: net >= 0 ? 'credit' : 'debit', issues});
  assert.equal(rollTakeaway([item(-1.9), item(.6)]), 'You can roll up and out to the $210.00 call (2027-01-15) for a +$60.00 net credit.');
  assert.equal(rollTakeaway([item(-3), item(-1.9)]), 'Rolling this call costs at least $190.00 — it may be better to let the shares be called away.');
  assert.match(rollTakeaway([item(.6, ['Wide quote'])]), /fails a quote check/);
  assert.match(rollTakeaway([]), /no roll to compare/);
});
