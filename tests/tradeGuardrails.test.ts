import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ValidationError} from '../src/security.ts';
import {evaluateTrade, issueTradeConfirmation, parseTradeTicket, TRADE_LIMITS, validTradeConfirmation, verifiedCapacity} from '../src/services/tradeGuardrails.ts';
import type {TradeRiskReview} from '../src/services/tradeGuardrails.ts';
import type {BrokerPortfolio, BrokerPosition} from '../src/services/portfolioAnalytics.ts';

const now = Date.parse('2026-07-06T17:00:00Z');
const call = parseTradeTicket({ticker: 'ABC', strategy: 'covered-call', expiration: '2026-07-17', strike: 75,
  contracts: 1, limitPrice: 1, bid: 0.9, ask: 1.1, earningsDate: '2026-07-20'});
const put = {...call, strategy: 'cash-secured-put' as const};
const equity: BrokerPosition = {kind: 'stock', ticker: 'ABC', currency: 'USD', quantity: 100, marketValue: 5000};
const shortCall: BrokerPosition = {kind: 'option', putCall: 'CALL', ticker: 'ABC', currency: 'USD', quantity: -1,
  multiplier: 100, strike: 80, marketValue: -100, expiration: '2026-07-02'};
const shortPut: BrokerPosition = {...shortCall, putCall: 'PUT', ticker: 'XYZ', strike: 30};
const sourceTime = new Date(now).toISOString();
const account: BrokerPortfolio = {account_id: 'broker', synced_at: new Date(now),
  account: {dataFreshness: {balancesAsOf: sourceTime, positionsAsOf: sourceTime}},
  positions: [equity], balances: [{currency: 'USD', cash: '15000', buyingPower: '15000', netValue: '50000'}]};
const check = (risk: TradeRiskReview, code: string) => risk.checks.find(item => item.code === code)?.status;

test('validates standard, whole-contract, limit-credit tickets and paired quotes', () => {
  assert.deepEqual(parseTradeTicket({...call, ticker: '  aBc  '}), call);
  for (const patch of [{ticker: '!!'}, {strategy: 'naked-call'}, {contracts: 0}, {contracts: 1001},
    {contracts: 0.5}, {strike: -1}, {limitPrice: 0}, {limitPrice: 0.001}, {bid: null}, {bid: 3},
    {ask: 0}, {expiration: '2026-02-30'}, {earningsDate: '7/10/2026'}]) {
    assert.throws(() => parseTradeTicket({...call, ...patch}), ValidationError, JSON.stringify(patch));
  }
});

test('blocks an absent, stale, or future account snapshot and accepts the freshness boundary', () => {
  for (const snapshot of [null, {...account, synced_at: new Date(now - TRADE_LIMITS.snapshotMaxAgeMs - 1)},
    {...account, synced_at: new Date(now + 1)}, {...account, synced_at: undefined}, {...account, account: {}},
    {...account, account: {dataFreshness: {balancesAsOf: sourceTime, positionsAsOf: null}}},
    {...account, account: {dataFreshness: {balancesAsOf: new Date(now - 86_400_000).toISOString(), positionsAsOf: sourceTime}}}]) {
    const result = evaluateTrade(call, snapshot, now);
    assert.equal(result.canApprove, false);
    assert.equal(check(result, 'account_snapshot'), 'blocked');
  }
  assert.equal(evaluateTrade(call, {...account, synced_at: new Date(now - TRADE_LIMITS.snapshotMaxAgeMs)}, now).canApprove, true);
});

test('approves fully covered calls and blocks naked or unverified share coverage', () => {
  assert.equal(evaluateTrade(call, account, now).canApprove, true);
  for (const positions of [[], [{...equity, quantity: 99.99}], [{...equity, currency: 'CAD'}],
    [{...equity, currency: null}], [{...equity, ticker: 'XYZ'}], [equity, shortCall],
    [equity, {...shortCall, multiplier: null}], [equity, {...shortCall, ticker: 'ABC  260717C00075000'}],
    [equity, {...equity, quantity: -25}], [equity, {...shortCall, quantity: null}]]) {
    const result = evaluateTrade(call, {...account, positions}, now);
    assert.equal(result.canApprove, false);
    assert.equal(check(result, 'share_coverage'), 'blocked');
  }
  assert.equal(evaluateTrade(call, {...account, positions: [equity, {...shortCall, quantity: 1}]}, now).canApprove, true);
  assert.equal(evaluateTrade(call, {...account, positions: [{...equity, quantity: 150}, {...shortCall, multiplier: 50}]}, now).canApprove, true);
});

