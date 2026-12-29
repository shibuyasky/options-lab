// Dividends, splits, holidays and interrupted runs in the Ranked Paper ledger. The database cases need the LEADERBOARD_ variables.
import test from 'node:test';
import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {appPool} from '../src/db.ts';
import {createHealthCheck} from '../src/health.ts';
import {marketDataEngine,publicMarketEngine} from '../src/services/marketDataEngine.ts';
import {placeRankedOrder,rankedAccount,replay} from '../src/services/rankedPaper.ts';
import type {LedgerEvent} from '../src/services/rankedPaper.ts';
import {AccountError} from '../src/services/userAuthStore.ts';
import {finishedSession,runUserLeaderboard,yahooCloses} from '../src/services/userLeaderboard.ts';
import type {CloseSource} from '../src/services/userLeaderboard.ts';
import {aggregateCycles} from '../src/services/userLeaderboardScoring.ts';
import {configured,feed,leaderboardDatabase,order,place} from './leaderboardDatabase.ts';

const at = (iso:string) => new Date(iso);
const event = (type:LedgerEvent['type'], when:string, change:Partial<LedgerEvent> = {}):LedgerEvent => ({id:crypto.randomUUID(),type,ticker:'ABC',kind:'PUT',
  strikeCents:10_000,expiration:'2026-12-11',contracts:1,priceCents:0,feeCents:0,rollOf:null,evidence:{},at:at(when),...change});

test('a dividend is cycle profit and leaves the shares alone', () => {
  const sold = event('STO','2026-12-07T16:00:00Z',{priceCents:200}), assigned = event('ASSIGN','2026-12-11T21:00:00Z');
  const paid = event('DIVIDEND','2026-12-14T14:30:00Z',{priceCents:2_575,evidence:{date:'2026-12-14',cycleId:sold.id}});
  const call = {kind:'CALL',strikeCents:9_990,expiration:'2026-12-18'} as const;
  const state = replay([sold,assigned,paid]);
  // 100,000 + 200 - 10,000 + 25.75.
  assert.deepEqual([state.cash,state.lots.length], [9_022_575,1]);
  // 200 - 10,000 + 25.75 + 9,990 = 215.75.
  const all = [sold,assigned,paid,event('STO','2026-12-14T16:00:00Z',call),event('CALLED','2026-12-18T21:00:00Z',call)];
  assert.deepEqual(aggregateCycles(replay(all).cycles), [{id:sold.id,status:'closed',pnl:215.75,win:true}]);
});

test('a 4-for-1 split keeps cash, collateral, cost, cover and cycles', () => {
  const put = event('STO','2026-12-07T16:00:00Z',{priceCents:200,evidence:{iv:.3}}), assigned = event('ASSIGN','2026-12-11T21:00:00Z');
  const call = event('STO','2026-12-14T16:00:00Z',{kind:'CALL',strikeCents:11_000,expiration:'2026-12-18',priceCents:100,evidence:{bid:1,ask:1.2,spot:90}});
  const other = event('STO','2026-12-14T16:00:01Z',{strikeCents:9_050,expiration:'2026-12-18',priceCents:210,evidence:{iv:.5}});
  // Sold after the bell on the split day, at new strikes, but numbered before the job recorded the split.
  const later = event('STO','2026-12-16T16:00:00Z',{strikeCents:2_000,expiration:'2026-12-18',priceCents:50});
  const split = event('SPLIT','2026-12-16T14:30:00Z',{contracts:4,evidence:{date:'2026-12-16'}});
  const before = replay([put,assigned,call,other]), after = replay([put,assigned,call,other,later,split]);
  assert.equal(after.cash, before.cash+5_000);
  assert.equal(after.reserved, before.reserved+200_000+200, '90.50 / 4 rounds to 22.63, as listed options do');
  assert.deepEqual([after.lots.length,after.lots.every(l => l.covered && l.basisCents === 2_500)], [4,true]);
  assert.deepEqual(after.units.map(u => u.strikeCents), [2_750,2_750,2_750,2_750,2_263,2_263,2_263,2_263,2_000]);
  assert.equal(new Set(after.units.filter(u => u.kind === 'CALL').map(u => u.lot)).size, 4, 'each new call covers its own 100 shares');
  assert.deepEqual(after.quotes.get('ABC CALL 2750 2026-12-18'), {mid:.275,bid:.25,spot:22.5,at:call.at.getTime()});
  const called = event('CALLED','2026-12-18T21:00:00Z',{kind:'CALL',strikeCents:2_750,expiration:'2026-12-18',contracts:4});
  const done = replay([put,assigned,call,later,split,called]);
  assert.equal(done.lots.length, 0);
  // 200 - 10,000 + 100 + 4 x 2,750 = 1,300, the same as without a split.
  assert.deepEqual(aggregateCycles(done.cycles)[0], {id:put.id,status:'closed',pnl:1_300,win:true});
});

