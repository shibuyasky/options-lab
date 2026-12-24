import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {authPool} from '../src/auth.ts';
import {appPool,asUser,jobPool,tenant,withSession} from '../src/db.ts';
import {createHealthCheck} from '../src/health.ts';
import {hash,token} from '../src/security.ts';
import {snaptradeClient} from '../src/services/snaptrade.ts';
import {runUserLeaderboard} from '../src/services/userLeaderboard.ts';
import {configured,leaderboardDatabase,place} from './leaderboardDatabase.ts';

const open = Date.parse('2026-12-16T16:00:00Z');
const credentialKeys = /pass(word|wd)|hash|secret|token|cookie|cipher|credential/i;
const identityKeys = /^(id|.*(user|account|tenant|owner|cycle|run).?id|user.?name|display.?name|e.?mail|name|cash|nav|pnl|.*dollars?|ticker|starting.?cash)$/i;

/** Every key matching `keys` and every string or number containing one of `values`, however deep. */
function leaks(value:unknown, keys:RegExp[], values:string[], path = '$'):string[] {
  if (Array.isArray(value)) return value.flatMap((entry,i) => leaks(entry,keys,values,path+'['+i+']'));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key,entry]) =>
    [...(keys.some(k => k.test(key)) ? [path+'.'+key] : []),...leaks(entry,keys,values,path+'.'+key)]);
  const text = String(value).toLowerCase();
  return values.filter(secret => text.includes(secret.toLowerCase())).map(secret => path+' holds '+secret);
}

test('the leak check itself finds planted keys and values at any depth', () => {
  assert.deepEqual(leaks({rows:[{rank:1,pseudonym:'Fox'}]},[credentialKeys,identityKeys],['alice']), []);
  assert.deepEqual(leaks({rows:[{password_hash:'x'}]},[credentialKeys],[]), ['$.rows[0].password_hash']);
  assert.equal(leaks({rows:[{userId:1,username:'x',email:'y'}]},[identityKeys],[]).length, 3);
  assert.deepEqual(leaks({a:[{note:'by ALICE '}]},[],['alice']), ['$.a[0].note holds alice']);
});

test('PostgreSQL keeps members apart on shared pooled connections', {skip:!configured}, async t => {
  const {member} = await leaderboardDatabase(t);
  const a = await member(), b = await member();
  await place(a.id,open,{strike:300});
  await place(b.id,open,{strike:500});

  // Far more calls than the pool has connections, so every connection serves both members in turn, some failing half way.
  const seen = new Set<number>();
  await Promise.all(Array.from({length:120},async (_,i) => {
    const [me,strike] = i%2 ? [a,30_000] as const : [b,50_000] as const;
    await asUser(me.id, async c => {
      seen.add((await c.query('SELECT pg_backend_pid() pid')).rows[0].pid);
      // No WHERE clause: row security alone has to separate them.
      const {rows} = await c.query('SELECT user_id, strike_cents, pg_sleep(0.002) FROM ul_events');
      assert.deepEqual(rows.map(r => [r.user_id,r.strike_cents]), [[me.id,strike]]);
      assert.deepEqual((await c.query('SELECT user_id FROM ul_accounts')).rows, [{user_id:me.id}]);
      if (i%5 === 0) throw Error('planned');
    }).catch(e => assert.equal(e.message,'planned'));
  }));
  assert.ok(seen.size > 1 && seen.size <= 10, 'connections were shared: '+seen.size);

  // Hold every connection at once: none may still carry a member.
  const held = await Promise.all(Array.from({length:10},() => appPool().connect()));
  try {
    for (const c of held) {
      const {rows:[{who,session}]} = await c.query("SELECT current_setting('app.current_user_id',true) who, current_setting('app.session_hash',true) session");
      assert.deepEqual([who || null,session || null], [null,null]);
      for (const table of ['ul_accounts','ul_events','ul_enrollments','ul_daily_nav','ul_closed_cycles']) assert.deepEqual((await c.query('SELECT * FROM '+table)).rows, [], table);
    }
  } finally { held.forEach(c => c.release()); }

  // Even with a member set, their role cannot write for someone else, rewrite history or fund itself.
  const as = (sql:string, args:unknown[] = []) => asUser(a.id, c => c.query(sql,args));
  await assert.rejects(as('INSERT INTO ul_accounts(user_id,opened_at) VALUES($1,now())',[b.id]), /row-level security/);
  assert.equal((await as('UPDATE ul_accounts SET event_seq=99 WHERE user_id=$1',[b.id])).rowCount, 0);
  for (const sql of ['UPDATE ul_accounts SET starting_cash_cents=10000000','UPDATE ul_events SET price_cents=1','DELETE FROM ul_events','DELETE FROM ul_accounts','UPDATE ul_enrollments SET opted_in=true',
    'SELECT * FROM ul_results','SELECT * FROM v_ul_consenting',"INSERT INTO ul_runs(mode,period,session_date,accounts) VALUES('paper','weekly',now(),1)",'SELECT * FROM app_users']) {
    await assert.rejects(as(sql), /permission denied/, sql);
  }
  // The sign-in role has no business with the leaderboard at all.
  for (const table of ['ul_accounts','ul_events','ul_enrollments','v_ul_public_top10']) await assert.rejects(authPool().query('SELECT * FROM '+table), /permission denied/, table);

  // The older session-scoped helpers give the same guarantee.
  await Promise.all(Array.from({length:40},(_,i) => tenant(hash(i%2 ? a.secret : b.secret), async c => {
    const {rows:[{who}]} = await c.query("SELECT current_setting('app.session_hash',true) who, pg_sleep(0.001)");
    assert.equal(who, hash(i%2 ? a.secret : b.secret));
  })));
  await withSession(authPool(),hash(a.secret),async () => {});
  assert.equal((await authPool().query("SELECT current_setting('app.session_hash',true) who")).rows[0].who || null, null);
});

