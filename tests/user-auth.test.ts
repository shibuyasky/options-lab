import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import handler from '../api/[...route].ts';
import {authPool} from '../src/auth.ts';
import {token} from '../src/security.ts';
import {hashPassword, verifyPassword} from '../src/services/userAuthStore.ts';

test('passwords use salted scrypt', () => {
  const password = 'correct horse 9', first = hashPassword(password), second = hashPassword(password);
  assert.notEqual(first, second);
  assert.ok(!first.includes(password));
  assert.ok(verifyPassword(password, first) && verifyPassword(password, second));
  assert.ok(!verifyPassword('correct horse 8', first));
});

// Memory store by default. AUDIT_USER_AUTH_DATABASE_URL runs the same flow on an empty migrated PostgreSQL (npm run test:db).
test('accounts: sign-up, owner gate, member isolation and disabling', async t => {
  const audit = URL.parse(process.env.AUDIT_USER_AUTH_DATABASE_URL ?? '');
  if (audit) assert.ok(['127.0.0.1', 'localhost'].includes(audit.hostname) && audit.username === 'options_lab_auth', 'disposable local database only');
  const origin = 'https://options.example', code = 'owner-setup-code-for-tests';
  const env = {APP_ORIGIN: origin, OWNER_USERNAMES: ' Kevin.QA ', OWNER_EMAILS: 'boss@example.com', OWNER_SIGNUP_CODE: code, VERCEL: '',
    AUTH_DATABASE_URL: audit?.href ?? '', APP_DATABASE_URL: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: ''};
  const previous = Object.keys(env).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  const logs: string[] = [];
  for (const level of ['info', 'warn', 'error'] as const) t.mock.method(console, level, (entry: string) => logs.push(entry));
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    if (audit) await authPool().end();
    for (const [key, value] of previous) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const base = 'http://127.0.0.1:' + (server.address() as {port: number}).port + '/api/';
  async function call(path: string, {method = 'GET', cookie = '', body = undefined as object | undefined, from = origin} = {}) {
    const response = await fetch(base + path, {method, headers: {Cookie: cookie, Origin: from, 'Content-Type': 'application/json'},
      ...(method === 'GET' ? {} : {body: JSON.stringify(body ?? {})})});
    const text = await response.text();
    assert.doesNotMatch(text, /scrypt\$|password_hash|token_hash/);
    const set = response.headers.getSetCookie().find(value => value.startsWith('ol-user=')) ?? '';
    return {status: response.status, data: JSON.parse(text), set, cookie: set.split(';')[0]};
  }
  const post = (path: string, body: object, cookie = '') => call(path, {method: 'POST', body, cookie});
  const bruceForm = {displayName: 'Bruce', username: ' Bruce ', password: 'wayne-manor-1', email: 'Bruce@Example.com'};

  const bruce = await post('auth/register', {...bruceForm, role: 'owner'});
  assert.equal(bruce.status, 201);
  assert.equal(bruce.data.user.role, 'member', 'a client cannot choose its role');
  assert.equal(bruce.data.user.username, 'bruce');
  assert.match(bruce.set, /^ol-user=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600$/);
  assert.equal((await post('auth/register', {...bruceForm, email: undefined})).status, 409);
  assert.equal((await post('auth/register', {...bruceForm, username: 'bruce2'})).data.field, 'email');
  for (const [patch, field] of [[{displayName: 'B'}, 'displayName'], [{username: 'a b'}, 'username'], [{password: 'short'}, 'password'], [{email: 'nope'}, 'email']] as const) {
    const bad = await post('auth/register', {...bruceForm, username: 'other', email: null, ...patch});
    assert.deepEqual([bad.status, bad.data.field], [400, field]);
  }
  assert.equal((await call('auth/register', {method: 'POST', body: bruceForm, from: 'https://evil.example'})).status, 403);

  const kevin = {displayName: 'Kevin', username: 'kevin.qa', password: 'long-owner-password'};
  for (const attempt of [kevin, {...kevin, ownerCode: 'wrong'}, {...kevin, username: 'sneaky', email: 'BOSS@example.com'}]) {
    const refused = await post('auth/register', attempt);
    assert.deepEqual([refused.status, refused.data.code], [403, 'owner_code_required'], 'a listed name needs the setup code');
  }
  const owner = await post('auth/register', {...kevin, ownerCode: code});
  assert.equal(owner.data.user.role, 'owner');

  assert.deepEqual((await call('auth/me')).data, {authenticated: false, user: null});
  assert.equal((await call('auth/me', {cookie: bruce.cookie})).data.user.displayName, 'Bruce');
  const id = bruce.data.user.id;
  for (const [path, method] of [['admin/users', 'GET'], [`admin/users/${id}/status`, 'PATCH'], [`admin/users/${id}/revoke-sessions`, 'POST']]) {
    assert.equal((await call(path, {method})).status, 401);
    assert.equal((await call(path, {method, cookie: bruce.cookie})).status, 403);
  }
  const list = await call('admin/users?search=BRU&sortBy=username&sortDir=asc', {cookie: owner.cookie});
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.stats, {totalUsers: 2, activeUsers: 2, membersCount: 1, ownersCount: 1, newLast7Days: 2, activeLast24Hours: 2});
  assert.deepEqual(list.data.users.map((u: {username: string; loginCount: number; activeSessions: number}) => [u.username, u.loginCount, u.activeSessions]), [['bruce', 1, 1]]);

  // An Auth0 cookie left in the browser opens nothing for a visitor. A member reaches only their own (absent) workspace database, the owner the session database.
  const live = '__Host-ol=' + token();
  for (const path of ['portfolio', 'portfolio/telemetry', 'brokers', 'brokers/accounts', 'wheel', 'journal', 'alerts', 'alerts/status', 'trades/proposals', 'orders/list',
    'opportunities/list', 'strategies', 'market/quotes', 'market/options/SPY', 'market/option-quotes', 'quotes/robinhood/status', 'risk/status']) {
    const visitor = await call(path, {cookie: live}), member = await call(path, {cookie: live + '; ' + bruce.cookie});
    assert.deepEqual([visitor.status, visitor.data.code], [401, 'authentication_required'], path + ' stays closed to visitors');
    const local: Record<string, number> = {'alerts/status': 200, 'risk/status': 200, 'quotes/robinhood/status': 409};
    assert.equal(member.status, local[path] ?? 503, path + ' uses the member workspace');
    if (!audit) assert.equal((await call(path, {cookie: live + '; ' + owner.cookie})).status, 503);
  }
  assert.equal((await post('alerts/test', {}, bruce.cookie)).status, 403, 'alert destinations are the owner\'s');
  for (const cookie of ['', bruce.cookie]) assert.equal((await call('market/screener?rank=wrong', {cookie})).status, 400, 'market data needs no account');

  // Saved Paper trades and watchlists belong to one account.
  const put = (cookie: string, body: object) => call('account/state', {method: 'PUT', cookie, body});
  assert.equal((await call('account/state', {cookie: live})).status, 401);
  assert.equal((await put('', {revision: 0})).status, 401);
  assert.deepEqual((await call('account/state', {cookie: bruce.cookie})).data, {revision: 0});
  const trades = {watchlist: ['SPY', 'AMD'], paper: {cash: 123}};
  assert.deepEqual((await put(bruce.cookie, {...trades, revision: 0, userId: owner.data.user.id})).status, 400, 'a client cannot name the account');
  assert.deepEqual((await put(bruce.cookie, {...trades, revision: 0})).data, {revision: 1});
  assert.deepEqual((await put(bruce.cookie, {...trades, revision: 0})).status, 409, 'an old tab cannot overwrite newer trades');
  assert.deepEqual((await put(bruce.cookie, {...trades, revision: 1})).data, {revision: 2});
  assert.deepEqual((await call('account/state', {cookie: bruce.cookie})).data, {...trades, revision: 2});
  assert.deepEqual((await call('account/state', {cookie: owner.cookie})).data, {revision: 0}, 'another account sees its own');
  const session = (await call('auth/session', {cookie: live + '; ' + bruce.cookie})).data;
  assert.deepEqual([session.authenticated, session.user.id, session.mode, session.capabilities.signIn], [true, id, 'demo', false]);
  assert.equal((await call('auth/session', {method: 'POST', cookie: bruce.cookie})).status, 403);

  assert.equal((await post('auth/login', {identifier: 'bruce', password: 'wrong-password'})).status, 401);
  assert.equal((await post('auth/login', {identifier: 'nobody', password: 'wrong-password'})).data.error, 'Wrong username or password.');
  const again = await post('auth/login', {identifier: 'BRUCE@example.com', password: bruceForm.password});
  assert.equal(again.status, 200);
  assert.equal((await post('auth/logout', {}, again.cookie)).status, 200);
  assert.equal((await call('auth/me', {cookie: again.cookie})).data.authenticated, false);

  const set = (target: string, status: string) => call(`admin/users/${target}/status`, {method: 'PATCH', cookie: owner.cookie, body: {status}});
  assert.equal((await set(owner.data.user.id, 'disabled')).status, 400, 'the owner cannot lock themselves out');
  assert.equal((await set('00000000-0000-4000-8000-000000000000', 'disabled')).status, 404);
  assert.equal((await set(id, 'disabled')).status, 200);
  assert.equal((await call('auth/me', {cookie: bruce.cookie})).data.authenticated, false, 'disabling ends open sessions');
  assert.equal((await post('auth/login', {identifier: 'bruce', password: bruceForm.password})).status, 403);
  assert.equal((await set(id, 'active')).status, 200);
  const back = await post('auth/login', {identifier: 'bruce', password: bruceForm.password});
  assert.equal(back.status, 200);
  await call(`admin/users/${id}/revoke-sessions`, {method: 'POST', cookie: owner.cookie});
  assert.equal((await call('auth/me', {cookie: back.cookie})).data.authenticated, false);

  process.env.OWNER_USERNAMES = '';
  assert.equal((await call('admin/users', {cookie: owner.cookie})).status, 403, 'leaving the owner list demotes at once');
  assert.doesNotMatch(logs.join('\n'), /wayne-manor|owner-setup-code|ol-user=/);
});

test('a Vercel deployment without the session database refuses sign-up', async t => {
  const previous = {VERCEL: process.env.VERCEL, AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL};
  Object.assign(process.env, {VERCEL: '1', AUTH_DATABASE_URL: ''});
  t.after(() => { for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  const {register} = await import('../src/services/userAuthStore.ts');
  await assert.rejects(register({displayName: 'Bruce', username: 'bruce', password: 'wayne-manor-1'}), /Session database is unavailable/);
});
