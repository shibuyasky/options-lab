// Shared by the database suites for the user leaderboard. Runs the real API handler against a disposable migrated PostgreSQL.
// LEADERBOARD_AUTH_DATABASE_URL, LEADERBOARD_APP_DATABASE_URL and LEADERBOARD_OWNER_DATABASE_URL name its three roles. Nothing but this computer is accepted.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {after} from 'node:test';
import type {TestContext} from 'node:test';
import pg from 'pg';
import handler from '../api/[...route].ts';
import {authPool} from '../src/auth.ts';
import {appPool} from '../src/db.ts';
import {token} from '../src/security.ts';
import {placeRankedOrder} from '../src/services/rankedPaper.ts';
import type {ChainSource,RankedOrder} from '../src/services/rankedPaper.ts';
import {readAccount,register} from '../src/services/userAuthStore.ts';

const roles = {LEADERBOARD_AUTH_DATABASE_URL:'options_lab_auth',LEADERBOARD_APP_DATABASE_URL:'options_lab_runtime',LEADERBOARD_OWNER_DATABASE_URL:'options_lab_owner'};
const urls = Object.keys(roles).map(name => URL.parse(process.env[name] ?? ''));
export const configured = urls.every(Boolean);
export const origin = 'https://options.example', cronSecret = 'cron-secret-for-tests-only-0123456789';

// The app keeps one pool per process, so it can only be closed once the whole file is done.
const pools = new Set<pg.Pool>();
after(() => Promise.all([...pools].map(pool => pool.end())));

export async function leaderboardDatabase(t:TestContext) {
  Object.values(roles).forEach((role,i) => assert.ok(['127.0.0.1','localhost'].includes(urls[i]!.hostname) && urls[i]!.username === role, 'disposable local database only'));
  const run = Date.now().toString(36).slice(-6)+(process.pid%1296).toString(36).padStart(2,'0'), ownerCode = 'owner-setup-code-for-tests';
  const env = {AUTH_DATABASE_URL:urls[0]!.href,APP_DATABASE_URL:urls[1]!.href,APP_ORIGIN:origin,CRON_SECRET:cronSecret,OWNER_USERNAMES:'own'+run,OWNER_SIGNUP_CODE:ownerCode,
    OWNER_EMAILS:'',VERCEL:'',VERCEL_ENV:'',RANKED_LIVE_ENABLED:'',OPTION_CHAIN_PROVIDER:'',OPTION_CHAIN_API_KEY:'',UPSTASH_REDIS_REST_URL:'',UPSTASH_REDIS_REST_TOKEN:''};
  const previous = Object.keys(env).map(key => [key,process.env[key]] as const);
  Object.assign(process.env,env);
  pools.add(authPool()).add(appPool());
  const owner = new pg.Client({connectionString:urls[2]!.href});
  await owner.connect();
  // Test files run in parallel and share one public board, so they take turns.
  await owner.query('SELECT pg_advisory_lock(64)');
  await owner.query('TRUNCATE public.ul_accounts, public.ul_enrollments, public.ul_runs, public.ul_job_checkpoints, public.ul_names CASCADE');
  const logs:string[] = [];
  for (const level of ['info','warn','error'] as const) t.mock.method(console,level,(entry:string) => logs.push(String(entry)));
  const server = createServer(handler).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    server.close();
    await owner.end();
    for (const [key,value] of previous) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const base = 'http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/';
  async function call(path:string, {method = 'GET',secret = '',body = undefined as unknown,headers = {}} = {}) {
    const response = await fetch(base+path,{method,headers:{Origin:origin,'Content-Type':'application/json',Cookie:secret && 'ol-user='+secret,...headers},
      ...(method === 'GET' ? {} : {body:JSON.stringify(body ?? {})})});
    return {status:response.status,cache:response.headers.get('cache-control'),data:await response.json()};
  }
  let n = 0;
  async function member(extra:{username?:string;ownerCode?:string} = {}) {
    const name = 'r'+run+'.'+n++, person = {displayName:'Person '+name,username:name,email:name+'@mail.example',password:token(),...extra};
    const {secret} = await register(person);
    return {secret,...person,id:(await readAccount(secret))!.id};
  }
  const siteOwner = () => member({username:'own'+run,ownerCode});
  /** The tests trade in the past, and only what follows joining counts. */
  const joinedOn = (id:string, date:string) => owner.query('UPDATE ul_enrollments SET enrolled_at=$2 WHERE user_id=$1',[id,date]);
  return {call,member,siteOwner,owner,logs,joinedOn};
}

type Quote = Awaited<ReturnType<ChainSource>>['puts'][number];
/** A reported chain where every listed contract has the same quote, stamped ten seconds before `at`. */
export const feed = (at:number, change:Partial<Quote> = {}, page:object = {}):ChainSource => async (_ticker,expiration) => {
  const side = (kind:'PUT'|'CALL') => [80,90,95,100,105,300,500,600].map(strike => ({symbol:'X',kind,strike,expiration,bid:2.1,ask:2.2,last:null,volume:50,openInterest:500,
    iv:.3,delta:kind === 'PUT' ? -.25 : .25,gamma:null,theta:null,vega:null,rho:null,multiplier:100,quoteAt:new Date(at-10_000).toISOString(),...change}));
  return {dataSource:'live',provider:'Tradier',spot:510,puts:side('PUT'),calls:side('CALL'),...page} as unknown as Awaited<ReturnType<ChainSource>>;
};
export const order = (change:Partial<RankedOrder> = {}):RankedOrder =>
  ({idempotencyKey:crypto.randomUUID(),action:'STO',ticker:'SPY',kind:'PUT',strike:500,expiration:'2027-01-15',contracts:1,...change});
export const place = (id:string, at:number, change:Partial<RankedOrder> = {}, quote:Partial<Quote> = {}) =>
  placeRankedOrder(id,order(change),{chain:feed(at,quote),now:() => at,closes:async () => null});
