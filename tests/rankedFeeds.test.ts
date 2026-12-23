// What anonymous traffic may cost upstream, and whose feed answers it.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TRADIER_ACCESS_TOKEN = 'owner-token-for-tests';
process.env.OPTION_CHAIN_PROVIDER = '';
const {marketDataRouter} = await import('../src/services/marketDataRouter.ts');
const {equityTape} = await import('../src/services/equityTape.ts');

test('the public live ticks never use the owner\'s Tradier token', () => {
  assert.ok(!marketDataRouter.providers().includes('Tradier'));
  assert.ok(marketDataRouter.providers().includes('Yahoo'));
});

test('the tape sends at most 600 requests a minute upstream and rests after a 429', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-16T16:00:00Z')});
  let sent = 0, status = 200;
  t.mock.method(globalThis,'fetch',async (url:string) => {
    sent++;
    const symbol = new URL(url).pathname.split('/').at(-1);
    return Response.json({chart:{result:[{meta:{symbol,regularMarketPrice:10,regularMarketTime:1_765_900_000,chartPreviousClose:10},timestamp:[],indicators:{quote:[{close:[]}]}}]}},{status});
  });
  const names = (from:number) => Array.from({length:16},(_,i) => 'T'+(from+i));
  let answered = 0;
  for (let i = 0; i < 50; i++) answered += (await equityTape(names(i*16))).quotes.length;
  assert.deepEqual([sent,answered], [600,600], '800 different tickers');
  t.mock.timers.tick(60_000);
  assert.equal((await equityTape(names(2_000))).quotes.length, 16, 'a new minute');
  status = 429;
  await equityTape(['LIMITED']);
  status = 200;
  const before = sent;
  assert.deepEqual([(await equityTape(['NEXT'])).quotes.length,sent], [0,before]);
  t.mock.timers.tick(30_001);
  assert.equal((await equityTape(['AFTER'])).quotes.length, 1);
});
