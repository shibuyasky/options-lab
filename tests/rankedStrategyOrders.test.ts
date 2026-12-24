// Fills, settlements and valuations of the strategy bots in PostgreSQL. Needs the LEADERBOARD_ variables and migration 023.
import test from 'node:test';
import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {appPool} from '../src/db.ts';
import type {BotMarket,LegSpec,MarketChain,MarketContract,QuoteMark,StrategyOrder} from '../src/services/botTypes.ts';
import {placeRankedOrder,rankedAccount,requireBot} from '../src/services/rankedPaper.ts';
import {executeStrategyOrder,executeWheelOrder,markBot,readBotAccount,settleBot} from '../src/services/rankedStrategyOrders.ts';
import {AccountError} from '../src/services/userAuthStore.ts';
import {runUserLeaderboard} from '../src/services/userLeaderboard.ts';
import type {CloseSource} from '../src/services/userLeaderboard.ts';
import {configured,feed,leaderboardDatabase,order as wheelOrder} from './leaderboardDatabase.ts';

const near = '2026-12-18', next = '2027-01-15', far = '2027-05-21';
const noon = (day:string) => Date.parse(day+'T16:00:00Z'), evening = (day:string) => Date.parse(day+'T22:00:00Z'), monday = noon('2026-12-07');
const refused = (code:string, status = 422) => (e:unknown) => { assert.ok(e instanceof AccountError, String(e)); assert.deepEqual([e.code,e.status], [code,status]); return true; };
const leg = (code:string):LegSpec => { const [side,kind,strike,expiration = near] = code.split(' ');
  return {side:side === 'L' ? 'LONG' : 'SHORT',kind:kind === 'P' ? 'PUT' : 'CALL',strikeCents:Number(strike)*100,expiration}; };

type Quotes = Record<string,[number|null,number|null]>;
/** `quotes` by kind, strike and expiration, all read at `at`. */
function market(at:number, quotes:Quotes, page:Partial<MarketChain> = {}, contract:Partial<MarketContract> = {}):BotMarket & {reads:string[]} {
  const reads:string[] = [];
  return {reads,expirations:async () => [],closes:async () => [],earnings:async () => null,async chain(ticker,expiration,options) {
    reads.push(expiration+(options?.fresh ? ' fresh' : ''));
    const listed = Object.entries(quotes).flatMap(([code,[bid,ask]]):MarketContract[] => { const [kind,strike,day = near] = code.split(' ');
      return day !== expiration ? [] : [{symbol:code,kind:kind === 'P' ? 'PUT' : 'CALL',strike:Number(strike),expiration,bid,ask,delta:.3,deltaSource:'reported',iv:.3,openInterest:500,volume:50,
        quoteAt:page.source === 'Yahoo Delayed' ? null : new Date(at-10_000).toISOString(),multiplier:100,...contract}]; });
    return {ticker,expiration,spot:100,spotAsOf:new Date(at-600_000).toISOString(),source:'Tradier',retrievedAt:new Date(at-5_000).toISOString(),
      calls:listed.filter(c => c.kind === 'CALL'),puts:listed.filter(c => c.kind === 'PUT'),...page};
  }};
}
const spread:Quotes = {'P 95':[2,2.1],'P 90':[.75,.8]};
const open = (change:Partial<Extract<StrategyOrder,{action:'open'}>> = {}):StrategyOrder => ({action:'open',type:'bull_put_spread',ticker:'ABC',contracts:2,legs:[leg('S P 95'),leg('L P 90')],
  maxRiskCents:80_000,reason:'test',...change});
type Feed = {closes:Record<string,number>;splits?:{date:string;ratio:number}[];dividends?:{date:string;amount:number}[]};
const source = (byTicker:Record<string,Feed>):CloseSource => async ticker => byTicker[ticker] ? {splits:[],...byTicker[ticker]} : null;
const flat = (price:number, from = '2026-12-07', to = '2027-05-28') => { const closes:Record<string,number> = {};
  for (let day = Date.parse(from); day <= Date.parse(to); day += 86_400_000) closes[new Date(day).toISOString().slice(0,10)] = price; return closes; };

