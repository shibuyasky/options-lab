// The database is shared: a migration run for a new release must not break the release that is still on Production.
// Set RELEASE_ADMIN_DATABASE_URL (local superuser), LEADERBOARD_AUTH_DATABASE_URL and LEADERBOARD_APP_DATABASE_URL.
// Each case makes and drops its own database and owner role.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,symlinkSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';

/** What Production runs. Change it when Production is promoted. */
const deployed = process.env.DEPLOYED_RELEASE ?? '966ce46';
const root = fileURLToPath(new URL('..',import.meta.url));
const [admin,auth,app] = ['RELEASE_ADMIN_DATABASE_URL','LEADERBOARD_AUTH_DATABASE_URL','LEADERBOARD_APP_DATABASE_URL'].map(name => URL.parse(process.env[name] ?? ''));

// Runs inside each release's own folder, so it uses that release's health check, handler and SQL.
const probe = `
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
const [{default:handler},{createHealthCheck}] = await Promise.all([import('./api/[...route].ts'),import('./src/health.ts')]);
const failures = [];
for (const level of ['info','warn','error']) console[level] = line => { if (/"status":5|_failed"/.test(line) && !/"status":4/.test(line)) failures.push(String(line).slice(0,400)); };
const {checks,core} = await createHealthCheck()();
const server = createServer(handler).listen(0,'127.0.0.1');
await once(server,'listening');
const call = async (path,secret,method = 'GET',body) => {
  const r = await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method,headers:{Origin:process.env.APP_ORIGIN,'Content-Type':'application/json',Cookie:secret ?? ''},
    ...(method === 'GET' ? {} : {body:JSON.stringify(body)})});
  return {status:r.status,cookie:r.headers.get('set-cookie')?.split(';')[0],data:await r.json()};
};
const password = randomBytes(24).toString('base64url'), answers = {};
const join = (username,extra) => call('auth/register','','POST',{displayName:'Person '+username,username,email:username+'@mail.example',password,...extra});
const note = async (path,secret,method,body) => { const r = await call(path,secret,method,body); answers[(method ?? 'GET')+' '+path.replace(/[0-9a-f-]{36}/,':id')] = r.status === 404 && !r.data.code ? 'no such route' : r.status; return r; };
const boss = await join(process.env.OWNER_USERNAMES,{ownerCode:process.env.OWNER_SIGNUP_CODE}), user = await join('m'+process.env.OWNER_USERNAMES);
answers.register = [boss.status,user.status];
const me = user.cookie, id = user.data.user?.id;
await note('auth/login','','POST',{identifier:'m'+process.env.OWNER_USERNAMES,password});
await note('auth/me',me);
await note('auth/session',me);
await note('account/state',me,'PUT',{revision:0,watchlist:['ABC'],paper:{n:1}});
const state = (await note('account/state',me)).data;
await note('journal',me,'POST',{ticker:'ABC',tradedOn:'2026-12-18',note:'x'});
for (const path of ['journal','wheel','alerts','portfolio','brokers','broker/status','strategies','strategies/list','portfolio/snapshots','orders/list','opportunities/list','journal/list','alerts/status','brokers/accounts','trades/proposals','leaderboard','leaderboard/weeks']) await note(path,me);
for (const path of ['admin/users','admin/users/'+id+'/trades']) await note(path,boss.cookie);
await note('admin/users/'+id+'/status',boss.cookie,'PATCH',{status:'active'});
await note('auth/logout',me,'POST',{});
process.stdout.write(JSON.stringify({database:checks.database,rls:checks.rls,live:core.live,watchlist:state.watchlist,answers,failures}));
process.exit(0);
`;

