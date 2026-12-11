import assert from 'node:assert/strict';
import {test} from 'node:test';
import {autopilotInput, proposalMetrics, runAutopilot} from '../src/services/autopilot.ts';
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
    itm: false, otm: true, pop: null};
}

function market(dataSource: 'live' | 'simulated' = 'live', ivRank = 65): typeof marketDataEngine {
  return {
    ...marketDataEngine,
    async chain(symbol) {
      assert.ok(symbol);
      return {symbol, expiration: expiry, dataSource, provider: 'Test market data', spot: 100,
        marketState: 'open', asOf, retrievedAt: asOf, expirations: [{date: expiry, dte: 29, type: 'weekly'}],
        calls: [quote(symbol, 'CALL', 107, 1.80, 1.90, .25), quote(symbol, 'CALL', 112, 1.15, 1.20, .15)],
        puts: [quote(symbol, 'PUT', 93, 2.30, 2.45, -.25), quote(symbol, 'PUT', 88, 1.01, 1.08, -.10)]};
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
  const result = await runAutopilot(input, [account], market(), now);
  assert.equal(result.source, 'preset');
  assert.deepEqual(result.proposals.map(proposal => proposal.strategy).sort(), ['cash-secured-put', 'covered-call']);
  assert.ok(result.proposals[0].ev! >= result.proposals[1].ev!);
  for (const proposal of result.proposals) {
    assert.ok(proposal.pop! > 0 && proposal.pop! < 100);
    assert.ok(proposal.roc! > 0);
    assert.ok(proposal.checks.every(row => row.status !== 'blocked'));
    assert.equal(proposal.accountId, account.account_id);
  }
  const stale = await runAutopilot(input, [{...account, synced_at: new Date(now - 3_600_000)}], market(), now);
  assert.ok(stale.proposals.length > 0);
  assert.ok(stale.proposals.every(proposal => proposal.checks.some(row => row.code === 'account_snapshot' && row.status === 'blocked')));
  const simulated = await runAutopilot(input, [account], market('simulated'), now);
  assert.deepEqual(simulated.proposals, []);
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
  const result = await runAutopilot({prompt}, [account], market(), now,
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
