import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import handler from '../api/[...route].ts';
import {authPool} from '../src/auth.ts';
import {appPool} from '../src/db.ts';
import {hash, token} from '../src/security.ts';
import {snaptradeClient} from '../src/services/snaptrade.ts';

const origin = 'https://options.example';
const empty = {connected: false, accounts: [], positions: [], netLiquidity: 0, cash: 0, syncedAt: null};
const reads = ['broker/status', 'broker/portfolio', 'broker/accounts'];

/** The real router over HTTP, with Kevin (owner), Bruce and Clark (members) signed in. */
async function site(t: import('node:test').TestContext, database: {AUTH_DATABASE_URL: string; APP_DATABASE_URL: string}) {
  const stamp = token().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8), code = 'owner-setup-code-for-tests';
  const env = {...database, APP_ORIGIN: origin, OWNER_USERNAMES: 'kevin' + stamp, OWNER_SIGNUP_CODE: code, VERCEL: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '',
    SNAPTRADE_CLIENT_ID: 'test-client', SNAPTRADE_CONSUMER_KEY: 'test-key', BROKER_ENCRYPTION_KEY: 'ab'.repeat(32),
    // Env credentials of one person must never answer for anybody.
    SNAPTRADE_USER_ID: 'owner-env-user', SNAPTRADE_USER_SECRET: 'owner-env-secret'};
  const previous = Object.keys(env).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  const logs: string[] = [];
  for (const level of ['info', 'warn', 'error'] as const) t.mock.method(console, level, (entry: string) => logs.push(entry));
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    for (const [key, value] of previous) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const base = 'http://127.0.0.1:' + (server.address() as {port: number}).port + '/api/';
  async function call(path: string, cookie = '', body?: object) {
    const response = await fetch(base + path, {method: body ? 'POST' : 'GET', headers: {Cookie: cookie, Origin: origin, 'Content-Type': 'application/json'},
      ...(body ? {body: JSON.stringify(body)} : {})});
    const text = await response.text();
    assert.doesNotMatch(text, /secret-of|owner-env|secret_enc|ciphertext/, path + ' must not return credentials');
    return {status: response.status, data: JSON.parse(text), cookie: response.headers.getSetCookie().find(value => value.startsWith('ol-user='))?.split(';')[0] ?? ''};
  }
  const join = async (name: string, ownerCode?: string) => {
    const made = await call('auth/register', '', {displayName: name, username: name + stamp, password: 'long-password-1', ownerCode});
    assert.equal(made.status, 201);
    return {cookie: made.cookie, id: made.data.user.id as string};
  };
  return {call, logs, kevin: await join('kevin', code), bruce: await join('bruce'), clark: await join('clark')};
}

test('a member without a brokerage gets an empty summary, and visitors get 401', async t => {
  const {call, kevin, bruce} = await site(t, {AUTH_DATABASE_URL: '', APP_DATABASE_URL: ''});
  for (const path of reads) {
    const {status, data} = await call(path, bruce.cookie);
    assert.deepEqual([status, data], [200, empty], path);
    assert.equal((await call(path)).status, 401);
  }
  for (const path of ['broker/connect', 'broker/sync', 'broker/disconnect']) assert.equal((await call(path, '', {})).status, 401);
  assert.equal((await call('admin/users', bruce.cookie)).status, 403);
  const {status, data} = await call('admin/users', kevin.cookie);
  assert.equal(status, 200);
  assert.ok([kevin.id, bruce.id].every(id => data.users.some((user: {id: string}) => user.id === id)));
});

