import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import handler from '../../api/[...route].ts';
import {authPool} from '../../src/auth.ts';
import {register} from '../../src/services/userAuthStore.ts';
import {appPool} from '../../src/db.ts';
import {DAY_MS, marketDate} from '../../src/market-date.ts';
import {hash, token} from '../../src/security.ts';
import {snaptradeClient} from '../../src/services/snaptrade.ts';

test('synced SnapTrade data reaches the authenticated backend under PostgreSQL RLS', async t => {
  for (const [key, role] of [['APP', 'options_lab_runtime'], ['AUTH', 'options_lab_auth']]) {
    const url = URL.parse(process.env[`AUDIT_${key}_DATABASE_URL`] ?? '');
    // A disposable Neon branch is allowed only by its exact endpoint ID (scripts/gemini-test.ps1).
    const branch = process.env.NEON_TEST_ENDPOINT?.trim();
    const disposable = !!branch && /^ep-[a-z0-9-]+$/.test(branch) && !!url &&
      [branch, branch + '-pooler'].includes(url.hostname.split('.')[0]) && url.hostname.endsWith('.neon.tech');
    assert.ok(url && (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || disposable) && url.username === role,
      `Provide AUDIT_${key}_DATABASE_URL for the expected role on a disposable local migrated database or test branch.`);
    process.env[`${key}_DATABASE_URL`] = url.href;
  }
  const origin = 'https://options.example';
  Object.assign(process.env, {APP_ORIGIN: origin, SNAPTRADE_CLIENT_ID: 'test-client',
    SNAPTRADE_CONSUMER_KEY: 'test-key', BROKER_ENCRYPTION_KEY: 'ab'.repeat(32), ENABLE_LIVE_TRADING: 'false',
    OPTION_CHAIN_API_KEY: '', OPENAI_API_KEY: '', PORTFOLIO_LLM_BASE_URL: '',
    UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: ''});
  const logs: string[] = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    t.mock.method(console, level, (entry: string) => logs.push(entry));
  }
  const now = Date.now();
  const today = Date.parse(marketDate(now));
  const date = (days: number) => new Date(today + days * DAY_MS).toISOString().slice(0, 10);
  const freshness = {as_of: new Date(now - 1000).toISOString()};
  const sdk = snaptradeClient();
  const accountId = randomUUID();
  const stock = {kind: 'stock', symbol: 'ABC', currency: 'USD'};
  const put = {kind: 'option', symbol: 'ABC PUT', option_type: 'PUT', strike_price: '80',
    expiration_date: date(-8), underlying: stock, multiplier: '100'};
  const receipts = [
    {type: 'SELL_TO_OPEN', date: date(-21), instrument: put, price: '2', units: '-1', fee: '1'},
    {type: 'OPTIONASSIGNMENT', date: date(-8), instrument: put, price: null, units: '1', fee: '0'},
  ].map((entry, index) => ({...entry, transaction_id: `tx-${index}`, priced_in: {kind: 'cash', code: 'USD'}}));
  t.mock.method(Object.getPrototypeOf(sdk.authentication), 'registerSnapTradeUser',
    async () => ({data: {userSecret: 'fake-secret'}}));
  let portalReady = false;
  t.mock.method(Object.getPrototypeOf(sdk.authentication), 'loginSnapTradeUser', async (input: {connectionType: string}) => {
    assert.equal(input.connectionType, 'read');
    if (!portalReady) throw Error('temporary portal error');
    return {data: {redirectURI: 'https://connect.snaptrade.com/session'}};
  });
  t.mock.method(Object.getPrototypeOf(sdk.referenceData), 'listAllBrokerages', async () => ({data: [{}]}));
  t.mock.method(Object.getPrototypeOf(sdk.connections), 'listBrokerageAuthorizations',
    async () => ({data: [{id: 'auth-1', brokerage: {name: 'Test brokerage'}, disabled: false}]}));
  const accounts = Object.getPrototypeOf(sdk.accountInformation);
  t.mock.method(accounts, 'listAllUserAccounts', async () => ({data: {results: [{kind: 'investment', id: accountId}]}}));
  t.mock.method(accounts, 'getAccountBalancesV2', async () => ({data: {
    cash: [{currency: 'USD', amount: '10000'}], buying_power: [{currency: 'USD', amount: '10000'}],
    net_value: {currency: 'USD', amount: '50000'}, data_freshness: freshness,
  }}));
  t.mock.method(accounts, 'getAllAccountPositions', async () => ({data: {
    results: [{instrument: stock, units: '100', price: '100', cost_basis: '80', currency: 'USD'}],
    data_freshness: freshness,
  }}));
  t.mock.method(accounts, 'getAccountTransactions', async ({offset}: {offset: number}) => ({
    data: {data: receipts.slice(offset, offset + 1), pagination: {offset, limit: 1, total: receipts.length}},
  }));
  t.mock.method(Object.getPrototypeOf(sdk.trading), 'getUserAccountQuotes',
    async () => ({data: [{symbol: {symbol: 'ABC'}, last_trade_price: 100}]}));

  const auth = authPool();
  t.after(async () => { await Promise.all([auth.end(), appPool().end()]); });
  const issuer = `audit-${randomUUID()}`;
  async function session(subject: string) {
    const {rows: [user]} = await auth.query<{id: string}>('SELECT * FROM auth_api.resolve_identity($1,$2)', [issuer, subject]);
    const cookie = token();
    await auth.query('SELECT auth_api.create_session($1,$2,$3,$4)', [hash(cookie), user.id, 'test', new Date()]);
    return cookie;
  }
  const [a, b] = await Promise.all([session('a'), session('b')]);
  const username = 'audit-' + randomUUID().slice(0, 8);
  Object.assign(process.env, {OWNER_USERNAMES: username, OWNER_SIGNUP_CODE: 'audit-owner-setup-code', VERCEL: ''});
  const {secret} = await register({displayName: 'Audit owner', username, password: 'audit-password-1', ownerCode: 'audit-owner-setup-code'});
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const {port} = address;
  async function request(path: string, status: number, input?: object, cookie = a) {
    const response = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method: input === undefined ? 'GET' : 'POST',
      body: input === undefined ? undefined : JSON.stringify(input),
      headers: {Origin: origin, 'Content-Type': 'application/json', Cookie: cookie && `ol-user=${secret}; __Host-ol=${cookie}`},
    });
    const body = await response.json();
    assert.equal(response.status, status, `${path} ${JSON.stringify(body)}`);
    return body;
  }

  const readiness = await request('health', 200, undefined, '');
  assert.deepEqual(readiness.checks, {database: 'ok', rls: 'ok', encryption: 'ok', marketFeed: 'public_fallback', snaptrade: 'ok'});
  assert.equal((await request('auth/session', 200, undefined, '')).mode, 'demo');
  const signedIn = await request('auth/session', 200);
  assert.equal(signedIn.user.role, 'member');
  assert.equal(signedIn.mode, 'live');
  assert.equal(signedIn.capabilities.snaptrade, true);
  const ending = await session('sign-out');
  await auth.query('SELECT auth_api.revoke_session($1)', [hash(ending)]);
  assert.equal((await request('auth/session', 200, undefined, ending)).authenticated, false);
  await request('brokers/connect', 503, {});
  portalReady = true;
  await request('brokers/connect', 200, {});
  const synced = await request('brokers/sync', 200, {});
  assert.equal(synced.accounts[0].positions[0].marketValue, '10000');
  assert.deepEqual((await request('portfolio', 200, undefined, b)).accounts, []);
  await request('brokers/sync', 200, {});
  // Reads and rewrites broker_authorizations."authorization" under the runtime role and RLS.
  const brokers = await request('brokers', 200);
  assert.equal(brokers.connected, true);
  assert.deepEqual(brokers.authorizations.map((row: {id: string}) => row.id), ['auth-1']);
  assert.deepEqual((await request('brokers', 200, undefined, b)).authorizations, []);
  const scan = await request('market/options/ABC?kind=CALL&template=wheel', 200);
  assert.equal(scan.source, 'theoretical');
  assert.ok(scan.candidates.length > 0);
  assert.ok(scan.candidates.every((candidate: {accountId: string}) => candidate.accountId === accountId));
  const analysis = await request('analysis/portfolio', 201, {});
  assert.equal(analysis.metrics.coverage.longShares, 100);
  assert.equal(analysis.report.source, 'rules');
  await request('analysis/portfolio', 409, {}, b);
  const ledger = await request('wheel', 200, {});
  assert.equal(ledger.data.cycles[0].status, 'shares_held');
  assert.equal(ledger.data.cycles[0].adjustedCostBasis, 78.01);
  assert.equal(ledger.data.cycles[0].positionsMatch, true);
  assert.equal((await request('wheel', 200, {})).data.cycles.length, 1);
  assert.deepEqual((await request('wheel', 200, undefined, b)).data.cycles, []);

  const payoff = await request('strategies/payoff', 200, {strategy: 'cash-secured-put', legs: [{strike: 95, premium: 2}],
    contracts: 1, dte: 30});
  assert.deepEqual(payoff.data.breakEvens, [93]);
  const {data: proposal} = await request('trades/proposals', 201, {
    accountId, ticker: 'ABC', strategy: 'covered-call', expiration: date(30), strike: 105,
    contracts: 1, limitPrice: 1, bid: 0.95, ask: 1.05, quoteAt: new Date().toISOString(), earningsDate: date(45),
  });
  assert.ok(proposal.ticket.quoteAt, 'the quote time is stored with the proposal');
  const trade = `trades/proposals/${proposal.id}`;
  await request(trade, 404, undefined, b);
  const approval = await request(`${trade}/review`, 200, {});
  assert.equal(approval.data.risk_checks.checks.find((check: {code: string}) => check.code === 'quote_freshness')?.status, 'pass');
  const approve = {confirmationToken: approval.data.confirmationToken};
  await request(`${trade}/approve`, 409, approve, await session('a'));
  await request(`${trade}/approve`, 200, approve);
  await request(`${trade}/approve`, 409, approve);
  await request(`${trade}/submit`, 403, {mode: 'live'});
  const review = await request(`${trade}/review`, 200, {});
  const submitted = await request(`${trade}/submit`, 200, {confirmationToken: review.data.confirmationToken});
  assert.equal(submitted.data.submission_mode, 'paper');
  assert.deepEqual((await request('orders/list', 200)).data, []);

  await request('alerts', 201, {kind: 'itm', ticker: 'ABC', expiration: date(1), optionType: 'CALL', strike: 90});
  const concurrent = await Promise.all([request('alerts/check', 200, {}), request('alerts/check', 200, {})]);
  assert.deepEqual(concurrent.map(result => result.data.triggered).sort(), [0, 1]);
  assert.deepEqual((await request('alerts', 200, undefined, b)).data, {rules: [], history: []});
  const {data: note} = await request('journal', 201, {ticker: 'ABC', tradedOn: date(0), note: 'Assignment checked'});
  await request(`journal/${note.id}`, 404, undefined, b);
  assert.equal((await request(`journal/${note.id}`, 200)).data.tradedOn, date(0));
  const {data: backtest} = await request('backtest', 200, {strategy: 'wheel',
    bars: [-2, -1, 0].map(day => ({date: date(day), open: 100, high: 101, low: 99, close: 100, volume: 1}))});
  assert.ok(Number.isFinite(backtest.metrics.endingEquity));
  assert.ok(!logs.some(line => line.includes('fake-secret')));
});
