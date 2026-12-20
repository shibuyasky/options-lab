import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer as httpServer} from 'node:http';
import {createServer as tcpServer} from 'node:net';
import {test} from 'node:test';
import handler from '../api/[...route].ts';
import {bootstrap} from '../src/bootstrap.ts';
import type {Identity} from '../src/types.ts';

test('public bootstrap skips all database work for anonymous and explicit anonymous paper sessions', async () => {
  let calls = 0;
  const unexpected = async () => { calls++; throw Error('unexpected database access'); };
  for (const paper of [false, true]) {
    const result = await bootstrap('', paper, {readIdentity: unexpected, checkWorkspace: unexpected});
    assert.equal(result.authenticated, false);
    assert.equal(result.user, null);
    assert.equal(result.mode, 'demo');
    assert.equal(result.workspace.state, paper ? 'paper' : 'signed-out');
    assert.equal(result.capabilities.paper, true);
    assert.equal(result.capabilities.snaptrade, false);
  }
  assert.equal(calls, 0);
});

test('a verified identity survives a workspace outage and only public user fields reach the browser', async () => {
  const identity: Identity = {id: 'tenant', role: 'member', assurance: 'private-claim'};
  let probes = 0;
  const dependencies = {readIdentity: async () => identity, checkWorkspace: async () => {
    probes++;
    throw Error('a private connection string');
  }};
  const degraded = await bootstrap('cookie', false, dependencies);
  assert.equal(degraded.authenticated, true);
  assert.deepEqual(degraded.user, {id: 'tenant', role: 'member'});
  assert.equal(degraded.mode, 'demo');
  assert.equal(degraded.workspace.state, 'unavailable');
  assert.doesNotMatch(JSON.stringify(degraded), /private/);
  const paper = await bootstrap('cookie', true, dependencies);
  assert.equal(paper.workspace.state, 'paper');
  assert.equal(paper.authenticated, true);
  assert.equal(probes, 1);
  const restored = await bootstrap('cookie', false, {...dependencies, checkWorkspace: async () => {}});
  assert.equal(restored.mode, 'live');
});

test('a PostgreSQL connection failure still serves HTTP 200 demo bootstrap and health diagnostics', async t => {
  // Accept and immediately disconnect so the real pg client observes an outage without an external database.
  const database = tcpServer(socket => socket.destroy()).listen(0, '127.0.0.1');
  await once(database, 'listening');
  const dbAddress = database.address();
  assert.ok(dbAddress && typeof dbAddress !== 'string');
  const connection = `postgresql://test:private-test-value@127.0.0.1:${dbAddress.port}/workspace`;
  const settings = {APP_DATABASE_URL: connection, AUTH_DATABASE_URL: connection,
    SNAPTRADE_CLIENT_ID: '', SNAPTRADE_CONSUMER_KEY: '', BROKER_ENCRYPTION_KEY: '', OPTION_CHAIN_API_KEY: ''};
  const previous = Object.keys(settings).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, settings);
  const server = httpServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await Promise.all([server, database].map(s => new Promise<void>(resolve => s.close(() => resolve()))));
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/`;
  const signedIn = await fetch(base + 'auth/session', {headers: {Cookie: 'ol-user=' + 'a'.repeat(43)}});
  assert.equal(signedIn.status, 503, 'an unreadable account is never treated as the owner');
  assert.doesNotMatch(await signedIn.text(), /private-test-value|postgresql:/);
  const session = await fetch(base + 'auth/session', {headers: {Cookie: '__Host-ol=' + 'a'.repeat(43)}});
  assert.equal(session.status, 200);
  const body = await session.json();
  assert.equal(body.mode, 'demo');
  assert.equal(body.authenticated, false);
  assert.equal(body.user, null);
  assert.equal(body.workspace.state, 'signed-out');
  const health = await fetch(base + 'health');
  assert.equal(health.status, 200);
  const details = await health.json();
  assert.deepEqual(details.core, {demo: true, live: false});
  assert.equal(details.checks.database, 'failed');
  assert.equal(details.checks.rls, 'failed');
  assert.doesNotMatch(JSON.stringify([body, details]), /private-test-value|postgresql:/);
});
