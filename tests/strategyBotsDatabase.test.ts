// Migration 023 and the seed script on a real PostgreSQL. Set RELEASE_ADMIN_DATABASE_URL (local superuser), LEADERBOARD_AUTH_DATABASE_URL
// and LEADERBOARD_APP_DATABASE_URL. Each case makes and drops its own database, whose owner is as bound by row security as the site.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import handler from '../api/[...route].ts';
import {authPool} from '../src/auth.ts';
import {strategyBots} from '../src/config/strategyBots.ts';
import {appPool,asUser} from '../src/db.ts';
import {AccountError,botAccount,listAccounts,readAccount,register} from '../src/services/userAuthStore.ts';
import {setPreferences} from '../src/services/userLeaderboard.ts';
import {admin,app,auth,database,password,second,skip} from './botsDatabase.ts';

const sqlState = (code:string) => (e:unknown) => (e as {code?:string}).code === code;
let n = 0;

type Database = Awaited<ReturnType<typeof database>>;

const person = (db:Database, username:string) => db.one(`INSERT INTO app_users(id,username,display_name,password_hash) VALUES(gen_random_uuid(),$1,'Some Person','scrypt$a$b') RETURNING id`,[username]).then(r => r.id as string);
const account = (db:Database, id:string) => db.one('INSERT INTO ul_accounts(user_id,opened_at) VALUES($1,now()) RETURNING id',[id]).then(r => r.id as string);
/** One ledger row. `change` replaces columns, as SQL text. */
function event(db:Database, ids:{account:string;user:string}, change:Record<string,string> = {}) {
  const row = {id:'gen_random_uuid()',account_id:`'${ids.account}'`,user_id:`'${ids.user}'`,seq:String(++n),idempotency_key:`'k${n}'`,request_hash:"repeat('a',64)",type:"'STO'",ticker:"'SPY'",
    kind:"'PUT'",strike_cents:'50000',expiration:"'2027-01-15'",contracts:'1',price_cents:'100',fee_cents:'65',quote_evidence_jsonb:"'{}'",at:'now()',...change};
  return db.owner.query(`INSERT INTO ul_events(${Object.keys(row).join(',')}) VALUES(${Object.values(row).join(',')})`);
}
const position = "'00000000-0000-4000-8000-000000000001'";
const spread = {id:position,position_id:position,type:"'STRAT_OPEN'",strategy_type:"'bull_put_spread'",legs:`'[{"side":"SHORT"},{"side":"LONG"}]'`,net_cents:'10000'};

