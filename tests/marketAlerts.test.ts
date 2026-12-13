import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {checkMarketRules} from '../public/marketAlerts.js';

const now = Date.parse('2026-12-14T15:00:00Z');
const at = (ms: number) => new Date(now - ms).toISOString();
const rule = {id: 'r1', kind: 'profit', ticker: 'AMD', expiration: '2027-01-15', strike: 52, optionType: 'PUT',
  side: 'short', entryPrice: 2.4, threshold: 50, enabled: true};
const chain = (over: Record<string, unknown> = {}, contract: Record<string, unknown> = {}) => ({
  dataSource: 'live', retrievedAt: at(30_000), asOf: at(30_000), calls: [],
  puts: [{strike: 52, bid: 1.1, ask: 1.15, quoteAt: at(30_000), ...contract}], ...over});
const read = async (data: unknown, rules = [rule]) =>
  (await checkMarketRules(rules, async () => data, new AbortController().signal, now)).get('r1');

test('short take-profit: ask 1.15 against a 2.40 credit is +52%, so a 50% rule triggers on a fresh live quote', async () => {
  const reading = await read(chain());
  assert.ok(Math.abs(reading.value - (1 - 1.15 / 2.4) * 100) < 1e-9);
  assert.equal(reading.triggeredAt, new Date(now).toISOString());
  assert.equal((await read(chain({}, {ask: 1.3}))).triggeredAt, null, '45.8% is below the 50% target');
});

test('take-profit never acts on a delayed, stale, future-dated or untimed quote', async () => {
  for (const [label, data] of [
    ['delayed feed', chain({dataSource: 'delayed'})],
    ['chain older than 2 minutes', chain({retrievedAt: at(120_001)})],
    ['contract quote older than 2 minutes', chain({}, {quoteAt: at(120_001)})],
    ['contract quote 6 s in the future', chain({}, {quoteAt: at(-6_000)})],
    ['contract without a quote time', chain({}, {quoteAt: undefined})],
    ['historical close', chain({dataSource: 'close'})],
  ] as const) {
    const reading = await read(data);
    assert.equal(reading.value, null, label + ' reads as unavailable');
    assert.equal(reading.triggeredAt, null, label + ' never triggers');
  }
});

test('without an explicit clock, freshness is judged after the chain loads, not before', async () => {
  const realNow = Date.now;
  let clock = now;
  Date.now = () => clock;
  try {
    const reading = (await checkMarketRules([rule], async () => { clock = now + 30_000; return chain({}, {quoteAt: new Date(now + 25_000).toISOString()}); },
      new AbortController().signal)).get('r1');
    assert.notEqual(reading.value, null, 'a quote stamped during a slow load is still fresh');
  } finally { Date.now = realNow; }
});