const auditUrl = (name: string, role: string) => {
  const url = URL.parse(process.env[name] ?? '');
  if (url) assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && url.username === role, 'disposable local database only');
  return url?.href ?? '';
};
const AUTH_DATABASE_URL = auditUrl('AUDIT_AUTH_DATABASE_URL', 'options_lab_auth'), APP_DATABASE_URL = auditUrl('AUDIT_APP_DATABASE_URL', 'options_lab_runtime');
test('on PostgreSQL each account links, syncs and disconnects only its own brokerage', {skip: !AUTH_DATABASE_URL || !APP_DATABASE_URL}, async t => {
  const {call, logs, kevin, bruce, clark} = await site(t, {AUTH_DATABASE_URL, APP_DATABASE_URL});
  const pools = [authPool(), appPool()];
  t.after(() => Promise.all(pools.map(pool => pool.end())));

  const sdk = snaptradeClient(), api = (part: object) => Object.getPrototypeOf(part), deleted: string[] = [];
  t.mock.method(api(sdk.authentication), 'registerSnapTradeUser', async ({userId}: {userId: string}) => ({data: {userSecret: 'secret-of-' + userId}}));
  t.mock.method(api(sdk.authentication), 'deleteSnapTradeUser', async ({userId}: {userId: string}) => { deleted.push(userId); return {data: {}}; });
  t.mock.method(api(sdk.authentication), 'loginSnapTradeUser', async (input: {userId: string; userSecret: string; connectionType: string}) => {
    assert.deepEqual([input.userSecret, input.connectionType], ['secret-of-' + input.userId, 'read']);
    return {data: {redirectURI: 'https://connect.snaptrade.com/' + input.userId}};
  });
  t.mock.method(api(sdk.connections), 'listBrokerageAuthorizations', async () => ({data: []}));
  const holdings = api(sdk.accountInformation), freshness = {as_of: new Date().toISOString()};
  t.mock.method(holdings, 'listAllUserAccounts', async ({userId}: {userId: string}) => ({data: {results: [{kind: 'investment', id: 'account-' + userId}]}}));
  t.mock.method(holdings, 'getAccountBalancesV2', async ({userId}: {userId: string}) => { const amount = String(userId.length + parseInt(userId.slice(3, 9), 16));
    return {data: {cash: [{currency: 'USD', amount}], net_value: {currency: 'USD', amount}, data_freshness: freshness}}; });
  t.mock.method(holdings, 'getAllAccountPositions', async ({userId}: {userId: string}) => ({data: {data_freshness: freshness,
    results: [{instrument: {kind: 'stock', symbol: 'ABC', currency: 'USD'}, units: String(parseInt(userId.slice(3, 9), 16) + 1), price: '1', currency: 'USD'}]}}));
  t.mock.method(holdings, 'getAccountTransactions', async () => ({data: {data: [], pagination: {offset: 0, limit: 1000, total: 0}}}));

  // The owner's brokerage lives in their Auth0 workspace, behind a second sign-in.
  const {rows: [workspace]} = await authPool().query('SELECT * FROM auth_api.resolve_identity($1,$2)', ['audit-' + token(), 'owner']);
  const live = token();
  await authPool().query('SELECT auth_api.create_session($1,$2,$3,$4)', [hash(live), workspace.id, 'test', new Date()]);
  const owner = kevin.cookie + '; __Host-ol=' + live;
  const link = async (cookie: string) => {
    const connect = await call('broker/connect', cookie, {});
    assert.equal(connect.status, 200, JSON.stringify(connect.data));
    assert.deepEqual((await call('broker/status', cookie)).data, {...empty, status: 'pending'});
    assert.equal((await call('broker/sync', cookie, {})).status, 200);
    const {data} = await call('broker/portfolio', cookie);
    assert.equal(data.connected, true);
    assert.equal(data.accounts.length, 1);
    return {portal: connect.data.redirectUri as string, data};
  };
  const ownerLink = await link(owner);
  assert.equal((await call('broker/status', kevin.cookie)).status, 401, 'the owner password alone does not open the owner holdings');
  for (const cookie of [bruce.cookie, bruce.cookie + '; __Host-ol=' + live]) {
    for (const path of reads) assert.deepEqual((await call(path, cookie)).data, empty, 'the owner holdings never reach a member');
    assert.deepEqual((await call('portfolio', cookie)).data, {connected: false, syncAvailable: false, accounts: []});
  }
  assert.equal((await call('broker/sync', bruce.cookie, {})).status, 503, 'nothing to sync before connecting');

  const bruceLink = await link(bruce.cookie), clarkLink = await link(clark.cookie);
  assert.equal(new Set([ownerLink, bruceLink, clarkLink].map(linked => linked.portal)).size, 3, 'one SnapTrade user per account');
  assert.equal(new Set([ownerLink, bruceLink, clarkLink].map(linked => linked.data.accounts[0].id)).size, 3);
  assert.deepEqual((await call('broker/portfolio', owner)).data, ownerLink.data, 'the owner record is untouched');

  // Each account writes its own Journal and Wheel Ledger.
  const note = await call('journal', bruce.cookie, {ticker: 'ABC', tradedOn: '2026-12-18', note: 'Only Bruce'});
  assert.equal(note.status, 201);
  for (const cookie of [clark.cookie, owner]) {
    assert.equal((await call('journal/' + note.data.data.id, cookie)).status, 404);
    assert.equal((await call('journal', cookie)).data.data.entries.some((entry: {note: string}) => entry.note === 'Only Bruce'), false);
  }
  assert.equal((await call('wheel', bruce.cookie)).status, 200);

  // The row policies hold even for SQL that forgets its WHERE clause, and the secret is encrypted at rest.
  const client = await appPool().connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.session_hash',$1,true)", [hash(bruce.cookie.split('=')[1])]);
    const {rows} = await client.query('SELECT * FROM user_broker_connections');
    assert.deepEqual(rows.map(row => [row.user_id, row.provider, row.status]), [[bruce.id, 'snaptrade', 'connected']]);
    assert.ok(rows[0].connected_at && rows[0].last_synced_at);
    assert.doesNotMatch(JSON.stringify(rows), /secret-of/);
    assert.deepEqual((await client.query('SELECT DISTINCT tenant_id FROM broker_portfolios')).rows, [{tenant_id: bruce.id}]);
    assert.deepEqual((await client.query('SELECT * FROM broker_users')).rows, []);
    await assert.rejects(client.query("INSERT INTO user_broker_connections(user_id,status) VALUES($1,'disconnected')", [clark.id]), /row-level security/);
    await client.query('ROLLBACK');
  } finally { client.release(); }

  assert.deepEqual((await call('broker/disconnect', bruce.cookie, {})).data, empty);
  assert.deepEqual((await call('broker/status', bruce.cookie)).data, empty);
  assert.deepEqual(deleted, [bruceLink.portal.split('/').pop()], 'only Bruce is removed at SnapTrade');
  for (const [cookie, linked] of [[clark.cookie, clarkLink], [owner, ownerLink]] as const) assert.deepEqual((await call('broker/portfolio', cookie)).data, linked.data);
  await link(bruce.cookie);

  await call('auth/logout', bruce.cookie, {});
  assert.equal((await call('broker/status', bruce.cookie)).status, 401, 'signing out closes the workspace');
  assert.doesNotMatch(logs.join('\n'), /secret-of|owner-env/);
});