test('over HTTP each member reads and changes only their own records', {skip:!configured}, async t => {
  const {call,member} = await leaderboardDatabase(t);
  const a = await member(), b = await member();
  await place(a.id,open,{strike:300});
  await place(b.id,open,{strike:500});
  for (const [m,ticker] of [[a,'AAA'],[b,'BBB']] as const)
    assert.equal((await call('account/state',{method:'PUT',secret:m.secret,body:{revision:0,watchlist:[ticker],paper:{owner:m.username}}})).status, 200);

  // Interleaved requests from both, through the real handler.
  await Promise.all(Array.from({length:36},async (_,i) => {
    const [me,ticker,strike] = i%2 ? [a,'AAA',300] as const : [b,'BBB',500] as const;
    if (i%3 === 0) assert.deepEqual((await call('account/state',{secret:me.secret})).data, {watchlist:[ticker],paper:{owner:me.username},revision:1});
    else if (i%3 === 1) assert.equal((await call('ranked-paper/account',{secret:me.secret})).data.positions[0].strike, strike);
    else assert.equal((await call('auth/me',{secret:me.secret})).data.user.id, me.id);
  }));

  // Naming someone else in the query, the body or the path never works.
  const mine = (await call('ranked-paper/account',{secret:a.secret})).data;
  assert.deepEqual((await call(`ranked-paper/account?userId=${b.id}&user_id=${b.id}`,{secret:a.secret})).data, mine);
  assert.equal((await call('account/state?userId='+b.id,{secret:a.secret})).data.paper.owner, a.username);
  assert.equal((await call('ranked-paper/account/'+b.id,{secret:a.secret})).status, 404);
  assert.equal((await call('account/state',{method:'PUT',secret:a.secret,body:{revision:1,userId:b.id,paper:{}}})).status, 400);
  const note = await call('journal',{method:'POST',secret:b.secret,body:{ticker:'ABC',tradedOn:'2026-12-18',note:'Only B'}});
  assert.equal(note.status, 201);
  const entry = 'journal/'+note.data.data.id;
  for (const [method,body] of [['GET',undefined],['PATCH',{note:'taken over'}],['DELETE',{}]] as const) {
    assert.equal((await call(entry,{method,secret:a.secret,body})).status, 404, method);
    assert.equal((await call(entry,{method,body})).status, 401, method);
  }
  assert.equal((await call(entry,{secret:b.secret})).data.data.note, 'Only B');

  // A client's own header or cookie cannot set the database user.
  assert.deepEqual((await call('ranked-paper/account',{secret:a.secret,headers:{'X-User-Id':b.id,'app.current_user_id':b.id}})).data, mine);
  for (const secret of ['',token(),a.id]) for (const path of ['ranked-paper/account','leaderboard/users/me','account/state']) assert.equal((await call(path,{secret})).status, 401, path);
  assert.equal((await call('leaderboard/users/preferences',{method:'PATCH',secret:a.secret,headers:{Origin:'https://evil.example'},body:{mode:'paper',optIn:false}})).status, 403);
});

