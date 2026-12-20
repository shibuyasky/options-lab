import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {IncomingMessage, ServerResponse} from 'node:http';
import pg from 'pg';
import handler from '../api/[...route].ts';
import {marketDataEngine} from '../src/services/marketDataEngine.ts';
import {diagnosePortfolio} from '../src/services/portfolioAnalysis.ts';
import {computePortfolioAnalytics} from '../src/services/portfolioAnalytics.ts';
import {hash} from '../src/security.ts';
import {OWNER, ownerCookies, ownerRow, readsAccount} from './ownerAccount.ts';

const origin = 'https://app.example';
const session = 'a'.repeat(43);
const accounts = [{account_id: 'private-account', account: {name: 'Private account'}, positions: [
  {kind: 'stock', ticker: 'AAA', quantity: 100, marketValue: 10_000, currency: 'USD'},
  {kind: 'option', ticker: 'AAA', quantity: -2, marketValue: -200, currency: 'USD',
    putCall: 'CALL', strike: 95, expiration: '2099-01-16'},
]}];

async function call({method = 'POST', body = {}, url = '/api/analysis/portfolio', signedIn = true,
  requestOrigin = origin}: {method?: string; body?: unknown; url?: string; signedIn?: boolean; requestOrigin?: string} = {}) {
  const req = {method, body, url, headers: {origin: requestOrigin, 'content-type': 'application/json',
    cookie: signedIn ? `${ownerCookies}; __Host-ol=${session}` : ''}};
  const headers = new Map();
  let result: Record<string, unknown> = {};
  const res = {statusCode: 200, setHeader: (key: string, value: string) => headers.set(key, value),
    end: (payload: string) => {result = JSON.parse(payload);}};
  await handler(req as unknown as IncomingMessage, res as unknown as ServerResponse);
  return {status: res.statusCode, headers, result};
}

