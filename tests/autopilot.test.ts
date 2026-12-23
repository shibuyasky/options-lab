import assert from 'node:assert/strict';
import {test} from 'node:test';
import {autopilotInput, hedgeScore, proposalMetrics, rankPositionHedges, runAutopilot} from '../src/services/autopilot.ts';
import {marketDataEngine} from '../src/services/marketDataEngine.ts';
import type {BrokerPortfolio} from '../src/services/portfolioAnalytics.ts';

const now = Date.parse('2026-12-10T16:00:00Z');
const asOf = new Date(now).toISOString();
const expiry = '2027-01-08';
const account: BrokerPortfolio = {
  account_id: 'test-account',
  account: {dataFreshness: {balancesAsOf: asOf, positionsAsOf: asOf}},
  synced_at: asOf,
  balances: [{currency: 'USD', cash: '32000', buyingPower: '32000', netValue: '150000'}],
  positions: [{ticker: 'AAPL', kind: 'stock', quantity: 200, currency: 'USD', marketValue: 20000}],
};

function quote(symbol: string, kind: 'CALL' | 'PUT', strike: number, bid: number, ask: number, delta: number) {
  return {symbol: symbol + '270108' + kind[0] + String(strike * 1000).padStart(8, '0'),
    kind, strike, expiration: expiry, iv: .3, bid, ask, mark: (bid + ask) / 2,
    openInterest: 150, volume: 75, last: bid, delta, deltaSource:'reported', gamma: null, theta: null, vega: null, rho: null,
    itm: false, otm: true, pop: null, quoteAt: asOf};
}

// qualifying: premiums rich enough for the Wheel gate (score ≥ 65); the defaults stay for the hedge and spread math.
function market(dataSource: 'live' | 'simulated' = 'live', ivRank = 65, qualifying = false): typeof marketDataEngine {
  const [call, put] = qualifying ? [[3.40, 3.50], [3.40, 3.50]] : [[1.80, 1.90], [2.30, 2.45]];
  return {
    ...marketDataEngine,
    async chain(symbol) {
      assert.ok(symbol);
      return {symbol, expiration: expiry, dataSource, provider: 'Test market data', spot: 100,
        marketState: 'open', asOf, retrievedAt: asOf, expirations: [{date: expiry, dte: 29, type: 'weekly'}],
        calls: [quote(symbol, 'CALL', 107, call[0], call[1], .25), quote(symbol, 'CALL', 112, 1.15, 1.20, .15)],
        puts: [quote(symbol, 'PUT', 93, put[0], put[1], -.25), quote(symbol, 'PUT', 88, 1.01, 1.08, -.10)]};
    },
    async overview() {
      return {marketState: 'open', dataSource: 'live', retrievedAt: asOf,
        quotes: [{symbol: 'AAPL', price: 100, asOf, bid: 99, ask: 101, provider: 'Test market data', dataSource: 'live',
          marketState: 'open', previousClose: 100, dayLow: 98, dayHigh: 102, netChange: 0, pctChange: 0,
          volume: 10, analyticsSource: 'delayed', sparklineSource: 'delayed',
          iv30: 30, hv30: 19, ivRank, ivPercentile: null, ivHistoryDays: 0,
          expectedMove: null, earnings: {date: null, status: 'unavailable'}, sparkline: []}]};
    },
    async portfolioMarketData() {
      return {quotes: new Map([['SPY', 100]]), closes: new Map(), sectors: new Map(), volatilities: new Map()};
    },
  };
}

test('Autopilot ranks market-based tickets and enforces account and quote provenance', async () => {
  const input = autopilotInput.parse({preset: 'idle', symbols: ['AAPL']});
  const result = await runAutopilot(input, [account], market('live', 65, true), now);
  assert.equal(result.source, 'preset');
  assert.deepEqual(result.proposals.map(proposal => proposal.strategy).sort(), ['cash-secured-put', 'covered-call']);
  assert.ok(result.proposals[0].ev! >= result.proposals[1].ev!);
  for (const proposal of result.proposals) {
    assert.ok(proposal.pop! > 0 && proposal.pop! < 100);
    assert.ok(proposal.roc! > 0);
    assert.ok(proposal.checks.every(row => row.status !== 'blocked'));
    assert.equal(proposal.accountId, account.account_id);
  }
  const stale = await runAutopilot(input, [{...account, synced_at: new Date(now - 3_600_000)}], market('live', 65, true), now);
  assert.ok(stale.proposals.length > 0);
  assert.ok(stale.proposals.every(proposal => proposal.checks.some(row => row.code === 'account_snapshot' && row.status === 'blocked')));
  const simulated = await runAutopilot(input, [account], market('simulated', 65, true), now);
  assert.deepEqual(simulated.proposals, []);
});