async function setup(t:TestContext) {
  // The bot runner connects as the database owner, unlike the site. The app keeps the first pool it opens.
  process.env.APP_DATABASE_URL = process.env.LEADERBOARD_OWNER_DATABASE_URL;
  appPool();
  const db = await leaderboardDatabase(t), {owner} = db;
  // rankedLedger.test.ts shares this database and puts the event types of 018 back. The migration may run again at any time.
  await owner.query(await readFile(new URL('../database/023_strategy_bots.sql',import.meta.url),'utf8'));
  const bot = async (opened = '2026-12-07T14:00:00Z') => {
    const {id,secret} = await db.member();
    await owner.query('UPDATE app_users SET is_bot=true,bot_strategy_id=$2,bot_strategy_label=$2 WHERE id=$1', [id,'test '+id]);
    await owner.query('INSERT INTO ul_accounts(user_id,opened_at) VALUES($1,$2)', [id,opened]);
    return {id,secret};
  };
  const fill = (id:string, at:number, order:StrategyOrder, quotes:Quotes = spread, key:string = crypto.randomUUID()) => executeStrategyOrder(id,order,{market:market(at,quotes),now:() => at,key});
  const count = async (id:string) => (await owner.query('SELECT count(*)::int n FROM ul_events WHERE user_id=$1',[id])).rows[0].n as number;
  const navs = async (id:string) => (await owner.query('SELECT nav_date::text d,nav_cents::float8 nav FROM ul_daily_nav WHERE user_id=$1 ORDER BY 1',[id])).rows.map(r => [r.d,r.nav]);
  const status = async (id:string) => (await owner.query('SELECT equity_cents::float8 equity,cash_cents::float8 cash,open_positions open,quote_source source,marked_at at,marks FROM ul_bot_status WHERE user_id=$1',[id])).rows[0];
  const cycles = async (id:string) => (await owner.query('SELECT cycle_id id,closed_on::text d,pnl_cents::float8 pnl,win FROM ul_closed_cycles WHERE user_id=$1 ORDER BY closed_on',[id])).rows;
  return {...db,bot,fill,count,navs,status,cycles};
}

