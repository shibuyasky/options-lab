import test from 'node:test';
import assert from 'node:assert/strict';
import {createBotMarket} from '../src/services/botMarket.ts';

console.info = () => {};
const OPEN = Date.parse('2027-01-13T15:15:00Z'), EXPIRY = '2027-02-12', seconds = (time: number | string) => new Date(time).getTime() / 1000;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status});
type Handler = (url: URL) => Response | Promise<Response>;

/** Waiting moves the clock, so a throttled run takes no real time. */
function setup(env: NodeJS.ProcessEnv, answer: Handler, {start = OPEN, allowClosed = false} = {}) {
  const urls: URL[] = [], waits: number[] = [];
  let time = start;
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname === 'fc.yahoo.com') return new Response('', {status: 404, headers: {'set-cookie': 'A=1; Path=/'}});
    if (url.pathname === '/v1/test/getcrumb') return new Response('crumb123');
    urls.push(url);
    return answer(url);
  }) as typeof fetch;
  const market = createBotMarket({env, fetcher, now: () => time, allowClosed, wait: async ms => { waits.push(ms); time += ms; }});
  return {market, urls, waits, asked: (host: string) => urls.filter(url => url.hostname.includes(host)).length};
}
const occ = (kind: 'C' | 'P', strike: number, root = 'AAPL') => root + '270212' + kind + String(strike * 1000).padStart(8, '0');
const option = (kind: 'C' | 'P', strike: number, more = {}) => ({contractSymbol: occ(kind, strike), strike, bid: 1.2, ask: 1.3, impliedVolatility: .3,
  openInterest: 500, volume: 40, contractSize: 'REGULAR', ...more});
const yahoo = (asOf: number, more = {}, calls = [option('C', 105)], puts = [option('P', 95)]) => json({optionChain: {result: [{
  expirationDates: ['2027-01-13', EXPIRY, '2027-01-22'].map(seconds),
  quote: {regularMarketPrice: 100, regularMarketTime: seconds(asOf), ...more}, options: [{expirationDate: seconds(EXPIRY), calls, puts}]}]}});
const tradierEnv = {TRADIER_API_TOKEN: 'test'};

test('without a timed feed the delayed Yahoo chain answers, labelled, with estimated deltas', async () => {
  const {market, asked} = setup({}, () => yahoo(OPEN - 60_000));
  assert.deepEqual(await market.expirations('AAPL'), ['2027-01-22', EXPIRY], 'ascending, without today');
  const chain = await market.chain('AAPL', EXPIRY);
  assert.equal(chain?.source, 'Yahoo Delayed');
  assert.equal(chain.spot, 100);
  assert.deepEqual([chain.puts[0].strike, chain.puts[0].bid, chain.puts[0].deltaSource, chain.puts[0].quoteAt], [95, 1.2, 'estimated_bs', null]);
  assert.ok(chain.puts[0].delta! < 0 && chain.calls[0].delta! > 0);
  const before = asked('query2');
  await market.chain('AAPL', EXPIRY);
  assert.equal(asked('query2'), before, 'cached for the run');
  await market.chain('AAPL', EXPIRY, {fresh: true});
  assert.equal(asked('query2'), before + 1, 'a fill goes past both caches within the same second');
});

test('an expiration today or earlier has no chain', async () => {
  const {market, urls} = setup({}, () => yahoo(OPEN));
  assert.equal(await market.chain('AAPL', '2027-01-13'), null);
  assert.equal(urls.length, 0);
});

test('when Yahoo fails, neither Cboe nor a simulation answers', async () => {
  const {market, asked, waits} = setup({}, url => url.hostname.includes('cboe') ?
    json({data: {current_price: 100, options: [{option: occ('P', 95), bid: 1, ask: 1.1, iv: .3}]}}) : json({}, 500));
  assert.equal(await market.chain('SPY', EXPIRY), null);
  assert.deepEqual(await market.expirations('SPY'), []);
  assert.equal(asked('cboe'), 0);
  assert.equal(asked('query2'), 4, 'each request is retried once');
  assert.deepEqual(waits, [6000, 6000]);
  await market.chain('SPY', EXPIRY);
  assert.equal(asked('query2'), 4, 'and a dead ticker is not asked again in this run');
});

test('a failed chain is retried once and can recover', async () => {
  let calls = 0;
  const {market} = setup({}, () => ++calls === 1 ? json({}, 502) : yahoo(OPEN));
  assert.ok(await market.chain('AAPL', EXPIRY));
  assert.equal(calls, 2);
});

