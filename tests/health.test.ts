import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHealthCheck} from '../src/health.ts';
import {brokerEncryptionReady, snaptradeClient, snaptradeReady} from '../src/services/snaptrade.ts';

test('health checks coalesce concurrent requests, report readiness, and refresh failures safely', async () => {
  let time = 0;
  let requests = 0;
  let databaseUp = true;
  let snaptradeUp = true;
  const health = createHealthCheck({
    database: async () => {
      requests++;
      if (!databaseUp) throw Error('postgresql://user:secret@host/db');
      return true;
    },
    rls: () => databaseUp,
    encryption: () => true,
    marketFeed: () => 'configured',
    snaptrade: () => {
      if (!snaptradeUp) throw Error('remote broker account secret');
      return true;
    },
  }, () => time, async () => ({status: 'ok'}));
  const first = health();
  assert.equal(health(), first);
  assert.deepEqual(await first, {status: 'ok', core: {demo: true, live: true},
    checks: {database: 'ok', rls: 'ok', encryption: 'ok', marketFeed: 'configured', snaptrade: 'ok'}, leaderboardSettlement: {status: 'ok'}});
  databaseUp = snaptradeUp = false;
  time = 9_999;
  assert.equal(health(), first);
  time = 10_000;
  assert.deepEqual(await health(), {
    status: 'degraded', core: {demo: true, live: false},
    checks: {database: 'failed', rls: 'failed', encryption: 'ok', marketFeed: 'configured', snaptrade: 'failed'},
    leaderboardSettlement: {status: 'ok'},
  });
  assert.equal(requests, 2);
});

test('broker encryption health uses the runtime key format and cipher', () => {
  const original = process.env.BROKER_ENCRYPTION_KEY;
  try {
    delete process.env.BROKER_ENCRYPTION_KEY;
    assert.equal(brokerEncryptionReady(), false);
    process.env.BROKER_ENCRYPTION_KEY = 'not-hex'.padEnd(64, '0');
    assert.equal(brokerEncryptionReady(), false);
    process.env.BROKER_ENCRYPTION_KEY = 'aF'.repeat(32);
    assert.equal(brokerEncryptionReady(), true);
  } finally {
    if (original === undefined) delete process.env.BROKER_ENCRYPTION_KEY;
    else process.env.BROKER_ENCRYPTION_KEY = original;
  }
});

test('SnapTrade readiness makes a bounded read-only SDK call when credentials are configured', async t => {
  const keys = ['SNAPTRADE_CLIENT_ID', 'SNAPTRADE_CONSUMER_KEY'] as const;
  const previous = keys.map(key => [key, process.env[key]] as const);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  for (const key of keys) delete process.env[key];
  assert.equal(await snaptradeReady(), false);
  for (const key of keys) process.env[key] = 'test-credential';
  let payload: unknown = [{}];
  let calls = 0;
  const referenceData = Object.getPrototypeOf(snaptradeClient().referenceData);
  t.mock.method(referenceData, 'listAllBrokerages', async (options: unknown) => {
    calls++;
    assert.deepEqual(options, {timeout: 4000, maxRedirects: 0});
    return {data: payload};
  });
  assert.equal(await snaptradeReady(), true);
  payload = {error: 'Unexpected provider response'};
  assert.equal(await snaptradeReady(), false);
  assert.equal(calls, 2);
});
