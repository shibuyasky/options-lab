// Runs the application tests with none skipped, on fresh databases it creates on a local PostgreSQL and drops afterwards.
//   TEST_SERVER_URL=postgresql://postgres:password@127.0.0.1:5432/postgres npm run test:db
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import pg from 'pg';

const server = URL.parse(process.env.TEST_SERVER_URL ?? '');
assert.ok(server && ['127.0.0.1', 'localhost'].includes(server.hostname), 'Set TEST_SERVER_URL to a superuser on a local, disposable PostgreSQL.');
const password = 'test-only', run = 'ol_test_' + process.pid + '_';
const admin = new pg.Client({connectionString: server.href});
const url = (name, role) => {
  const target = new URL(server);
  target.pathname = '/' + run + name;
  if (role) Object.assign(target, {username: role, password});
  return target.href;
};
// user-auth counts every account, and the leaderboard suites replace whole weeks, so each has a database to itself.
const databases = ['accounts', 'members', 'ranked', 'weekly', 'race'];
await admin.connect();
try {
  for (const [role, rights] of [['options_lab_auth', ''], ['options_lab_runtime', ''], ['options_lab_job', ''], ['options_lab_owner', 'SUPERUSER']]) {
    const {rowCount} = await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role]);
    await admin.query(`${rowCount ? 'ALTER' : 'CREATE'} ROLE ${role} LOGIN ${rights} PASSWORD '${password}'`);
  }
  for (const name of databases) {
    await admin.query('CREATE DATABASE ' + run + name + ' OWNER options_lab_owner');
    const migrated = spawnSync(process.execPath, ['scripts/migrate.mjs', ...(name === 'members' ? ['--state-rls'] : [])],
      {stdio: ['ignore', 'ignore', 'inherit'], env: {...process.env, DATABASE_URL: url(name, 'options_lab_owner')}});
    assert.equal(migrated.status, 0, 'migrating ' + name);
  }
  const result = spawnSync(process.execPath, ['scripts/test.mjs'], {stdio: 'inherit', env: {...process.env,
    AUDIT_USER_AUTH_DATABASE_URL: url('accounts', 'options_lab_auth'),
    AUDIT_AUTH_DATABASE_URL: url('members', 'options_lab_auth'), AUDIT_APP_DATABASE_URL: url('members', 'options_lab_runtime'),
    LEADERBOARD_AUTH_DATABASE_URL: url('ranked', 'options_lab_auth'), LEADERBOARD_APP_DATABASE_URL: url('ranked', 'options_lab_runtime'),
    LEADERBOARD_OWNER_DATABASE_URL: url('ranked', 'options_lab_owner'), RELEASE_ADMIN_DATABASE_URL: server.href,
    LEADERBOARD_TEST_DATABASE_URL: url('weekly', 'options_lab_owner'), LEADERBOARD_RACE_TEST_DATABASE_URL: url('race', 'options_lab_owner'),
    TEST_DATABASE_URL: url('weekly', 'options_lab_owner')}});
  process.exitCode = result.status ?? 1;
} finally {
  for (const name of databases) await admin.query('DROP DATABASE IF EXISTS ' + run + name + ' WITH (FORCE)');
  await admin.end();
}
