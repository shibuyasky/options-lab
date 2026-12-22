import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import pg from 'pg';
import handler from '../api/[...route].ts';
import {hash, token} from '../src/security.ts';
import {OWNER, ownerCookies, ownerRow, readsAccount} from './ownerAccount.ts';

const origin = 'https://options.example';
const entryId = '00000000-0000-0000-0000-000000000001';
const tenantA = '00000000-0000-0000-0000-00000000000a';
const tenantB = '00000000-0000-0000-0000-00000000000b';

test('API validates JSON, enforces session tenant boundaries, and correlates sanitized responses and logs', async t => {
  const env = {
    OWNER_USERNAMES: OWNER, APP_ORIGIN: origin, APP_DATABASE_URL: 'postgresql://runtime@localhost/example',
    AUTH_DATABASE_URL: 'postgresql://auth@localhost/example',
    UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '',
    BROKER_ENCRYPTION_KEY: 'invalid-private-key', SNAPTRADE_CLIENT_ID: '', SNAPTRADE_CONSUMER_KEY: '', OPTION_CHAIN_API_KEY: '',
    OPTION_CHAIN_PROVIDER:'',MARKET_DATA_ALLOWED_TENANT_IDS:'',ALPACA_MARKET_DATA_KEY:'',ALPACA_MARKET_DATA_SECRET:'',
  };
  const previous = Object.entries(env).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const sessionA = token();
  const anotherSessionA = token();
  const sessionB = token();
  const sessions = new Map([[hash(sessionA), tenantA], [hash(anotherSessionA), tenantA], [hash(sessionB), tenantB]]);
  const logs: string[] = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    t.mock.method(console, level, (message: string) => { logs.push(message); });
  }

  let roleHealthy = true;
  t.mock.method(pg.Pool.prototype, 'query', async (sql: string | {text: string}, params: string[]) => {
    if (typeof sql === 'object') {
      if (sql.text.includes('pg_catalog.pg_roles')) return {rows: [{ok: roleHealthy}]};
      assert.equal(sql.text, 'SELECT true AS ok');
      return {rows: [{ok: true}]};
    }
    if (readsAccount(sql)) return {rows: [ownerRow]};
    assert.match(sql, /auth_api\.read_session/);
    const id = sessions.get(params[0]);
    return {rows: id ? [{id, role: 'member'}] : []};
  });

  const transactions: string[][] = [];
  const releases: boolean[] = [];
  let note = 'private-tenant-note';
  let failDatabase = false;
  let failRollback = false;
  t.mock.method(pg.Pool.prototype, 'connect', async () => {
    let owner: string | undefined;
    const sqls: string[] = [];
    transactions.push(sqls);
    return {release(discard: boolean) { releases.push(discard); }, query: async (sql: string, params: string[] = []) => {
      sqls.push(sql);
      if (sql === 'ROLLBACK' && failRollback) throw new Error('rollback failed');
      if (sql.includes('set_config')) {
        owner = sessions.get(params[0]);
        assert.ok(owner);
      }
      if (sql.includes('WHERE user_id=$1 AND id=$2')) {
        assert.deepEqual(params.slice(0, 2), [owner, entryId]);
        if (failDatabase) throw new Error('database-private-password and token');
        if (owner !== tenantA) return {rows: []};
        if (sql.includes('UPDATE journal')) note = params[2];
        return {rows: [{id: entryId, note}]};
      }
      return {rows: []};
    }};
  });

  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const call = (path: string, method = 'GET', body?: string, session = sessionA, requestOrigin = origin) =>
    fetch(`http://127.0.0.1:${address.port}/api/${path}`, {
      method, body, headers: {
        Origin: requestOrigin, 'Content-Type': 'application/json', Cookie: session && `${ownerCookies}; __Host-ol=${session}`,
        'X-Request-Id': 'client-supplied-secret',
      },
    });

  process.env.OPTION_CHAIN_PROVIDER='alpaca';
  process.env.MARKET_DATA_ALLOWED_TENANT_IDS=tenantA;
  assert.equal((await call('market/tape?symbols=ABC','GET',undefined,'')).status,401);
  assert.equal((await call('market/tape?symbols=ABC','GET',undefined,sessionB)).status,403);
  assert.equal((await call('market/option-quotes?symbols=ABC261218P00095000','GET',undefined,sessionB)).status,403);
  // SEC-08: Autopilot returns quotes from the same feed, so it needs the same entitlement.
  assert.equal((await call('analysis/autopilot','POST','{"prompt":"wheel ideas"}',sessionB)).status,403);
  const unconfigured=await call('market/tape?symbols=ABC');
  assert.equal(unconfigured.status,503);
  assert.equal((await unconfigured.json()).code,'market_feed_unconfigured');
  process.env.OPTION_CHAIN_PROVIDER='';
  const failures = [
    ['journal', 'POST', '{bad-json', 400],
    ['journal', 'POST', 'null', 400],
    ['journal', 'POST', '[]', 400],
    ['journal', 'POST', '"{}"', 400],
    ['journal', 'POST', '{"note":"text","tenantId":"forged-tenant"}', 400],
    ['journal', 'POST', '{"note":"text","__proto__":{}}', 400],
    ['strategies/create', 'POST', JSON.stringify({accountId: entryId, name: 'Draft',
      rules: {template: 'wheel', description: 'Test', userId: tenantB}}), 400],
    ['alerts', 'POST', '{"kind":"expiration","ticker":"XYZ","expiration":"2027-01-01","daysBefore":"3"}', 400],
    [`journal/${entryId}`, 'PATCH', '{}', 400],
    [`journal/${entryId}`, 'DELETE', '{"tenantId":"forged-tenant"}', 400],
    [`journal/${entryId}`, 'PUT', '{}', 405],
    ['journal', 'POST', JSON.stringify({note: 'a'.repeat(33_000)}), 413],
  ] as const;
  for (const [path, method, body, status] of failures) {
    const response = await call(path, method, body);
    assert.equal(response.status, status, `${method} ${path}`);
    const result = await response.json();
    assert.equal(result.requestId, response.headers.get('x-request-id'));
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.match(response.headers.get('strict-transport-security') ?? '', /max-age=31536000/);
  }
  const wrongOrigin = await call('journal', 'POST', '{"note":"test"}', sessionA, 'https://other.example');
  assert.equal(wrongOrigin.status, 403);
  assert.equal(transactions.length, 0);

  const clock = t.mock.method(Date, 'now', () => Date.parse('2026-10-18T17:00:00Z'));
  try {
    const anonymous = await (await call('market/overview?symbols=SPY', 'GET', undefined, '')).json();
    assert.equal(anonymous.quotes[0].symbol, 'SPY', 'visitors may read market data');
    const overview = await call('market/overview?symbols=SPY');
    assert.equal(overview.status, 200);
    const {quotes, dataSource} = await overview.json();
    assert.equal(dataSource, 'simulated');
    assert.equal(quotes[0].sparkline.length, 30);
    const chain = await call('[...route]?__path=market/chain&symbol=SPY&expiration=2026-10-23');
    assert.equal(chain.status, 200);
    const {calls, puts, spot} = await chain.json();
    assert.ok(calls.length > 0 && puts.length > 0);
    assert.equal(spot, quotes[0].price);
    const invalidChain = await call('market/chain?symbol=SPY&expiration=bad');
    assert.equal(invalidChain.status, 400);
    await invalidChain.json();
  } finally {
    clock.mock.restore();
  }

  const own = await call(`journal/${entryId}`);
  assert.deepEqual(await own.json(), {data: {id: entryId, note}});
  const otherRead = await call(`journal/${entryId}?private-query-value=yes`, 'GET', undefined, sessionB);
  assert.equal(otherRead.status, 404);
  await otherRead.json();
  const otherWrite = await call(`journal/${entryId}`, 'PATCH', '{"note":"forged-note"}', sessionB);
  assert.equal(otherWrite.status, 404);
  await otherWrite.json();
  assert.equal(note, 'private-tenant-note');
  const ownWrite = await call(`journal/${entryId}`, 'PATCH', '{"note":"own edit"}');
  assert.deepEqual(await ownWrite.json(), {data: {id: entryId, note: 'own edit'}});
  assert.ok(transactions.every(sqls => sqls[0] === 'BEGIN' && sqls[1].includes('set_config') && sqls.at(-1) === 'COMMIT'));

  failDatabase = true;
  const unavailable = await call(`journal/${entryId}`);
  assert.equal(unavailable.status, 503);
  assert.equal(transactions.at(-1)?.at(-1), 'ROLLBACK');
  assert.equal(releases.at(-1), false);
  assert.doesNotMatch(await unavailable.text(), /database-private-password/);
  failRollback = true;
  const discarded = await call(`journal/${entryId}`);
  assert.equal(discarded.status, 503);
  await discarded.text();
  assert.equal(releases.at(-1), true);

  roleHealthy = false;
  const health = await call('health', 'GET', undefined, '');
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  const {leaderboardSettlement, ...report} = await health.json();
  assert.match(leaderboardSettlement.status, /^(ok|missing_monday_freeze|week_not_settled|unavailable)$/);
  assert.deepEqual(report, {
    status: 'degraded', core: {demo: true, live: false},
    checks: {database: 'ok', rls: 'failed', encryption: 'failed', marketFeed: 'public_fallback', snaptrade: 'unconfigured'},
  });
  // SEC-06: without the cron secret the market probe is ignored and no upstream work runs.
  const probe = await (await call('health?probe=market', 'GET', undefined, '')).json();
  assert.equal(probe.marketProbe, undefined);
  assert.equal(probe.status, 'degraded');
  // ?strikes= returns an ATM-centered window and its counter; a bad value is a 400.
  assert.equal((await call('market/chain?symbol=SPY&strikes=15', 'GET', undefined, '')).status, 400);
  const windowed = await (await call('market/chain?symbol=SPY&strikes=10', 'GET', undefined, '')).json();
  assert.equal(new Set([...windowed.calls, ...windowed.puts].map((c: {strike: number}) => c.strike)).size, windowed.strikeWindow.displayedStrikes);
  assert.ok(windowed.strikeWindow.displayedStrikes <= 10 && windowed.strikeWindow.totalAvailableStrikes >= windowed.strikeWindow.displayedStrikes);
  const healthHead = await call('health', 'HEAD', undefined, '');
  assert.equal(healthHead.status, 200);
  assert.equal(healthHead.headers.get('cache-control'), 'no-store');
  assert.equal(await healthHead.text(), '');
  const healthPost = await call('health', 'POST', '{}', '');
  assert.equal(healthPost.status, 405);
  assert.equal(healthPost.headers.get('allow'), 'GET, HEAD');

  let blocked: Response | undefined;
  for (let i = 0; i < 61; i++) {
    const response = await call('risk/status');
    await response.text();
    if (response.status === 429) {
      blocked = response;
      break;
    }
    assert.equal(response.status, 200);
  }
  assert.ok(blocked && Number(blocked.headers.get('retry-after')) > 0);
  const sameTenant = await call('risk/status', 'GET', undefined, anotherSessionA);
  assert.equal(sameTenant.status, 429);
  await sameTenant.text();
  const otherTenant = await call('risk/status', 'GET', undefined, sessionB);
  assert.equal(otherTenant.status, 200);
  await otherTenant.text();

  const logged = logs.map(line => JSON.parse(line));
  // Feed attempts carry no request id, and how many run depends on the network.
  const requests = logged.filter(entry => entry.event !== 'market_attempt');
  assert.ok(requests.every(entry => entry.requestId));
  assert.equal(new Set(requests.map(entry => entry.requestId)).size, requests.length);
  assert.ok(logged.some(entry => entry.requestId === unavailable.headers.get('x-request-id') &&
    entry.route === 'journal/:id' && entry.status === 503 && entry.event === 'api_request_failed'));
  assert.ok(logged.some(entry => entry.route === 'risk/status' && entry.rateLimitStore === 'memory' &&
    entry.event === 'api_request_completed'));
  assert.doesNotMatch(logs.join('\n'), /private-tenant-note|private-query-value|forged-tenant|client-supplied-secret|database-private-password|invalid-private-key/);
  assert.ok(logs.every(line => !line.includes(sessionA) && !line.includes(entryId)));
});