test('strategy orders in PostgreSQL', {skip:!configured}, async t => {
  const {owner,member,bot,fill,count,call} = await setup(t);

  await t.test('one order is one event with every leg, once', async () => {
    const {id} = await bot(), key = crypto.randomUUID(), feedOf = market(monday,spread), options = {market:feedOf,now:() => monday,key};
    const both = await Promise.all([executeStrategyOrder(id,open(),options),executeStrategyOrder(id,open(),options)]);
    assert.deepEqual(both.map(f => f.replayed).sort(), [false,true]);
    // Sold at 2.00 and bought at 0.80, twice.
    assert.deepEqual({...both.find(f => !f.replayed)!,eventId:''}, {eventId:'',replayed:false,ticker:'ABC',netCents:24_000,feeCents:260,quoteSource:'Tradier'});
    assert.equal(both[0].eventId, both[1].eventId);
    assert.ok(feedOf.reads.every(r => r === near+' fresh'));
    const {eventId} = both[0], again = await executeStrategyOrder(id,open({reason:'worded differently'}),{...options,now:() => evening('2026-12-07')});
    assert.deepEqual([again.replayed,again.eventId,await count(id)], [true,eventId,1]);
    await assert.rejects(executeStrategyOrder(id,open({contracts:1}),options), refused('idempotency_conflict',409));
    const {rows:[row]} = await owner.query('SELECT * FROM ul_events WHERE id=$1',[eventId]);
    assert.deepEqual([row.type,row.position_id,row.strategy_type,row.kind,row.strike_cents,row.contracts,row.price_cents,row.fee_cents,Number(row.net_cents),row.legs.length,row.quote_evidence_jsonb],
      ['STRAT_OPEN',eventId,'bull_put_spread','PUT',9_500,2,120,260,24_000,2,{reason:'test',quoteSource:'Tradier'}]);
    assert.deepEqual([row.legs[0].quote.bid,row.legs[0].quote.spot,row.legs[0].action,row.legs[1].action], [2,100,'STO','BTO']);
    const account = await readBotAccount(id);
    assert.deepEqual([account.cashCents,account.holdCents,account.freeCents,account.strategies[0].maxRiskCents], [10_023_740,100_000,9_923_740,76_000]);
  });

  await t.test('closing pays the ask, takes the bid and shows in the account and journal', async () => {
    const {id} = await bot(), {eventId} = await fill(id,monday,open()), tuesday = noon('2026-12-08');
    const before = await rankedAccount(id);
    assert.deepEqual([before.cash,before.reserved,before.buyingPower,before.netLiq,before.netLiqEstimated,before.recent.length], [100_237.4,1_000,99_237.4,99_997.4,true,0]);
    assert.deepEqual({...before.strategies[0],openedAt:''}, {id:eventId,type:'bull_put_spread',ticker:'ABC',contracts:2,openedAt:'',net:240,fees:2.6,maxRisk:760,mark:null,unrealized:null,
      legs:[{side:'SHORT',kind:'PUT',strike:95,expiration:near,contracts:2,entryPrice:2,mark:null},{side:'LONG',kind:'PUT',strike:90,expiration:near,contracts:2,entryPrice:.8,mark:null}]});
    const close:StrategyOrder = {action:'close',positionId:eventId,reason:'half the credit'};
    // A worthless long leg may go for nothing: -0.90 twice.
    const closed = await fill(id,tuesday,close,{'P 95':[.8,.9],'P 90':[0,.05]});
    assert.deepEqual([closed.netCents,closed.feeCents], [-18_000,260]);
    const {cash,reserved,strategies,journal} = await rankedAccount(id);
    assert.deepEqual([cash,reserved,strategies], [100_054.8,0,[]]);
    assert.deepEqual(journal.map(({event,strategy,positionId,net,fees,realized,quoteSource,reason,legs}) => [event,strategy,positionId,net,fees,realized,quoteSource,reason,legs.map(l => [l.action,l.price])]), [
      ['close','bull_put_spread',eventId,-180,2.6,54.8,'Tradier','half the credit',[['BTC',.9],['STC',0]]],['open','bull_put_spread',eventId,240,2.6,null,'Tradier','test',[['STO',2],['BTO',.8]]]]);
    await assert.rejects(fill(id,tuesday,close), refused('position_missing'));
  });

  await t.test('nothing fills from a poor quote, and no leg fills alone', async () => {
    const {id} = await bot(), {eventId} = await fill(id,monday,open()), close:StrategyOrder = {action:'close',positionId:eventId,reason:''};
    const attempt = (order:StrategyOrder, m:BotMarket, code:string, at = monday) => assert.rejects(executeStrategyOrder(id,order,{market:m,now:() => at,key:crypto.randomUUID()}), refused(code));
    for (const [quotes,code] of [[{'P 95':[2,2.1]},'quote_unavailable'],[{'P 95':[2.1,2],'P 90':[.75,.8]},'illiquid'],[{'P 95':[2,2.1],'P 90':[.5,.8]},'illiquid'],
      [{'P 95':[2,2.1],'P 90':[null,.8]},'illiquid'],[{'P 95':[2,2.1],'P 90':[.04,.05]},'illiquid'],[{'P 95':[.8,.85],'P 90':[.75,.8]},'invalid_strategy']] as [Quotes,string][]) await attempt(open(),market(monday,quotes),code);
    for (const orderOf of [open(),close]) {
      for (const name of ['simulated','Cboe Delayed','Sample Snapshot','']) await attempt(orderOf,market(monday,spread,{source:name as 'Tradier'}),'quote_unavailable');
      await attempt(orderOf,{...market(monday,spread),chain:async () => null},'quote_unavailable');
      await attempt(orderOf,{...market(monday,spread),chain:async () => { throw Error('down'); }},'quote_unavailable');
      await attempt(orderOf,market(monday-51_000,spread),'quote_stale');
      await attempt(orderOf,market(monday,spread,{},{quoteAt:null}),'quote_stale');
      await attempt(orderOf,market(monday,spread,{},{multiplier:10}),'illiquid');
      await attempt(orderOf,market(monday,spread,{source:'Yahoo Delayed',spotAsOf:null}),'quote_stale');
      await attempt(orderOf,market(monday,spread,{source:'Yahoo Delayed',retrievedAt:new Date(monday-61_000).toISOString()}),'quote_stale');
      await attempt(orderOf,market(evening('2026-12-07'),spread),'market_closed',evening('2026-12-07'));
    }
    await attempt(close,market(monday,{'P 95':[2,null],'P 90':[.7,.8]}),'illiquid');
    await attempt(close,market(monday,{'P 95':[6,8.2],'P 90':[3,5]}),'illiquid');   // 5.20 for a spread that is 5 wide
    await attempt(open({maxRiskCents:75_999}),market(monday,spread),'risk_cap');
    // 200 of them hold back 100,000 and bring in 23,740 after fees. What is free is 99,237.40.
    await attempt(open({contracts:300,maxRiskCents:1e9}),market(monday,spread),'insufficient_cash');
    await attempt(open({type:'long_call',legs:[leg('L C 100')],contracts:334,maxRiskCents:1e9}),market(monday,{'C 100':[2.9,3]}),'insufficient_cash');
    assert.equal(await count(id), 1);
    const late = noon('2026-12-18');
    await attempt(open(),market(late,spread),'invalid_strategy',late);
    assert.equal((await executeStrategyOrder(id,open(),{market:market(monday,spread,{source:'Yahoo Delayed'}),now:() => monday,key:crypto.randomUUID()})).quoteSource, 'Yahoo Delayed');
  });

  await t.test('the run log and the fill commit together', async () => {
    const {id} = await bot(), key = 'bot:2026-12-07:open:ABC', m = market(monday,spread);
    const log = "INSERT INTO bot_run_log(bot_username,trade_date,slot_window,action_key,status) VALUES($1,'2026-12-07','morning','open:ABC','filled')";
    await assert.rejects(executeStrategyOrder(id,open(),{market:m,now:() => monday,key,record:async c => { await c.query(log,[id]); throw Error('stopped'); }}), /stopped/);
    const logged = async () => (await owner.query('SELECT 1 FROM bot_run_log WHERE bot_username=$1',[id])).rowCount;
    assert.deepEqual([await count(id),await logged()], [0,0]);
    await executeStrategyOrder(id,open(),{market:m,now:() => monday,key,record:async c => { await c.query(log,[id]); }});
    assert.deepEqual([await count(id),await logged()], [1,1]);
  });

  await t.test('only a bot can fill this way, and a paused one cannot', async () => {
    const person = await member(), wheel = {market:market(monday,spread),now:() => monday,key:crypto.randomUUID(),closes:async () => null};
    const {idempotencyKey:_,...put} = wheelOrder({ticker:'ABC',strike:95,expiration:near});
    await assert.rejects(fill(person.id,monday,open()), refused('not_a_bot',403));
    await assert.rejects(executeWheelOrder(person.id,put,wheel), refused('not_a_bot',403));
    await assert.rejects(settleBot(person.id,{now:() => monday,closes:source({})}), refused('not_a_bot',403));
    await assert.rejects(markBot(person.id,[],{now:() => monday,quoteSource:null}), refused('not_a_bot',403));
    assert.equal((await owner.query('SELECT 1 FROM ul_accounts WHERE user_id=$1',[person.id])).rowCount, 0);
    const {id} = await bot();
    // The site's own role may not read who is a bot, so it can never fill as one.
    const site = new pg.Client({connectionString:process.env.LEADERBOARD_APP_DATABASE_URL});
    await site.connect();
    try { await assert.rejects(requireBot(site as unknown as Parameters<typeof requireBot>[0],id), refused('not_a_bot',403)); } finally { await site.end(); }
    await owner.query("UPDATE ul_accounts SET paused='Stopped by the owner' WHERE user_id=$1",[id]);
    await assert.rejects(fill(id,monday,open()), refused('account_paused'));
    await assert.rejects(executeWheelOrder(id,put,wheel), refused('account_paused'));
    await settleBot(id,{now:() => evening('2026-12-07'),closes:source({})});
    await assert.rejects(fill(id,noon('2026-12-08'),open()), refused('account_paused'));
  });

  await t.test('a diagonal rolls its short call and never below what was paid', async () => {
    const {id} = await bot(), diagonal = open({type:'pmcc_diagonal',contracts:1,legs:[leg('L C 80 '+far),leg('S C 108')],maxRiskCents:240_000});
    const quotes:Quotes = {['C 80 '+far]:[24.5,25],'C 108':[1.5,1.6]}, opened = await fill(id,monday,diagonal,quotes);
    assert.deepEqual([opened.netCents,opened.feeCents], [-235_000,130]);
    await assert.rejects(fill(id,monday,open({...diagonal,legs:[leg('L C 80 '+far),leg('S C 103')]} as object),{...quotes,'C 103':[1.5,1.6]}), refused('invalid_strategy'));
    await assert.rejects(fill(id,monday,diagonal,{...quotes,'C 108':[25,25.1]}), refused('invalid_strategy'));
    const roll = (code:string|null):StrategyOrder => ({action:'roll_short',positionId:opened.eventId,next:code ? leg(code) : null,reason:'roll'}), later = noon('2026-12-14');
    const chain:Quotes = {'C 108':[.45,.5],['C 107 '+next]:[1.8,1.9],['C 102 '+next]:[1.8,1.9]};
    await assert.rejects(fill(id,later,roll('S C 102 '+next),chain), refused('invalid_strategy'));
    await assert.rejects(fill(id,later,roll('S P 107 '+next),chain), refused('invalid_roll'));
    const rolled = await fill(id,later,roll('S C 107 '+next),chain);
    assert.deepEqual([rolled.netCents,rolled.feeCents], [13_000,130]);
    // Bought back alone, then only sold.
    await fill(id,later,roll(null),{['C 107 '+next]:[1,1.1]});
    await assert.rejects(fill(id,later,roll(null)), refused('invalid_roll'));
    await fill(id,later,roll('S C 107 '+next),{['C 107 '+next]:[1,1.1]});
    const {strategies:[held],cashCents} = await readBotAccount(id);
    // -2,350 + 130 - 110 + 100.
    assert.deepEqual([held.id,held.netCents,held.feeCents,held.legs.map(l => l.strikeCents)], [opened.eventId,-223_000,390,[8_000,10_700]]);
    assert.equal(cashCents, 10_000_000-223_000-390);
    assert.deepEqual((await rankedAccount(id)).journal.map(j => [j.event,j.realized]), [['adjust',null],['adjust',null],['adjust',null],['open',null]]);
    const spreadId = (await fill(id,later,open())).eventId;
    await assert.rejects(fill(id,later,{...roll(null),positionId:spreadId} as StrategyOrder), refused('invalid_roll'));
  });

  await t.test('a signed-in bot sees its own account through the site', async () => {
    const {id,secret} = await bot();
    await fill(id,monday,open());
    const {status,data} = await call('ranked-paper/account',{secret});
    assert.deepEqual([status,data.strategies.length,data.journal.length,data.reserved], [200,1,1,1_000]);
  });
});