test('portfolio analysis validates, scopes database access to the session, and saves rule-based snapshots', async t => {
  for (const level of ['info', 'warn', 'error'] as const) t.mock.method(console, level, () => {});
  const env = {OWNER_USERNAMES: OWNER, APP_ORIGIN: origin, APP_DATABASE_URL: 'postgresql://runtime@localhost/example',
    AUTH_DATABASE_URL: 'postgresql://auth@localhost/example', UPSTASH_REDIS_REST_URL: 'https://redis.example',
    UPSTASH_REDIS_REST_TOKEN: 'test-only', OPENAI_API_KEY: '', PORTFOLIO_LLM_BASE_URL: '', PORTFOLIO_LLM_API_KEY: ''};
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, env.UPSTASH_REDIS_REST_URL);
    return Response.json({result: 0});
  });
  t.mock.method(pg.Pool.prototype, 'query', async (sql: string, params: unknown[]) => {
    if (readsAccount(sql)) return {rows: [ownerRow]};
    assert.match(sql, /auth_api\.read_session/);
    assert.deepEqual(params, [hash(session)]);
    return {rows: [{id: 'server-identity', role: 'member'}]};
  });
  const statements: string[] = [];
  let hasAccounts = true;
  t.mock.method(pg.Pool.prototype, 'connect', async () => {
    let sessionHash: unknown;
    return {release() {}, query: async (sql: string, params: unknown[] = []) => {
      statements.push(sql);
      if (sql.includes('set_config')) sessionHash = params[0];
      if (sql.includes('FROM public.broker_portfolios')) {
        assert.equal(sessionHash, hash(session));
        assert.match(sql, /tenant_id = \(SELECT auth_api\.current_tenant\(\)\)/);
        assert.deepEqual(params, []);
        return {rows: hasAccounts ? accounts : []};
      }
      if (sql.includes('FROM broker_portfolios')) {
        assert.equal(sessionHash, hash(session));
        assert.match(sql, /WHERE tenant_id=\$1/);
        assert.deepEqual(params, ['server-identity']);
        return {rows: hasAccounts ? accounts : []};
      }
      if (sql.includes('INSERT INTO public.ai_portfolio_analyses')) {
        assert.equal(sessionHash, hash(session));
        assert.match(sql, /VALUES \(\(SELECT auth_api\.current_tenant\(\)\)/);
        assert.equal(params.length, 2);
        assert.equal((params[1] as {source: string}).source, 'rules');
        return {rows: [{id: 'snapshot-a', created_at: '2026-01-08T21:00:00.000Z'}]};
      }
      return {rows: []};
    }};
  });

  assert.equal((await call({signedIn: false})).status, 401);
  assert.equal((await call({requestOrigin: 'https://other.example'})).status, 403);
  assert.equal((await call({body: 'not json'})).status, 400);
  assert.equal((await call({body: null})).status, 400);
  assert.equal((await call({body: []})).status, 400);
  assert.equal((await call({body: {tenantId: 'another-tenant'}})).status, 400);
  assert.equal((await call({url: '/api/analysis/portfolio?accountId=another-account'})).status, 400);
  const get = await call({method: 'GET'});
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('Allow'), 'POST');
  assert.equal(statements.length, 0);

  const created = await call();
  assert.equal(created.status, 201);
  assert.equal(created.result.snapshotId, 'snapshot-a');
  assert.equal(statements.filter(sql => sql === 'COMMIT').length, 2);
  assert.match(JSON.stringify(created.result.report), /delivery exposure beyond shares held/);
  assert.equal(created.headers.get('Cache-Control'), 'no-store');

  const payoffUrl = '/api/analytics/payoff';
  const body = {underlyingPrice: 100, legs: [{side: 'short', kind: 'put', strike: 95, premium: 2, dte: 30}]};
  assert.equal((await call({url: payoffUrl, body, signedIn: false})).status, 401);
  assert.equal((await call({url: payoffUrl, body: {...body, underlyingPrice: '100'}})).status, 400);
  assert.equal((await call({url: payoffUrl, body: {...body, scenario: {ivShiftPts: -50}}})).status, 400);
  const payoff = await call({url: payoffUrl, body});
  assert.equal(payoff.status, 200);
  assert.deepEqual((payoff.result.data as {breakEvens: number[]}).breakEvens, [93]);

  const telemetryUrl = '/api/portfolio/telemetry';
  const loadMarket = t.mock.method(marketDataEngine, 'portfolioMarketData', async (tickers: string[]) => {
    assert.deepEqual(tickers, ['SPY', 'AAA']);
    return {quotes: new Map([['SPY', 500], ['AAA', 100]]), closes: new Map(), sectors: new Map(),
      volatilities: new Map()};
  });
  assert.equal((await call({url: telemetryUrl, method: 'GET', signedIn: false})).status, 401);
  assert.equal((await call({url: telemetryUrl, method: 'POST'})).status, 405);
  const telemetry = await call({url: telemetryUrl, method: 'GET'});
  assert.equal(telemetry.status, 200);
  assert.equal(telemetry.headers.get('Cache-Control'), 'no-store');
  assert.equal((telemetry.result.data as {accountCount: number}).accountCount, 1);
  assert.equal(loadMarket.mock.callCount(), 1);

  statements.length = 0;
  hasAccounts = false;
  assert.equal((await call()).status, 409);
  assert.ok(!statements.some(sql => sql.includes('INSERT')));
});

test('provider output is validated and account identifiers stay out of the model prompt', async () => {
  const metrics = computePortfolioAnalytics(accounts, Date.parse('2026-01-08T21:00:00Z'));
  const env = {PORTFOLIO_LLM_BASE_URL: 'https://provider.example/v1/', PORTFOLIO_LLM_API_KEY: 'test-only', PORTFOLIO_LLM_MODEL: 'custom'};
  const complete = (ticker: string) => Response.json({choices: [{finish_reason: 'stop', message: {content: JSON.stringify({
    summary: 'Review short calls first.', recommendations: [{ticker, currency: 'USD', strategy: 'Compare closing the excess call.'}],
  })}}]});
  let requests = 0;
  const request: typeof fetch = async (url, options) => {
    requests++;
    assert.equal(String(url), 'https://provider.example/v1/chat/completions');
    const body = String(options?.body);
    assert.match(body, /"model":"custom"/);
    assert.doesNotMatch(body, /private-account|Private account/);
    return complete('AAA');
  };
  const llm = await diagnosePortfolio(metrics, env, request);
  assert.equal(llm.source, 'llm');
  assert.equal(llm.recommendations[0].strategy, 'Compare closing the excess call.');
  const fallback = await diagnosePortfolio(metrics, {}, request);
  assert.equal(requests, 1);
  assert.equal(fallback.source, 'rules');
  assert.deepEqual(await diagnosePortfolio(metrics, env, async () => complete('UNHELD')), fallback);
  assert.deepEqual(await diagnosePortfolio(metrics, {...env, PORTFOLIO_LLM_API_KEY: '', OPENAI_API_KEY: 'do-not-forward'}, request), fallback);
  assert.equal(requests, 1);
});
