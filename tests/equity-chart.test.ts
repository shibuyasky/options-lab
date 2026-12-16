import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import handler from '../api/[...route].ts';
import {INTERVALS, RANGES, chartQuery, effectiveRange, loadYahooChart, normalizeBars, toFourHour} from '../src/services/equityChart.ts';

const query = (q: string) => chartQuery(new URLSearchParams(q));

test('chart query: all 9 intervals, range clamping per interval, and strict rejection', () => {
  assert.deepEqual(Object.keys(INTERVALS), ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1wk', '1mo']);
  assert.deepEqual(query('symbol=spy&interval=1d&range=3m'), {symbol: 'SPY', interval: '1d', range: '3m'});
  assert.deepEqual(query('symbol=BRK.B'), {symbol: 'BRK.B', interval: '1d', range: '6m'}, 'defaults: 1d bars over 6 months');
  const clamp: [string, string, string][] = [['1m', '1y', '5d'], ['5m', '5y', '1m'], ['30m', '3m', '1m'], ['1h', '5y', '1y'],
    ['4h', '1d', '1d'], ['1d', '1d', '1m'], ['1d', 'ytd', 'ytd'], ['1wk', '1m', '1y'], ['1mo', '1y', '5y']];
  for (const [interval, range, expected] of clamp) assert.equal(query(`symbol=SPY&interval=${interval}&range=${range}`)?.range, expected, interval + ' ' + range);
  for (const [interval, , ] of clamp) for (const range of RANGES) {
    const r = effectiveRange(interval as keyof typeof INTERVALS, range);
    assert.ok(RANGES.indexOf(r) >= RANGES.indexOf(INTERVALS[interval as keyof typeof INTERVALS].min) &&
      RANGES.indexOf(r) <= RANGES.indexOf(INTERVALS[interval as keyof typeof INTERVALS].max), 'always inside the interval span');
  }
  assert.deepEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1wk', '1mo'].map(i => query('symbol=SPY&interval=' + i)?.range),
    ['1d', '5d', '5d', '1m', '1m', '3m', '6m', '1y', '5y'], 'per-interval default ranges');
  for (const bad of ['symbol=SPY&interval=2h', 'symbol=SPY&interval=1D', 'symbol=SPY&range=2y', 'symbol=SPY&range=', 'symbol=',
    'interval=1d', 'symbol=bad!', 'symbol=1SPY', 'symbol=' + 'A'.repeat(16), 'symbol=SPY&interval=toString']) assert.equal(query(bad), null, bad);
});

test('BRK.B is requested from Yahoo as BRK-B with a User-Agent and returned as BRK.B in ascending unique seconds', async () => {
  const requests: {url: string; agent?: string}[] = [];
  const t0 = 1_765_900_000;
  const fetcher = (async (url: string, init: {headers?: Record<string, string>}) => {
    requests.push({url, agent: init.headers?.['User-Agent']});
    return new Response(JSON.stringify({chart: {result: [{meta: {symbol: 'BRK-B', chartPreviousClose: 478, regularMarketTime: t0 + 600},
      timestamp: [t0 + 300, t0, t0 + 600, t0 + 300.4], indicators: {quote: [{open: [481, 480, 482, 481.5], high: [483, 482, 484, 483],
      low: [480, 479, 480, 480], close: [482, 481, 483, 482.5], volume: [200, 100, 300, 250]}]}}]}}));
  }) as unknown as typeof fetch;
  const chart = await loadYahooChart('BRK.B', '5m', '1d', fetcher);
  assert.match(requests[0].url, /\/chart\/BRK-B\?range=1d&interval=5m&includePrePost=false$/);
  assert.match(String(requests[0].agent), /Mozilla/);
  assert.equal(chart?.symbol, 'BRK.B');
  assert.deepEqual(chart?.bars.map(b => b.time), [t0, t0 + 300, t0 + 600], 'integer seconds, ascending, deduplicated');
  assert.equal(chart?.bars[1].close, 482.5, 'the later duplicate row wins');
  assert.equal(chart?.ohlcAvailable, true);
  await loadYahooChart('SPY', '1h', '1m', fetcher);
  assert.match(requests[1].url, /range=1mo&interval=60m&/);
  assert.equal(await loadYahooChart('SPY', '1h', '1m', fetcher), null, 'a mismatched Yahoo symbol is rejected');
});

test('bars drop malformed OHLC rows, fall back to close-only without inventing wicks, and 4h buckets per session', () => {
  const ok = (time: number, c: number) => ({time, open: c, high: c + 1, low: c - 1, close: c, volume: 10});
  const mixed = normalizeBars([ok(1, 10), ok(2, 11), ok(3, 12), ok(4, 13), {time: 5, open: 10, high: 9, low: 8, close: 9.5}, {time: 6, close: null}, {time: NaN, close: 1}]);
  assert.deepEqual(mixed.bars.map(b => b.time), [1, 2, 3, 4], 'one malformed OHLC row is dropped');
  assert.equal(mixed.ohlcAvailable, true);
  const closeOnly = normalizeBars([{time: 1, close: 10}, {time: 2, close: 11, volume: -5}]);
  assert.equal(closeOnly.ohlcAvailable, false);
  assert.ok(closeOnly.bars.every(b => b.open === null && b.high === null && b.low === null), 'no fabricated wicks');
  assert.equal(closeOnly.bars[1].volume, null, 'negative volume is dropped, not clamped');
  const day = Date.parse('2026-12-14T14:30:00Z') / 1000; // 09:30 ET
  const hourly = Array.from({length: 7}, (_, i) => ({...ok(day + i * 3600, 100 + i), volume: 10, high: 101 + i, low: 99 - i}));
  const next = {...ok(day + 86_400, 200), volume: 5};
  const four = toFourHour(normalizeBars([...hourly, next]).bars);
  assert.deepEqual(four.map(b => b.time), [day, day + 4 * 3600, day + 86_400]);
  assert.deepEqual([four[0].open, four[0].high, four[0].low, four[0].close, four[0].volume], [100, 104, 96, 103, 40]);
  assert.deepEqual([four[1].open, four[1].close, four[1].volume], [104, 106, 30]);
});

test('GET /api/market/chart validates input, is rate limited per IP, and needs a session with Alpaca', async t => {
  const keys = ['VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'OPTION_CHAIN_PROVIDER'];
  const saved = keys.map(k => [k, process.env[k]] as const);
  for (const k of keys) delete process.env[k];
  t.after(() => { for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  t.mock.method(console, 'info', () => {});
  t.mock.method(console, 'warn', () => {});
  const server = createServer(handler as Parameters<typeof createServer>[1]);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const {port} = server.address() as {port: number};
  const get = (q: string) => fetch(`http://127.0.0.1:${port}/api/market/chart?${q}`);
  for (const q of ['symbol=SPY&range=2y', 'symbol=SPY&interval=2h', 'symbol=bad!&range=1d', 'range=1d']) assert.equal((await get(q)).status, 400, q);
  process.env.OPTION_CHAIN_PROVIDER = 'alpaca';
  assert.equal((await get('symbol=SPY&interval=5m')).status, 401, 'Alpaca bars need a signed-in, allowed tenant');
  delete process.env.OPTION_CHAIN_PROVIDER;
  // 120 per minute per client IP, shared with the public tape. Throttling runs before validation.
  const statuses = [];
  for (let i = 0; i < 125; i++) statuses.push((await get('symbol=bad!')).status);
  assert.ok(statuses.includes(429), 'throttled after the per-IP budget');
  assert.ok(statuses.slice(statuses.indexOf(429)).every(s => s === 429));
});
