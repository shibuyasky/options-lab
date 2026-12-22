import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authPool} from '../src/auth.ts';
import {hash, token} from '../src/security.ts';
import {AccountError, readAccount, readState, register, signOut, writeState} from '../src/services/userAuthStore.ts';
import {userInsights} from '../src/services/userPerformanceStats.ts';

const audit = URL.parse(process.env.AUDIT_AUTH_DATABASE_URL ?? '');
test('PostgreSQL keeps each saved Paper account to its own live session', {skip: !audit}, async t => {
  assert.ok(['127.0.0.1', 'localhost'].includes(audit!.hostname) && audit!.username === 'options_lab_auth', 'disposable local database only');
  const id = Date.now().toString(36), ownerCode = token();
  const env = {AUTH_DATABASE_URL: audit!.href, OWNER_USERNAMES: 'own' + id, OWNER_SIGNUP_CODE: ownerCode};
  const previous = Object.keys(env).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(async () => {
    await authPool().end();
    for (const [key, value] of previous) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const join = async (username: string, extra = {}) => {
    const {secret} = await register({displayName: username, username, password: token(), ...extra});
    return {secret, id: (await readAccount(secret))!.id};
  };
  const a = await join('a' + id), b = await join('b' + id), owner = await join('own' + id, {ownerCode});
  assert.equal(await writeState(a.id, {paper: {n: 1}, watchlist: ['PRIVATE']}, 0, a.secret), 1);
  assert.equal(await writeState(a.id, {paper: {n: 2}, watchlist: ['PRIVATE']}, 1, a.secret), 2);
  assert.deepEqual(await readState(a.id, a.secret), {paper: {n: 2}, watchlist: ['PRIVATE'], revision: 2});
  await assert.rejects(writeState(a.id, {}, 1, a.secret), (e: AccountError) => e.code === 'state_conflict');
  assert.doesNotMatch(JSON.stringify(await userInsights(owner.secret, a.id)), /PRIVATE/);
  await assert.rejects(userInsights(b.secret, a.id), (e: AccountError) => e.status === 403);

  const {rows: [{on}]} = await authPool().query("SELECT relrowsecurity AND relforcerowsecurity AS on FROM pg_class WHERE oid='public.app_user_state'::regclass");
  if (!on) return t.diagnostic('migration 016 is not applied: isolation rests on the query alone');
  const as = async (secret: string, sql: string, args: unknown[] = []) => {
    const c = await authPool().connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.session_hash',$1,true)", [secret && hash(secret)]);
      return (await c.query(sql, args)).rows;
    } finally { await c.query('ROLLBACK'); c.release(); }
  };
  const all = 'SELECT user_id FROM public.app_user_state';
  assert.deepEqual(await as('', all), []);
  assert.deepEqual(await as(a.secret, all), [{user_id: a.id}]);
  assert.deepEqual(await as(b.secret, all), []);
  assert.deepEqual(await as(owner.secret, all), [], 'the owner role gets no direct table access');
  assert.deepEqual(await as(b.secret, 'SELECT * FROM auth_api.owner_paper_state($1)', [a.id]), []);
  assert.deepEqual(await as(owner.secret, 'SELECT data FROM auth_api.owner_paper_state($1)', [a.id]), [{data: {paper: {n: 2}}}]);
  assert.deepEqual(await readState(a.id, b.secret), {revision: 0});
  await assert.rejects(writeState(a.id, {}, 2, b.secret), /row-level security/);
  await signOut(a.secret);
  assert.deepEqual(await readState(a.id, a.secret), {revision: 0});
  assert.deepEqual(await as(a.secret, all), []);
});
