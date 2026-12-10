import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {test} from 'node:test';
import vm from 'node:vm';
import pg from 'pg';
import handler from '../api/[...route].ts';
import {hash,token} from '../src/security.ts';

test('session and logout routes handle absent cookies, authenticated users, and unavailable dependencies', async t => {
  const env = [
    'APP_ORIGIN', 'APP_DATABASE_URL', 'AUTH_DATABASE_URL', 'BROKER_ENCRYPTION_KEY',
    'SNAPTRADE_CLIENT_ID', 'SNAPTRADE_CONSUMER_KEY', 'OIDC_ISSUER', 'OIDC_AUDIENCE',
    'OIDC_CLIENT_ID', 'OIDC_JWKS_URL', 'OIDC_TOKEN_TYP', 'RATE_LIMIT_HMAC_KEY',
    'AUTH_GLOBAL_LIMIT_PER_MINUTE', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'VERCEL',
  ];
  const previous = env.map(key => [key, process.env[key]] as const);
  for (const key of env) delete process.env[key];
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  for (const level of ['info', 'warn', 'error'] as const) t.mock.method(console, level, () => {});

  const session = token();
  const user = {id: '00000000-0000-0000-0000-000000000001', role: 'member'};
  let stored = true;
  let databaseAvailable = true;
  const query = t.mock.method(pg.Pool.prototype, 'query', async (sql: string, [sessionHash]: string[]) => {
    if (!databaseAvailable) throw new Error('connection failed using private database credentials');
    if (sql.includes('revoke_session')) {
      assert.equal(sessionHash, hash(session));
      stored = false;
      return {rows: []};
    }
    assert.match(sql, /auth_api\.read_session/);
    return {rows: stored && sessionHash === hash(session) ? [user] : []};
  });
  const fetchLocal = globalThis.fetch;
  const redis = t.mock.method(globalThis, 'fetch', async () => new Response(null, {status: 503}));
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const call = (path = 'auth/session', options?: RequestInit) =>
    fetchLocal(`http://127.0.0.1:${address.port}/api/${path}`, options);
  function getSession(value: string) {
    return call('auth/session', {headers: {Cookie: `theme=light; __Host-ol=${value}`}});
  }
  async function expectError(response: Response, status: number, code: string) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    const body = await response.json();
    assert.equal(body.code, code);
    assert.equal(body.requestId, response.headers.get('x-request-id'));
    assert.doesNotMatch(body.error, /private database credentials/);
  }

  await expectError(await call(), 401, 'authentication_required');
  await expectError(await getSession(''), 401, 'authentication_required');
  await expectError(await getSession('%invalid'), 401, 'authentication_required');
  assert.deepEqual(await (await call('auth/config')).json(), {configured: false});
  await expectError(await getSession(session), 503, 'session_unavailable');
  assert.equal(query.mock.callCount(), 0);
  assert.equal(redis.mock.callCount(), 0);

  process.env.APP_DATABASE_URL = 'postgresql://runtime@localhost/example';
  const health = await call('health');
  assert.equal(health.status, 503);
  assert.deepEqual((await health.json()).checks, {
    database: 'failed', rls: 'failed', encryption: 'failed', snaptrade: 'failed',
  });
  assert.equal(query.mock.callCount(), 0);
  delete process.env.APP_DATABASE_URL;

  const origin = 'https://options.example';
  const post = (path: string, cookie?: string, requestOrigin = origin) => call(path, {
    method: 'POST', body: '{}', headers: {
      Origin: requestOrigin, 'Content-Type': 'application/json',
      ...(cookie ? {Cookie: `__Host-ol=${cookie}`} : {}),
    },
  });
  await expectError(await post('auth/session'), 503, 'origin_unconfigured');
  process.env.APP_ORIGIN = origin;
  const noSession = await post('auth/logout');
  assert.equal(noSession.status, 200);
  assert.match(noSession.headers.get('set-cookie') ?? '', /^__Host-ol=; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=0$/);
  assert.deepEqual(await noSession.json(), {authenticated: false});
  await expectError(await post('auth/session'), 503, 'auth_unconfigured');
  assert.equal(query.mock.callCount(), 0);

  process.env.AUTH_DATABASE_URL = 'postgresql://auth@localhost/example';
  const authenticated = await getSession(session);
  assert.equal(authenticated.status, 200);
  assert.deepEqual(await authenticated.json(), {user});
  await expectError(await getSession(token()), 401, 'authentication_required');
  assert.equal(redis.mock.callCount(), 0);

  Object.assign(process.env, {
    OIDC_CLIENT_ID: 'public-client', OIDC_ISSUER: 'https://issuer.example/', OIDC_AUDIENCE: 'test-api',
    OIDC_JWKS_URL: 'https://issuer.example/jwks', OIDC_TOKEN_TYP: 'at+jwt', VERCEL: '1',
    RATE_LIMIT_HMAC_KEY: 'ab'.repeat(32), UPSTASH_REDIS_REST_URL: 'https://redis.example',
    UPSTASH_REDIS_REST_TOKEN: 'private-redis-token',
  });
  const config = await call('auth/config');
  assert.equal(config.status, 200);
  assert.deepEqual(await config.json(), {configured: true, clientId: 'public-client', issuer: 'https://issuer.example/',
    audience: 'test-api', appOrigin: origin});
  assert.equal(redis.mock.callCount(), 0);
  const signIn = await call('auth/session', {method: 'POST', body: '{}', headers: {
    'Content-Type': 'application/json', Origin: origin, 'X-Vercel-Forwarded-For': '192.0.2.1',
  }});
  await expectError(signIn, 503, 'sign_in_unavailable');
  assert.equal(signIn.headers.get('set-cookie'), null);
  assert.equal(redis.mock.callCount(), 1);
  assert.deepEqual(await (await getSession(session)).json(), {user});

  databaseAvailable = false;
  await expectError(await getSession(session), 503, 'session_unavailable');
  const failedLogout = await post('auth/logout', session);
  await expectError(failedLogout, 503, 'session_unavailable');
  assert.equal(failedLogout.headers.get('set-cookie'), null);
  databaseAvailable = true;
  const crossOrigin = await post('auth/logout', session, 'https://another.example');
  assert.equal(crossOrigin.status, 403);
  assert.equal(stored, true);
  await crossOrigin.text();
  const signedOut = await post('auth/logout', session);
  assert.equal(signedOut.status, 200);
  assert.deepEqual(await signedOut.json(), {authenticated: false});
  await expectError(await getSession(session), 401, 'authentication_required');
});