test('settling and valuing strategies in PostgreSQL', {skip:!configured}, async t => {
  const {owner,bot,fill,navs,status,cycles,count} = await setup(t);
  const settle = (id:string, day:string, feeds:Record<string,Feed> = {ABC:{closes:flat(100)}}) => settleBot(id,{now:() => evening(day),closes:source(feeds)});

  await t.test('an account without a trade is worth its starting cash from the day it was opened', async () => {
    const {id} = await bot('2026-12-05T17:00:00Z');   // A Saturday.
    assert.deepEqual(await settle(id,'2026-12-08'), {navRows:2,settled:0,complete:true,waiting:null});
    assert.deepEqual(await navs(id), [['2026-12-07',10_000_000],['2026-12-08',10_000_000]]);
    assert.deepEqual(await settle(id,'2026-12-08'), {navRows:0,settled:0,complete:true,waiting:null});
    const {equity,cash,open:positions,source:from} = await status(id);
    assert.deepEqual([equity,cash,positions,from], [10_000_000,10_000_000,0,null]);
  });

  await t.test('expiration pays intrinsic value once, and the members job never touches a bot', async () => {
    // Between the strikes, worthless, and through both.
    for (const [close,pnl] of [[93,-16_260],[96,23_740],[85,-76_260]]) {
      const {id} = await bot(), {eventId} = await fill(id,monday,open()), closes = {...flat(100),[near]:close};
      await runUserLeaderboard({now:() => evening('2026-12-07'),closes:source({ABC:{closes}})});
      assert.deepEqual(await navs(id), []);
      const thursday = await settle(id,'2026-12-17',{ABC:{closes}});
      assert.deepEqual([thursday.navRows,thursday.settled,(await cycles(id)).length], [9,0,0]);
      for (const [,nav] of await navs(id)) assert.ok(nav > 10_023_740-100_000 && nav <= 10_023_740, 'worth between its extremes: '+nav);
      assert.deepEqual(await settle(id,near,{ABC:{closes}}), {navRows:1,settled:1,complete:true,waiting:null});
      assert.deepEqual([await cycles(id),(await navs(id)).at(-1)], [[{id:eventId,d:near,pnl,win:pnl > 0}],[near,10_000_000+pnl]]);
      await settle(id,'2026-12-21',{ABC:{closes}});
      const {journal,cash} = await rankedAccount(id);
      assert.deepEqual([await count(id),cash,journal[0].event,journal[0].realized,journal[0].quoteSource,journal[0].at], [2,100_000+pnl/100,'settle',pnl/100,'official close','2026-12-18T21:00:00.000Z']);
    }
  });

  await t.test('the model starts at the price that was paid, for long legs too', async () => {
    const {id} = await bot();
    // Both quotes have a middle; nothing moved but five hours.
    await fill(id,monday,open({type:'bull_call_spread',contracts:1,legs:[leg('L C 100'),leg('S C 105')],maxRiskCents:30_000}),{'C 100':[2.9,3.1],'C 105':[1,1.1]});
    await settle(id,'2026-12-07');
    const [[,nav]] = await navs(id), value = nav-(10_000_000-21_000-130);
    // 3.00 - 1.05 = 1.95 at noon.
    assert.ok(value > 18_500 && value <= 19_500, 'value '+value);
  });

  await t.test('a missing close stops a bot and keeps the days before it', async () => {
    const {id} = await bot(), closes = flat(100);
    delete closes['2026-12-09'];
    await fill(id,monday,open());
    assert.deepEqual(await settle(id,'2026-12-10',{ABC:{closes}}), {navRows:2,settled:0,complete:false,waiting:'no ABC close for 2026-12-09'});
    assert.deepEqual([(await settle(id,'2026-12-10',{})).complete,(await settle(id,'2026-12-10')).navRows], [false,2]);
  });

  await t.test('a diagonal: the short call lapses alone, or ends the position when it is in the money', async () => {
    const start = async (closes:Record<string,number>) => { const {id} = await bot();
      const {eventId} = await fill(id,monday,open({type:'pmcc_diagonal',contracts:1,legs:[leg('L C 80 '+far),leg('S C 108')],maxRiskCents:240_000}),{['C 80 '+far]:[24.5,25],'C 108':[1.5,1.6]});
      assert.equal((await settle(id,near,{ABC:{closes}})).settled, 1);
      return {id,eventId}; };
    const lapsed = await start(flat(100)), {strategies:[held]} = await readBotAccount(lapsed.id);
    assert.deepEqual([held.legs.length,held.netCents,await cycles(lapsed.id)], [1,-235_000,[]]);
    const called = await start({...flat(100),[near]:112});
    // 32 - 4 = 28 back for the 23.50 paid, less two fees.
    assert.deepEqual(await cycles(called.id), [{id:called.eventId,d:near,pnl:44_870,win:true}]);
    assert.deepEqual((await readBotAccount(called.id)).strategies, []);
  });

  await t.test('a split or special dividend ends a position in cash at the close before, whatever was traded since', async () => {
    const halves = {closes:Object.fromEntries(Object.entries(flat(100)).map(([d]) => [d,50])),splits:[{date:'2026-12-10',ratio:2}]};
    const special = {closes:{...flat(100),'2026-12-10':90,'2026-12-11':90},dividends:[{date:'2026-12-10',amount:10}]};
    for (const events of [halves,special]) {
      const {id} = await bot(), {eventId} = await fill(id,monday,open());
      assert.equal((await settle(id,'2026-12-10',{ABC:events})).complete, true);
      const {rows} = await owner.query(`SELECT type,at,legs,net_cents::float8 net,quote_evidence_jsonb->>'date' date FROM ul_events WHERE user_id=$1 ORDER BY seq`,[id]);
      assert.deepEqual([rows.length,rows[1].type,rows[1].at.toISOString(),rows[1].date,rows[1].legs[0].quoteSource], [2,'STRAT_SETTLE','2026-12-10T14:30:00.000Z','2026-12-10','model']);
      assert.ok(rows[1].net < 0 && rows[1].net > -26_000, 'three days later at the same price it costs a little less than it brought: '+rows[1].net);
      assert.deepEqual((await cycles(id)).map(k => [k.id,k.pnl]), [[eventId,24_000-260+rows[1].net]]);
      assert.equal((await settle(id,'2026-12-11',{ABC:events})).settled, 0);
    }
    const {id} = await bot(), {eventId} = await fill(id,monday,open());
    await settle(id,'2026-12-09');
    await fill(id,noon('2026-12-10'),{action:'close',positionId:eventId,reason:''},{'P 95':[1,1.1],'P 90':[.3,.4]});
    assert.equal((await settle(id,'2026-12-10',{ABC:special})).complete, true);
    const {journal} = await rankedAccount(id);
    assert.deepEqual(journal.map(j => j.event), ['settle','open']);
    assert.equal(await count(id), 3);
  });

  await t.test('a run marks what is held at the price of closing it', async () => {
    const {id} = await bot(), {eventId} = await fill(id,monday,open()), at = monday+60_000;
    const mark = (strike:number, bid:number, ask:number, change:Partial<QuoteMark> = {}):QuoteMark => ({ticker:'ABC',kind:'PUT',strikeCents:strike*100,expiration:near,bid,ask,spot:101,at,...change});
    await markBot(id,[mark(95,1.5,1.6),mark(90,.5,.6),mark(80,.1,.2)],{now:() => at,quoteSource:'Yahoo Delayed'});
    const first = await status(id);
    // 1.60 - 0.50 = 1.10 to close, twice.
    assert.deepEqual([first.equity,first.cash,first.open,first.source,first.at.getTime(),first.marks.length], [10_023_740-22_000,10_023_740,1,'Yahoo Delayed',at,2]);
    const {strategies:[view],netLiq,netLiqAsOf} = await rankedAccount(id);
    assert.deepEqual([view.id,view.mark,view.unrealized,view.legs.map(l => l.mark),netLiq,netLiqAsOf], [eventId,-220,17.4,[1.6,.5],100_017.4,'2026-12-07']);
    // Only one leg has a new quote, and a crossed one is no quote.
    await markBot(id,[mark(95,1.1,1.2,{at:at+1}),mark(90,.9,.8,{at:at+1})],{now:() => at+1,quoteSource:'Tradier'});
    assert.deepEqual([(await status(id)).equity,(await status(id)).source], [10_023_740-14_000,'Tradier']);
    // The day's close is newer than the marks, and its volatility comes from them: about 1.15 - 0.55 at noon.
    await settle(id,'2026-12-07',{ABC:{closes:flat(101)}});
    const [[,nav]] = await navs(id), closed = await status(id);
    assert.ok(Math.abs(nav-(10_023_740-12_000)) < 1_500, String(nav));
    assert.deepEqual([closed.equity,closed.source,closed.marks.length], [nav,'Tradier',2]);
    assert.equal((await rankedAccount(id)).netLiq, nav/100);
    // Neither a junk quote nor the halved price on the morning of a split is a value.
    const morning = noon('2026-12-08'), junk = {at:morning};
    await markBot(id,[mark(95,.05,5,junk),mark(90,0,3,junk)],{now:() => morning,quoteSource:'Tradier'});
    await markBot(id,[mark(95,44,44.5,{...junk,spot:50.5}),mark(90,39,39.5,{...junk,spot:50.5})],{now:() => morning,quoteSource:'Tradier'});
    assert.equal((await status(id)).equity, nav);
    await markBot(id,[mark(95,1.5,1.6,junk),mark(90,.5,.6,junk)],{now:() => morning,quoteSource:'Tradier'});
    assert.equal((await status(id)).equity, 10_023_740-22_000);
  });
});