test('requires both USD buying power and unreserved cash without credit offsets', () => {
  const snapshot = (cash: string | null, buyingPower: string | null, positions: BrokerPosition[] = []) =>
    ({...account, positions, balances: [{currency: 'USD', cash, buyingPower, netValue: '50000'}]});
  assert.equal(evaluateTrade(put, snapshot('10500', '7500', [shortPut]), now).canApprove, true);
  for (const candidate of [snapshot('7499.99', '15000'), snapshot('15000', '7499.99'), snapshot(null, '15000'),
    snapshot('15000', null), snapshot('10499.99', '15000', [shortPut]),
    snapshot('15000', '15000', [{...shortPut, strike: null}]),
    snapshot('15000', '15000', [{...shortPut, currency: null}]),
    snapshot('15000', '15000', [{...shortPut, multiplier: Number.MAX_VALUE}]),
    snapshot('15000', '15000', [{...shortPut, multiplier: null}]),
    {...account, balances: [{currency: 'EUR', cash: '15000', buyingPower: '15000', netValue: '50000'}]}]) {
    const result = evaluateTrade(put, candidate, now);
    assert.equal(result.canApprove, false);
    assert.equal(check(result, 'buying_power'), 'blocked');
  }
});

test('enforces the projected concentration cap including existing positions and put assignments', () => {
  assert.equal(check(evaluateTrade(put, account, now), 'concentration'), 'pass');
  assert.equal(check(evaluateTrade({...put, strike: 75.01}, account, now), 'concentration'), 'blocked');
  assert.equal(check(evaluateTrade(call, {...account, positions: [{...equity, marketValue: 12500}]}, now), 'concentration'), 'pass');
  for (const candidate of [{...account, positions: [{...equity, marketValue: 12500.01}]},
    {...account, positions: [{...equity, marketValue: null}]}, {...account, balances: []},
    {...account, balances: [{currency: 'USD', cash: '15000', netValue: '0'}]},
    {...account, positions: [equity, {...shortPut, ticker: 'ABC'}]}]) {
    // Existing short puts count at gross assignment value, not just premium.
    assert.equal(check(evaluateTrade(put, candidate, now), 'concentration'), 'blocked');
  }
});

test('separates expired contracts, upcoming expiration, earnings, and wide or missing quotes', () => {
  const clean = evaluateTrade(call, account, now);
  assert.equal(check(clean, 'spread'), 'pass', 'a 20% spread is on the warning threshold');
  assert.equal(check(clean, 'earnings'), 'pass');
  assert.equal(check(clean, 'expiration'), 'pass');
  const warnings = evaluateTrade({...call, bid: 0, expiration: '2026-07-10', earningsDate: '2026-07-10'}, account, now);
  assert.equal(warnings.canApprove, true);
  for (const code of ['spread', 'expiration', 'earnings']) assert.equal(check(warnings, code), 'warning');
  const missing = evaluateTrade({...call, bid: null, ask: null, earningsDate: null}, account, now);
  assert.equal(check(missing, 'spread'), 'warning');
  assert.equal(check(missing, 'earnings'), 'warning');
  assert.equal(check(evaluateTrade({...call, earningsDate: '2026-07-05'}, account, now), 'earnings'), 'warning');
  const expired = evaluateTrade({...call, expiration: '2026-07-02'}, account, now);
  assert.equal(expired.canApprove, false);
  assert.equal(check(expired, 'expiration'), 'blocked');
});

test('treats bid and ask as current only with a quote time within two minutes', () => {
  const quoted = (offset: number) => ({...call, quoteAt: new Date(now - offset).toISOString()});
  assert.equal(parseTradeTicket({...call, quoteAt: '2026-07-06T13:00:00-04:00'}).quoteAt, '2026-07-06T17:00:00.000Z');
  assert.equal(parseTradeTicket({...call, bid: null, ask: null, quoteAt: sourceTime}).quoteAt, null, 'no quote, no quote time');
  for (const quoteAt of ['yesterday', 42, '']) assert.throws(() => parseTradeTicket({...call, quoteAt}), ValidationError, String(quoteAt));
  assert.equal(check(evaluateTrade(quoted(0), account, now), 'quote_freshness'), 'pass');
  assert.equal(check(evaluateTrade(quoted(TRADE_LIMITS.quoteMaxAgeMs), account, now), 'quote_freshness'), 'pass');
  const stale = evaluateTrade(quoted(TRADE_LIMITS.quoteMaxAgeMs + 1), account, now);
  assert.equal(check(stale, 'quote_freshness'), 'warning');
  assert.match(stale.checks.find(item => item.code === 'quote_freshness')!.message, /not current/);
  assert.equal(check(evaluateTrade(call, account, now), 'quote_freshness'), 'warning', 'missing quote time');
  assert.equal(check(evaluateTrade({...call, quoteAt: undefined}, account, now), 'quote_freshness'), 'warning', 'legacy proposal');
  assert.equal(check(evaluateTrade(quoted(-TRADE_LIMITS.quoteClockSkewMs), account, now), 'quote_freshness'), 'pass');
  assert.equal(check(evaluateTrade(quoted(-TRADE_LIMITS.quoteClockSkewMs - 1), account, now), 'quote_freshness'), 'warning');
  assert.equal(check(evaluateTrade({...call, bid: null, ask: null, quoteAt: null}, account, now), 'quote_freshness'), undefined);
  assert.equal(check(evaluateTrade(quoted(0), account, NaN), 'quote_freshness'), 'warning');
});