test('the browser presents signed-out, degraded, and authenticated session states', async () => {
  const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const elements = new Map<string, {hidden: boolean; textContent?: string; state?: string}>();
  const getElementById = (id: string) => {
    if (!elements.has(id)) elements.set(id, {hidden: false});
    return elements.get(id)!;
  };
  const responses: Response[] = [];
  const requests: string[] = [];
  const tool = {reset() {}, async load() {}};
  const origin = 'https://options.example';
  const context = vm.createContext({
    document: {getElementById}, location: {origin, href: origin + '/'}, URL, AbortController,
    fetch: async (path: string) => {
      requests.push(path);
      assert.ok(responses.length, `Unexpected request for ${path}`);
      return responses.shift();
    },
    feedback: (element: {textContent: string; state: string}, text: string, state: string) => {
      element.textContent = text;
      element.state = state;
    },
    resetBrokerage() {}, async loadBrokerage() {}, scanner: tool, strategyBuilder: tool,
    portfolioInsights: tool, wheelTracker: tool, tradeTicket: tool, workspaceTabs: tool,
  });
  vm.runInContext(source.slice(source.indexOf('const authOrigin'), source.indexOf('login.addEventListener')), context);
  const render = () => vm.runInContext("renderSession('')", context);

  responses.push(Response.json({}, {status: 401}), Response.json({configured: false}));
  await render();
  assert.deepEqual(requests.splice(0), ['/api/auth/session', '/api/auth/config']);
  assert.equal(getElementById('status').textContent, 'Browser sign-in is unavailable on this deployment.');
  assert.equal(getElementById('login').hidden, true);
  assert.equal(getElementById('workspace').hidden, true);

  responses.push(Response.json({error: 'Session database unavailable.'}, {status: 503}));
  await render();
  assert.deepEqual(requests.splice(0), ['/api/auth/session']);
  assert.equal(getElementById('status').textContent, 'Session database unavailable.');
  assert.equal(getElementById('retry').hidden, false);
  assert.equal(getElementById('workspace').hidden, true);

  responses.push(Response.json({}, {status: 401}), Response.json({configured: true,
    appOrigin: origin, issuer: 'https://shibuyasky.us.auth0.com/', audience: 'workspace', clientId: 'public-client'}));
  await render();
  assert.equal(getElementById('status').textContent, 'Sign in to open your workspace.');
  assert.equal(getElementById('login').hidden, false);

  responses.push(Response.json({user: {role: 'member'}}));
  await render();
  assert.equal(getElementById('role').textContent, 'member');
  assert.equal(getElementById('session-gate').hidden, true);
  assert.equal(getElementById('workspace').hidden, false);
});
