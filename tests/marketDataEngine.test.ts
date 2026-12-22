import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resolveApiRoute} from '../src/api-input.ts';
import {marketState} from '../src/services/marketCalendar.ts';
import {createMarketDataEngine, expectedMove, skewAdjustedIv} from '../src/services/marketDataEngine.ts';

const open = Date.parse('2026-10-19T15:00:00Z');
const expiry = '2026-10-23';
const nextExpiry = '2026-11-20';
const json = Response.json;
const missing = () => new Response(null, {status: 404});
const quote = {current_price: 601, prev_day_close: 600, high: 603, low: 598, volume: 12_000, iv30: 20};
const cboeChain = {data: {...quote, options: [
  {option: 'SPY261023C00600000', bid: 3, ask: 3.2, last_trade_price: 3.15, volume: 9, open_interest: 15, iv: .2},
  {option: 'SPY261023P00600000', bid: 2, ask: 2.2, iv: .21},
  {option: 'SPY261120C00600000', bid: 10, ask: 10.2, iv: .22},
]}};

test('registers both GET routes', () => {
  assert.deepEqual(resolveApiRoute('market/overview')?.methods, {GET: null});
  assert.deepEqual(resolveApiRoute('market/chain')?.methods, {GET: null});
});

test('public quotes coalesce concurrent requests, expire at 15s, and include overview analytics', async () => {
  let time = open, calls = 0;
  const engine = createMarketDataEngine({env: {}, now: () => time, fetcher: async input => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/quotes/SPY.json')) return json({data: {...quote, current_price: 600 + ++calls}});
    if (path.includes('/intraday/')) return json({data: [600, 601].map((close, i) => ({
      datetime: `2026-10-19T10:0${i}:00`, price: {close},
    }))});
    if (path.includes('/charts/historical/')) return json({data: Array.from({length: 22}, (_, i) => ({
      date: `2026-09-${String(i + 1).padStart(2, '0')}`, price: {close: 600 + i + i % 2},
    }))});
    if (path.includes('/historical_data/')) return json({data: {iv30_annual_low: 10, iv30_annual_high: 30}});
    return missing();
  }});
  const [first, second] = await Promise.all([engine.overview('spy'), engine.overview('SPY')]);
  assert.deepEqual(first, second);
  assert.equal(calls, 1);
  const [row] = first.quotes;
  assert.equal(row.dataSource, 'delayed');
  assert.equal(row.marketState, 'open');
  assert.equal(row.price, 601);
  assert.equal(row.netChange, 1);
  assert.equal(row.pctChange, .17);
  assert.equal(row.dayHigh, 603);
  assert.equal(row.dayLow, 598);
  assert.equal(row.volume, 12_000);
  assert.equal(row.ivRank, 50);
  assert.equal(row.ivPercentile, null);
  assert.equal(row.iv30, 20);
  assert.ok(row.hv30 && row.hv30 > 0);
  assert.deepEqual(row.expectedMove, expectedMove(601, .2));
  assert.deepEqual(row.earnings, {date: null, status: 'not-applicable'});
  assert.equal(row.sparkline.length, 30);
  assert.equal(row.sparkline[0], 600);
  assert.equal(row.sparkline.at(-1), 601);
  time += 14_999;
  assert.equal((await engine.overview('SPY')).quotes[0].price, 601);
  time++;
  assert.equal((await engine.overview('SPY')).quotes[0].price, 602);
  assert.equal(calls, 2);
});

test('Cboe daily IV samples produce an empirical percentile and Nasdaq supplies an earnings badge', async () => {
  let time = open, iv = 20;
  const engine = createMarketDataEngine({env: {}, now: () => time, fetcher: async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.nasdaq.com') return json({data: {
      primaryData: {lastSalePrice: '$201', lastTradeTimestamp: 'Oct 19, 2026 11:00 AM ET', isRealTime: true},
      notifications: [{eventTypes: [{eventName: 'Earnings Date', message: 'Earnings Date : Dec 3, 2026'}]}],
    }});
    if (url.pathname.includes('/quotes/')) return json({data: {...quote, iv30: iv,last_trade_time:new Date(time).toISOString()}});
    return missing();
  }});
  const initial = (await engine.overview('AAPL')).quotes[0];
  assert.equal(initial.price, 201);
  assert.equal(initial.dataSource, 'live');
  assert.equal(initial.sparklineSource, 'simulated');
  assert.equal(initial.sparkline.length, 30);
  assert.deepEqual(initial.earnings, {date: '2026-12-03', status: 'estimated'});
  let observed = 0;
  while (observed < 21) {
    time += 86_400_000;
    if (marketState(time) !== 'open') continue;
    iv = observed < 10 ? 19 : observed < 20 ? 21 : 20;
    observed++;
    if (observed < 21) await engine.overview('AAPL');
  }
  const [row] = (await engine.overview('AAPL')).quotes;
  assert.equal(row.ivHistoryDays, 21);
  assert.equal(row.ivPercentile, 47.62);
});