test('admin routes answer the site owner only', {skip:!configured}, async t => {
  const {call,member,siteOwner,owner} = await leaderboardDatabase(t);
  const a = await member(), b = await member(), boss = await siteOwner();
  const routes = [['admin/users','GET',undefined],[`admin/users/${b.id}/trades`,'GET',undefined],[`admin/users/${b.id}/status`,'PATCH',{status:'disabled'}],
    [`admin/users/${b.id}/revoke-sessions`,'POST',{}],['admin/leaderboard/users/reconcile','POST',{}]] as const;
  const every = async (secret:string, status:number, why:string) => {
    for (const [path,method,body] of routes) assert.equal((await call(path,{method,secret,body})).status, status, why+' '+method+' '+path);
  };
  await every('',401,'visitor');
  await every(a.secret,403,'member');
  // The role column alone is not enough: the name must be on the server's owner list too.
  await owner.query("UPDATE app_users SET role='owner' WHERE id=$1",[a.id]);
  await every(a.secret,403,'member with a forged role');
  assert.equal((await call('auth/me',{secret:b.secret})).data.authenticated, true, 'nothing above touched B');
  assert.equal((await call('admin/leaderboard/users/reconcile',{method:'POST',secret:boss.secret})).status, 200);
  for (const [path] of routes.slice(0,2)) assert.equal((await call(path,{secret:boss.secret})).status, 200);
  process.env.OWNER_USERNAMES = '';
  await every(boss.secret,403,'owner taken off the list');
  // The job's own secret does not open the admin route, and a wrong one does not open the job.
  assert.equal((await call('admin/leaderboard/users/reconcile',{method:'POST',headers:{Authorization:'Bearer '+process.env.CRON_SECRET}})).status, 401);
  assert.equal((await call('cron/covered-call-watch',{headers:{Authorization:'Bearer wrong'}})).status, 401);
});

