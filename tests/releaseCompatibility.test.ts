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
const deployed = process.env.DEPLOYED_RELEASE ?? 'a1e41d7';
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
// One order and one evening of this release's own daily job, beside a bot account.
const [{placeRankedOrder},{runUserLeaderboard}] = await Promise.all([import('./src/services/rankedPaper.ts'),import('./src/services/userLeaderboard.ts')]);
const noon = Date.parse('2026-12-07T16:00:00Z');
await note('leaderboard/users/preferences',me,'PATCH',{mode:'paper',optIn:true,pseudonym:'Theta '+process.env.OWNER_USERNAMES});
await placeRankedOrder(id,{idempotencyKey:crypto.randomUUID(),action:'STO',ticker:'SPY',kind:'PUT',strike:500,expiration:'2027-01-15',contracts:1},{now:() => noon,closes:async () => null,
  chain:async (ticker,expiration) => ({dataSource:'live',provider:'Tradier',spot:510,calls:[],puts:[{symbol:'X',kind:'PUT',strike:500,expiration,bid:2.1,ask:2.2,openInterest:500,iv:.3,delta:-.25,multiplier:100,
    quoteAt:new Date(noon-10_000).toISOString()}]})});
const {status:jobStatus,accounts,navRows,skipped,published} = await runUserLeaderboard({now:() => Date.parse('2026-12-07T22:00:00Z'),closes:async () => ({splits:[],closes:{'2026-12-07':510}})});
const board = (await note('leaderboard/users?window=weekly')).data, ranked = (await note('ranked-paper/account',me)).data;
await note('auth/logout',me,'POST',{});
process.stdout.write(JSON.stringify({database:checks.database,rls:checks.rls,live:core.live,watchlist:state.watchlist,answers,failures,
  job:{jobStatus,accounts,navRows,skipped,published},board:board.status,ranked:[ranked.status,ranked.positions.length,ranked.netLiqAsOf]}));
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
      const database = Object.assign(new URL(on(admin!,name,name)),{password:name}).href, owner = new pg.Client({connectionString:database});
      t.after(async () => { await owner.end(); await server.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await server.query(`DROP ROLE ${name}`); });
      await server.query(`CREATE DATABASE ${name} OWNER ${name}`);
      const script = (...args:string[]) => {
        const run = spawnSync(process.execPath,['--experimental-strip-types','--no-warnings',...args],{cwd:root,encoding:'utf8',
          env:{...process.env,DATABASE_URL:database,BOT_ACCOUNT_PASSWORD:'bot-password-for-tests'}});
        assert.equal(run.status, 0, run.stderr);
      };
      await owner.connect();
      script('scripts/migrate.mjs',...flags);
      // A bot that holds a plain put, which every release can read, and a spread, which only this one can.
      script('scripts/seed-strategy-bots.mjs');
      await owner.query(`WITH bot AS (UPDATE ul_accounts SET opened_at='2026-12-01',event_seq=2
          WHERE user_id=(SELECT id FROM app_users WHERE username='bot_wheel_v2') RETURNING id,user_id),
        ids AS (SELECT gen_random_uuid() put,gen_random_uuid() spread)
        INSERT INTO ul_events(id,account_id,user_id,seq,idempotency_key,request_hash,type,ticker,kind,strike_cents,expiration,contracts,price_cents,fee_cents,quote_evidence_jsonb,at,strategy_type,position_id,legs,net_cents)
        SELECT put,bot.id,user_id,1,'put',repeat('a',64),'STO','SPY','PUT',50000,'2026-12-07'::date,1,210,65,'{}'::jsonb,'2026-12-04T16:00Z'::timestamptz,NULL::text,NULL::uuid,NULL::jsonb,NULL::bigint FROM bot,ids
        UNION ALL SELECT spread,bot.id,user_id,2,'spread',repeat('a',64),'STRAT_OPEN','SPY','PUT',50000,'2027-01-15',1,100,130,'{}','2026-12-04T16:00Z','bull_put_spread',spread,
          '[{"side":"SHORT"},{"side":"LONG"}]',10000 FROM bot,ids`);
      // Again, because every deployment runs all of them.
      script('scripts/migrate.mjs',...flags);
      const ask = (cwd:string, i:number) => {
        const run = spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',probe],{cwd,encoding:'utf8',timeout:120_000,env:{...process.env,
          AUTH_DATABASE_URL:on(auth!,name),APP_DATABASE_URL:on(app!,name),
          JOB_DATABASE_URL:(flags as readonly string[]).includes('--job-role') ? on(app!,name,'options_lab_job') : '',APP_ORIGIN:'https://options.example',OWNER_USERNAMES:'own'+i,OWNER_SIGNUP_CODE:'owner-setup-code-for-tests',
          OWNER_EMAILS:'',VERCEL:'',VERCEL_ENV:'',OPTION_CHAIN_PROVIDER:'',OPTION_CHAIN_API_KEY:'',UPSTASH_REDIS_REST_URL:'',UPSTASH_REDIS_REST_TOKEN:''}});
        assert.equal(run.status, 0, run.stderr.slice(-2000));
        return JSON.parse(run.stdout);
      };
      for (const [release,cwd] of [['this release',root],[deployed,old]] as const) {
        const seen = ask(cwd,cwd === root ? 1 : 2);
        assert.deepEqual([seen.database,seen.rls,seen.live], ['ok','ok',true], release+' health');
        assert.deepEqual(seen.failures, [], release);
        assert.deepEqual(seen.watchlist, ['ABC'], release);
        const wrong = Object.entries(seen.answers).filter(([,status]) => ![status].flat().every(s => s === 200 || s === 201));
        assert.deepEqual(wrong, [], release);
        // The job values and publishes the one person who traded, and leaves the bot to its own runner.
        assert.deepEqual(seen.job, {jobStatus:'ok',accounts:1,navRows:1,skipped:0,published:3}, release+' job');
        assert.deepEqual([seen.board,seen.ranked], ['cohort_building',['open',1,'2026-12-07']], release);
        const {rows:[bot]} = await owner.query(`SELECT count(DISTINCT e.id)::int events,count(DISTINCT n.nav_date)::int days,count(DISTINCT r.run_id)::int results,
            count(DISTINCT c.cycle_id)::int cycles,bool_or(j.account_id IS NOT NULL) in_job FROM app_users u JOIN ul_accounts a ON a.user_id=u.id
          LEFT JOIN ul_events e ON e.account_id=a.id LEFT JOIN ul_daily_nav n ON n.account_id=a.id LEFT JOIN ul_results r ON r.account_id=a.id LEFT JOIN ul_closed_cycles c ON c.account_id=a.id
          LEFT JOIN auth_api.ul_job_members('paper','2026-12-07','2026-12-07T21:00Z') j ON j.account_id=a.id WHERE u.is_bot`);
        assert.deepEqual(bot, {events:2,days:0,results:0,cycles:0,in_job:false}, release+' bot');
      }
    });
  }
});
