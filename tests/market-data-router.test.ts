import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarketDataRouter} from '../src/services/marketDataRouter.ts';

const now = Date.parse('2026-12-21T16:00:00Z'), sec = now / 1000;
const ok = (body: unknown) => new Response(JSON.stringify(body), {status: 200});
function fake(handlers: Record<string, (url: string) => Response>) {
  const calls: string[] = [];
  const fetcher = (async (input: string | URL) => {
    const url = String(input), host = new URL(url).hostname;
    calls.push(host);
    const handler = Object.entries(handlers).find(([h]) => host.includes(h))?.[1];
    if (!handler) throw new Error('offline');
    return handler(url);
  }) as typeof fetch;
  return {fetcher, calls};
}
const yahoo = (url: string) => {
  const symbol = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
  return ok({chart: {result: [{meta: {symbol, regularMarketPrice: 50, regularMarketTime: sec - 30, chartPreviousClose: 49}}]}});
};

test('with no keys Yahoo answers, flagged realtime only when fresh', async () => {
  const {fetcher, calls} = fake({yahoo});
  const router = createMarketDataRouter({env: {}, fetcher, now: () => now});
  const quotes = await router.getLiveSpotQuotes(['spy', 'BRK.B']);
  assert.deepEqual([...quotes.keys()], ['SPY', 'BRK.B']);
  assert.deepEqual(quotes.get('SPY'), {symbol: 'SPY', price: 50, asOf: new Date(now - 30_000).toISOString(), provider: 'Yahoo', isRealtime: true, previousClose: 49});
  assert.deepEqual(router.providers(), ['Yahoo']);
  assert.ok(calls.every(h => h.includes('yahoo')));
});

test('Alpaca 429 falls to Finnhub, a Finnhub error falls to Tradier, then Yahoo; nothing throws', async () => {
  const env = {ALPACA_API_KEY: 'k', ALPACA_API_SECRET: 's', FINNHUB_API_KEY: 'f', TRADIER_API_TOKEN: 't'};
  const {fetcher, calls} = fake({
    alpaca: () => new Response('', {status: 429}),
    finnhub: url => url.includes('AAA') ? ok({c: 10, t: sec}) : new Response('', {status: 500}),
    tradier: () => ok({quotes: {quote: {symbol: 'BBB', last: 20, trade_date: now}}}),
    yahoo,
  });
  const router = createMarketDataRouter({env, fetcher, now: () => now});
  const quotes = await router.getLiveSpotQuotes(['AAA', 'BBB', 'CCC']);
  assert.deepEqual([...quotes.values()].map(q => q.symbol + ':' + q.provider), ['AAA:Finnhub', 'BBB:Tradier', 'CCC:Yahoo']);
  // Alpaca rests after its 429; the cache serves repeats without another call.
  const before = calls.length;
  await router.getLiveSpotQuotes(['AAA']);
  assert.equal(calls.length, before);
  const again = await createMarketDataRouter({env: {}, fetcher: (async () => { throw new Error('down'); }) as typeof fetch, now: () => now}).getLiveSpotQuotes(['ZZZ']);
  assert.equal(again.size, 0);
});

test('a connected broker comes first and concurrent callers share one request', async () => {
  const {fetcher, calls} = fake({yahoo});
  const router = createMarketDataRouter({env: {}, fetcher, now: () => now});
  const broker = async (symbols: string[]) => symbols.filter(s => s === 'SPY').map(symbol => ({symbol, price: 600, asOf: new Date(now).toISOString(), provider: 'Broker' as const, isRealtime: true}));
  const [a, b] = await Promise.all([router.getLiveSpotQuotes(['SPY', 'QQQ'], {broker}), router.getLiveSpotQuotes(['QQQ'])]);
  assert.equal(a.get('SPY')!.provider, 'Broker');
  assert.equal(a.get('QQQ')!.provider, 'Yahoo');
  assert.equal(b.get('QQQ')!.price, 50);
  assert.equal(calls.length, 1);
});

test('a current trade cannot hide a stale or future quote on either side', async () => {
  const {fetcher} = fake({tradier: () => ok({quotes:{quote:[
    {symbol:'AAA',last:10,trade_date:now,bid_date:now,ask_date:now+10_000},
    {symbol:'BBB',last:10,trade_date:now,bid_date:now-180_000,ask_date:now},
    {symbol:'CCC',last:10,trade_date:now,bid_date:now-120_000,ask_date:now+5_000},
  ]}})});
  const router = createMarketDataRouter({env:{TRADIER_API_TOKEN:'fixture'},fetcher,now:()=>now});
  const quotes = await router.getLiveSpotQuotes(['AAA','BBB','CCC']);
  assert.deepEqual([...quotes.values()].map(q=>q.isRealtime),[false,false,true]);
});