test('a strike lowered onto the old value of another keeps its own quote', () => {
  const sold = (strikeCents:number, bid:number) => event('STO','2026-12-07T16:00:00Z',{strikeCents,priceCents:bid*100,evidence:{bid,ask:bid*1.1,spot:90}});
  for (const pair of [[sold(8_500,2),sold(7_500,1)],[sold(7_500,1),sold(8_500,2)]]) {
    const {quotes} = replay([...pair,event('ADJUST','2026-12-10T14:30:00Z',{priceCents:1_000,evidence:{date:'2026-12-10'}})]);
    assert.deepEqual([7_500,6_500].map(strike => { const q = quotes.get(`ABC PUT ${strike} 2026-12-11`)!; return [q.bid,q.spot]; }), [[2,80],[1,80]]);
  }
  for (const pair of [[sold(10_000,2),sold(5_000,1)],[sold(5_000,1),sold(10_000,2)]]) {
    const {quotes} = replay([...pair,event('SPLIT','2026-12-10T14:30:00Z',{contracts:2,evidence:{date:'2026-12-10'}})]);
    assert.deepEqual([5_000,2_500].map(strike => quotes.get(`ABC PUT ${strike} 2026-12-11`)!.bid), [1,.5]);
  }
});

test('a session is finished 30 minutes after its own close, on half days, holidays and both sides of a clock change', () => {
  for (const [now,date] of [
    ['2026-12-24T18:29:00Z','2026-12-23'],['2026-12-24T18:30:00Z','2026-12-24'],   // closes 13:00 New York
    ['2026-12-25T22:00:00Z','2026-12-24'],['2026-12-28T21:29:00Z','2026-12-24'],['2026-12-28T21:30:00Z','2026-12-28'],
    ['2026-11-27T18:30:00Z','2026-11-27'],
    ['2026-10-30T20:30:00Z','2026-10-30'],['2026-11-02T20:30:00Z','2026-10-30'],['2026-11-02T21:30:00Z','2026-11-02'],   // clocks go back 1 November
    ['2027-03-12T20:30:00Z','2027-03-11'],['2027-03-12T21:30:00Z','2027-03-12'],['2027-03-15T20:30:00Z','2027-03-15'],   // clocks go forward 14 March
  ]) assert.equal(finishedSession(Date.parse(now)).date, date, now);
});

test('Yahoo closes, splits and dividends are read by New York date', async t => {
  t.mock.method(console,'info',() => {});
  const seen:URL[] = [], stamp = (iso:string) => Date.parse(iso)/1000;
  // NVDA in June 2024: 10-for-1 on the 10th, and a dividend on the 11th.
  const events = {splits:{a:{date:stamp('2024-06-10T13:30:00Z'),numerator:10,denominator:1}},dividends:{b:{date:stamp('2024-06-11T13:30:00Z'),amount:.01}}};
  const source = (change = {}) => yahooCloses((async (url:URL) => { seen.push(url); return Response.json({chart:{result:[{timestamp:[stamp('2024-06-07T13:30:00Z'),stamp('2024-06-10T13:30:00Z'),stamp('2024-06-11T13:30:00Z')],
    indicators:{quote:[{close:[120.888,121.79,null]}]},events:{...events,...change}}]}}); }) as unknown as typeof fetch);
  assert.deepEqual(await source()('NVDA','2024-06-07','2024-06-11'), {closes:{'2024-06-07':120.888,'2024-06-10':121.79},
    splits:[{date:'2024-06-10',ratio:10}],dividends:[{date:'2024-06-11',amount:.01}]});
  assert.equal(seen[0].searchParams.get('events'), 'div,split');
  assert.equal(await source({splits:{a:{date:stamp('2024-06-10T13:30:00Z')}}})('NVDA','2024-06-07','2024-06-11'), null, 'a split without a ratio is not guessed');
});

type Feed = {closes:Record<string,number>;splits?:{date:string;ratio:number}[];dividends?:{date:string;amount:number}[]};
const source = (byTicker:Record<string,Feed>):CloseSource => async ticker => byTicker[ticker] ? {splits:[],...byTicker[ticker]} : null;
const monday = Date.parse('2026-12-07T16:00:00Z'), evening = (day:string) => Date.parse(day+'T22:00:00Z');
const week = {'2026-12-07':100,'2026-12-08':98,'2026-12-09':96,'2026-12-10':94,'2026-12-11':90};
/** What the feed shows once a split is listed: everything before it divided. */
const divided = (closes:Record<string,number>, by:number) => Object.fromEntries(Object.entries(closes).map(([d,c]) => [d,c/by]));

async function setup(t:TestContext) {
  const db = await leaderboardDatabase(t), {owner} = db;
  /** Clears the lease as a crashed worker would leave it once it ran out. */
  const job = async (day:string, feeds:Record<string,Feed>) => {
    await owner.query("UPDATE ul_job_checkpoints SET lease_until=now()-interval '1 second'");
    return runUserLeaderboard({now:() => evening(day),closes:source(feeds)});
  };
  /** Sells the ABC 100 put on Monday for 2.10; it is assigned on Friday at 90. Cash is then 90,209.35. */
  const assigned = async (feeds:Feed = {closes:week}) => {
    const m = await db.member();
    await place(m.id,monday,{ticker:'ABC',strike:100,expiration:'2026-12-11'});
    assert.equal((await job('2026-12-11',{ABC:feeds})).skipped, 0);
    return m;
  };
  const navs = async (id:string) => Object.fromEntries((await owner.query(`SELECT nav_date::text d,nav_cents::float8/100 nav,flow_cents::int flow FROM ul_daily_nav WHERE user_id=$1 ORDER BY 1`,[id]))
    .rows.map(r => { assert.equal(r.flow, 0, 'nothing is ever booked as a deposit'); return [r.d,r.nav]; }));
  const actions = async (id:string) => (await owner.query(`SELECT type,contracts,price_cents price,quote_evidence_jsonb->>'date' date FROM ul_events
    WHERE user_id=$1 AND type IN ('DIVIDEND','SPLIT','ADJUST') ORDER BY seq`,[id])).rows;
  return {...db,job,assigned,navs,actions};
}