test('configured Tradier wins and only fetches the selected chain, then falls back to cached public chains', async () => {
  let time = open, tradierWorks = true, publicChainCalls = 0;
  const requested: string[] = [];
  const engine = createMarketDataEngine({env: {OPTION_CHAIN_API_KEY: 'test-key'}, now: () => time,
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.tradier.com') {
        assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-key');
        if (!tradierWorks) return new Response(null, {status: 503});
        if (url.pathname.endsWith('/quotes')) return json({quotes: {quote: {last: 600, trade_date: time}}});
        if (url.pathname.endsWith('/expirations')) return json({expirations: {date: [expiry, nextExpiry]}});
        requested.push(url.searchParams.get('expiration')!);
        return json({options: {option: {symbol: 'SPY261023C00600000', option_type: 'call', strike: 600,
          root_symbol: 'SPY', contract_size: 100, bid_date: time - 1000, ask_date: time,
          bid: 3, ask: 3.2, last: 3.1, greeks: {mid_iv: .2, delta: .52}}}});
      }
      if (url.pathname.includes('/options/')) {
        publicChainCalls++;
        return json(cboeChain);
      }
      return missing();
    },
  });
  const live = await engine.chain('SPY', expiry);
  assert.equal(live.provider, 'Tradier');
  assert.equal(live.dataSource, 'live');
  assert.equal(live.calls[0].delta, .52);
  assert.equal(live.calls[0].last, 3.1);
  assert.equal(live.calls[0].multiplier, 100);
  assert.equal(live.calls[0].quoteAt, new Date(time - 1000).toISOString());
  assert.equal(live.calls[0].itm, false);
  assert.equal(live.calls[0].otm, false);
  assert.deepEqual(requested, [expiry]);
  assert.equal(publicChainCalls, 0);
  tradierWorks = false;
  time += 60_000;
  const delayed = await engine.chain('spy', expiry);
  assert.equal(delayed.provider, 'Cboe');
  assert.equal(delayed.dataSource, 'delayed');
  assert.equal(delayed.calls[0].mark, 3.1);
  assert.equal(delayed.calls[0].last, 3.15);
  assert.equal(delayed.calls[0].volume, 9);
  assert.equal(delayed.calls[0].openInterest, 15);
  assert.equal(delayed.calls[0].itm, true);
  assert.equal(delayed.puts[0].otm, true);
  assert.ok(delayed.calls[0].pop! > 0 && delayed.calls[0].pop! < 100);
  assert.equal((await engine.chain('SPY', nextExpiry)).calls[0].last, null);
  time += 59_999;
  await engine.chain('SPY', expiry);
  assert.equal(publicChainCalls, 1);
  time++;
  await engine.chain('SPY', expiry);
  assert.equal(publicChainCalls, 2);
});

test('brokerage quote cache is tenant-scoped and falls back per ticker', async () => {
  const engine = createMarketDataEngine({env: {}, now: () => open, fetcher: async () => missing()});
  let loads = 0;
  const account = (scope: string, price: number) => ({scope, load: async () => {
    loads++;
    return [{ticker: 'SPY', last: price, bid: price - .02, ask: price + .02}];
  }});
  const first = await engine.overview('SPY,QQQ', account('a', 600));
  assert.equal(first.quotes[0].provider, 'SnapTrade');
  assert.equal(first.quotes[0].dataSource, 'delayed');
  assert.equal(first.quotes[1].dataSource, 'simulated');
  assert.equal((await engine.overview('QQQ,SPY', account('a', 700))).quotes[1].price, 600);
  assert.equal((await engine.overview('SPY', account('a', 700))).quotes[0].price, 600);
  assert.equal((await engine.overview('SPY,QQQ', account('b', 700))).quotes[0].price, 700);
  assert.equal(loads, 2);
});

