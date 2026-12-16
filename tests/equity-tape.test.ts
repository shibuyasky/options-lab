import test from 'node:test';
import assert from 'node:assert/strict';
import {equityTape, yahooSymbol} from '../src/services/equityTape.ts';
import {createTenantLimiter, publicTapeLimit, Throttled} from '../src/rate-limit.ts';

test('BRK.B is fetched from Yahoo as BRK-B and returned as BRK.B, with a User-Agent', async t => {
  assert.equal(yahooSymbol('BRK.B'), 'BRK-B');
  const requests: {url: string; agent: string | undefined}[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: {headers?: Record<string, string>}) => {
    requests.push({url, agent: init.headers?.['User-Agent']});
    const t0 = Math.floor(Date.now() / 1000);
    return new Response(JSON.stringify({chart: {result: [{meta: {symbol: 'BRK-B', regularMarketPrice: 480.5, regularMarketTime: t0,
      chartPreviousClose: 478, regularMarketDayHigh: 482, regularMarketDayLow: 477}, timestamp: [t0+60], indicators: {quote: [{close: [481]}]}}]}}));
  });
  const {quotes} = await equityTape(['BRK.B']);
  assert.match(requests[0].url, /\/chart\/BRK-B\?/);
  assert.match(String(requests[0].agent), /Mozilla/);
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0]?.previousClose,478);
  assert.equal(quotes[0]?.pctChange,(481/478-1)*100);
  assert.equal((await equityTape(['OTHER'])).quotes.length,0);
  assert.equal(quotes[0]?.symbol, 'BRK.B');
  assert.equal(quotes[0]?.price, 481);
});

test('signed-out tape requests are throttled per client IP', async t => {
  const saved = {vercel: process.env.VERCEL, url: process.env.UPSTASH_REDIS_REST_URL};
  process.env.VERCEL = '1';
  delete process.env.UPSTASH_REDIS_REST_URL; // in-memory fallback
  t.after(() => {
    if (saved.vercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = saved.vercel;
    if (saved.url !== undefined) process.env.UPSTASH_REDIS_REST_URL = saved.url;
  });
  const limiter = createTenantLimiter({max: 2, scope: 'public-tape'});
  const a = {'x-vercel-forwarded-for': '203.0.113.7'}, b = {'x-vercel-forwarded-for': '198.51.100.9'};
  await publicTapeLimit(a, limiter);
  await publicTapeLimit(a, limiter);
  await assert.rejects(publicTapeLimit(a, limiter), (error: unknown) => error instanceof Throttled && error.scope === 'public-tape');
  assert.equal(await publicTapeLimit(b, limiter), 'memory', 'another client keeps its own budget');
  // Off Vercel the IP cannot be trusted: callers share one bucket instead of failing.
  process.env.VERCEL = '0';
  await publicTapeLimit({}, limiter);
  await publicTapeLimit({}, limiter);
  await assert.rejects(publicTapeLimit({}, limiter), Throttled);
});