test('dividends in PostgreSQL', {skip:!configured}, async t => {
  const {job,assigned,navs,actions,owner,call,member} = await setup(t);

  await t.test('shares held at the ex-date are paid once, whatever runs beside or after', async () => {
    const closes = {...week,'2026-12-14':89.75,'2026-12-15':89.75};
    // Friday's is not theirs: the shares arrived at that day's close. Monday's is 0.2575 a share.
    const dividends = [{date:'2026-12-11',amount:4},{date:'2026-12-14',amount:.2575},{date:'2026-12-16',amount:9}];
    const m = await assigned({closes:week,dividends:dividends.slice(0,1)});
    assert.deepEqual(await actions(m.id), []);
    let waiting = 0, release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow:CloseSource = async (...args) => { if (++waiting === 2) release(); await gate; return source({ABC:{closes,dividends}})(...args); };
    const run = () => runUserLeaderboard({now:() => evening('2026-12-14'),closes:slow});
    const one = run();
    while (!waiting) await new Promise(resolve => setTimeout(resolve,5));
    await owner.query("UPDATE ul_job_checkpoints SET lease_until=now()-interval '1 second'");
    assert.deepEqual((await Promise.all([one,run()])).map(r => [r.status,r.skipped]), [['ok',0],['ok',0]]);
    await job('2026-12-14',{ABC:{closes,dividends}});
    await job('2026-12-15',{ABC:{closes,dividends}});
    assert.deepEqual(await actions(m.id), [{type:'DIVIDEND',contracts:1,price:2_575,date:'2026-12-14'}]);
    const nav = await navs(m.id);
    // The price fell by a quarter and 0.2575 came in, so the day is up 0.75.
    assert.deepEqual([nav['2026-12-11'],nav['2026-12-14'],nav['2026-12-15']], [99_209.35,99_210.10,99_210.10]);
    const {data} = await call('ranked-paper/account',{secret:m.secret});
    assert.deepEqual([data.cash,data.netLiq], [90_235.1,99_210.1]);
    assert.deepEqual(data.recent.map((r:{type:string}) => r.type), ['ASSIGN','STO'], 'orders and settlements only, as before');
    assert.deepEqual(data.corporateActions.map(({id:_,...a}:{id:string}) => a), [{type:'DIVIDEND',ticker:'ABC',date:'2026-12-14',shares:100,cash:25.75,ratio:null,strikeCut:null,settledAt:null}]);
  });

  await t.test('one listed a day late counts on the day it is seen, even when the shares have left', async () => {
    const m = await assigned();
    const later = {...week,'2026-12-14':90,'2026-12-15':90,'2026-12-18':101,'2026-12-16':90,'2026-12-17':90,'2026-12-21':101};
    await job('2026-12-14',{ABC:{closes:later}});
    await place(m.id,Date.parse('2026-12-15T16:00:00Z'),{ticker:'ABC',kind:'CALL',strike:100,expiration:'2026-12-18'});
    await job('2026-12-18',{ABC:{closes:later}});
    assert.deepEqual((await rankedAccount(m.id)).shares, []);
    await job('2026-12-21',{ABC:{closes:later,dividends:[{date:'2026-12-18',amount:.5},{date:'2026-12-21',amount:7}]}});
    assert.deepEqual(await actions(m.id), [{type:'DIVIDEND',contracts:1,price:5_000,date:'2026-12-18'}]);
    const nav = await navs(m.id);
    assert.equal(Math.round((nav['2026-12-21']-nav['2026-12-18'])*100), 5_000);
  });

  await t.test('before migration 018 nothing breaks, and the dividend follows once it has run', async () => {
    const swap = async (types:string, names:string) => { await owner.query('ALTER TABLE ul_events DROP CONSTRAINT ul_events_type_check');
      await owner.query(`ALTER TABLE ul_events ADD CONSTRAINT ul_events_type_check CHECK (type IN (${types}))`); await owner.query('ALTER TABLE '+names); };
    const missing = 'ul_names RENAME TO ul_names_later', present = 'ul_names_later RENAME TO ul_names';
    const old = "'STO','BTC','EXPIRE','ASSIGN','CALLED'";
    await owner.query('TRUNCATE ul_accounts CASCADE');
    const closes = {...week,'2026-12-14':90,'2026-12-15':90,'2026-12-16':45}, dividends = [{date:'2026-12-14',amount:1}];
    await swap(old,missing);
    const m = await assigned();
    try {
      assert.deepEqual([(await job('2026-12-14',{ABC:{closes,dividends}})).skipped,await actions(m.id)], [0,[]]);
      const halves = {closes:{...divided(closes,2),'2026-12-16':45},dividends:[{date:'2026-12-14',amount:.5}],splits:[{date:'2026-12-16',ratio:2}]};
      const paused = await job('2026-12-16',{ABC:halves});
      assert.deepEqual([paused.status,paused.navRows,paused.skipped], ['ok',1,1], 'Tuesday is recorded, the split day waits');
      await swap(old+",'DIVIDEND','SPLIT','ADJUST'",present);
      assert.equal((await job('2026-12-16',{ABC:halves})).skipped, 0);
    } finally {
      // Only if the test stopped half way.
      if ((await owner.query("SELECT to_regclass('public.ul_names_later') t")).rows[0].t) await swap(old+",'DIVIDEND','SPLIT','ADJUST'",present);
    }
    assert.deepEqual((await actions(m.id)).map(a => [a.type,a.contracts,a.price]), [['SPLIT',2,0],['DIVIDEND',1,10_000]]);
    assert.equal((await navs(m.id))['2026-12-16'], 99_309.35);
  });

  await t.test('a member is refused without a time stamp, and is told nothing about any feed', async t => {
    const now = Date.parse('2026-12-16T16:00:00Z'), m = await member();
    t.mock.timers.enable({apis:['Date'],now});
    const owners = t.mock.method(marketDataEngine,'chain',feed(now) as unknown as typeof marketDataEngine.chain);
    t.mock.method(publicMarketEngine,'chain',feed(now,{quoteAt:null}) as unknown as typeof publicMarketEngine.chain);
    const {status,data} = await call('ranked-paper/orders',{method:'POST',secret:m.secret,body:order()});
    assert.deepEqual([status,data.code,Object.keys(data).sort()], [422,'quote_unavailable',['code','error','requestId']]);
    assert.match(data.error, /^Not filled\. .*time stamp/);
    assert.doesNotMatch(JSON.stringify(data), /tradier|yahoo|cboe|owner|2\.1|510/i);
    assert.equal(owners.mock.callCount(), 0);
  });

  await t.test('hour-old Greeks never refuse a fresh quote, are saved with their own time, and never excuse an old quote', async () => {
    const now = Date.parse('2026-12-16T16:00:00Z'), m = await member(), greeksAt = new Date(now-60*60_000).toISOString();
    const {order:filled} = await place(m.id,now,{},{greeksAt});
    const {rows} = await owner.query('SELECT quote_evidence_jsonb AS evidence FROM public.ul_events WHERE id=$1',[filled.id]);
    assert.deepEqual([rows[0].evidence.greeksAt,rows[0].evidence.quoteAt], [greeksAt,new Date(now-10_000).toISOString()]);
    await assert.rejects(place(m.id,now,{},{greeksAt:new Date(now).toISOString(),quoteAt:new Date(now-61_000).toISOString()}), {code:'quote_stale'});
  });
});