test('Autopilot Wheel proposals: an IV Rank outside 30–70 or unknown warns and never blocks', async () => {
  const input = autopilotInput.parse({preset: 'wheel', symbols: ['AAPL']});
  const inBand = await runAutopilot(input, [account], market('live', 65, true), now);
  assert.ok(inBand.proposals.length > 0);
  assert.ok(inBand.proposals.every(p => p.checks.some(c => c.code === 'iv_rank' && c.status === 'pass')));
  for (const ivRank of [20, 85]) {
    const out = await runAutopilot(input, [account], market('live', ivRank, true), now);
    assert.deepEqual(out.proposals.map(p => p.legs), inBand.proposals.map(p => p.legs), 'IV Rank ' + ivRank);
    assert.ok(out.proposals.every(p => p.checks.some(c => c.code === 'iv_rank' && c.status === 'warning' && c.message === `IV Rank ${ivRank} is outside 30–70.`)));
  }
  const unknown = await runAutopilot(input, [account], market('live', null as unknown as number, true), now);
  assert.ok(unknown.proposals.length > 0, 'unknown IV Rank warns, never blocks');
  assert.ok(unknown.proposals.every(p => p.checks.some(c => c.code === 'iv_rank' && c.status === 'warning' && /regime unverified/.test(c.message))));
});

test('Autopilot routes natural language safely and enforces IV rank for credit spreads', async () => {
  const input = autopilotInput.parse({prompt: 'Find high-IV rank credit spreads on AAPL 30 DTE'});
  const result = await runAutopilot(input, [account], market(), now, {});
  const [spread] = result.proposals;
  assert.equal(result.source, 'local');
  assert.equal(spread.strategy, 'bull-put-spread');
  assert.equal(spread.ivRank, 65);
  assert.equal(spread.capital, 378);
  assert.deepEqual(spread.legs.map(leg => leg.side), ['sell', 'buy']);
  assert.deepEqual((await runAutopilot(input, [account], market('live', 30), now, {})).proposals, []);
  assert.equal(autopilotInput.safeParse({prompt: 'income', accountId: 'another tenant'}).success, false);
});

test('the configured model interprets commands while account data and quote selection stay in the scanner', async () => {
  const prompt = 'Find covered calls on AAPL';
  const reply: typeof fetch = async (_url, init) => {
    const input = JSON.parse(String(init?.body));
    assert.equal(input.messages[1].content, prompt);
    assert.equal(JSON.stringify(input).includes(account.account_id), false);
    return Response.json({choices: [{finish_reason: 'stop', message: {
      content: JSON.stringify({intent: 'calls', symbols: ['AAPL', 'SPY'], days: 30}),
    }}]});
  };
  const result = await runAutopilot({prompt}, [account], market('live', 65, true), now,
    {OPENAI_API_KEY: 'test-key'}, reply);
  assert.equal(result.source, 'model');
  assert.deepEqual(result.proposals.map(row => row.ticker), ['AAPL']);
});

test('Autopilot sizes a one-contract hedge against measured SPY delta and checks the debit', async () => {
  const spy = {...account, positions: [{...account.positions[0], ticker: 'SPY'}]};
  const result = await runAutopilot({preset: 'hedge'}, [spy], market(), now);
  assert.equal(result.proposals.length, 1);
  assert.equal(result.proposals[0].deltaTarget, -10);
  assert.equal(result.proposals[0].deltaChange, -10);
  assert.equal(result.proposals[0].capital, 108);
  assert.equal(result.proposals[0].lots, 1);
  const noCash = {...spy, balances: [{currency: 'USD', cash: '1', buyingPower: '1'}]};
  const blocked = await runAutopilot({preset: 'hedge'}, [noCash], market(), now);
  assert.equal(blocked.proposals[0].checks.find(row => row.code === 'buying_power')?.status, 'blocked');
});

test('a one-lot long put and short put have complementary POP at the same premium', () => {
  const shared = {kind: 'PUT' as const, expiration: expiry, strike: 95, limit: 2, iv: .3};
  const long = proposalMetrics(100, 29, [{...shared, side: 'buy'}], 0, 1, 200);
  const short = proposalMetrics(100, 29, [{...shared, side: 'sell'}], 0, 1, 9300);
  assert.equal(long.ev! + short.ev!, 0);
  assert.ok(Math.abs(long.pop! + short.pop! - 100) < 1e-8);
});

