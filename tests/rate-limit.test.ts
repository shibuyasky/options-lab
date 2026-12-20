import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountLimit, createTenantLimiter, failureLimit, emergencyLimit, clientIP, Throttled, WINDOW} from '../src/rate-limit.ts';

test('tenant memory windows expire individual requests and keep separate quotas', async t => {
  const previous = process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  t.after(() => { if (previous !== undefined) process.env.UPSTASH_REDIS_REST_URL = previous; });
  let now = 0;
  const limit = createTenantLimiter({max: 2, windowMs: 10_000, now: () => now});
  assert.equal(await limit('alpha'), 'memory');
  now = 4_000;
  await limit('alpha');
  now = 9_000;
  await assert.rejects(limit('alpha'), (error: unknown) => error instanceof Throttled && error.retryAfter === 1);
  assert.equal(await limit('beta'), 'memory');
  now = 10_000;
  assert.equal(await limit('alpha'), 'memory');
  await assert.rejects(limit('alpha'), (error: unknown) => error instanceof Throttled && error.retryAfter === 4);
  now = 14_000;
  assert.equal(await limit('alpha'), 'memory');
});

test('tenant limit uses Redis atomically, honors Redis denials, and falls back on outage', async t => {
  const env = {UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 'test'};
  const previous = Object.entries(env).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let result = 0;
  let redisUp = true;
  const calls: unknown[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return redisUp ? Response.json({result}) : new Response(null, {status: 503});
  });
  let now = 0;
  const limit = createTenantLimiter({max: 1, windowMs: 10_000, now: () => now});
  assert.equal(await limit('alpha'), 'redis');
  result = 10;
  await assert.rejects(limit('alpha'), (error: unknown) => error instanceof Throttled && error.retryAfter === 10);
  assert.deepEqual(calls[0].slice(0, 3), ['EVAL', WINDOW, 1]);
  assert.deepEqual(calls[0].slice(4, 6), [10_000, 1]);
  assert.equal(calls[0][3], calls[1][3]);
  assert.notEqual(calls[0][6], calls[1][6]);
  redisUp = false;
  assert.equal(await limit('alpha'), 'memory');
  await assert.rejects(limit('alpha'), (error: unknown) => error instanceof Throttled && error.retryAfter === 10);
  assert.equal(await limit('beta'), 'memory');
  assert.equal(calls.length, 3);
  redisUp = true;
  result = 0;
  now = 5_000;
  assert.equal(await limit('beta'), 'redis');
  assert.notEqual(calls[0][3], calls[3][3]);
});
test('trusted IP and configurable emergency cap',()=>{assert.equal(clientIP({'x-vercel-forwarded-for':'192.0.2.1','x-forwarded-for':'1.1.1.1'},true),'192.0.2.1');assert.throws(()=>clientIP({'x-forwarded-for':'1.1.1.1'},true));assert.throws(()=>clientIP({'x-vercel-forwarded-for':'192.0.2.1'},false));process.env.AUTH_GLOBAL_LIMIT_PER_MINUTE='12345';assert.equal(emergencyLimit(),12345);process.env.AUTH_GLOBAL_LIMIT_PER_MINUTE='0';assert.throws(emergencyLimit);delete process.env.AUTH_GLOBAL_LIMIT_PER_MINUTE;});
test('separate exchange and failure keys, limits and retry handling (mock transport)',async()=>{const original=globalThis.fetch;process.env.RATE_LIMIT_HMAC_KEY='ab'.repeat(32);process.env.UPSTASH_REDIS_REST_URL='https://redis.example';process.env.UPSTASH_REDIS_REST_TOKEN='test';const calls:unknown[][]=[];let result=0;try{globalThis.fetch=async(_input,init)=>{calls.push(JSON.parse(String(init?.body)));return Response.json({result});};await accountLimit('issuer','subject');assert.equal(calls[0][6],'check');assert.equal(calls[1][4],900000);assert.equal(calls[1][5],30);await failureLimit('invalid-ip','192.0.2.1',true);assert.equal(calls[2][6],'record');assert.notEqual(calls[0][3],calls[2][3]);result=42;await assert.rejects(accountLimit('issuer','subject'),(e:unknown)=>e instanceof Throttled&&e.retryAfter===42);assert.equal(calls.length,4);globalThis.fetch=async()=>new Response('',{status:503});await assert.rejects(accountLimit('issuer','subject'));}finally{globalThis.fetch=original;}});

test('signed-in quote polling has its own budget and cannot starve chain scans (PERF-04)', async () => {
  const {quoteLimit, quotePaths, tenantLimit} = await import('../src/rate-limit.ts');
  assert.deepEqual([...quotePaths].sort(), ['market/chart', 'market/option-quotes', 'market/tape']);
  assert.ok(!quotePaths.has('market/chain'), 'chain scans stay on the workspace budget');
  for (let i = 0; i < 120; i++) await quoteLimit('poller');
  await assert.rejects(quoteLimit('poller'), (e: unknown) => (e as {scope?: string}).scope === 'quotes');
  await tenantLimit('poller');
});
