import {test} from 'node:test';
import assert from 'node:assert/strict';
import {optionDte, createOptionChainProvider, OptionChainUnavailable, THEORETICAL_CHAIN_LABEL} from '../src/services/optionChainProvider.ts';

const now = Date.UTC(2026, 0, 5, 15);
const underlying = {price: 100, bid: null, ask: null, source: 'Synced brokerage position', asOf: '2026-01-05T14:00:00Z'};

test('an absent or blank key selects the explicitly labeled deterministic theoretical provider', async () => {
  let referenceCalls = 0;
  const provider = createOptionChainProvider({OPTION_CHAIN_API_KEY: '   '}, {
    referenceQuote: async symbol => {assert.equal(symbol, 'ABC'); referenceCalls++; return underlying;},
    fetcher: async () => assert.fail('The estimator must not send a market data request'),
  });
  const chain = await provider.getChain('ABC', now);
  assert.equal(chain.available, true);
  assert.equal(chain.source, 'theoretical');
  assert.equal(chain.sourceLabel, 'Theoretical / Estimated Chain (No Live Chain API Key)');
  assert.equal(chain.underlying, underlying);
  assert.deepEqual(chain.assumptions, {volatility: 0.3, riskFreeRate: 0.04, dividendYield: 0});
  assert.equal(chain.expirations[0], '2026-01-09');
  const call = chain.contracts.find(c => c.kind === 'CALL' && c.strike === 100 && c.expiration === '2026-01-09');
  assert(call?.estimatedPrice && call.greeks?.delta);
  assert(chain.contracts.every(c => c.bid === null && c.ask === null && c.volume === null && c.openInterest === null));
  assert.deepEqual(await provider.getChain('ABC', now), chain);
  assert.equal(referenceCalls, 2);
});

test('theoretical provider requires a valid underlying price', async () => {
  for (const referenceQuote of [undefined, async () => ({...underlying, price: 0})]) {
    const chain = await createOptionChainProvider({}, {referenceQuote}).getChain('ABC', now);
    assert.equal(chain.available, false);
    assert.equal(chain.sourceLabel, THEORETICAL_CHAIN_LABEL);
    assert.deepEqual(chain.contracts, []);
    assert.match(chain.reason ?? '', /position price or brokerage quote/);
  }
});

test('theoretical contracts include Friday until the New York close', async () => {
  const provider = createOptionChainProvider({}, {referenceQuote: async () => underlying});
  const summerClose = Date.parse('2026-07-10T20:00:00Z');
  assert.equal((await provider.getChain('ABC', summerClose - 1)).expirations[0], '2026-07-10');
  assert.equal((await provider.getChain('ABC', summerClose)).expirations[0], '2026-07-17');
  assert.equal((await provider.getChain('ABC', Date.parse('2026-07-11T01:00:00Z'))).expirations[0], '2026-07-17');
});

