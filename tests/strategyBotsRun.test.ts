// The six strategy bots from seeding to sign-in: the real runner, planner and ledger for ten weeks on modelled quotes, in PostgreSQL.
// Same variables as strategyBotsDatabase.test.ts. The prices prove the bookkeeping, never what a strategy earns.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import handler from '../api/[...route].ts';
import {blackScholes} from '../packages/wheel-engine/src/blackScholes.ts';
import {authPool} from '../src/auth.ts';
import {strategyBots} from '../src/config/strategyBots.ts';
import {appPool} from '../src/db.ts';
import {calendarDte,marketDate} from '../src/market-date.ts';
import {runStrategyBots} from '../src/services/botRunner.ts';
import type {BotMarket,MarketContract,OptionKind} from '../src/services/botTypes.ts';
import {FEE_CENTS} from '../src/services/rankedStrategies.ts';
import {register} from '../src/services/userAuthStore.ts';
import {auth,database,password,skip} from './botsDatabase.ts';

const DAY = 86_400_000, start = Date.parse('2027-01-11T15:15:00Z');
const expirations = ['2027-02-12','2027-02-19','2027-03-19','2027-04-16','2027-05-21','2027-07-16','2027-09-17','2027-10-15'];
/** Yearly drift and a slow swing, so that some positions win, some lose and both trends occur. */
const stocks:Record<string,{base:number;drift:number;swing:number;iv:number}> = {SPY:{base:600,drift:.1,swing:.02,iv:.16},QQQ:{base:500,drift:.3,swing:.03,iv:.2},IWM:{base:220,drift:-.2,swing:.03,iv:.22},
  AMD:{base:120,drift:1.2,swing:.05,iv:.55},INTC:{base:40,drift:-1.2,swing:.05,iv:.6},HOOD:{base:60,drift:-.9,swing:.09,iv:.7},PLTR:{base:80,drift:1,swing:.08,iv:.65},MARA:{base:20,drift:-1.5,swing:.1,iv:.9}};
const priceOn = (ticker:string, at:number) => { const {base,drift,swing} = stocks[ticker], days = Math.floor((at-start)/DAY);
  return Math.round(base*Math.exp(drift*days/365+swing*Math.sin(days/6))*100)/100; };
const step = (spot:number) => spot < 50 ? .5 : spot < 150 ? 1 : 5;

function quotes(now:() => number):BotMarket {
  return {
    expirations:async ticker => stocks[ticker] ? expirations.filter(day => calendarDte(day,now()) >= 1) : [],
    closes:async ticker => stocks[ticker] ? Array.from({length:80},(_,i) => priceOn(ticker,now()-(80-i)*DAY)) : [],
    earnings:async () => null,
    async chain(ticker,expiration) {
      if (!stocks[ticker] || calendarDte(expiration,now()) < 1) return null;
      const spot = priceOn(ticker,now()), iv = stocks[ticker].iv, grid = step(spot), middle = Math.round(spot/grid)*grid, years = calendarDte(expiration,now())/365;
      const side = (kind:OptionKind):MarketContract[] => Array.from({length:121},(_,i) => middle+(i-60)*grid).filter(strike => strike > 0).map(strike => {
        const {price,delta} = blackScholes(kind,{spot,strike,years,volatility:iv,riskFreeRate:.04}), half = Math.max(.01,price*.01);
        return {symbol:[ticker,kind,strike,expiration].join(' '),kind,strike,expiration,bid:Math.max(0,Math.floor((price-half)*100)/100),ask:Math.ceil((price+half)*100)/100,
          delta,deltaSource:'estimated_bs',iv,openInterest:2000,volume:300,quoteAt:null,multiplier:100};
      });
      return {ticker,expiration,spot,spotAsOf:new Date(now()-600_000).toISOString(),source:'Yahoo Delayed',retrievedAt:new Date(now()).toISOString(),calls:side('CALL'),puts:side('PUT')};
    },
  };
}
const closes = async (ticker:string, from:string, to:string) => {
  if (!stocks[ticker]) return null;
  const days:Record<string,number> = {};
  for (let at = Date.parse(from+'T20:00:00Z'); at <= Date.parse(to+'T20:00:00Z'); at += DAY) days[marketDate(at)] = priceOn(ticker,at);
  return {closes:days,splits:[]};
};