test('honors Retry-After across public requests and aborts a timed-out upstream', async () => {
  let time = open, blockedCalls = 0;
  const throttled = createMarketDataEngine({env: {}, now: () => time, fetcher: async input => {
    if (new URL(String(input)).hostname !== 'cdn.cboe.com') return missing();
    blockedCalls++;
    return new Response(null, {status: 429, headers: {'Retry-After': '30'}});
  }});
  assert.equal((await throttled.chain('SPY')).dataSource, 'simulated');
  time += 15_000;
  assert.equal((await throttled.chain('QQQ')).dataSource, 'simulated');
  assert.equal(blockedCalls, 1);
  time += 15_000;
  await throttled.chain('SPY');
  assert.equal(blockedCalls, 2);

  const signals: AbortSignal[] = [];
  const timedOut = createMarketDataEngine({env: {}, now: () => open, timeoutMs: 10, fetcher: async (_input, init) => {
    signals.push(init!.signal!);
    return new Promise<Response>(() => {});
  }});
  assert.equal((await timedOut.overview('SPY')).dataSource, 'simulated');
  assert(signals.length > 0 && signals.every(signal => signal.aborted));
});

test('closed-market simulation moves with micro-ticks and keeps the quote and chain coherent', async () => {
  let time = Date.parse('2026-10-18T17:00:00Z');
  const engine = createMarketDataEngine({env: {}, now: () => time, fetcher: async () => assert.fail('Market is closed')});
  const initial = await engine.overview();
  assert.equal(initial.quotes.length, 10);
  assert.equal(initial.marketState, 'closed');
  assert.equal(initial.dataSource, 'simulated');
  assert.deepEqual(await engine.overview(), initial);
  const [spy] = initial.quotes;
  const chain = await engine.chain('SPY');
  assert.equal(chain.spot, spy.price);
  assert.equal(chain.dataSource, 'simulated');
  assert.equal(chain.marketState, 'closed');
  assert(chain.expirations.some(date => date.type === 'weekly'));
  assert(chain.expirations.some(date => date.type === 'monthly'));
  assert(chain.expirations.some(date => date.type === 'LEAPS'));
  const savedExpiration = '2026-10-28';
  assert.equal((await engine.chain('SPY', savedExpiration)).expiration, savedExpiration);
  assert(chain.calls.length > 30 && chain.calls.length === chain.puts.length);
  assert(chain.calls.every((call, i) => call.strike === chain.puts[i].strike && call.ask! > call.bid!));
  assert.equal(spy.sparkline.at(-1), spy.price);
  assert(spy.ask! > spy.bid!);
  assert(spy.ivPercentile !== null && spy.hv30 !== null);
  time += 21_000;
  assert.notEqual((await engine.overview('SPY')).quotes[0].price, spy.price);
  time = open;
  const openEngine = createMarketDataEngine({env: {}, now: () => time, fetcher: async () => missing()});
  assert.equal((await openEngine.chain('SPY')).expirations[0].type, '0DTE');
  await assert.rejects(openEngine.chain('SPY', '2026-02-31'), /valid future expiration/);
  await assert.rejects(openEngine.overview('SPY,,QQQ'), /ticker symbols/);
  assert.equal(marketState(Date.parse('2026-10-19T12:00:00Z')), 'pre');
  assert.equal(marketState(Date.parse('2026-10-19T21:00:00Z')), 'after');
  assert.equal(marketState(Date.parse('2026-11-27T19:00:00Z')), 'after');
  assert.equal(marketState(Date.parse('2026-12-25T15:00:00Z')), 'closed');
});

test('volatility skew favors downside protection and varies with expiration', () => {
  const atm = skewAdjustedIv(100, 100, 30 / 365, .3);
  const downside = skewAdjustedIv(100, 85, 30 / 365, .3);
  const upside = skewAdjustedIv(100, 115, 30 / 365, .3);
  assert(downside > atm && downside > upside);
  assert(skewAdjustedIv(100, 100, .5, .3) > atm);
  assert(skewAdjustedIv(100, 300, .5, .3) > atm);
});

test('fills missing market Greeks with known Black-Scholes benchmark values', async () => {
  const time = Date.parse('2026-10-19T20:00:00Z');
  const expiration = '2027-10-19';
  const engine = createMarketDataEngine({env: {}, now: () => time, fetcher: async () => json({data: {
    current_price: 100, options: [
      {option: 'SPY271019C00100000', bid: 9.92, ask: 9.94, iv: .2},
      {option: 'SPY271019P00100000', bid: 6.0, ask: 6.02, iv: .2},
    ],
  }})});
  const {calls: [call], puts: [put]} = await engine.chain('SPY', expiration);
  const near = (actual: number | null, wanted: number) => {
    assert(actual !== null && Math.abs(actual - wanted) < .00002, `${actual} vs ${wanted}`);
  };
  near(call.delta, .617911);
  near(call.gamma, .019069);
  near(call.theta, -.016133);
  near(call.vega, .381388);
  near(call.rho, .518661);
  near(put.delta, -.382089);
  near(put.gamma, call.gamma!);
  near(put.vega, call.vega!);
  near(put.rho, -.442129);
  assert.equal(call.pop, 35.44);
});

