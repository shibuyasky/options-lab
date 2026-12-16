import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createMarketDataEngine, MarketPriceUnavailable} from '../src/services/marketDataEngine.ts';
import {epochMs, marketDataFeeds, sameRoot} from '../src/services/marketDataFeeds.ts';

const open = Date.parse('2026-10-19T15:00:00Z');
const expiry = '2026-10-23';
const json = Response.json;
const missing = () => new Response(null, {status: 404});

function tradierEngine({quoteAgeMs, seconds = false, root = 'BRK/B'}: {quoteAgeMs: number; seconds?: boolean; root?: string}) {
  return createMarketDataEngine({env: {OPTION_CHAIN_API_KEY: 'k'}, now: () => open, fetcher: async input => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.tradier.com') return missing();
    const stamp = (ms: number) => seconds ? Math.floor(ms / 1000) : ms;
    if (url.pathname.endsWith('/quotes')) return json({quotes: {quote: {last: 480, trade_date: stamp(open)}}});
    if (url.pathname.endsWith('/expirations')) return json({expirations: {date: [expiry]}});
    return json({options: {option: {symbol: 'BRKB261023C00480000', option_type: 'call', strike: 480, root_symbol: root, contract_size: 100,
      bid_date: stamp(open - quoteAgeMs), ask_date: stamp(open - quoteAgeMs), bid: 5, ask: 5.2, greeks: {mid_iv: .2, delta: .5}}}});
  }});
}

test('a live underlying whose option quotes are all stale is reported as a delayed chain', async () => {
  assert.equal((await tradierEngine({quoteAgeMs: 1000}).chain('BRK.B', expiry)).dataSource, 'live');
  assert.equal((await tradierEngine({quoteAgeMs: 10 * 60_000}).chain('BRK.B', expiry)).dataSource, 'delayed');
});

test('Unix-second Tradier timestamps and dot-ticker roots are normalized', async () => {
  const chain = await tradierEngine({quoteAgeMs: 30_000, seconds: true}).chain('BRK.B', expiry);
  assert.equal(chain.calls[0].quoteAt, new Date(open - 30_000).toISOString());
  assert.equal(chain.asOf, new Date(open).toISOString());
  assert.equal(chain.calls[0].multiplier, 100, 'root BRK/B matches BRK.B');
  assert.equal(chain.dataSource, 'live');
  assert.ok(Number.isNaN(epochMs(0)));
  assert.ok(sameRoot("BRK B","BRK.B"));
  assert.equal(epochMs(1_700_000_000), 1_700_000_000_000);
  assert.ok(sameRoot('BRK/B', 'BRK.B') && sameRoot('BRKB', 'BRK.B') && !sameRoot('BRK', 'BRK.B') && !sameRoot(undefined, 'X'));
});

test('a symbol without a seed profile is never given a hashed price', async () => {
  // Every feed down: no price at all, so the chain is unavailable and the overview omits the symbol.
  const down = createMarketDataEngine({env: {}, now: () => open, fetcher: async () => missing()});
  await assert.rejects(down.chain('OSCR'), MarketPriceUnavailable);
  const overview = await down.overview('SPY,OSCR');
  assert.deepEqual(overview.quotes.map(q => q.symbol), ['SPY'], 'seed symbols still simulate; OSCR is unavailable');
  // Yahoo answers: the fallback simulation sits on the real delayed price.
  const anchored = createMarketDataEngine({env: {}, now: () => open, fetcher: async input => {
    const url = new URL(String(input));
    return url.hostname === 'query1.finance.yahoo.com' ? json({chart: {result: [{meta: {symbol: 'OSCR', regularMarketPrice: 23.56}}]}}) : missing();
  }});
  const chain = await anchored.chain('OSCR');
  assert.equal(chain.spot, 23.56);
  assert.equal(chain.dataSource, 'simulated');
  assert.equal((await anchored.overview('OSCR')).quotes[0].price, 23.56);
});

test('non-seed ETFs retry Nasdaq as an ETF when the stock lookup is empty', async () => {
  const classes: string[] = [];
  const engine = createMarketDataEngine({env: {}, now: () => open, fetcher: async input => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.nasdaq.com') return missing();
    const assetClass = url.searchParams.get('assetclass')!;
    classes.push(assetClass);
    return json({data: assetClass === 'etf' ? {primaryData: {lastSalePrice: '$88.10', netChange: '0.10', percentageChange: '0.11%',
      lastTradeTimestamp: 'Oct 19, 2026 11:00 AM ET', isRealTime: false}} : null});
  }});
  const [tlt] = (await engine.overview('TLT')).quotes;
  assert.deepEqual(classes, ['stocks', 'etf']);
  assert.equal(tlt.price, 88.1);
});

test('one timeout does not block a host; three in 10 s do; 429 still blocks at once', async () => {
  let time = 0, mode: 'hang' | 'ok' | '429' = 'hang', calls = 0;
  const get = marketDataFeeds(async (_input, init) => {
    calls++;
    if (mode === 'ok') return json({ok: true});
    if (mode === '429') return new Response(null, {status: 429, headers: {'Retry-After': '30'}});
    return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(Error('aborted'))));
  }, () => time, 5);
  const url = (n: number) => new URL('https://host.example/q?n=' + n);
  assert.equal(await get(url(1), 0), null);
  mode = 'ok';
  assert.deepEqual(await get(url(2), 0), {ok: true}, 'a single timeout is not a host outage');
  mode = 'hang';
  for (const n of [3, 4, 5]) await get(url(n), 0);
  mode = 'ok';
  const before = calls;
  assert.equal(await get(url(6), 0), null, 'three timeouts within 10 s back the host off');
  assert.equal(calls, before);
  time += 6_000;
  mode = '429';
  assert.equal(await get(url(7), 0), null);
  mode = 'ok';
  assert.equal(await get(url(8), 0), null, '429 blocks immediately');
});

test('screener rejects a non-finite price cap', async () => {
  const engine = createMarketDataEngine({env: {}, now: () => open, fetcher: async () => missing()});
  await assert.rejects(engine.screener('active', 'Infinity'), /positive price cap/);
});

test('attempt telemetry keeps cache and retry status without symbol or query',async t=>{
  const events:string[]=[];
  t.mock.method(console,'info',(value:string)=>events.push(value));
  const get=marketDataFeeds(async()=>json({ok:true}),()=>1,100);
  const url=new URL('https://api.nasdaq.com/private?symbol=SECRET');
  await get(url,100,{},false,true);
  await get(url,100);
  assert.deepEqual(events.map(e=>JSON.parse(e)),[true,false].map(retry=>({
    event:'market_attempt',provider:'nasdaq',elapsedMs:0,outcome:'ok',cacheHit:!retry,retry
  })));
});
