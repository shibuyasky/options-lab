// A disposable database per test for the strategy bots, migrated and seeded by the real scripts.
import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import pg from 'pg';

const root = fileURLToPath(new URL('..',import.meta.url));
export const [admin,auth,app] = ['RELEASE_ADMIN_DATABASE_URL','LEADERBOARD_AUTH_DATABASE_URL','LEADERBOARD_APP_DATABASE_URL'].map(name => URL.parse(process.env[name] ?? ''));
export const skip = ![admin,auth,app].every(Boolean);
export const password = 'first-bot-password-for-tests', second = 'second-bot-password-for-tests';
let n = 0;

export async function database(t:TestContext) {
  for (const [url,user] of [[admin,null],[auth,'options_lab_auth'],[app,'options_lab_runtime']] as const)
    assert.ok(['127.0.0.1','localhost'].includes(url!.hostname) && (!user || url!.username === user), 'disposable local database only');
  const server = new pg.Client({connectionString:admin!.href}), name = `sw_qa_bots_${process.pid}_${n++}`;
  const on = (url:URL, username = url.username, secret = url.password) => Object.assign(new URL(url),{pathname:'/'+name,username,password:secret}).href;
  const url = on(admin!,name,name), owner = new pg.Client({connectionString:url});
  await server.connect();
  await server.query("DO $$ BEGIN CREATE ROLE options_lab_job LOGIN PASSWORD 'test-only'; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$");
  await server.query(`CREATE ROLE ${name} LOGIN NOBYPASSRLS PASSWORD '${name}'`);
  t.after(async () => {
    await owner.end();
    await server.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await server.query(`DROP ROLE ${name}`);
    await server.end();
  });
  await server.query(`CREATE DATABASE ${name} OWNER ${name}`);
  await owner.connect();
  const script = (file:string, args:readonly string[] = [], env:Record<string,string> = {}) => {
    const run = spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','scripts/'+file,...args],
      {cwd:root,encoding:'utf8',env:{...process.env,BOT_ACCOUNT_PASSWORD:'',RUNNER_DEBUG:'',DATABASE_URL:url,...env}});
    return {status:run.status,out:run.stdout+run.stderr};
  };
  const migrate = (...flags:string[]) => { const run = script('migrate.mjs',flags); assert.equal(run.status, 0, run.out); };
  const seed = (secret = password, args:string[] = [], env = {}) => script('seed-strategy-bots.mjs',args,{BOT_ACCOUNT_PASSWORD:secret,...env});
  return {owner,url,on,migrate,seed,one:async (sql:string, values:unknown[] = []) => (await owner.query(sql,values)).rows[0]};
}