test('one-standard-deviation expected move uses annual IV and calendar days', () => {
  assert.deepEqual(expectedMove(100, .2), {days: 30, dollars: 5.73, percent: 5.73});
  assert.deepEqual(expectedMove(250, .32, 365), {days: 365, dollars: 80, percent: 32});
  assert.deepEqual(expectedMove(200, .5, 0), {days: 0, dollars: 0, percent: 0});
});

test('portfolio market data returns dated closes, quotes, implied volatility and sector metadata', async () => {
  const engine = createMarketDataEngine({env: {}, now: () => open, fetcher: async input => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/quotes/AAA.json')) return json({data: {...quote, current_price: 101, iv30: 32}});
    if (path.endsWith('/charts/historical/AAA.json')) return json({data: [
      {datetime: '2026-10-16T16:00:00', price: {close: 100}},
      {date: '2026-10-15', close: 98}, {date: '2026-10-14', close: 0},
    ]});
    if (path.endsWith('/AAA/company-profile')) return json({data: {Sector: {value: 'Technology'}}});
    return missing();
  }});
  const {quotes, closes, sectors, volatilities} = await engine.portfolioMarketData(['AAA', 'SPY']);
  assert.deepEqual([...quotes], [['AAA', 101]]);
  assert.deepEqual([...volatilities], [['AAA', .32]]);
  assert.deepEqual([...sectors], [['AAA', 'Technology']]);
  assert.deepEqual([...closes], [['AAA', [{date: '2026-10-15', close: 98}, {date: '2026-10-16', close: 100}]]]);
});

test('provider quotes are live only within 2 minutes back and 5 s of clock skew forward', async () => {
  const {liveTime} = await import('../src/services/marketDataFeeds.ts');
  const now = Date.parse('2026-12-14T15:00:00Z');
  for (const [offset, live] of [[-120_000, true], [-120_001, false], [5_000, true], [5_001, false], [60_000, false]] as const) {
    assert.equal(liveTime(now, now + offset), live, `trade time ${offset} ms from now`);
  }
  assert.equal(liveTime(now, NaN), false, 'an unknown trade time is never live');
});

