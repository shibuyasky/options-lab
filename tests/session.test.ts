import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {test} from 'node:test';
import vm from 'node:vm';
import pg from 'pg';
import handler from '../api/[...route].ts';
import {hash,token} from '../src/security.ts';
import {OWNER, ownerCookies, ownerRow, readsAccount} from './ownerAccount.ts';

test('session and logout routes handle absent cookies, authenticated users, and unavailable dependencies', async t => {
  const env = [
    'APP_ORIGIN', 'APP_DATABASE_URL', 'AUTH_DATABASE_URL', 'BROKER_ENCRYPTION_KEY',
    'SNAPTRADE_CLIENT_ID', 'SNAPTRADE_CONSUMER_KEY', 'OIDC_ISSUER', 'OIDC_AUDIENCE',
    'OIDC_CLIENT_ID', 'OIDC_JWKS_URL', 'OIDC_TOKEN_TYP', 'RATE_LIMIT_HMAC_KEY',
    'AUTH_GLOBAL_LIMIT_PER_MINUTE', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'VERCEL',
    'DATABASE_URL', 'OPTION_CHAIN_API_KEY', 'OWNER_USERNAMES',
  ];
  const previous = env.map(key => [key, process.env[key]] as const);
  for (const key of env) delete process.env[key];
  process.env.OWNER_USERNAMES = OWNER;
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
  let workspaceAvailable = true;
  const query = t.mock.method(pg.Pool.prototype, 'query', async (sql: string | {text: string}, [sessionHash]: string[] = []) => {
    if (typeof sql === 'object') {
      if (!workspaceAvailable) throw new Error('private workspace database credentials');
      assert.match(sql.text, /broker_portfolios/);
      return {rows: []};
    }
    if (!databaseAvailable) throw new Error('connection failed using private database credentials');
    if (sql.includes('revoke_session')) {
      assert.equal(sessionHash, hash(session));
      stored = false;
      return {rows: []};
    }
    if (readsAccount(sql)) return {rows: [ownerRow]};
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
    return call('auth/session', {headers: {Cookie: `theme=light; ${ownerCookies}; __Host-ol=${value}`}});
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

  async function expectSession(response: Response, state: string, signedIn = false, signIn = false, snaptrade = false) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    const live = state === 'ready';
    assert.deepEqual(await response.json(), {authenticated: signedIn, mode: live ? 'live' : 'demo',
      user: signedIn ? user : null, workspace: {name: live ? 'Brokerage workspace' : 'Paper workspace', state},
      capabilities: {paper: true, signIn, snaptrade, optionQuotes:false, localQuotes:false}});
  }
  await expectSession(await call(), 'signed-out');
  await expectSession(await call('[...route]?__path=auth%2Fsession&mode=demo'), 'paper');
  await expectSession(await getSession(''), 'signed-out');
  await expectSession(await getSession('%invalid'), 'signed-out');
  await expectError(await call('portfolio?mode=demo&__path=auth/session'), 401, 'authentication_required');
  assert.deepEqual(await (await call('auth/config')).json(), {configured: false});
  await expectSession(await getSession(session), 'signed-out');
  assert.equal(query.mock.callCount(), 0);
  assert.equal(redis.mock.callCount(), 0);

  process.env.APP_DATABASE_URL = 'postgresql://runtime@localhost/example';
  const health = await call('health');
  assert.equal(health.status, 200);
  assert.deepEqual((await health.json()).checks, {
    database: 'unconfigured', rls: 'unconfigured', encryption: 'unconfigured', marketFeed: 'public_fallback', snaptrade: 'unconfigured',
  });
  assert.equal(query.mock.callCount(), 0);
  delete process.env.APP_DATABASE_URL;

  const origin = 'https://options.example';
  const post = (path: string, cookie?: string, requestOrigin = origin) => call(path, {
    method: 'POST', body: '{}', headers: {
      Origin: requestOrigin, 'Content-Type': 'application/json',
      Cookie: cookie === '' ? '' : `${ownerCookies}; __Host-ol=${cookie ?? ''}`,
    },
  });
  await expectError(await post('auth/session'), 503, 'origin_unconfigured');
  process.env.APP_ORIGIN = origin;
  const noSession = await post('auth/logout', '');
  assert.equal(noSession.status, 200);
  assert.match(noSession.headers.get('set-cookie') ?? '', /^__Host-ol=; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=0$/);
  assert.deepEqual(await noSession.json(), {authenticated: false});
  await expectError(await post('auth/session'), 401, 'authentication_required');
  // Preview: the Auth0 exchange no longer waits on an owner account (it reaches the config check instead).
  process.env.VERCEL_ENV = 'preview';
  await expectError(await post('auth/session', ''), 503, 'auth_unconfigured');
  delete process.env.VERCEL_ENV;
  assert.equal(query.mock.callCount(), 0);

  process.env.AUTH_DATABASE_URL = 'postgresql://auth@localhost/example';
  await expectError(await post('auth/session'), 503, 'auth_unconfigured');
  // The same Auth0 session without the owner account opens nothing.
  await expectSession(await call('auth/session', {headers: {Cookie: `__Host-ol=${session}`}}), 'signed-out');
  await expectError(await call('portfolio', {headers: {Cookie: `__Host-ol=${session}`}}), 401, 'authentication_required');
  await expectSession(await getSession(session), 'unavailable', true);
  process.env.APP_DATABASE_URL = 'postgresql://runtime@localhost/example';
  await expectSession(await getSession(session), 'ready', true);
  await expectSession(await getSession(token()), 'signed-out');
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
  for (const [key, value, message] of [
    ['OIDC_ISSUER', 'https://issuer.example/authorize', /OIDC_ISSUER/],
    ['OIDC_ISSUER', 'https://user:secret@issuer.example/', /OIDC_ISSUER/],
    ['OIDC_AUDIENCE', 'https://issuer.example/', /OIDC_AUDIENCE/],
    ['OIDC_AUDIENCE', 'public-client', /OIDC_AUDIENCE/],
    ['OIDC_AUDIENCE', '', /OIDC_AUDIENCE/],
  ] as const) {
    const previous = process.env[key];
    process.env[key] = value;
    const invalid = await (await call('auth/config')).json();
    assert.equal(invalid.configured, false);
    assert.match(invalid.error, message);
    process.env[key] = previous;
  }
  const signIn = await call('auth/session', {method: 'POST', body: '{}', headers: {
    Cookie: ownerCookies, 'Content-Type': 'application/json', Origin: origin, 'X-Vercel-Forwarded-For': '192.0.2.1',
  }});
  await expectError(signIn, 503, 'sign_in_unavailable');
  assert.equal(signIn.headers.get('set-cookie'), null);
  assert.equal(redis.mock.callCount(), 1);
  await expectSession(await getSession(session), 'ready', true, true);
  Object.assign(process.env, {BROKER_ENCRYPTION_KEY: 'ab'.repeat(32), SNAPTRADE_CLIENT_ID: 'client', SNAPTRADE_CONSUMER_KEY: 'key'});
  await expectSession(await getSession(session), 'ready', true, true, true);
  workspaceAvailable = false;
  await expectSession(await getSession(session), 'unavailable', true, true);
  await expectSession(await call('auth/session?mode=demo', {headers: {Cookie: `${ownerCookies}; __Host-ol=${session}`}}), 'paper', true, true);
  workspaceAvailable = true;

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
  await expectSession(await getSession(session), 'signed-out', false, true);
});

test('browser authorization preserves exact audience and callback and rejects configuration mistakes', async () => {
  const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const origin = 'https://options.example';
  const config = {configured: true, appOrigin: origin, issuer: 'https://shibuyasky.us.auth0.com/',
    audience: 'https://api.example/', clientId: 'public-client'};
  let assigned = '';
  let saved = '';
  const status = {textContent: ''};
  const context = vm.createContext({
    document: {getElementById: () => status},
    location: {origin, assign(value: string) {assigned = value;}},
    URL, URLSearchParams, AbortController, TextEncoder, Uint8Array, crypto: globalThis.crypto, btoa,
    sessionStorage: {setItem(_key: string, value: string) {saved = value;}},
    fetch: async () => Response.json(config),
    feedback(element: typeof status, message: string) {element.textContent = message;},
  });
  vm.runInContext(source.slice(source.indexOf('const authOrigin'), source.indexOf('function resetWorkspace')), context);
  await vm.runInContext('startLogin()', context);
  const authorize = new URL(assigned);
  assert.equal(authorize.origin + authorize.pathname, 'https://shibuyasky.us.auth0.com/authorize');
  for (const [key, value] of Object.entries({client_id: config.clientId, redirect_uri: origin + '/',
    audience: config.audience, response_type: 'code', scope: 'openid', prompt: 'login select_account', code_challenge_method: 'S256'})) {
    assert.equal(authorize.searchParams.get(key), value);
    assert.equal(authorize.searchParams.getAll(key).length, 1);
  }
  assert.equal(JSON.parse(saved).redirectUri, origin + '/');
  assert.equal(JSON.parse(saved).audience, config.audience);
  for (const [key, value, message] of [
    ['issuer', 'https://other.example/', /OIDC_ISSUER/],
    ['audience', 'https://shibuyasky.us.auth0.com/', /OIDC_AUDIENCE/],
    ['audience', 'public-client', /OIDC_AUDIENCE/],
    ['appOrigin', 'https://other.example', /APP_ORIGIN.*Allowed Callback URLs/],
  ] as const) {
    const previous = config[key];
    config[key] = value;
    assigned = '';
    await vm.runInContext('startLogin()', context);
    assert.equal(assigned, '');
    assert.match(status.textContent, message);
    config[key] = previous;
  }
  config.appOrigin = 'https://optionslab-preview.vercel.app';
  Object.assign(context.location,{origin:'https://options-giry57xyz-kevinmontoya459-5762.vercel.app',
    search:'?wheel=robinhood&symbol=NVDA&state=discard&code=discard&next=https://other.example'});
  saved = '';
  await vm.runInContext('startLogin()', context);
  assert.equal(assigned, config.appOrigin+'/?wheel=robinhood&symbol=NVDA');
  assert.equal(saved,'');
  await assert.rejects(vm.runInContext('readConfig()', context),/APP_ORIGIN/);
  for (const spoof of ['https://unrelated.vercel.app',context.location.origin+'.evil.example']) {
    assigned='';
    context.location.origin=spoof;
    await vm.runInContext('startLogin()',context);
    assert.equal(assigned,'');
    assert.equal(saved,'');
  }
});

test('startup and callback returns never replay stored login intent', async () => {
  const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const initialize = source.slice(source.indexOf('async function initialize()'), source.indexOf('async function brokerApi('));
  for (const search of ['', '?broker=connected', '?error=access_denied', '?code=code&state=state', '?state=invalid']) {
    for (const callbackFails of [false, true]) {
      const stores = [new Map([['options-lab.connect-live', 'true'], ['options-lab.pkce', 'transaction'], ['unrelated', 'keep']]),
        new Map([['options-lab.connect-live', 'true'], ['options-lab.pkce', 'transaction'], ['unrelated', 'keep']])];
      for (const values of stores) {
        values.set('options-lab.pending-login', 'true');
        values.set('options-lab.redirect', '/authorize');
        values.set('optionslab.pendingRedirect', '/authorize');
        values.set('options-lab.workspace', 'keep');
        values.set('unrelated.pending-login', 'keep');
      }
      const storage = (values: Map<string, string>) => ({
        get length() { return values.size; },
        key: (index: number) => [...values.keys()][index] ?? null,
        removeItem: (key: string) => values.delete(key),
      });
      let callbacks = 0;
      let message = '';
      const unexpectedRedirect = () => { throw new Error('Startup must not initiate login or connection'); };
      const context = vm.createContext({
        URLSearchParams, location: {search, assign: unexpectedRedirect},
        localStorage: storage(stores[0]), sessionStorage: storage(stores[1]),
        transactionKey: 'options-lab.pkce', redirectUri: 'https://options.example/',
        history: {replaceState() {}}, paperWorkspace: {hidden: true}, AuthRequestError: Error, initialHash: '',
        async completeLogin(params: URLSearchParams) {
          callbacks++;
          assert.equal(stores[1].has('options-lab.pkce'), params.has('code') || params.has('state'));
          if (callbackFails) throw new Error('Callback failed');
          stores[1].delete('options-lab.pkce');
        },
        async renderSession(value: string) {message = value;},
        startLogin: unexpectedRedirect,
        liveMode: {resume: () => true, open: unexpectedRedirect},
        document: {getElementById: () => ({open: true, click: unexpectedRedirect})},
      });
      vm.runInContext(initialize, context);
      await vm.runInContext('initialize()', context);
      // A second initialization models a hard refresh after callback URL cleanup.
      vm.runInContext("location.search = ''", context);
      await vm.runInContext('initialize()', context);
      assert.equal(callbacks, /[?&](code|state|error)=/.test(search) ? 1 : 0);
      assert.equal(message, '');
      for (const values of stores) assert.deepEqual([...values], [
        ['unrelated', 'keep'], ['options-lab.workspace', 'keep'], ['unrelated.pending-login', 'keep'],
      ]);
    }
  }
});

test('the browser presents signed-out, degraded, and authenticated session states', async () => {
  const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const elements = new Map<string, {hidden: boolean; textContent?: string; state?: string}>();
  const getElementById = (id: string) => {
    if (!elements.has(id)) elements.set(id, Object.assign({hidden: false, dataset:{}}, {focus() {}}));
    return elements.get(id)!;
  };
  const responses: Response[] = [];
  const requests: string[] = [];
  const tool = {reset() {}, async load() {}};
  const origin = 'https://options.example';
  let paperOpens = 0;
  const stacks: string[] = [];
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
    stackBoard: {hidden: true}, showStack(name: string) {stacks.push(name); return true;},
    robinhoodSelected: () => false, paperDesk: tool, paper: {open() {paperOpens++;}, preview() {}}, terminal: {setMode() {}, selectedSymbol() {return '';}},
    resetBrokerage() {}, async loadBrokerage() {}, scanner: tool, csp: tool, strategyBuilder: tool,
    localQuotes: {forget() {}}, async checkLocalQuotes() {}, localQuotesShown: () => false,
    portfolioInsights: tool, wheelTracker: tool, tradeTicket: tool, workspaceTabs: tool,
    overview: tool, insightsAutopilot: tool,
    liveMode: {cancel() {}}, ccAlerts: {update() {}},
  });
  vm.runInContext(source.slice(source.indexOf('const authOrigin'), source.indexOf('login.addEventListener')), context);
  const render = () => vm.runInContext("renderSession('')", context);

  const demo = {mode: 'demo', authenticated: false, user: null, workspace: {state: 'signed-out'},
    capabilities: {paper: true, signIn: false, snaptrade: false}};
  responses.push(Response.json(demo));
  await render();
  assert.deepEqual(requests.splice(0), ['/api/auth/session']);
  assert.equal(getElementById('status').textContent, 'Paper workspace ready.');
  assert.equal(getElementById('login').hidden, true);
  assert.equal(getElementById('workspace').hidden, true);

  responses.push(Response.json({error: 'Session database unavailable.'}, {status: 503}));
  await render();
  assert.deepEqual(requests.splice(0), ['/api/auth/session']);
  assert.match(getElementById('status').textContent!, /launch the paper workspace now/i);
  assert.equal(getElementById('retry').hidden, false);
  assert.equal(getElementById('workspace').hidden, true);

  vm.runInContext('openPaper()', context);
  vm.runInContext('openPaper()', context);
  assert.equal(paperOpens, 1);
  assert.equal(getElementById('paper-workspace').hidden, false);
  assert.equal(stacks.at(-1), 'paper', 'launching paper opens the Paper Workspace tab');
  assert.equal(getElementById('session-gate').hidden, true);
  assert.deepEqual(requests, []);

  responses.push(Response.json({mode: 'live', authenticated: true, user: {role: 'member'}}));
  await render();
  assert.equal(getElementById('retry').hidden, false);
  assert.equal(getElementById('session-gate').hidden, false);

  responses.push(Response.json({...demo, capabilities: {...demo.capabilities, signIn: true}}), Response.json({configured: true,
    appOrigin: origin, issuer: 'https://shibuyasky.us.auth0.com/', audience: 'workspace', clientId: 'public-client'}));
  await render();
  assert.match(getElementById('status').textContent!, /sign in to connect a brokerage/);
  assert.equal(getElementById('login').hidden, false);

  const live = {mode: 'live', authenticated: true, user: {role: 'member'}, capabilities: {snaptrade: true}};
  responses.push(Response.json(live));
  await render();
  assert.equal(getElementById('role').textContent, 'member');
  assert.equal(getElementById('session-gate').hidden, true);
  assert.equal(getElementById('workspace').hidden, false);
  assert.equal(getElementById('connect-broker').hidden, false);
  responses.push(Response.json(live));
  const pending = render();
  vm.runInContext('openPaper()', context);
  await pending;
  assert.equal(getElementById('paper-workspace').hidden, false);
  assert.equal(getElementById('workspace').hidden, true);
});