test('splits in PostgreSQL', {skip:!configured}, async t => {
  const {job,assigned,navs,actions,owner,call} = await setup(t);
  const tuesday = Date.parse('2026-12-15T16:00:00Z');
  const closes = {...week,'2026-12-14':90,'2026-12-15':90};
  /** 100 shares at 90 under a 100 call, and a short 80 put. */
  const holder = async () => {
    const m = await assigned();
    await job('2026-12-14',{ABC:{closes}});
    await place(m.id,tuesday,{ticker:'ABC',kind:'CALL',strike:100,expiration:'2026-12-18'});
    await place(m.id,tuesday,{ticker:'ABC',strike:80,expiration:'2026-12-18'});
    return m;
  };

  await t.test('2-for-1: the value carries on, contracts double, and one job records it', async () => {
    const m = await holder();
    const after = {closes:{...divided(closes,2),'2026-12-16':45,'2026-12-17':45,'2026-12-18':45},splits:[{date:'2026-12-16',ratio:2}]};
    await Promise.all([job('2026-12-16',{ABC:after}),job('2026-12-16',{ABC:after})]);
    await job('2026-12-16',{ABC:after});
    assert.deepEqual((await actions(m.id)).map(a => [a.type,a.contracts,a.date]), [['SPLIT',2,'2026-12-16']]);
    const nav = await navs(m.id), account = await rankedAccount(m.id);
    assert.ok(Math.abs(nav['2026-12-16']-nav['2026-12-15']) < 150, `${nav['2026-12-15']} then ${nav['2026-12-16']}`);
    assert.equal(account.netLiq, nav['2026-12-16']);
    assert.equal(account.reserved, 8_000);
    assert.deepEqual(account.shares, [{ticker:'ABC',shares:200,available:0,costBasis:50}]);
    assert.deepEqual(account.positions.map(p => [p.kind,p.strike,p.contracts,p.entryPrice]), [['CALL',50,2,1.05],['PUT',40,2,1.05]]);
    // The feed moves its date by a day: still one split.
    await job('2026-12-17',{ABC:{closes:{...after.closes,'2026-12-16':22.5},splits:[{date:'2026-12-17',ratio:2}]}});
    assert.equal((await actions(m.id)).length, 1);
    // Friday at 45 both expire, against the new strikes.
    assert.equal((await job('2026-12-18',{ABC:after})).settled, 2);
    const end = await rankedAccount(m.id);
    // 90,209.35 + 2 x 209.35 + 200 shares at 45.
    assert.deepEqual([end.positions,end.cash,end.netLiq], [[],90_628.05,99_628.05]);
  });

  await t.test('a 3-for-2, a 1-for-10 and a spin-off settle the ticker in cash at the close before, and the account goes on', async () => {
    for (const ratio of [1.5,.1,1.253]) {
      const m = await holder();
      const after = {closes:{...divided(closes,ratio),'2026-12-16':90/ratio,'2026-12-17':90/ratio},splits:[{date:'2026-12-16',ratio}]};
      // An account that an older release paused over this continues by itself.
      await owner.query("UPDATE ul_accounts SET paused='stopped' WHERE user_id=$1",[m.id]);
      await assert.rejects(place(m.id,Date.parse('2026-12-16T16:00:00Z'),{ticker:'ABC',strike:80}), (e:unknown) => e instanceof AccountError && e.code === 'account_paused');
      await Promise.all([job('2026-12-16',{ABC:after}),job('2026-12-16',{ABC:after})]);
      assert.equal((await job('2026-12-17',{ABC:after})).skipped, 0);
      assert.deepEqual(await actions(m.id), [{type:'SPLIT',contracts:1,price:9_000,date:'2026-12-16'}], String(ratio));
      const {status,data} = await call('ranked-paper/account',{secret:m.secret}), nav = await navs(m.id);
      assert.deepEqual([status,data.paused,data.positions,data.shares,data.reserved], [200,null,[],[],0]);
      assert.equal(nav['2026-12-14'], 99_209.35, 'the days before it are valued at what was quoted then');
      assert.deepEqual([nav['2026-12-16'],nav['2026-12-17'],data.cash], [nav['2026-12-15'],nav['2026-12-15'],nav['2026-12-15']], 'it neither earns nor costs anything');
      assert.deepEqual(data.corporateActions.map(({id:_,...a}:{id:string}) => a), [{type:'SPLIT',ticker:'ABC',date:'2026-12-16',shares:null,cash:null,ratio:null,strikeCut:null,settledAt:90}]);
      // The assigned shares are a loss, the 80 put a cycle of its own.
      const cycles = (await owner.query('SELECT closed_on::text AS day,pnl_cents::int AS pnl,win FROM ul_closed_cycles WHERE user_id=$1 ORDER BY pnl_cents',[m.id])).rows;
      assert.deepEqual(cycles.map(c => [c.day,c.win]).slice(0,1), [['2026-12-16',false]]);
      assert.equal(cycles.length, 2);
      assert.equal(cycles.reduce((sum,c) => sum+c.pnl,0), Math.round((data.cash-100_000)*100), 'every cent belongs to a cycle');
      await place(m.id,Date.parse('2026-12-17T16:00:00Z'),{ticker:'ABC',strike:80});
      await owner.query('DELETE FROM app_users WHERE id=$1',[m.id]);
    }
  });

  await t.test('a split the feed has not listed waits for it for five sessions, and any other crash for one', async () => {
    await owner.query('TRUNCATE ul_accounts, ul_job_checkpoints CASCADE');
    const m = await holder();
    const jump = {...closes,'2026-12-16':45,'2026-12-17':45};
    await job('2026-12-15',{ABC:{closes}});
    // Neither is safe to settle from: a raw jump, and a rewritten history without the reason for it.
    for (const unlisted of [jump,{...divided(closes,2),'2026-12-16':45}])
      assert.equal((await job('2026-12-16',{ABC:{closes:unlisted}})).skipped, 1);
    assert.equal(Object.keys(await navs(m.id)).at(-1), '2026-12-15');
    // Meanwhile the old 100 call cannot be bought back for the price of today's far 100 strike.
    await assert.rejects(placeRankedOrder(m.id,order({action:'BTC',ticker:'ABC',kind:'CALL',strike:100,expiration:'2026-12-18'}),
      {chain:feed(Date.parse('2026-12-16T16:00:00Z'),{bid:.01,ask:.02},{spot:45}),now:() => Date.parse('2026-12-16T16:00:00Z')}),
    (e:unknown) => e instanceof AccountError && e.code === 'quote_unavailable');
    const other = {closes:{...divided(closes,2),'2026-12-16':45,'2026-12-17':45},splits:[{date:'2026-12-16',ratio:2}]};
    // Half the price is also what a 2-for-1 looks like. Nothing is settled from it on Friday, and it stands on the fifth session.
    const late = {...jump,'2026-12-18':45,'2026-12-21':45,'2026-12-22':45,'2026-12-23':45};
    for (const day of ['2026-12-17','2026-12-18','2026-12-22']) {
      const run = await job(day,{ABC:{closes:late}});
      assert.deepEqual([run.navRows,run.settled,run.skipped], [0,0,1], day);
    }
    const listed = await holder(), crashed = await job('2026-12-23',{ABC:{closes:late}});
    assert.deepEqual([crashed.skipped,(await actions(m.id)).length,Object.keys(await navs(m.id)).at(-1)], [0,0,'2026-12-23'], 'the feed still says it is a real fall');
    // The same jump, listed on the Friday it would have settled: both contracts expire against the new strikes.
    await owner.query('DELETE FROM app_users WHERE id=ANY($1)',[[m.id,listed.id]]);
    const waited = await holder();
    assert.equal((await job('2026-12-17',{ABC:{closes:jump}})).skipped, 1);
    const onFriday = {...other,closes:{...other.closes,'2026-12-18':45}};
    assert.deepEqual([(await job('2026-12-18',{ABC:onFriday})).skipped,(await actions(waited.id)).length,(await rankedAccount(waited.id)).cash], [0,1,90_628.05]);
    // 90 to 57 is no usual ratio, so one more session is enough.
    await owner.query('DELETE FROM app_users WHERE id=$1',[waited.id]);
    const fallen = await holder(), crash = {...closes,'2026-12-16':57,'2026-12-17':57};
    assert.equal((await job('2026-12-16',{ABC:{closes:crash}})).skipped, 1);
    assert.deepEqual([(await job('2026-12-17',{ABC:{closes:crash}})).skipped,Object.keys(await navs(fallen.id)).at(-1)], [0,'2026-12-17']);
  });
});