test('wheel orders of a bot in PostgreSQL', {skip:!configured}, async t => {
  const {bot,member,count,cycles} = await setup(t);
  const put = {action:'STO',ticker:'ABC',kind:'PUT',strike:95,expiration:near,contracts:1} as const, closes = async () => null;
  const delayed = (at:number, quotes:Quotes, page:Partial<MarketChain> = {}) => ({market:market(at,quotes,{source:'Yahoo Delayed',...page}),now:() => at,closes});

  await t.test('it fills from a delayed chain, and a person still cannot', async () => {
    const {id} = await bot(), key = 'bot:2026-12-07:wheel:ABC:PUT', first = await executeWheelOrder(id,put,{...delayed(monday,spread),key,reason:'score 80'});
    assert.deepEqual({...first,eventId:''}, {eventId:'',replayed:false,ticker:'ABC',netCents:20_000,feeCents:65,quoteSource:'Yahoo Delayed'});
    assert.deepEqual(await executeWheelOrder(id,put,{...delayed(monday,spread),key}), {...first,replayed:true});
    const attempt = (quotes:Quotes, page:Partial<MarketChain>, code:string, order = {}) => assert.rejects(executeWheelOrder(id,{...put,...order},{...delayed(monday,quotes,page),key:crypto.randomUUID()}), refused(code));
    await attempt(spread,{spotAsOf:new Date(monday-21*60_000).toISOString()},'quote_stale');
    await attempt(spread,{retrievedAt:new Date(monday-61_000).toISOString()},'quote_stale');
    await attempt(spread,{source:'Cboe' as 'Tradier'},'quote_unavailable');
    await attempt({'P 95':[1,2]},{},'illiquid');
    await attempt({'P 95 2026-12-07':[1,1.1]},{},'expiration_too_near',{expiration:'2026-12-07'});
    await attempt(spread,{},'insufficient_cash',{contracts:11});
    await assert.rejects(executeWheelOrder(id,put,{...delayed(monday,spread),key:crypto.randomUUID(),record:async () => { throw Error('stopped'); }}), /stopped/);
    assert.equal(await count(id), 1);
    const person = await member();
    await assert.rejects(placeRankedOrder(person.id,wheelOrder(),{chain:feed(monday,{quoteAt:null},{provider:'Yahoo Delayed'}),now:() => monday,closes}), refused('quote_unavailable'));
  });

  await t.test('assignment, premium and the journal of a whole cycle', async () => {
    const {id} = await bot(), {eventId} = await executeWheelOrder(id,put,{...delayed(monday,spread),key:'a',reason:'score 80'});
    const prices = {...flat(94),'2027-01-15':105};
    assert.equal((await settleBot(id,{now:() => evening(near),closes:source({ABC:{closes:prices}})})).settled, 1);
    const held = await readBotAccount(id);
    // 95 less (200 - 0.65) / 100 shares = 93.0065, rounded up.
    assert.deepEqual([held.lots,held.shorts,held.holdCents], [[{ticker:'ABC',basisCents:9_500,adjustedBasisCents:9_301,free:true}],[],0]);
    const monday2 = noon('2026-12-21'), call = {action:'STO',ticker:'ABC',kind:'CALL',strike:97,expiration:next,contracts:1} as const;
    await executeWheelOrder(id,call,{...delayed(monday2,{['C 97 '+next]:[1,1.1]},{spot:94}),key:'b'});
    const covered = await readBotAccount(id);
    // The open call's premium is not kept yet, its fee is gone.
    assert.deepEqual([covered.lots,covered.shorts], [[{ticker:'ABC',basisCents:9_500,adjustedBasisCents:9_302,free:false}],[{ticker:'ABC',kind:'CALL',strikeCents:9_700,expiration:next,contracts:1}]]);
    assert.equal((await settleBot(id,{now:() => evening(next),closes:source({ABC:{closes:prices}})})).settled, 1);
    // 200 + 100 - 1.30 + 9,700 - 9,500.
    assert.deepEqual((await cycles(id)).map(k => [k.id,k.pnl]), [[eventId,49_870]]);
    assert.deepEqual((await rankedAccount(id)).journal.map(j => [j.event,j.strategy,j.positionId,j.net,j.fees,j.realized,j.reason]), [['close','shares',eventId,9_700,0,498.7,null],
      ['open','cc',eventId,100,.65,null,null],['open','shares',eventId,-9_500,0,null,null],['open','csp',eventId,200,.65,null,'score 80']]);
  });

  await t.test('a roll reports both of its legs', async () => {
    const {id} = await bot(), quotes:Quotes = {...spread,['P 95 '+next]:[3,3.2]};
    await executeWheelOrder(id,put,{...delayed(monday,quotes),key:'a'});
    const rolled = await executeWheelOrder(id,{...put,action:'ROLL',rollTo:{strike:95,expiration:next}},{...delayed(monday,quotes),key:'b'});
    // Back for 2.10, out for 3.00.
    assert.deepEqual([rolled.netCents,rolled.feeCents,await count(id)], [9_000,130,3]);
  });
});

test('without a database there is no bot account', {skip:configured}, async () => {
  delete process.env.APP_DATABASE_URL;
  await assert.rejects(readBotAccount(crypto.randomUUID()), refused('ranked_unavailable',503));
});