test('IV history batches across cold engines, overwrites today and never records stale or undated trades',async t=>{
  const env={UPSTASH_REDIS_REST_URL:'https://redis.example',UPSTASH_REDIS_REST_TOKEN:'fixture'};
  const store=new Map<string,Map<string,number>>();
  let calls=0,down=false;
  t.mock.method(globalThis,'fetch',async (_:unknown,init:RequestInit)=>{
    calls++;
    if(down)return new Response(null,{status:503});
    const [cmd,script,n,...args]=JSON.parse(String(init.body));
    assert.equal(cmd,'EVAL');
    assert.match(script,/ZREMRANGEBYRANK',key,0,-253/);
    assert.match(script,/EXPIRE/);
    const day=args[n];
    const result=args.slice(0,n).map((key:string,i:number)=>{
      const rows=store.get(key) ?? new Map<string,number>();
      store.set(key,rows);
      const value=args[n+1+i];
      if(value!=='')rows.set(day,value);
      while(rows.size>252)rows.delete([...rows.keys()].sort()[0]);
      return [...rows].filter(([d])=>d<day).map(([d,v])=>d+':'+v);
    });
    return json({result});
  });
  let time=open,iv=20,stamp:string|undefined;
  const engine=()=>createMarketDataEngine({env,now:()=>time,fetcher:async input=>
    String(input).includes('/quotes/')?json({data:{...quote,iv30:iv,last_trade_time:stamp}}):missing()});
  const read=async()=> (await engine().overview('AAPL,MSFT')).quotes[0];
  await read();
  stamp='2026-10-16T15:00:00Z';
  await read();
  assert.equal(store.get('iv30:{daily}:AAPL')?.size,0);
  stamp=new Date(time).toISOString();
  await read();iv=25;await read();
  assert.equal(calls,4);
  for(const ticker of ['AAPL','MSFT'])assert.deepEqual([...store.get('iv30:{daily}:'+ticker)!],[['20261019',.25]]);
  const rows=store.get('iv30:{daily}:AAPL')!;
  for(let i=1;i<=18;i++)rows.set(String(20260900+i),i===1?.1:.3);
  time+=86400000;stamp=new Date(time).toISOString();iv=15;
  const early=await read();
  assert.deepEqual([early.ivHistoryDays,early.ivRank],[19,null]);
  time+=86400000;stamp=new Date(time).toISOString();
  const ranked=await read();
  // (15 - 10) / (30 - 10) = 25%. Only one prior day was below 15.
  assert.deepEqual([ranked.ivHistoryDays,ranked.ivRank,ranked.ivPercentile],[20,25,5]);
  for(let i=0;i<252;i++)rows.set(new Date(open-(i+60)*86400000).toISOString().slice(0,10).replaceAll('-',''),.4);
  assert.equal((await read()).ivHistoryDays,251);
  assert.equal(rows.size,252);
  down=true;
  const warm=engine();
  const first=(await warm.overview('AAPL')).quotes[0];
  assert.deepEqual([first.ivHistoryDays,first.ivRank],[0,null]);
  time+=86400000;stamp=new Date(time).toISOString();
  const second=(await warm.overview('AAPL')).quotes[0];
  assert.deepEqual([second.ivHistoryDays,second.ivRank],[1,null]);
});

test('with Cboe refusing, Yahoo supplies IV30, HV30, the sparkline and portfolio volatility', async () => {
  const expirations = ['2026-10-23', '2026-11-20', '2027-01-15'], asked: string[] = [];
  const option = (kind: string, strike: number, iv: number, bid = 3) =>
    ({contractSymbol: 'BRKB261120' + kind + String(strike * 1000).padStart(8, '0'), strike, bid, ask: 3.2, impliedVolatility: iv, contractSize: 'REGULAR'});
  const engine = createMarketDataEngine({env: {}, now: () => open, fetcher: async input => {
    const url = new URL(String(input));
    if (url.hostname === 'fc.yahoo.com') return new Response('', {status: 404, headers: {'Set-Cookie': 'A3=test; Path=/'}});
    if (url.pathname === '/v1/test/getcrumb') return new Response('test-crumb');
    if (url.pathname === '/v7/finance/options/BRK-B') {
      const date = url.searchParams.get('date'), day = date ? new Date(Number(date) * 1000).toISOString().slice(0, 10) : expirations[0];
      asked.push(day);
      return json({optionChain: {result: [{expirationDates: expirations.map(value => Date.parse(value) / 1000),
        quote: {regularMarketPrice: 500, regularMarketTime: open / 1000},
        // The strike at the money has no call bid, so the next one out is used.
        options: [{expirationDate: Date.parse(day) / 1000, calls: [option('C', 500, .9, 0), option('C', 505, .22)], puts: [option('P', 500, .9), option('P', 505, .18)]}]}]}});
    }
    if (url.pathname === '/v8/finance/chart/BRK-B') return json({chart: {result: [{meta: {symbol: 'BRK-B', regularMarketPrice: 500},
      timestamp: Array.from({length: 30}, (_, i) => (open - (29 - i) * 86_400_000) / 1000),
      indicators: {quote: [{close: Array.from({length: 30}, (_, i) => i === 3 ? null : i % 2 ? 505 : 500)}]}}]}});
    if (url.hostname === 'api.nasdaq.com' && url.pathname.endsWith('/info')) return json({data: {primaryData: {lastSalePrice: '$500.00', lastTradeTimestamp: 'Oct 19, 2026 11:00 AM ET'}}});
    return new Response(null, {status: 403});
  }});
  const {quotes: [row]} = await engine.overview('BRK.B');
  assert.equal(row.iv30, 20);
  assert.ok(row.hv30! > 15 && row.hv30! < 17, 'daily moves of about 1% are about 16% a year');
  assert.deepEqual(asked, ['2026-10-23', '2026-11-20'], 'the expiration nearest 30 days');
  const {quotes, closes, volatilities} = await engine.portfolioMarketData(['BRK.B']);
  assert.equal(quotes.get('BRK.B'), 505);
  assert.equal(volatilities.get('BRK.B'), .2);
  assert.deepEqual([closes.get('BRK.B')!.length, closes.get('BRK.B')!.at(-1)!.date], [29, '2026-10-19'], 'a day without a close is skipped');
  assert.equal(asked.length, 2, 'IV is read once every ten minutes');
});