test('with a Tradier key only Tradier answers, under its own name', async () => {
  const quote = {last: 100, trade_date: OPEN - 1000, bid: 99.9, ask: 100.1};
  const row = {symbol: occ('P', 95), root_symbol: 'AAPL', option_type: 'put', strike: 95, bid: 1.2, ask: 1.3, contract_size: 100, expiration_date: EXPIRY,
    bid_date: OPEN - 2000, ask_date: OPEN - 1000, open_interest: 500, greeks: {delta: -.27, mid_iv: .31}};
  const good = setup(tradierEnv, url => url.pathname.endsWith('/quotes') ? json({quotes: {quote}}) :
    json({options: {option: [row, {...row, root_symbol: 'AAPL1', bid: 9, ask: 10}]}}));
  const chain = await good.market.chain('AAPL', EXPIRY);
  assert.equal(chain?.source, 'Tradier');
  assert.equal(chain.puts.length, 1, 'an adjusted contract with the same strike is left out');
  assert.deepEqual([chain.puts[0].delta, chain.puts[0].deltaSource, chain.puts[0].quoteAt], [-.27, 'reported', new Date(OPEN - 2000).toISOString()]);

  const down = setup(tradierEnv, url => url.hostname.includes('tradier') ? json({}, 500) : yahoo(OPEN));
  assert.equal(await down.market.chain('AAPL', EXPIRY), null);
  assert.deepEqual(await down.market.expirations('AAPL'), []);
  assert.equal(down.asked('query2'), 0, 'Yahoo is never asked for options in its place');
});

test('a configured Alpaca feed is not replaced by Tradier or Yahoo', async () => {
  const {market, asked} = setup({...tradierEnv, OPTION_CHAIN_PROVIDER: 'alpaca'}, () => yahoo(OPEN));
  assert.equal(await market.chain('AAPL', EXPIRY), null);
  assert.equal(asked('tradier') + asked('query2'), 0);
});

test('a stock price over 20 minutes old is refused while the market is open', async () => {
  const at = (age: number) => setup({}, () => yahoo(OPEN - age * 60_000)).market.chain('AAPL', EXPIRY);
  assert.ok(await at(19));
  assert.equal(await at(21), null);
  assert.equal(await setup({}, () => yahoo(OPEN, {regularMarketTime: undefined})).market.chain('AAPL', EXPIRY), null, 'no time is no proof');
});

test('after the close the last quotes only value holdings, unless closed quotes are allowed', async () => {
  const start = Date.parse('2027-01-14T01:00:00Z'), close = Date.parse('2027-01-13T21:00:01Z');
  const {market} = setup({}, () => yahoo(close), {start});
  assert.ok(await market.chain('AAPL', EXPIRY));
  assert.equal(await market.chain('AAPL', EXPIRY, {fresh: true}), null, 'a fill asks for a fresh chain');
  assert.ok(await setup({}, () => yahoo(close), {start, allowClosed: true}).market.chain('AAPL', EXPIRY, {fresh: true}));
  assert.equal(await setup({}, () => yahoo(close - 86_400_000), {start, allowClosed: true}).market.chain('AAPL', EXPIRY), null, 'a day older is refused');
});

test('more tickers than the feed allows take longer but all answer', async () => {
  let active = 0, most = 0;
  const {market, waits, asked} = setup({}, async () => {
    most = Math.max(most, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return yahoo(OPEN + 60_000);
  });
  const chains = await Promise.all(Array.from({length: 150}, (_, i) => market.chain('T' + String.fromCharCode(65 + i % 26, 65 + Math.floor(i / 26)), EXPIRY)));
  // The roots differ from the ticker, so no contract is standard: what counts here is that every request got through.
  assert.equal(chains.length, 150);
  assert.equal(asked('query2'), 150);
  assert.ok(waits.length > 0 && waits.every(ms => ms > 50_000), 'it waited for the next minute instead of getting null');
  assert.ok(most <= 16);
});

test('closes leave out the unfinished session, and earnings the past', async () => {
  const days = ['2027-01-11', '2027-01-12', '2027-01-13'];
  const {market} = setup({}, url => url.pathname.startsWith('/v8/') ? json({chart: {result: [{timestamp: days.map(d => seconds(d + 'T14:30:00Z')),
    indicators: {quote: [{close: [98, 99, 100]}]}}]}}) : url.hostname.includes('nasdaq') ?
    json({data: {notifications: [{eventTypes: [{eventName: 'Earnings Date', message: 'Earnings Date : ' + (url.pathname.includes('MSFT') ? 'Jan 4, 2027' : 'Jan 28, 2027')}]}]}}) :
    yahoo(OPEN));
  assert.deepEqual(await market.closes('AAPL'), [98, 99]);
  assert.equal(await market.earnings('AAPL'), '2027-01-28');
  assert.equal(await market.earnings('MSFT'), null);
  assert.equal(await market.earnings('SPY'), null);
});
