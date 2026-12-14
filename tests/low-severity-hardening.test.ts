import test from 'node:test';
import assert from 'node:assert/strict';
import {mediaType} from '../src/services/robinhoodLocal.ts';
import {historyBound, ivHistory} from '../src/services/ivHistory.ts';

test('the local connector accepts JSON with a charset parameter, and nothing else', () => {
  assert.equal(mediaType('application/json; charset=utf-8'), 'application/json');
  assert.equal(mediaType('Application/JSON'), 'application/json');
  assert.equal(mediaType('text/plain'), 'text/plain');
  assert.equal(mediaType(undefined), '');
  assert.equal(mediaType(['application/json']), '');
});

test('IV baseline excludes the close that the current IV30 comes from', async t => {
  // Monday pre-market: Cboe still shows Friday's close.
  assert.equal(historyBound('2026-12-14', '2026-12-11T21:15:00Z'), '20261211');
  assert.equal(historyBound('2026-12-14', '2026-12-14T15:00:00Z'), '20261214');
  assert.equal(historyBound('2026-12-14', null), '20261214');
  const sent: unknown[][] = [];
  t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    // Redis honors each key's bound: Friday (20261211) is excluded for the pre-market symbol only.
    return Response.json({result: [['20261210:0.3'], ['20261210:0.3', '20261211:0.4']]});
  });
  const rows = await ivHistory({UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 'x'}, '2026-12-14',
    [{symbol: 'AAPL', iv: null, asOf: '2026-12-11T21:15:00Z'}, {symbol: 'MSFT', iv: .25, asOf: '2026-12-14T15:00:00Z'}]);
  assert.deepEqual(sent[0].slice(-2), ['20261211', '20261214'], 'one exclusive bound per key');
  assert.deepEqual(rows, [[.3], [.3, .4]]);
});