test('seeding makes six accounts once, or none at all', {skip}, async t => {
  const db = await database(t);
  const users = async () => (await db.one('SELECT count(*)::int n FROM app_users')).n as number;
  const refused = (run:{status:number|null;out:string}, reason:RegExp) => {
    assert.equal(run.status, 1);
    assert.match(run.out, reason);
    assert.equal(run.out.trim().split('\n').length, 1);
    assert.doesNotMatch(run.out, /scrypt|postgres(ql)?:|for-tests/);
  };
  refused(db.seed(), /Migration 023/);
  db.migrate();
  for (const wrong of ['','fifteen-letters',' '+password,password+'\n']) refused(db.seed(wrong), /BOT_ACCOUNT_PASSWORD/);
  refused(db.seed(password,[],{RUNNER_DEBUG:'1'}), /debug logging/);
  refused(db.seed(password,[],{DATABASE_URL:'nonsense'}), /DATABASE_URL/);
  assert.equal(await users(), 0);

  // The last bot's names, so five accounts were already made when it stops.
  const last = strategyBots.at(-1)!, taken = await person(db,last.username);
  refused(db.seed(), new RegExp(`username ${last.username} already belongs`));
  assert.equal(await users(), 1);
  await db.owner.query("UPDATE app_users SET username='somebody' WHERE id=$1",[taken]);
  await db.owner.query("INSERT INTO ul_enrollments(user_id,mode,pseudonym,opted_in) VALUES($1,'paper',$2,true)",[taken,last.pseudonym.toLowerCase().replace(' ','-')]);
  refused(db.seed(), new RegExp(`public name ${last.pseudonym} is already taken`));
  assert.equal(await users(), 1);
  await db.owner.query('DELETE FROM app_users');

  const everything = () => db.one(`SELECT (SELECT jsonb_agg(to_jsonb(u) ORDER BY u.username) FROM app_users u) users,(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM ul_accounts a) accounts,
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.user_id) FROM ul_enrollments e) enrollments,(SELECT count(*)::int FROM ul_names) names`);
  const first = db.seed();
  assert.equal(first.status, 0, first.out);
  assert.match(first.out, /^Created 6 bot accounts: /);
  assert.doesNotMatch(first.out, /scrypt|postgres(ql)?:|for-tests/);
  const made = await everything();
  assert.deepEqual(made.users.map((u:{username:string}) => u.username), strategyBots.map(b => b.username).sort());
  assert.ok(made.users.every((u:{is_bot:boolean;role:string}) => u.is_bot && u.role === 'member'));
  assert.equal(new Set(made.users.map((u:{password_hash:string}) => u.password_hash)).size, 6, 'each account has its own salt');
  assert.deepEqual(made.accounts.map((a:{starting_cash_cents:number}) => a.starting_cash_cents), Array(6).fill(10_000_000));
  assert.deepEqual(made.enrollments.map((e:{pseudonym:string}) => e.pseudonym).sort(), strategyBots.map(b => b.pseudonym).sort());
  assert.match(db.seed(second).out, /Already there: 6/);
  assert.deepEqual(await everything(), made, 'a second run changes nothing, the password included');

  const [bot] = made.users;
  await db.owner.query("INSERT INTO app_sessions(user_id,token_hash,expires_at) VALUES($1,repeat('b',64),now()+interval '1 day')",[bot.id]);
  assert.match(db.seed(second,['--rotate-password']).out, /Password changed/);
  const after = await everything();
  assert.equal(new Set([...made.users,...after.users].map((u:{password_hash:string}) => u.password_hash)).size, 12);
  assert.deepEqual([after.accounts,after.enrollments], [made.accounts,made.enrollments]);
  assert.ok((await db.one('SELECT bool_and(revoked_at IS NOT NULL) ended FROM app_sessions')).ended);
});