test('no response carries credentials, and the public board carries no identity', {skip:!configured}, async t => {
  const broker = {SNAPTRADE_CLIENT_ID:'test-client',SNAPTRADE_CONSUMER_KEY:'test-consumer-key',BROKER_ENCRYPTION_KEY:'ab'.repeat(32)};
  const previous = Object.keys(broker).map(key => [key,process.env[key]] as const);
  Object.assign(process.env,broker);
  t.after(() => { for (const [key,value] of previous) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  const {call,member,siteOwner,owner,logs} = await leaderboardDatabase(t);
  const people:Awaited<ReturnType<typeof member>>[] = [];
  for (let i = 0; i < 11; i++) {
    const m = await member();
    assert.equal((await call('leaderboard/users/preferences',{method:'PATCH',secret:m.secret,body:{mode:'paper',optIn:true,pseudonym:'Owl '+i}})).status, 200);
    await place(m.id,open,{strike:300,ticker:'ZZTOP'});
    people.push(m);
  }
  // Publish through the job's own function, so this does not depend on prices.
  const {rows:accounts} = await owner.query('SELECT id FROM ul_accounts');
  await owner.query("SELECT auth_api.ul_publish_run('paper','weekly','2026-12-15',$1)",
    [JSON.stringify(accounts.map(({id},i) => ({id,rank:i+1,score:90-i,twr:.01,maxDrawdown:0,wins:1,closed:1})))]);

  const {rows:stored} = await owner.query('SELECT u.password_hash,s.token_hash FROM app_users u JOIN app_sessions s ON s.user_id=u.id WHERE u.id=ANY($1)',[people.map(p => p.id)]);
  assert.equal(stored.length, 11);
  const secrets:string[] = [...stored.flatMap(r => [r.password_hash,r.token_hash]),...people.flatMap(p => [p.secret,p.password])];
  const identities:string[] = [...people.flatMap(p => [p.id,p.username,p.displayName,p.email]),...accounts.map(r => r.id)];

  const board = await call('leaderboard/users?mode=paper&window=weekly');
  assert.deepEqual([board.data.status,board.data.rows.length], ['published',10], 'the check has something to read');
  assert.deepEqual(leaks(board.data,[credentialKeys,identityKeys],[...secrets,...identities,'ZZTOP']), []);
  assert.doesNotMatch(JSON.stringify(board.data), /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i, 'no UUID of any kind');
  assert.deepEqual(Object.keys(board.data).sort(), ['asOf','bots','eligibleCount','minCohort','mode','rows','status','window']);
  assert.deepEqual(board.data.bots, [], 'people never appear as bots');
  for (const row of board.data.rows) assert.deepEqual(Object.keys(row).sort(), ['closedCycles','maxDrawdownPct','pseudonym','rank','score','twrPct','winRatePct']);

  // A member with a linked brokerage. The feed sends the full number; only its masked form may be kept.
  const [me,...others] = people, raw = '9876543210', sdk = snaptradeClient(), api = (part:object) => Object.getPrototypeOf(part);
  const freshness = {as_of:new Date().toISOString()};
  t.mock.method(api(sdk.authentication),'registerSnapTradeUser',async () => ({data:{userSecret:'broker-user-secret-1'}}));
  t.mock.method(api(sdk.authentication),'loginSnapTradeUser',async () => ({data:{redirectURI:'https://connect.snaptrade.com/x'}}));
  t.mock.method(api(sdk.connections),'listBrokerageAuthorizations',async () => ({data:[]}));
  t.mock.method(api(sdk.accountInformation),'listAllUserAccounts',async () => ({data:{results:[{kind:'investment',id:'acct-'+me.id.slice(0,8),display_name:'Roth',
    masked_account_number:'***3210',number:raw,account_number:raw,institution_account_id:raw,meta:{number:raw}}]}}));
  t.mock.method(api(sdk.accountInformation),'getAccountBalancesV2',async () => ({data:{cash:[{currency:'USD',amount:'5'}],net_value:{currency:'USD',amount:'5'},data_freshness:freshness,account_number:raw}}));
  t.mock.method(api(sdk.accountInformation),'getAllAccountPositions',async () => ({data:{data_freshness:freshness,account_number:raw,
    results:[{account_number:raw,instrument:{kind:'stock',symbol:'ABC',currency:'USD'},units:'3',price:'1',currency:'USD'}]}}));
  t.mock.method(api(sdk.accountInformation),'getAccountTransactions',async () => ({data:{data:[],pagination:{offset:0,limit:1000,total:0}}}));
  assert.equal((await call('broker/connect',{method:'POST',secret:me.secret})).status, 200);
  const synced = await call('broker/sync',{method:'POST',secret:me.secret});
  assert.equal(synced.status, 200, JSON.stringify(synced.data));
  assert.match(JSON.stringify((await call('portfolio',{secret:me.secret})).data), /\*\*\*3210/, 'the account is really there');

  const hidden = [...secrets,raw,'broker-user-secret-1','test-consumer-key',...others.flatMap(p => [p.id,p.username,p.email])];
  for (const path of ['auth/me','auth/session','account/state','leaderboard/users/me?window=weekly','ranked-paper/account','portfolio','broker/status','broker/portfolio',
    'broker/accounts','brokers','journal','wheel','alerts']) {
    const {status,data} = await call(path,{secret:me.secret});
    assert.equal(status, 200, path+' '+JSON.stringify(data));
    assert.deepEqual(leaks(data,[credentialKeys],hidden), [], path);
  }
  const boss = await siteOwner(), listed = await call('admin/users?pageSize=100',{secret:boss.secret});
  assert.ok(listed.data.users.length > 1);
  assert.deepEqual(leaks(listed.data,[credentialKeys],secrets), [], 'the owner sees people, not credentials');
  assert.deepEqual(leaks((await call(`admin/users/${me.id}/trades`,{secret:boss.secret})).data,[credentialKeys],[...secrets,raw]), []);
  // Row security binds even the table owner here, so the member's own session reads it.
  const {rows:kept} = await tenant(hash(me.secret),c => c.query('SELECT account,balances,positions FROM broker_portfolios'));
  assert.equal(kept.length, 1);
  assert.deepEqual(leaks(kept,[],[raw]), [], 'nor is the full number stored');
  assert.ok(logs.length > 0);
  assert.deepEqual(leaks(logs,[],[...hidden,...identities]), [], 'logs');
});

test('the migrated database passes the health check that opens Live, and an extra rule for the site fails it', {skip:!configured}, async t => {
  const {owner} = await leaderboardDatabase(t);
  const rls = async () => (await createHealthCheck()()).checks.rls; // A new check each time: the site's answer is kept 10 seconds.
  assert.equal(await rls(), 'ok');
  const {rows:[role]} = await owner.query('SELECT rolbypassrls OR rolsuper AS bypass FROM pg_roles WHERE rolname=current_user');
  const {rows:[extra]} = await owner.query("SELECT count(*)::int AS n FROM pg_policy WHERE polname='owner_summary'");
  assert.equal(extra.n, role.bypass ? 0 : 2);
  for (const who of ['PUBLIC','options_lab_runtime']) {
    await owner.query('CREATE POLICY everyone ON public.wheel_ledger FOR SELECT TO '+who+' USING (true)');
    try { assert.equal(await rls(), 'failed', who); } finally { await owner.query('DROP POLICY everyone ON public.wheel_ledger'); }
  }
});

test('after migration 019 the site can no longer publish a ranking, and the job still can', {skip:!configured}, async t => {
  const {owner,member} = await leaderboardDatabase(t), ownerUrl = process.env.LEADERBOARD_OWNER_DATABASE_URL!;
  const publish = "SELECT auth_api.ul_publish_run('paper','weekly','2026-12-11','[]') AS done", denied = {code:'42501'};
  const migrate = (...flags:string[]) => spawnSync(process.execPath,['scripts/migrate.mjs',...flags],{encoding:'utf8',env:{...process.env,DATABASE_URL:ownerUrl}});
  const run = (day:string) => runUserLeaderboard({now:() => Date.parse(day+'T22:00:00Z'),closes:async () => ({splits:[],closes:{[day]:510}})});
  const boards = async () => (await owner.query('SELECT count(*)::int AS n FROM ul_runs')).rows[0].n;
  await owner.query("DO $$ BEGIN CREATE ROLE options_lab_job LOGIN PASSWORD 'test-only'; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$");
  const jobUrl = Object.assign(new URL(ownerUrl),{username:'options_lab_job',password:'test-only'}).href;
  t.after(async () => {
    delete process.env.JOB_DATABASE_URL;
    const db = new pg.Client({connectionString:ownerUrl});
    await db.connect();
    // The other suites of this database run without 019.
    await db.query('DROP OWNED BY options_lab_job');
    await db.query('GRANT EXECUTE ON FUNCTION auth_api.ul_publish_run(text,text,date,jsonb) TO options_lab_runtime');
    await db.end();
  });

  // Opt-in: without the flag the site's role keeps publishing, as every release before this one needs.
  assert.equal(migrate().status, 0);
  await asUser((await member()).id, c => c.query('SAVEPOINT s; '+publish+'; ROLLBACK TO s'));
  // A role that could act for others is refused. Roles belong to the whole server, so this is undone before any other suite can see it.
  const sql = (await readFile('database/019_ul_job_role.sql','utf8')).replace(/^(BEGIN|COMMIT);$/gm,'');
  for (const wrong of ['ALTER ROLE options_lab_job CREATEDB','GRANT options_lab_runtime TO options_lab_job']) {
    await owner.query('BEGIN');
    try { await owner.query(wrong); await assert.rejects(owner.query(sql), /Provision options_lab_job as an unprivileged LOGIN role/, wrong); }
    finally { await owner.query('ROLLBACK'); }
  }

  assert.equal(migrate('--job-role').status, 0);
  // Later runs repeat it by themselves, although 017 grants the function back.
  assert.equal(migrate().status, 0);
  await assert.rejects(appPool().query(publish), denied);
  await assert.rejects(authPool().query(publish), denied);
  assert.equal((await createHealthCheck()()).checks.rls, 'ok');

  const m = await member();
  await place(m.id,Date.parse('2026-12-10T16:00:00Z'),{strike:300});
  await owner.query("INSERT INTO ul_enrollments(user_id,mode,pseudonym,opted_in,enrolled_at) VALUES($1,'paper','Job Fox',true,'2026-12-01')",[m.id]);
  await assert.rejects(run('2026-12-10'), denied, 'without JOB_DATABASE_URL the failure is loud');
  assert.deepEqual([(await owner.query('SELECT count(*)::int AS n FROM ul_daily_nav')).rows[0].n,await boards()], [1,0], 'but the day is recorded');
  process.env.JOB_DATABASE_URL = jobUrl;
  const pool = jobPool();
  try {
    assert.equal((await run('2026-12-10')).published, 3);
    assert.equal(await boards(), 3);
    // It can do that and nothing else.
    for (const sql of ['SELECT * FROM ul_events','SELECT * FROM ul_runs','SELECT * FROM app_users','SELECT * FROM sessions',
      "SELECT * FROM auth_api.ul_job_members('paper','2026-12-10',now())","SELECT * FROM auth_api.read_session('x')"]) await assert.rejects(pool.query(sql), denied, sql);
  } finally { await pool.end(); }
});