test('six seeded bots trade for ten weeks, never twice, and show it to whoever signs in', {skip}, async t => {
  const db = await database(t), origin = 'https://options.example';
  db.migrate();
  assert.equal(db.seed().status, 0);
  await db.owner.query("UPDATE ul_accounts SET opened_at='2027-01-08T15:00Z'");
  // The runner connects as the database owner.
  const env:Record<string,string> = {AUTH_DATABASE_URL:db.on(auth!),APP_DATABASE_URL:db.url,APP_ORIGIN:origin,OWNER_USERNAMES:'the_owner',OWNER_SIGNUP_CODE:'owner-setup-code-for-tests',OWNER_EMAILS:'',
    VERCEL:'',VERCEL_ENV:'',UPSTASH_REDIS_REST_URL:'',UPSTASH_REDIS_REST_TOKEN:''};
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

  const lines:string[] = [], run = (at:number, dryRun = false) => runStrategyBots({dryRun,now:() => at,market:quotes(() => at),closes,log:line => { lines.push(line); }});
  const trades = "type IN ('STO','BTC','STRAT_OPEN','STRAT_ADJUST','STRAT_CLOSE')", counts = () => db.one(`SELECT (SELECT count(*)::int FROM ul_events WHERE ${trades}) fills,
    (SELECT count(*)::int FROM ul_events) events,(SELECT count(*)::int FROM bot_run_log WHERE status='filled') logged`);

  await t.test('a dry run saves nothing', async () => {
    const {bots} = await run(start,true);
    assert.ok(bots.every(b => b.planned.length > 0), JSON.stringify(bots.map(b => [b.strategyId,b.planned.length])));
    assert.deepEqual(await counts(), {fills:0,events:0,logged:0});
  });

  await t.test('two runs at once and a third on the same date fill each order once', async () => {
    const both = await Promise.all([run(start),run(start)]);
    const first = await counts();
    assert.ok(both.every(r => r.bots.every(b => b.state === 'ok')), JSON.stringify(both.map(r => r.bots.map(b => b.state))));
    assert.ok(first.fills >= 6 && first.fills === first.logged, JSON.stringify(first));
    const {rows} = await db.owner.query('SELECT DISTINCT user_id FROM ul_events');
    assert.equal(rows.length, 6, 'every bot opened something');
    await run(start+60_000);
    assert.deepEqual(await counts(), first);
    assert.equal((await db.one('SELECT count(*)::int n FROM (SELECT user_id,ticker FROM ul_events GROUP BY 1,2 HAVING count(*)>1) twice')).n, 0);
  });

  await t.test('ten weeks of runs keep the books straight', async () => {
    for (let at = start+DAY; at < start+70*DAY; at += DAY) {
      if ([0,6].includes(new Date(at).getUTCDay())) continue;
      for (const time of [at,at+4.25*3_600_000]) {
        const {bots} = await run(time);
        assert.ok(bots.every(b => b.state !== 'failed'), new Date(time).toISOString()+' '+lines.slice(-8).join(' | '));
      }
    }
    const {fills,logged} = await counts();
    assert.equal(fills, logged);
    const {rows} = await db.owner.query('SELECT type,count(*)::int n,sum(fee_cents)::int fees FROM ul_events GROUP BY 1'), seen = Object.fromEntries(rows.map(r => [r.type,r.n]));
    for (const type of ['STO','STRAT_OPEN','STRAT_CLOSE','STRAT_ADJUST']) assert.ok(seen[type] > 0, type+' '+JSON.stringify(seen));
    assert.ok(seen.ASSIGN > 0 || seen.EXPIRE > 0, JSON.stringify(seen));
    // $0.65 for each contract of each leg traded, and nothing at expiration.
    const {rows:events} = await db.owner.query("SELECT type,fee_cents::int fee,contracts,legs FROM ul_events WHERE type LIKE 'STRAT%' OR type='STO'");
    for (const e of events) assert.equal(e.fee, e.type === 'STRAT_SETTLE' ? 0 : FEE_CENTS*(e.legs ? e.legs.reduce((sum:number,l:{contracts:number}) => sum+l.contracts,0) : e.contracts), JSON.stringify(e));
  });

  const call = async (path:string, cookie = '', body?:object) => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as {port:number}).port}/api/${path}`,{method:body ? 'POST' : 'GET',
      headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},...(body && {body:JSON.stringify(body)})});
    return {status:response.status,cookie:response.headers.get('set-cookie')?.split(';')[0] ?? '',data:await response.json()};
  };

  await t.test('each bot reads its own portfolio and journal, and the owner reads the same', async () => {
    await register({displayName:'The Owner',username:'the_owner',password:'long-enough-password',ownerCode:env.OWNER_SIGNUP_CODE});
    const boss = (await call('auth/login','',{identifier:'the_owner',password:'long-enough-password'})).cookie, person = await register({displayName:'A Person',username:'a_person',password:'long-enough-password'});
    for (const bot of strategyBots) {
      const {status,cookie} = await call('auth/login','',{identifier:bot.username,password});
      assert.equal(status, 200);
      const {data} = await call('ranked-paper/account',cookie);
      assert.deepEqual(data.bot, {strategyId:bot.strategyId,strategyLabel:bot.strategyLabel});
      assert.ok(data.journal.length > 0, bot.username);
      assert.ok(data.cash >= 0, `${bot.username} cash ${data.cash}`);
      assert.ok(data.journal.every((e:{quoteSource:string|null}) => e.quoteSource !== null && !/sample|simul/i.test(e.quoteSource)), bot.username);
      for (const p of [...data.positions,...data.shares]) assert.ok(p.mark >= 0 && p.mark !== null && Number.isFinite(p.unrealized), JSON.stringify(p));
      for (const p of data.strategies) assert.ok(p.legs.length >= 1 && p.maxRisk >= 0, JSON.stringify(p));
      const {id} = await db.one('SELECT id FROM app_users WHERE username=$1',[bot.username]), seen = await call(`admin/users/${id}/ranked`,boss);
      assert.deepEqual([seen.status,seen.data.journal,seen.data.strategies], [200,data.journal,data.strategies]);
      assert.equal((await call(`admin/users/${id}/ranked`,cookie)).status, 403);
    }
    assert.equal((await call(`admin/users/${person.user.id}/ranked`,boss)).status, 404, 'a person is never shown');
    const board = (await call('leaderboard/users')).data;
    assert.equal(board.bots.length, 6);
    assert.ok(board.bots.every((b:{delayed:boolean;equity:number}) => b.delayed && b.equity > 0));
    assert.deepEqual([board.status,board.eligibleCount,board.rows], ['cohort_building',0,[]], 'bots do not open the ranking of people');
    assert.deepEqual((await call('leaderboard/users?mode=live')).data.bots, []);
  });
});