test('Tradier normalizes provider quotes and only requests listed expirations in the scan window', async () => {
  const requests: string[] = [];
  const provider = createOptionChainProvider({OPTION_CHAIN_API_KEY: 'test-key', OPTION_CHAIN_ENVIRONMENT: 'sandbox'}, {
    referenceQuote: async () => assert.fail('Configured provider must use its own quote'),
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      requests.push(url.pathname);
      assert.equal(url.hostname, 'sandbox.tradier.com');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-key');
      assert(!url.toString().includes('test-key'));
      if (url.pathname.endsWith('/quotes')) {
        assert.equal(url.searchParams.get('symbols'), 'ABC');
        return Response.json({quotes: {quote: {last: 100, bid: 99, ask: 101, trade_date: now}}});
      }
      assert.equal(url.searchParams.get('symbol'), 'ABC');
      if (url.pathname.endsWith('/expirations')) {
        return Response.json({expirations: {date: ['2025-12-27', '2026-01-16', '2026-01-16', '2026-04-17']}});
      }
      assert.equal(url.searchParams.get('expiration'), '2026-01-16');
      assert.equal(url.searchParams.get('greeks'), 'true');
      return Response.json({options: {option: {symbol: 'ABC260116P00095000', root_symbol: 'ABC', option_type: 'put', strike: 95,
        contract_size: 100, bid: 1.1, ask: 1.2, volume: 0, open_interest: 45, greeks: {delta: -0.3, mid_iv: 0.21}}}});
    },
  });
  const result = await provider.getChain('ABC', now);
  assert.equal(result.source, 'market');
  assert.equal(result.sourceLabel, 'Tradier Sandbox Market Data (Delayed)');
  assert.equal(result.underlying?.asOf, new Date(now).toISOString());
  assert.deepEqual(result.expirations, ['2026-01-16']);
  assert.deepEqual(result.contracts, [{symbol: 'ABC260116P00095000', kind: 'PUT', strike: 95, expiration: '2026-01-16',
    contractSize: 100, bid: 1.1, ask: 1.2, volume: 0, openInterest: 45, estimatedPrice: null, impliedVolatility: 0.21,
    greeks: {delta: -0.3, gamma: null, theta: null, vega: null, rho: null}}]);
  assert.equal(requests.length, 3);
});

test('session boundaries and holiday-adjusted Friday listings match exact New York cutoffs', async () => {
  const provider = createOptionChainProvider({}, {referenceQuote: async () => underlying});
  for (const [date, hour] of [['2026-12-24', '18'], ['2026-12-18', '21']] as const) {
    for (const [symbol, minute] of [['ABC', '00'], ['SPY', '15']] as const) {
      const close = Date.parse(date+'T'+hour+':'+minute+':00Z');
      assert.equal(optionDte(date, close - 1, symbol), 1 / 86400000);
      assert.equal(optionDte(date, close, symbol), 0);
      assert.equal((await provider.getChain(symbol, close - 1)).expirations[0], date);
      const after = (await provider.getChain(symbol, close)).expirations;
      assert(!after.includes(date));
      assert(!after.includes('2026-12-25'));
      assert(!after.includes('2027-01-01'));
    }
  }
  assert(Number.isNaN(optionDte('2026-12-25', now, 'SPY')));
});

test('Tradier keeps SPY through the late close and excludes unverified and adjusted roots from standard sizing', async () => {
  const provider = createOptionChainProvider({OPTION_CHAIN_API_KEY: 'test-key'}, {
    fetcher: async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/quotes')) return Response.json({quotes: {quote: {last: 100}}});
      if (url.pathname.endsWith('/expirations')) return Response.json({expirations: {date: ['2026-12-24','2026-12-25']}});
      return Response.json({options: {option: ['SPY','SPY1',undefined].map(root_symbol =>
        ({symbol:'SPY261224P00095000', root_symbol, option_type:'put', strike:95, contract_size:100}))}});
    },
  });
  const close = Date.parse('2026-12-24T18:15:00Z');
  const before = await provider.getChain('SPY', close-1);
  assert.deepEqual(before.expirations, ['2026-12-24']);
  assert.deepEqual(before.contracts.map(c => c.contractSize), [100,null,null]);
  assert.deepEqual((await provider.getChain('SPY', close)).expirations, []);
});

test('a configured provider failure never changes the source to theoretical', async () => {
  const provider = createOptionChainProvider({OPTION_CHAIN_API_KEY: 'test-key'}, {
    referenceQuote: async () => assert.fail('The estimator must not run when the configured provider fails'),
    fetcher: async () => new Response('private upstream diagnostics', {status: 401}),
  });
  await assert.rejects(provider.getChain('ABC', now), {message: 'Tradier rejected the API token. Check that it matches the production environment.'});
  assert.throws(() => createOptionChainProvider({OPTION_CHAIN_API_KEY: 'test-key', OPTION_CHAIN_PROVIDER: 'unknown'}),
    OptionChainUnavailable);
});