test('full beta coverage keeps the portfolio-level SPY put hedge', async () => {
  const spy = {...account, positions: [{...account.positions[0], ticker: 'SPY'}]};
  const result = await runAutopilot({preset: 'hedge'}, [spy], market(), now);
  assert.deepEqual(result.proposals.map(row => row.strategy), ['spy-put-hedge']);
  assert.equal(result.proposals[0].hedge, undefined);
  assert.match(result.message, /5% reduction in beta-weighted SPY delta/);
});

test('missing beta never empties the hedge preset: each holding gets its best of several hedge methods', async () => {
  const result = await runAutopilot({preset: 'hedge'}, [account], market(), now);
  assert.equal(result.proposals.length, 1);
  const [best] = result.proposals;
  assert.match(result.message, /SPY beta coverage is missing \(no beta for AAPL\)/);
  assert.equal(best.ticker, 'AAPL');
  assert.equal(best.strategy, 'collar');
  assert.deepEqual(best.legs.map(leg => [leg.side, leg.kind, leg.strike, leg.limit]), [['buy', 'PUT', 93, 2.45], ['sell', 'CALL', 107, 1.8]]);
  assert.equal(best.lots, 2);
  assert.equal(best.stockShares, 200);
  assert.equal(best.hedge!.netCost, 130);
  assert.equal(best.hedge!.deltaReduction, 100);
  assert.equal(best.hedge!.score, 92);
  assert.equal(best.deltaChange, -100);
  assert.match(best.hedge!.rationale, /floor at \$93\.00, gains capped above \$107\.00/);
  assert.deepEqual(best.hedge!.alternatives.map(row => [row.method, row.score]),
    [['share-trim', 76], ['protective-put', 68], ['covered-call', 58], ['put-debit-spread', 48]]);
  const note = best.checks.find(row => row.code === 'beta_coverage');
  assert.equal(note?.status, 'warning');
  assert.ok(best.checks.every(row => row.status !== 'blocked'));
});

test('partial beta and odd lots fall back to position sizing and call credit spreads', async () => {
  const odd = {...account, positions: [{...account.positions[0], quantity: 50, marketValue: 5000}]};
  const result = await runAutopilot({preset: 'hedge'}, [odd], market(), now);
  const [row] = result.proposals;
  assert.equal(row.strategy, 'share-trim');
  assert.equal(row.hedge!.shareChange, -15);
  assert.deepEqual(row.legs, []);
  assert.deepEqual(row.hedge!.alternatives.map(alt => [alt.method, alt.score]), [['call-credit-spread', 52]]);
  assert.ok(row.checks.some(check => check.code === 'tax' && check.status === 'warning'));
  // Mixed book: SPY has beta, AAPL does not.
  const mixed = {...account, positions: [...account.positions, {...account.positions[0], ticker: 'SPY', marketValue: 10000}]};
  const partial = await runAutopilot({preset: 'hedge'}, [mixed], market(), now);
  assert.match(partial.message, /SPY beta coverage is partial/);
  assert.deepEqual(partial.proposals.map(p => p.ticker), ['AAPL', 'SPY']);
  assert.ok(partial.proposals.every(p => p.hedge && p.checks.some(c => c.code === 'beta_coverage')));
});

test('without a usable option chain the fallback still sizes a share trim from the broker mark', async () => {
  const result = await runAutopilot({preset: 'hedge'}, [account], market('simulated'), now);
  const [row] = result.proposals;
  assert.equal(row.strategy, 'share-trim');
  assert.equal(row.source, 'broker');
  assert.equal(row.spot, 100);
  assert.equal(row.hedge!.shareChange, -60);
  assert.match(row.hedge!.rationale, /No liquid option chain/);
});

test('a full-beta book whose SPY put cannot be sized falls back to position hedges', async () => {
  const spy = {...account, positions: [{...account.positions[0], ticker: 'SPY'}]};
  const base = market();
  const noPuts: typeof marketDataEngine = {...base, async chain(symbol, expiration, fresh) {
    return {...await base.chain(symbol, expiration, fresh), puts: []};
  }};
  const result = await runAutopilot({preset: 'hedge'}, [spy], noPuts, now);
  assert.match(result.message, /No SPY put could be sized/);
  assert.deepEqual(result.proposals.map(row => row.strategy), ['share-trim']);
  assert.deepEqual(result.proposals[0].hedge!.alternatives.map(row => row.method), ['covered-call']);
});