test('who gets a dividend, and when, in PostgreSQL', {skip:!configured}, async t => {
  const {job,assigned,navs,actions,owner,member} = await setup(t);
  const noon = (day:string) => Date.parse(day+'T16:00:00Z');
  const next = (price:number, from = 90) => ({...week,'2026-12-14':from,...Object.fromEntries(['2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-21'].map(d => [d,price]))});
  /** One lot of 100 more, with its own cycle, under whatever call follows. */
  const sellCall = (id:string, strike:number, bid:number, contracts = 1, expiration = '2026-12-18', ask = Math.round(bid*101+1)/100) => placeRankedOrder(id,order({ticker:'ABC',kind:'CALL',strike,expiration,contracts}),
    {now:() => noon('2026-12-14'),chain:async (ticker,date) => {
      const page = await feed(noon('2026-12-14'),{bid,ask},{spot:90})(ticker,date);
      return {...page,calls:[{...page.calls[0],strike}]};
    }});
  const paid = async (id:string) => (await actions(id)).filter(a => a.type === 'DIVIDEND').map(a => [a.date,a.contracts,a.price]);

  await t.test('an in-the-money call that would be exercised takes the dividend with it, lot by lot', async () => {
    const m = await member();
    await place(m.id,monday,{ticker:'ABC',strike:100,expiration:'2026-12-11',contracts:9});
    await job('2026-12-11',{ABC:{closes:week}});
    // 70 calls at 20.10 against a price of 90: almost no time value. Five lots are under them, one is under a 95 call, three are free.
    await sellCall(m.id,70,20.1,5);
    await sellCall(m.id,95,.8);
    for (const day of ['2026-12-14','2026-12-15']) await job(day,{ABC:{closes:next(88),dividends:[{date:'2026-12-15',amount:2}]}});
    assert.deepEqual(await paid(m.id), [['2026-12-15',4,20_000]]);
    // All nine covered: the price falls by what the buyer of the call no longer pays, and nobody is given 1,800.
    const n = await member();
    await owner.query('DELETE FROM app_users WHERE id=$1',[m.id]);
    await place(n.id,monday,{ticker:'ABC',strike:100,expiration:'2026-12-11',contracts:9});
    await job('2026-12-11',{ABC:{closes:week}});
    // The ask is far away, so the middle looks like two dollars of time value. The bid says ten cents.
    await sellCall(n.id,70,20.1,9,'2026-12-18',24);
    for (const day of ['2026-12-14','2026-12-15','2026-12-18']) await job(day,{ABC:{closes:next(88),dividends:[{date:'2026-12-15',amount:2}]}});
    const nav = await navs(n.id);
    assert.deepEqual(await paid(n.id), []);
    assert.ok(nav['2026-12-18']-nav['2026-12-11'] < 100, `gained ${nav['2026-12-18']-nav['2026-12-11']}`);
  });

  await t.test('time value above the dividend keeps it', async () => {
    const m = await assigned();
    await sellCall(m.id,89,4,1,'2027-01-15');
    for (const day of ['2026-12-14','2026-12-15']) await job(day,{ABC:{closes:next(89.5),dividends:[{date:'2026-12-15',amount:.5}]}});
    assert.deepEqual(await paid(m.id), [['2026-12-15',1,5_000]]);
  });

  await t.test('a special dividend lowers the strikes, pays everybody and leaves the value alone', async () => {
    const m = await assigned();
    await sellCall(m.id,70,20.1);
    await place(m.id,noon('2026-12-14'),{ticker:'ABC',strike:80,expiration:'2026-12-18'},{bid:.1,ask:.11});
    // 10 of 90, and a quarter of a point on the same day, listed apart.
    const dividends = [{date:'2026-12-15',amount:9.75},{date:'2026-12-15',amount:.25}];
    for (const day of ['2026-12-14','2026-12-15','2026-12-15']) await job(day,{ABC:{closes:next(80),dividends}});
    assert.deepEqual((await actions(m.id)).map(a => [a.type,a.price,a.date]).sort(), [['ADJUST',1_000,'2026-12-15'],['DIVIDEND',100_000,'2026-12-15']]);
    const account = await rankedAccount(m.id), nav = await navs(m.id);
    assert.deepEqual([account.positions.map(p => [p.kind,p.strike]).sort(),account.reserved], [[['CALL',60],['PUT',70]],7_000]);
    assert.ok(Math.abs(nav['2026-12-15']-nav['2026-12-14']) < 30, `${nav['2026-12-14']} then ${nav['2026-12-15']}`);
    // At 80 the put expires and the shares go at 60.
    await job('2026-12-18',{ABC:{closes:next(80),dividends}});
    const end = await rankedAccount(m.id);
    // 90,209.35 + 2,009.35 + 9.35 + 1,000 + 6,000.
    assert.deepEqual([end.shares,end.positions,end.cash], [[],[],99_228.05]);
  });

  await t.test('a contract cannot be closed at its old strike on the morning of a special dividend', async () => {
    const m = await member();
    await place(m.id,noon('2026-12-14'),{ticker:'ABC',strike:80,expiration:'2026-12-18',contracts:2});
    await job('2026-12-14',{ABC:{closes:next(90)}});
    const at = noon('2026-12-15'), close = (amount:number) => placeRankedOrder(m.id,order({action:'BTC',ticker:'ABC',strike:80,expiration:'2026-12-18'}),
      {chain:feed(at,{},{spot:80}),now:() => at,closes:async () => ({closes:{},splits:[],dividends:[{date:'2026-12-15',amount}]})});
    await assert.rejects(close(10), (e:AccountError) => e.code === 'quote_unavailable' && /special dividend.*after the next daily update/.test(e.message));
    // An ordinary fall with an ordinary dividend closes as usual.
    await close(.5);
    assert.equal((await rankedAccount(m.id)).positions[0].contracts, 1);
    await owner.query('DELETE FROM app_users WHERE id=$1',[m.id]);
  });

  await t.test('a special dividend as large as a strike settles the ticker in cash', async () => {
    const m = await assigned();
    await sellCall(m.id,8,82);
    const run = await job('2026-12-15',{ABC:{closes:next(80),dividends:[{date:'2026-12-15',amount:10}]}});
    // 9,000 for the shares at Monday's 90, which still held the dividend. The 8 call goes at its value there, and nothing is paid twice.
    assert.deepEqual([run.skipped,await actions(m.id)], [0,[{type:'ADJUST',contracts:1,price:9_000,date:'2026-12-15'}]]);
    const {cash,shares,positions,paused} = await rankedAccount(m.id), nav = await navs(m.id);
    assert.deepEqual([shares,positions,paused,nav['2026-12-15']], [[],[],null,cash]);
    assert.ok(Math.abs(cash-nav['2026-12-14']) < 100, `${nav['2026-12-14']} then ${cash}`);
    await owner.query('DELETE FROM app_users WHERE id=$1',[m.id]);
  });

  await t.test('two on one date are one, a corrected date pays once, and a weekly payer is paid every week', async () => {
    const m = await assigned(), closes = {...next(90),'2026-12-22':90};
    const both = [{date:'2026-12-14',amount:.5},{date:'2026-12-14',amount:.25}];
    await job('2026-12-14',{ABC:{closes,dividends:both}});
    // The feed moves it by a day, but the same amount within a week is the same one.
    await job('2026-12-15',{ABC:{closes,dividends:both.map(d => ({...d,date:'2026-12-15'}))}});
    assert.deepEqual(await paid(m.id), [['2026-12-14',1,7_500]]);
    await job('2026-12-21',{ABC:{closes,dividends:[...both,{date:'2026-12-21',amount:.75}]}});
    assert.deepEqual(await paid(m.id), [['2026-12-14',1,7_500],['2026-12-21',1,7_500]]);
  });

  await t.test('one listed after its cycle closed still counts in it', async () => {
    const m = await assigned();
    await sellCall(m.id,96,.5);
    const closes = {...next(90),'2026-12-18':97,'2026-12-21':97};
    await job('2026-12-18',{ABC:{closes}});
    const cycle = async () => (await owner.query('SELECT closed_on::text AS day,pnl_cents::int AS pnl,win FROM ul_closed_cycles WHERE user_id=$1',[m.id])).rows;
    // 210 - 10,000 + 50 + 9,600 - 1.30 of fees.
    assert.deepEqual(await cycle(), [{day:'2026-12-18',pnl:-14_130,win:false}]);
    await job('2026-12-21',{ABC:{closes,dividends:[{date:'2026-12-18',amount:2}]}});
    assert.deepEqual(await cycle(), [{day:'2026-12-18',pnl:5_870,win:true}]);
    // Row security: the runtime role reaches nobody else's.
    assert.equal((await appPool().query('UPDATE ul_closed_cycles SET win=false')).rowCount, 0);
    await assert.rejects(appPool().query("UPDATE ul_closed_cycles SET closed_on='2026-12-01'"), {code:'42501'});
  });

  await t.test('a split listed for tomorrow waits, whatever today’s price means', async () => {
    const m = await member();
    await place(m.id,monday,{ticker:'ABC',strike:100,expiration:'2026-12-11'});
    const splits = [{date:'2026-12-14',ratio:2}];
    const eve = await job('2026-12-11',{ABC:{closes:week,splits}});
    assert.deepEqual([eve.settled,eve.skipped,(await rankedAccount(m.id)).paused], [0,1,null]);
    const run = await job('2026-12-14',{ABC:{closes:{...divided(week,2),'2026-12-14':45},splits}});
    assert.deepEqual([run.settled,run.skipped,(await rankedAccount(m.id)).shares], [1,0,[{ticker:'ABC',shares:200,available:200,costBasis:50}]]);
  });

  await t.test('a split listed after a settlement settles in cash at the close before it, and the old settlement has no effect', async () => {
    await owner.query('TRUNCATE ul_accounts, ul_job_checkpoints CASCADE');
    const m = await assigned();
    // Wednesday was 2-for-1 at 45 from 60, too small a jump to notice, and Thursday's put was settled before the feed said so.
    const closes = {...week,'2026-12-14':62,'2026-12-15':60,'2026-12-16':45,'2026-12-17':45,'2026-12-18':45,'2026-12-21':45};
    await job('2026-12-14',{ABC:{closes}});
    await place(m.id,noon('2026-12-15'),{ticker:'ABC',strike:80,expiration:'2026-12-17'});
    assert.equal((await job('2026-12-18',{ABC:{closes}})).skipped, 0);
    const listed = {closes:{...divided(closes,2),'2026-12-16':45,'2026-12-17':45,'2026-12-18':45,'2026-12-21':45},splits:[{date:'2026-12-16',ratio:2}],dividends:[{date:'2026-12-21',amount:.1}]};
    const before = await rankedAccount(m.id);
    assert.deepEqual([before.shares[0].shares,before.cash], [200,82_418.7]);
    for (const day of ['2026-12-21','2026-12-21']) assert.equal((await job(day,{ABC:listed})).skipped, 0);
    assert.deepEqual(await actions(m.id), [{type:'SPLIT',contracts:1,price:6_000,date:'2026-12-16'}]);
    // The 80 put is bought back at no less than its 20 of value, and the assignment of the 17th and Monday's dividend never happen.
    const {cash,shares,positions,paused} = await rankedAccount(m.id);
    assert.deepEqual([shares,positions,paused], [[],[],null]);
    assert.ok(cash <= 90_418.7+6_000-2_000 && cash > 90_418.7+6_000-2_300, String(cash));
    assert.equal((await navs(m.id))['2026-12-21'], cash);
  });
});