test('a bot signs in like anybody, and only the database can make one', {skip}, async t => {
  const db = await database(t), origin = 'https://options.example';
  db.migrate();
  assert.equal(db.seed().status, 0);
  const env:Record<string,string> = {AUTH_DATABASE_URL:db.on(auth!),APP_DATABASE_URL:db.on(app!),APP_ORIGIN:origin,OWNER_USERNAMES:'',OWNER_EMAILS:'',VERCEL:'',VERCEL_ENV:'',
    OPTION_CHAIN_PROVIDER:'',OPTION_CHAIN_API_KEY:'',UPSTASH_REDIS_REST_URL:'',UPSTASH_REDIS_REST_TOKEN:''};
  const previous = Object.keys(env).map(key => [key,process.env[key]] as const);
  Object.assign(process.env,env);
  for (const level of ['info','warn','error'] as const) t.mock.method(console,level,() => {});
  const server = createServer(handler).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    server.close();
    await Promise.all([authPool().end(),appPool().end()]);
    for (const [key,value] of previous) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const call = async (path:string, cookie = '', body?:object, method = body ? 'POST' : 'GET') => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as {port:number}).port}/api/${path}`,{method,
      headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},...(body && {body:JSON.stringify(body)})});
    return {status:response.status,cookie:response.headers.get('set-cookie')?.split(';')[0] ?? '',data:await response.json()};
  };
  const [first,other] = strategyBots, bot = {strategyId:first.strategyId,strategyLabel:first.strategyLabel};
  assert.equal((await call('auth/login','',{identifier:first.username,password:second})).status, 401);
  const {status,cookie,data} = await call('auth/login','',{identifier:first.username,password});
  assert.equal(status, 200);
  assert.deepEqual(data.user.bot, bot);
  const ranked = (await call('ranked-paper/account',cookie)).data;
  assert.deepEqual([ranked.status,ranked.cash,ranked.startingCash], ['open',100_000,100_000]);
  const order = {idempotencyKey:crypto.randomUUID(),action:'STO',ticker:'SPY',kind:'PUT',strike:500,expiration:'2027-01-15',contracts:1};
  const refusal = await call('ranked-paper/orders',cookie,order);
  assert.deepEqual([refusal.status,refusal.data.code], [403,'bot_account']);

  // Read-only means every route, not only orders: a bot must never hold a brokerage link.
  for (const path of ['leaderboard/users/preferences','account/state','journal','alerts','alerts/check','wheel','strategies','brokers/accounts','brokers/connect','brokers/sync','broker/connect','broker/disconnect',
    'trades/proposals','portfolio/snapshots','quotes/robinhood/connect','leaderboard/refresh']) {
    const answer = await call(path,cookie,{});
    assert.ok([401,403,405].includes(answer.status), path+' '+answer.status);
  }
  for (const [method,path] of [['PUT','account/state'],['PATCH','leaderboard/users/preferences'],['DELETE','alerts/'+crypto.randomUUID()],['PATCH','journal/'+crypto.randomUUID()]] as const) {
    const answer = await call(path,cookie,{},method);
    assert.deepEqual([answer.status,answer.data.code], [403,'bot_account'], method+' '+path);
  }

  const ids = Object.fromEntries((await db.owner.query('SELECT username,id FROM app_users')).rows.map(r => [r.username,r.id])) as Record<string,string>;
  assert.deepEqual(await botAccount(ids[first.username]), {id:ids[first.username],...bot});
  // Whatever a request carries, signing up makes a person.
  const extra = {is_bot:true,isBot:true,bot_strategy_id:'mine',bot:{strategyId:'mine',strategyLabel:'Mine'}};
  const human = await register({displayName:'A Person',username:'a_person',password:'long-enough-password',...extra});
  assert.ok(!('bot' in human.user));
  assert.ok(!('bot' in (await readAccount(human.secret))!));
  assert.equal(await botAccount(human.user.id), null);
  assert.equal(await botAccount(crypto.randomUUID()), null);
  assert.deepEqual(await db.one("SELECT is_bot,bot_strategy_id FROM app_users WHERE username='a_person'"), {is_bot:false,bot_strategy_id:null});
  await assert.rejects(register({displayName:'Copy Cat',username:first.username,password}), (e:unknown) => e instanceof AccountError && e.code === 'account_taken');
  await assert.rejects(register({displayName:'Copy Cat',username:'bot_wheel_v3',password}), (e:unknown) => e instanceof AccountError && e.code === 'account_taken');
  for (const pseudonym of ['Wheel v3 Bot','AI-Bot Pro','theta_b0t']) await assert.rejects(setPreferences(human.user.id,{mode:'paper',optIn:true,pseudonym}), (e:unknown) => e instanceof AccountError && e.code === 'pseudonym_taken');
  const listed = new Map((await listAccounts(new URLSearchParams())).users.map(u => [u.username,u.bot]));
  assert.deepEqual([listed.size,listed.get(first.username),listed.get('a_person')], [7,bot,null]);

  // What the runner writes, as the owner.
  const accounts = Object.fromEntries((await db.owner.query('SELECT user_id,id FROM ul_accounts')).rows.map(r => [r.user_id,r.id])) as Record<string,string>;
  for (const [i,b] of [first,other].entries()) await db.owner.query(`INSERT INTO ul_bot_status(account_id,user_id,equity_cents,cash_cents,open_positions,quote_source,marked_at)
    VALUES($1,$2,$3,10000000,1,'Yahoo Delayed',now())`,[accounts[ids[b.username]],ids[b.username],10_000_000+i]);
  const log = () => db.owner.query(`INSERT INTO bot_run_log(bot_username,trade_date,slot_window,action_key,status) VALUES($1,'2026-12-24','morning','open:SPY','done')`,[first.username]);
  await log();
  await assert.rejects(log(), sqlState('23505'));

  const own = await asUser(ids[first.username],async c => (await c.query('SELECT user_id FROM ul_bot_status')).rows);
  assert.deepEqual(own, [{user_id:ids[first.username]}]);
  assert.deepEqual(await asUser(human.user.id,async c => (await c.query('SELECT 1 FROM ul_bot_status')).rows), []);
  assert.deepEqual((await appPool().query('SELECT 1 FROM ul_bot_status')).rows, []);
  for (const sql of ['SELECT 1 FROM bot_run_log','DELETE FROM bot_run_log','UPDATE ul_bot_status SET equity_cents=1','DELETE FROM ul_bot_status','INSERT INTO ul_bot_status SELECT * FROM ul_bot_status'])
    await assert.rejects(asUser(ids[first.username],c => c.query(sql)), sqlState('42501'), sql);
  for (const sql of ['SELECT 1 FROM bot_run_log','SELECT 1 FROM ul_bot_status','SELECT * FROM auth_api.ul_bot_board()',"UPDATE app_users SET is_bot=true,bot_strategy_id='x',bot_strategy_label='X'"])
    await assert.rejects(authPool().query(sql), sqlState('42501'), sql);

  const board = async () => (await appPool().query('SELECT * FROM auth_api.ul_bot_board()'));
  const {rows,fields} = await board();
  assert.deepEqual(fields.map(f => f.name), ['strategy_id','strategy_label','pseudonym','equity_cents','open_positions','quote_source','marked_at','opened_at','days','cycles']);
  assert.equal(rows.length, 6);
  assert.doesNotMatch(JSON.stringify(rows), /bot_|[0-9a-f]{8}-[0-9a-f]{4}-/);
  assert.equal(rows.find(r => r.strategy_id === other.strategyId).equity_cents, '10000001');
  // Neither a disabled bot nor one that was taken off the board shows.
  await db.owner.query("UPDATE app_users SET status='disabled' WHERE username=$1",[first.username]);
  await db.owner.query('UPDATE ul_enrollments SET opted_in=false,opted_out_at=now() WHERE user_id=$1',[ids[other.username]]);
  assert.equal((await board()).rows.length, 4);
  assert.match(db.seed().out, /Already there: 6/);
  assert.equal((await board()).rows.length, 4, 'and seeding again does not bring them back');
  // Migrating from an older copy takes the grant away: the ranking of people still answers.
  assert.equal((await call('leaderboard/users')).data.bots.length, 4);
  await db.owner.query('REVOKE EXECUTE ON FUNCTION auth_api.ul_bot_board() FROM options_lab_runtime');
  const answer = await call('leaderboard/users');
  assert.deepEqual([answer.status,answer.data.bots], [200,[]]);
});

for (const flags of [[],['--state-rls'],['--job-role'],['--state-rls','--job-role']]) {
  test('migrating again and again keeps bots apart '+flags.join(' '), {skip}, async t => {
    const db = await database(t);
    db.migrate(...flags);
    assert.equal(db.seed().status, 0);
    const human = await person(db,'a_person'), {id:bot} = await db.one("SELECT id FROM app_users WHERE username='bot_pmcc'");
    const theirs = {user:human,account:await account(db,human)}, its = {user:bot,account:(await db.one('SELECT id FROM ul_accounts WHERE user_id=$1',[bot])).id as string};
    await db.owner.query("INSERT INTO ul_enrollments(user_id,mode,pseudonym,opted_in) VALUES($1,'paper','Theta Fox',true)",[human]);
    await event(db,theirs);
    await event(db,its,spread);
    await db.owner.query(`INSERT INTO ul_daily_nav(account_id,user_id,nav_date,nav_cents,estimated,marks_jsonb) SELECT id,user_id,'2026-12-24',10000000,false,'{}' FROM ul_accounts`);
    // Optional files stay on without their flag.
    db.migrate();
    db.migrate(...flags);

    const close = "'2099-01-01T21:00Z'", ids = async (sql:string) => (await db.owner.query(sql)).rows.map(r => r.account_id);
    assert.deepEqual(await ids(`SELECT account_id FROM auth_api.ul_job_accounts('paper','2099-01-01',${close},NULL,25)`), [theirs.account]);
    assert.deepEqual(await ids(`SELECT account_id FROM auth_api.ul_job_members('paper','2026-12-24',${close})`), [theirs.account]);
    assert.deepEqual(await ids("SELECT account_id FROM auth_api.ul_job_metrics('paper','2026-12-24')"), [theirs.account]);
    assert.equal((await db.one("SELECT jsonb_array_length(days) AS days FROM auth_api.ul_bot_board() WHERE strategy_id='pmcc'")).days, 1);

    // Even a job that was put back without the filter cannot rank a bot beside people.
    await db.owner.query("SELECT auth_api.ul_publish_run('paper','weekly','2026-12-24',$1)",[JSON.stringify([theirs,its].map((a,i) => ({id:a.account,rank:i+1,score:50,twr:0,maxDrawdown:0,wins:1,closed:1})))]);
    assert.deepEqual(await ids('SELECT account_id FROM ul_results'), [theirs.account]);

    const job = flags.includes('--job-role');
    const may = (role:string, fn:string) => db.one(`SELECT has_function_privilege($1,'auth_api.${fn}','EXECUTE') AS yes`,[role]).then(r => r.yes);
    assert.equal(await may('options_lab_runtime','ul_publish_run(text,text,date,jsonb)'), !job);
    assert.equal(await may('options_lab_job','ul_publish_run(text,text,date,jsonb)'), job);
    for (const fn of ['ul_bot_board()','ul_job_accounts(text,date,timestamptz,uuid,integer)','ul_job_members(text,date,timestamptz)','ul_job_metrics(text,date)']) {
      assert.deepEqual([await may('options_lab_runtime',fn),await may('options_lab_auth',fn),await may('options_lab_job',fn)], [true,false,false], fn);
    }
    assert.deepEqual(await db.one(`SELECT bool_or(has_table_privilege(r,x,'SELECT,INSERT,UPDATE,DELETE')) any_right FROM unnest(ARRAY['options_lab_auth','options_lab_job']) r,
      unnest(ARRAY['ul_bot_status','bot_run_log']) x`), {any_right:false});
    assert.equal((await db.one("SELECT relrowsecurity FROM pg_class WHERE oid='app_user_state'::regclass")).relrowsecurity, flags.includes('--state-rls'));

    // The ledger's own rules. A person's row still needs none of the new columns.
    await event(db,theirs);
    await event(db,its,{...spread,id:'gen_random_uuid()',type:"'STRAT_CLOSE'"});
    const wrong:Record<string,string>[] = [{...spread,type:"'STO'"},{strategy_type:"'long_call'"},{net_cents:'0'},{...spread,strategy_type:"'csp'"},{type:"'STRAT_ROLL'"},
      ...['strategy_type','position_id','legs','net_cents'].map(key => ({...spread,[key]:'NULL'})),
      ...["'[]'","'{}'","'5'","'null'"].map(legs => ({...spread,legs})),{...spread,id:'gen_random_uuid()'}];
    for (const change of wrong) await assert.rejects(event(db,its,change), sqlState('23514'), JSON.stringify(change));
    for (const set of ["is_bot=true","bot_strategy_id='x'","bot_strategy_label='X'","is_bot=true,bot_strategy_id='x'","is_bot=true,bot_strategy_id='x',bot_strategy_label='X',role='owner'"])
      await assert.rejects(db.owner.query(`UPDATE app_users SET ${set} WHERE id=$1`,[human]), sqlState('23514'), set);
    await assert.rejects(db.owner.query("UPDATE app_users SET is_bot=true,bot_strategy_id='pmcc',bot_strategy_label='X' WHERE id=$1",[human]), sqlState('23505'));
    await assert.rejects(db.owner.query("INSERT INTO ul_bot_status(account_id,user_id,equity_cents,cash_cents,open_positions,quote_source,marked_at) VALUES($1,$2,1,1,0,'Sample Snapshot',now())",[its.account,bot]), sqlState('23514'));
  });
}