test('hedge score weighs coverage, protection and cost', () => {
  assert.deepEqual(hedgeScore('collar', 100, 200, 130, 20000), {coverage: 1, score: 92});
  assert.equal(hedgeScore('protective-put', 60, 200, 0, 20000).score, 100);
  assert.equal(hedgeScore('covered-call', 60, 200, -300, 20000).score, 65);
  assert.equal(hedgeScore('share-trim', 0, 200, 0, 20000).score, 36);
  assert.equal(hedgeScore('protective-put', 60, 0, 100, 0).score, 35);
  assert.ok(rankPositionHedges('AAPL', 0, 100, null, 0, {code: 'x', status: 'pass', message: ''}).length === 0);
});
test('position hedges never sell more shares or call delta than the holding carries, and say when holdings are left out', async () => {
  const tiny = {...account, positions: [{...account.positions[0], quantity: 5, marketValue: 500}]};
  const [row] = (await runAutopilot({preset: 'hedge'}, [tiny], market(), now)).proposals;
  assert.equal(row.hedge!.shareChange, -2);
  // A one-lot call spread cuts 10 deltas, more than 5 shares carry, so it is not offered.
  assert.equal(row.hedge!.alternatives.some(alt => alt.method === 'call-credit-spread'), false);
  const fraction = {...account, positions: [{...account.positions[0], quantity: 0.5, marketValue: 50}]};
  const [part] = (await runAutopilot({preset: 'hedge'}, [fraction], market('simulated'), now)).proposals;
  assert.equal(part.hedge!.shareChange, -0.5);
  assert.match(part.hedge!.rationale, /Sell 0\.5 of 0\.5 shares/);
  const names = ['AAPL', 'MSFT', 'AMD', 'NVDA', 'IWM'];
  const wide = {...account, positions: names.map((ticker, i) => ({...account.positions[0], ticker, marketValue: 20000 - i * 1000}))};
  const result = await runAutopilot({preset: 'hedge'}, [wide], market(), now);
  assert.deepEqual(result.proposals.map(p => p.ticker), names.slice(0, 4));
  assert.match(result.message, /Showing the largest 4 of 5 long holdings by market value/);
});
test('Autopilot Wheel picks obey |Δ| ≤ 0.30, reported delta, 1–45 DTE, score ≥ 65 and live/last-close quotes', async () => {
  const input = autopilotInput.parse({preset: 'puts', symbols: ['AAPL']});
  const put = (strike: number, delta: number, extra: Record<string, unknown> = {}) => ({...quote('AAPL', 'PUT', strike, 3.40, 3.50, delta), ...extra});
  const evening = Date.parse('2026-12-10T23:30:00Z');
  const engine = (puts: unknown[], {expiration = expiry, dte = 29, at = now} = {}): typeof marketDataEngine => ({...market('live', 65, true),
    async chain(symbol) {
      return {symbol, expiration, dataSource: 'live', provider: 'Test', spot: 100, marketState: at === evening ? 'after' : 'open', asOf: at === evening ? '2026-12-10T21:00:00Z' : new Date(at).toISOString(),
        retrievedAt: new Date(at).toISOString(), expirations: [{date: expiration, dte, type: 'weekly'}], calls: [], puts} as never;
    }});
  const strikes = async (puts: unknown[], options?: Parameters<typeof engine>[1], at = now) =>
    (await runAutopilot(input, [account], engine(puts, options), at)).proposals.map(p => p.legs[0].strike);
  assert.deepEqual(await strikes([put(93, -.25), put(95, -.35)]), [93], '|Δ| 0.35 is excluded');
  assert.deepEqual(await strikes([put(93, -.25, {deltaSource: 'modeled'})]), [], 'modeled delta is excluded');
  assert.deepEqual(await strikes([put(93, -.25, {bid: 2.30, ask: 2.45})]), [], 'score below 65 is excluded');
  assert.deepEqual(await strikes([put(93, -.25, {quoteAt: new Date(now - 3 * 60_000).toISOString()})]), [], 'quote older than 2 minutes');
  const far = '2027-02-12', farNow = Date.parse('2026-12-10T16:00:00Z');
  assert.deepEqual(await strikes([put(93, -.25, {expiration: far, symbol: 'AAPL270212P00093000'})], {expiration: far, dte: 64}, farNow), [], 'DTE above 45');
  // Market closed: only an explicit last-close quote (at the 4:00 PM ET close, or until 4:15 PM) is usable.
  assert.deepEqual(await strikes([put(93,-.25,{quoteAt:'2026-12-10T21:14:00Z'})],{at:evening},evening),[]);
  const closeQuote = {quoteAt: '2026-12-10T21:00:00Z', expiration: expiry};
  assert.deepEqual(await strikes([put(93, -.25, closeQuote)], {at: evening}, evening), [93], 'last-close review quote');
  assert.deepEqual(await strikes([put(93, -.25, {quoteAt: '2026-12-10T18:00:00Z'})], {at: evening}, evening), [], 'midday quote is not a close');
});