test('interrupted and awkward runs in PostgreSQL', {skip:!configured}, async t => {
  const {job,member,owner,navs} = await setup(t);
  const flat = {closes:{'2026-12-07':510}}, input = {strike:300} as const;

  await t.test('values recorded by a run that ran out of time are published by the next', async t => {
    const people = [await member(),await member(),await member()];
    for (const [i,m] of people.entries()) await place(m.id,monday,{...input,ticker:['SPY','AAA','AAA'][i]});
    const accounts = async () => (await owner.query("SELECT accounts::int n FROM ul_runs WHERE period='weekly' ORDER BY 1")).rows.map(r => r.n);
    await owner.query("INSERT INTO ul_enrollments(user_id,mode,pseudonym,opted_in) VALUES($1,'paper','Early Fox',true)",[people[0].id]);
    assert.deepEqual([(await job('2026-12-07',{SPY:flat})).skipped,await accounts()], [2,[1]]);
    // Time runs out after the first of the two that were missing: start, prices, account, account.
    let asked = 0;
    const clock = t.mock.method(performance,'now',() => ++asked < 4 ? 0 : 1e9);
    const cut = await job('2026-12-07',{AAA:flat});
    clock.mock.restore();
    assert.deepEqual([cut.status,cut.navRows,cut.published], ['partial',1,0]);
    const next = await job('2026-12-07',{});
    assert.deepEqual([next.status,next.navRows,next.published], ['ok',0,3]);
    assert.deepEqual(await accounts(), [1,2]);
    assert.equal((await job('2026-12-07',{})).published, 0, 'and only once');
  });

  await t.test('one ledger that cannot be valued does not hold up the others', async () => {
    await owner.query('TRUNCATE ul_accounts, ul_job_checkpoints CASCADE');
    for (let i = 0; i < 3; i++) await place((await member()).id,monday,{...input,expiration:'2026-12-07'});
    const {rows:[first]} = await owner.query('SELECT id FROM ul_accounts ORDER BY id LIMIT 1');
    // Its settlement key is already taken, so the database refuses the row.
    await owner.query("UPDATE ul_events SET idempotency_key='settle:SPY PUT 30000 2026-12-07' WHERE account_id=$1",[first.id]);
    const run = await job('2026-12-07',{SPY:flat});
    assert.deepEqual([run.status,run.navRows,run.skipped], ['ok',2,1]);
  });

  await t.test('Christmas week: the half day settles at 13:00, and the 25th at the close before it', async () => {
    await owner.query('TRUNCATE ul_accounts, ul_job_checkpoints CASCADE');
    const wednesday = Date.parse('2026-12-23T16:00:00Z'), m = await member(), n = await member();
    await place(m.id,wednesday,{ticker:'ABC',strike:100,expiration:'2026-12-24'});
    await place(n.id,wednesday,{ticker:'ABC',strike:100,expiration:'2026-12-25'});
    await assert.rejects(place(m.id,Date.parse('2026-12-24T18:00:00Z')), (e:unknown) => e instanceof AccountError && e.code === 'market_closed');
    await place(m.id,Date.parse('2026-12-24T17:59:00Z'),{ticker:'ABC',strike:80,expiration:'2027-01-15'});
    const closes = {'2026-12-23':101,'2026-12-24':95};
    const run = await runUserLeaderboard({now:() => Date.parse('2026-12-24T18:30:00Z'),closes:source({ABC:{closes}})});
    assert.deepEqual([run.navRows,run.settled,run.skipped], [4,2,0]);
    const {rows} = await owner.query("SELECT type,at,quote_evidence_jsonb->>'date' date FROM ul_events WHERE type='ASSIGN'");
    for (const r of rows) assert.deepEqual([r.at.toISOString(),r.date], ['2026-12-24T18:00:00.000Z','2026-12-24']);
    assert.equal((await navs(n.id))['2026-12-24'], 99_709.35);
    // Nothing is due on the holiday or the weekend.
    assert.equal((await job('2026-12-27',{ABC:{closes}})).navRows, 0);
  });
});

test('the health check that opens Live accepts the migrated database', {skip:!configured}, async t => {
  await leaderboardDatabase(t);
  const {checks,core} = await createHealthCheck({encryption:() => true,marketFeed:() => 'configured',snaptrade:() => true})();
  assert.deepEqual([checks.database,checks.rls,core.live], ['ok','ok',true]);
});