test('a database with every migration still serves the release on Production', {skip:![admin,auth,app].every(Boolean)}, async t => {
  for (const [url,user] of [[admin,null],[auth,'options_lab_auth'],[app,'options_lab_runtime']] as const)
    assert.ok(['127.0.0.1','localhost'].includes(url!.hostname) && (!user || url!.username === user), 'disposable local database only');
  // The deployed release as committed, never the working files.
  const old = mkdtempSync(join(tmpdir(),'ol-release-'));
  t.after(() => {
    try { unlinkSync(join(old,'node_modules')); } catch { /* never linked */ }   // The link goes first, so its target is safe.
    rmSync(old,{recursive:true,force:true});
  });
  const archive = spawnSync('git',['archive','-o',join(old,'release.tar'),deployed],{cwd:root,encoding:'utf8'});
  assert.equal(archive.status, 0, `commit ${deployed} is not in this clone; fetch full history: ${archive.stderr}`);
  assert.equal(spawnSync('tar',['-xf','release.tar'],{cwd:old}).status, 0);
  symlinkSync(join(root,'node_modules'),join(old,'node_modules'),'junction');

  const server = new pg.Client({connectionString:admin!.href});
  await server.connect();
  t.after(() => server.end());
  const on = (url:URL, database:string, username = url.username) => Object.assign(new URL(url),{pathname:'/'+database,username}).href;
  await server.query("DO $$ BEGIN CREATE ROLE options_lab_job LOGIN PASSWORD 'test-only'; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$");
  let n = 0;

  for (const [owner,attributes,flags] of [['with BYPASSRLS, like Neon','BYPASSRLS',[]],['without BYPASSRLS','NOBYPASSRLS',[]],
    ['with BYPASSRLS, and the optional 016','BYPASSRLS',['--state-rls']],['with BYPASSRLS, and the optional 019','BYPASSRLS',['--job-role']]] as const) {
    await t.test('migrated by an owner '+owner, async t => {
      const name = `sw_qa_rel_${process.pid}_${n++}`;
      await server.query(`CREATE ROLE ${name} LOGIN ${attributes} PASSWORD '${name}'`);
      t.after(async () => { await server.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await server.query(`DROP ROLE ${name}`); });
      await server.query(`CREATE DATABASE ${name} OWNER ${name}`);
      const database = Object.assign(new URL(on(admin!,name,name)),{password:name}).href;
      // Twice, because every deployment runs all of them again.
      for (let pass = 0; pass < 2; pass++) {
        const run = spawnSync(process.execPath,['scripts/migrate.mjs',...flags],{cwd:root,encoding:'utf8',env:{...process.env,DATABASE_URL:database}});
        assert.equal(run.status, 0, run.stderr);
      }
      const ask = (cwd:string, i:number) => {
        const run = spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',probe],{cwd,encoding:'utf8',timeout:120_000,env:{...process.env,
          AUTH_DATABASE_URL:on(auth!,name),APP_DATABASE_URL:on(app!,name),APP_ORIGIN:'https://options.example',OWNER_USERNAMES:'own'+i,OWNER_SIGNUP_CODE:'owner-setup-code-for-tests',
          OWNER_EMAILS:'',VERCEL:'',VERCEL_ENV:'',OPTION_CHAIN_PROVIDER:'',OPTION_CHAIN_API_KEY:'',UPSTASH_REDIS_REST_URL:'',UPSTASH_REDIS_REST_TOKEN:''}});
        assert.equal(run.status, 0, run.stderr.slice(-2000));
        return JSON.parse(run.stdout);
      };
      for (const [release,cwd] of [['this release',root],[deployed,old]] as const) {
        const seen = ask(cwd,cwd === root ? 1 : 2);
        // Production's own query rejects any second policy, and an owner without BYPASSRLS needs one. Neon's owner has it.
        const closed = release === deployed && attributes === 'NOBYPASSRLS';
        assert.deepEqual([seen.database,seen.rls,seen.live], closed ? ['ok','failed',false] : ['ok','ok',true], release+' health');
        if (release === deployed && (flags as readonly string[]).includes('--state-rls')) {
          // 016 hides saved Paper trades from a release that does not name its session. If this fails, Production can take 016 now.
          assert.deepEqual([seen.answers['PUT account/state'],seen.watchlist], [503,undefined], '016 has to wait until Production is promoted');
          continue;
        }
        assert.deepEqual(seen.failures, [], release);
        assert.deepEqual(seen.watchlist, ['ABC'], release);
        const wrong = Object.entries(seen.answers).filter(([,status]) => ![status].flat().every(s => s === 200 || s === 201));
        // Only this release has the owner's page of one member's trades.
        assert.deepEqual(wrong, release === deployed ? [['GET admin/users/:id/trades','no such route']] : [], release);
      }
    });
  }
});