test('expiration switches at New York market close and invalid time never approves', () => {
  const ticket = {...call, expiration: '2026-07-17'};
  const marketClose = Date.parse('2026-07-17T20:00:00Z');
  assert.equal(check(evaluateTrade(ticket, account, marketClose - 1), 'expiration'), 'warning');
  assert.equal(check(evaluateTrade(ticket, account, marketClose), 'expiration'), 'blocked');
  assert.equal(evaluateTrade(ticket, account, NaN).canApprove, false);
});

test('missing and malformed position or balance lists cannot bypass ticket review', () => {
  for (const position of [{...shortCall,ticker:123},{...shortCall,putCall:123},{...shortCall,kind:123}]) {
    const malformed = {...account,positions:[equity,position]} as unknown as BrokerPortfolio;
    assert.equal(evaluateTrade(call,malformed,now).canApprove,false);
  }
  for (const key of ['positions','balances'] as const) {
    for (const invalid of [undefined,null,{},[null],[...account[key]!,null],[{...equity,currency:123}]]) {
      const malformed = {...account,[key]:invalid} as BrokerPortfolio;
      for (const ticket of [call,put]) {
        const result = evaluateTrade(ticket,malformed,now);
        assert.equal(check(result,'account_snapshot'),'blocked');
        assert.equal(result.canApprove,false);
      }
    }
  }
});

test('a held adjusted put reserves its real multiplier', () => {
  const held = {...account, positions: [equity, {...shortPut, strike: 100, multiplier: 150}],
    balances: [{currency: 'USD', cash: '20000', buyingPower: '20000'}]};
  assert.equal(verifiedCapacity(held, 'ABC', now).cash, 5000);
});

test('review shares scanner capacity requirements and expiry cutoffs', () => {
  for (const position of [{...equity, quantity: null}, {...shortCall, multiplier: null},
    {...shortPut, quantity: null}, {...shortCall, putCall: null}]) {
    for (const ticket of [call, put]) {
      const result = evaluateTrade(ticket, {...account, positions: [equity, position]}, now);
      assert.equal(check(result, ticket === call ? 'share_coverage' : 'buying_power'), 'blocked');
    }
  }
  const expiry = Date.parse('2026-12-24T18:00:00Z');
  for (const ticker of ['ABC', 'SPY']) {
    const ticket = {...call, ticker, expiration: '2026-12-24'};
    const close = expiry + (ticker === 'SPY' ? 900000 : 0);
    assert.equal(check(evaluateTrade(ticket, account, close - 1), 'expiration'), 'warning');
    assert.equal(check(evaluateTrade(ticket, account, close), 'expiration'), 'blocked');
    assert.equal(check(evaluateTrade({...ticket, expiration:'2026-12-25'}, account, now), 'expiration'), 'blocked');
  }
});

test('confirmation checks reject missing, malformed, forged, wrong-session, and expired tokens', () => {
  const session = 'session-hash';
  const issued = issueTradeConfirmation(session, now);
  const other = issueTradeConfirmation(session, now);
  const {confirmationToken, confirmationHash, expiresAt} = issued;
  assert.notEqual(confirmationToken, confirmationHash);
  assert.equal(validTradeConfirmation(confirmationToken, session, confirmationHash, expiresAt, now), true);
  assert.equal(validTradeConfirmation(confirmationToken, session, confirmationHash, expiresAt, expiresAt.getTime() - 1), true);
  for (const invalid of [undefined, '', confirmationHash, other.confirmationToken]) {
    assert.equal(validTradeConfirmation(invalid, session, confirmationHash, expiresAt, now), false);
  }
  assert.equal(validTradeConfirmation(confirmationToken, 'another-session', confirmationHash, expiresAt, now), false);
  assert.equal(validTradeConfirmation(confirmationToken, session, confirmationHash, expiresAt, expiresAt.getTime()), false);
  assert.equal(validTradeConfirmation(confirmationToken, session, null, null, now), false);
});
