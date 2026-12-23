// The rules that keep Ranked Paper fair: who counts from when, what a price may earn, and what one member can do to the others.
import test from 'node:test';
import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {placeRankedOrder,rankedAccount,replay,STARTING_CENTS} from '../src/services/rankedPaper.ts';
import type {LedgerEvent,RankedOrder} from '../src/services/rankedPaper.ts';
import {AccountError} from '../src/services/userAuthStore.ts';
import {optionMark,runUserLeaderboard,windowMetrics} from '../src/services/userLeaderboard.ts';
import type {CloseSource} from '../src/services/userLeaderboard.ts';
import {aggregateCycles} from '../src/services/userLeaderboardScoring.ts';
import {configured,feed,leaderboardDatabase,order,place} from './leaderboardDatabase.ts';

const week = ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'], nextWeek = ['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18'];
const noon = (day:string) => Date.parse(day+'T16:00:00Z'), evening = (day:string) => Date.parse(day+'T22:00:00Z'), monday = noon(week[0]);
const refused = (code:string) => (e:unknown) => e instanceof AccountError && e.status === 422 && e.code === code;
/** Every ticker closes at `price` every day, except the ones without a price. */
const flat = (price = 510, without:string[] = []):CloseSource => async ticker => without.includes(ticker) ? null :
  ({splits:[],closes:Object.fromEntries([...week,...nextWeek].map(d => [d,price]))});

async function setup(t:TestContext) {
  const db = await leaderboardDatabase(t);
  return {...db,
    job:(day:string, closes = flat(), requests = 120) => runUserLeaderboard({now:() => evening(day),closes,requests}),
    prefs:(secret:string, body:object) => db.call('leaderboard/users/preferences',{method:'PATCH',secret,body:{mode:'paper',...body}}),
    board:async () => (await db.call('leaderboard/users?window=weekly')).data,
    me:async (secret:string) => (await db.call('leaderboard/users/me?window=weekly',{secret})).data,
    days:async (id:string) => (await db.owner.query('SELECT count(*)::int n FROM ul_daily_nav WHERE user_id=$1',[id])).rows[0].n as number};
}

test('the model starts at the price that was really paid, whatever it does not know', () => {
  const at = monday, day = (d:string) => Date.parse(d+'T21:00:00Z');
  // 45 days, stock 27: with a big dividend ahead the put is worth 1.60, far over what its own 22% volatility explains.
  const put = {kind:'PUT',strikeCents:2_700,expiration:'2027-01-15',priceCents:150} as const, quote = {mid:1.6,bid:1.55,spot:27,at};
  const mark = optionMark(put,2_700,day('2026-12-07'),quote);
  assert.ok(mark >= 158 && mark <= 160, 'five hours later it still costs '+mark);
  assert.ok(optionMark(put,2_700,day('2027-01-08'),quote) < 90, 'time still pays the seller');
  assert.ok(optionMark(put,2_500,day('2026-12-07'),quote) > 250);
  // An in-the-money call on a dividend payer trades under every value the model can give: it waits at its own price.
  const call = {kind:'CALL',strikeCents:2_000,expiration:'2027-01-15',priceCents:690} as const, low = {mid:7,bid:6.9,spot:27,at};
  for (const when of ['2026-12-07','2027-01-14']) assert.equal(optionMark(call,2_700,day(when),low), 700, when);
  assert.equal(optionMark(call,2_600,day('2026-12-08'),low), 700, 'a lower stock is no proof either');
  assert.equal(optionMark(call,3_000,day('2026-12-08'),low), 1_000, 'but a loss is taken at once');
  // Without a stored quote the entry price stands.
  assert.equal(optionMark(put,2_700,day('2027-01-08')), 150);
});

test('puts opened in one contract on one market day are one cycle', () => {
  const event = (type:LedgerEvent['type'], when:string, change:Partial<LedgerEvent> = {}):LedgerEvent => ({id:crypto.randomUUID(),type,ticker:'ABC',kind:'PUT',
    strikeCents:10_000,expiration:'2026-12-18',contracts:1,priceCents:200,feeCents:0,rollOf:null,evidence:{},at:new Date(when),...change});
  const cycles = (events:LedgerEvent[]) => aggregateCycles(replay(events).cycles);
  const ten = Array.from({length:10},(_,i) => event('STO',`2026-12-07T16:${10+i}:00Z`)), done = event('EXPIRE','2026-12-18T21:00:00Z',{contracts:10,priceCents:0});
  assert.deepEqual(cycles([...ten,done]), [{id:ten[0].id,status:'closed',pnl:2_000,win:true}]);
  assert.equal(cycles(ten.slice(0,2).concat(event('BTC','2026-12-07T17:00:00Z')))[0].status, 'open');
  // Selling, buying back and selling again the same day is still the same one.
  assert.equal(cycles([ten[0],event('BTC','2026-12-07T17:00:00Z'),event('STO','2026-12-07T18:00:00Z'),event('BTC','2026-12-07T19:00:00Z')]).length, 1);
  for (const other of [{at:new Date('2026-12-08T16:00:00Z')},{strikeCents:9_500},{expiration:'2026-12-24'},{ticker:'XYZ'}])
    assert.equal(cycles([ten[0],event('STO','2026-12-07T16:30:00Z',other)]).length, 2, JSON.stringify(other));
});

test('a cash settlement closes the ticker once, whatever was booked on it afterwards', () => {
  let n = 0;
  const event = (type:LedgerEvent['type'], when:string, change:Partial<LedgerEvent> = {}):LedgerEvent => ({id:'e'+n++,type,ticker:'ABC',kind:'PUT',
    strikeCents:10_000,expiration:'2026-12-18',contracts:1,priceCents:200,feeCents:65*(change.contracts ?? 1),rollOf:null,evidence:{},at:new Date(when),...change});
  const put = event('STO','2026-12-07T16:00:00Z'), assigned = event('ASSIGN','2026-12-11T21:00:00Z',{priceCents:0,feeCents:0});
  const short = event('STO','2026-12-14T16:00:00Z',{strikeCents:8_000,contracts:3}), other = event('STO','2026-12-14T16:00:00Z',{ticker:'XYZ'});
  const settled = event('SPLIT','2026-12-15T14:30:00Z',{priceCents:9_000,feeCents:0,evidence:{ratio:1.5,date:'2026-12-15',settled:{'ABC PUT 8000 2026-12-18':150}}});
  const base = [put,assigned,short,other,settled], clean = replay(base);
  // 200 - .65 - 10,000 + 9,000, then 600 - 1.95 - 450, then 200 - .65.
  assert.equal(clean.cash, STARTING_CENTS+(200-.65-10_000+9_000+600-1.95-450+200-.65)*100);
  assert.deepEqual([clean.lots,clean.units.map(u => u.ticker),clean.reserved], [[],['XYZ'],1_000_000]);
  assert.deepEqual(aggregateCycles(clean.cycles).map(c => [c.id,c.status,c.pnl,c.win]), [[put.id,'closed',-800.65,false],[short.id,'closed',148.05,true],[other.id,'open',null,null]]);
  // Traded before the split was listed: a buy-back, an expiration, and a call on the shares with its own assignment and roll.
  const call = event('STO','2026-12-15T17:00:00Z',{kind:'CALL'}), back = event('BTC','2026-12-15T18:00:00Z',{kind:'CALL'});
  const late = [event('BTC','2026-12-15T16:00:00Z',{strikeCents:8_000}),event('EXPIRE','2026-12-18T21:00:00Z',{strikeCents:8_000,contracts:2,feeCents:0}),
    call,back,event('STO','2026-12-15T18:00:00Z',{kind:'CALL',expiration:'2026-12-24',rollOf:back.id}),event('CALLED','2026-12-24T18:00:00Z',{kind:'CALL',expiration:'2026-12-24',feeCents:0})];
  const after = replay([...late,...base]);
  assert.deepEqual([after.cash,after.lots,after.units.length,aggregateCycles(after.cycles)], [clean.cash,[],1,aggregateCycles(clean.cycles)]);
  // A put opened after it on the new terms is a real one.
  const fresh = replay([...late,...base,event('STO','2026-12-16T16:00:00Z',{strikeCents:6_000})]);
  assert.deepEqual([fresh.units.map(u => u.strikeCents),fresh.cash-clean.cash], [[10_000,6_000],19_935]);
  // Other tickers keep their guard.
  assert.throws(() => replay([...base,event('BTC','2026-12-16T16:00:00Z',{ticker:'XYZ',contracts:2})]), /more contracts than it holds/);
});

test('a window counts only sessions and cycles that began after joining', () => {
  const days = [...week,...nextWeek].map((date,i) => ({date,nav:10_000_000+(i+1)*100_000,flow:0}));
  const cycles = [{date:'2026-12-15',win:true,opened:'2026-12-10T16:00:00Z'},{date:'2026-12-16',win:false,opened:'2026-12-14T16:00:00Z'}];
  // Joined on Friday at noon: Friday itself does not count, and Friday's close is the starting point.
  for (const window of ['weekly','monthly','all'] as const) {
    const m = windowMetrics(days,cycles,window,'2026-12-18',Date.parse('2026-12-11T17:00:00Z'));
    assert.deepEqual([m.requirements[0].have,m.wins,m.closed], [5,0,1], window);
    assert.ok(Math.abs(m.twr-(11_000_000/10_500_000-1)) < 1e-12, window);
  }
  assert.deepEqual([Infinity,Date.parse('2026-12-18T15:00:00Z')].map(since => windowMetrics(days,cycles,'all','2026-12-18',since).twr), [0,0]);
});

test('limits on one account in PostgreSQL', {skip:!configured}, async t => {
  const {member,job,days,owner} = await setup(t);
  const names = Array.from({length:21},(_,i) => 'T'+String.fromCharCode(65+i));

  await t.test('twenty tickers at once, and every one of them can still be sold, rolled and closed', async () => {
    const m = await member(), cheap = {strike:80} as const;
    for (const ticker of names.slice(0,20)) {
      await place(m.id,monday,{ticker,...cheap});
      // Twenty 80 strikes cost more than the account has, so all but the first become 5 strikes.
      await owner.query("UPDATE ul_events SET strike_cents=500 WHERE user_id=$1 AND ticker<>'TA'",[m.id]);
    }
    await assert.rejects(place(m.id,monday,{ticker:names[20],...cheap}), refused('too_many_tickers'));
    await place(m.id,monday,{ticker:'TA',...cheap});
    await place(m.id,monday,{action:'ROLL',ticker:'TA',...cheap,rollTo:{strike:80,expiration:'2027-01-22'}});
    for (const expiration of ['2027-01-15','2027-01-22']) await place(m.id,monday,{action:'BTC',ticker:'TA',...cheap,expiration});
    await place(m.id,monday,{ticker:names[20],...cheap});
  });

  await t.test('nothing opens or rolls beyond 60 days', async () => {
    const m = await member();
    await place(m.id,monday,{strike:80,expiration:'2027-02-05'});               // 60 days
    await assert.rejects(place(m.id,monday,{strike:80,expiration:'2027-02-06'}), refused('expiration_too_far'));
    await assert.rejects(place(m.id,monday,{action:'ROLL',strike:80,expiration:'2027-02-05',rollTo:{strike:80,expiration:'2027-02-12'}}), refused('expiration_too_far'));
  });

  await t.test('a hundred orders a day, counting a roll once', async () => {
    const m = await member(), go = (change:Partial<RankedOrder>, day = week[0]) => place(m.id,noon(day),{strike:80,...change});
    await go({});
    await go({action:'ROLL',rollTo:{strike:80,expiration:'2027-01-22'}});
    await owner.query(`WITH a AS (UPDATE ul_accounts SET event_seq=event_seq+196 WHERE user_id=$1 RETURNING id)
      INSERT INTO ul_events(account_id,user_id,seq,idempotency_key,request_hash,type,ticker,kind,strike_cents,expiration,contracts,price_cents,fee_cents,quote_evidence_jsonb,at)
      SELECT a.id,$1,3+n,'k'||n,repeat('a',64),CASE WHEN n%2=1 THEN 'STO' ELSE 'BTC' END,'ZZZ','PUT',500,'2027-01-15',1,10,65,'{}',$2 FROM a,generate_series(1,97) n`,[m.id,new Date(monday)]);
    await go({ticker:'ZZZ'});
    await assert.rejects(go({}), refused('daily_order_limit'));
    await assert.rejects(go({action:'BTC',expiration:'2027-01-22'}), refused('daily_order_limit'));
    await go({},week[1]);
  });

  await t.test('a high-dividend put earns nothing at the first close', async () => {
    await owner.query('TRUNCATE ul_accounts, ul_job_checkpoints CASCADE');
    const m = await member(), quote = {bid:1.55,ask:1.65,iv:.22};
    const chain = (async (_:string,expiration:string) => ({...await feed(monday,quote,{spot:27})('TTT',expiration),
      puts:[{...(await feed(monday,quote)('TTT',expiration)).puts[0],strike:27}]})) as ReturnType<typeof feed>;
    const {account} = await placeRankedOrder(m.id,order({ticker:'TTT',strike:27,contracts:30}),{chain,now:() => monday});
    assert.deepEqual([account.netLiqAsOf,account.netLiqEstimated], [null,true], 'only fills so far');
    await job(week[0],flat(27));
    const after = await rankedAccount(m.id);
    assert.ok(after.netLiq <= 100_000 && after.netLiq > 99_700, 'netLiq '+after.netLiq);
    assert.deepEqual([after.netLiqAsOf,after.netLiqEstimated], [week[0],true]);
    const empty = await rankedAccount((await member()).id);
    assert.deepEqual([empty.netLiqAsOf,empty.netLiqEstimated], [null,false]);
  });

  await t.test('an account that does not fit waits, the others go on, and the next run starts with it', async () => {
    await owner.query('TRUNCATE ul_accounts, ul_job_checkpoints CASCADE');
    for (let i = 0; i < 4; i++) await place((await member()).id,monday,{strike:80});
    // Account ids are random. In their order: two tickers, two others, one, and one account that can never fit.
    const sorted = (await owner.query('SELECT user_id FROM ul_accounts ORDER BY id')).rows.map(r => r.user_id as string);
    await owner.query('TRUNCATE ul_events CASCADE');
    for (const [i,tickers] of [['AA','AB'],['BA','BB'],['CA'],['DA','DB','DC','DD']].entries()) for (const ticker of tickers) await place(sorted[i],monday,{ticker,strike:80});
    const asked:string[] = [], count:CloseSource = async (...args) => { asked.push(args[0]); return flat()(...args); };
    const first = await job(week[0],count,3);
    assert.deepEqual([first.status,first.navRows,first.postponed,first.published], ['partial',2,1,0]);
    assert.deepEqual(asked.splice(0), ['AA','AB','CA']);
    const second = await job(week[0],count,3);
    assert.deepEqual([second.status,second.navRows,second.skipped,second.postponed], ['ok',1,1,0]);
    assert.deepEqual(asked.splice(0), ['BA','BB','DA'], 'the account that needs four gets what is left');
    assert.deepEqual(await Promise.all(sorted.map(days)), [1,1,1,0]);
    assert.equal((await job(week[0],count,4)).navRows, 1);
  });

  await t.test('a ticker opened and closed the same day costs no request', async () => {
    await owner.query('TRUNCATE ul_accounts, ul_job_checkpoints CASCADE');
    const m = await member();
    for (const action of ['STO','BTC'] as const) await place(m.id,monday,{action,strike:80});
    assert.deepEqual([(await job(week[0],flat(),0)).navRows,(await rankedAccount(m.id)).netLiqEstimated], [1,false]);
  });
});

test('who is ranked, and since when, in PostgreSQL', {skip:!configured}, async t => {
  const {member,job,prefs,board,me,owner,joinedOn,call} = await setup(t);
  const people:Awaited<ReturnType<typeof member>>[] = [];
  // Everybody sells on Monday and closes on Friday with one win. The first one never joined and wins the most.
  for (let i = 0; i < 13; i++) {
    const m = await member();
    people.push(m);
    if (i) { assert.equal((await prefs(m.secret,{optIn:true,pseudonym:'Fox '+'ABCDEFGHJKMN'[i-1].repeat(2)})).status, 200); await joinedOn(m.id,'2026-12-06'); }
    for (const [action,ask,day] of [['STO',2.2,week[0]],['BTC',i ? 1+i/20 : .05,week[4]]] as const) await place(m.id,noon(day),{action,strike:300},{ask,bid:action === 'STO' ? 2.1 : .04});
  }
  await job(week[4]);

  await t.test('winning first and joining after counts for nothing', async () => {
    assert.deepEqual([(await board()).eligibleCount,(await board()).rows[0].pseudonym], [12,'Fox AA']);
    const outside = await me(people[0].secret);
    assert.deepEqual([outside.optedIn,outside.metrics.twrPct,outside.eligibility.requirements.map((r:{have:number}) => r.have)], [false,null,[0,0]]);
    await prefs(people[0].secret,{optIn:true,pseudonym:'Late Winner'});
    await joinedOn(people[0].id,'2026-12-11T23:00:00Z');
    await job(nextWeek[0]);
    const {rows,eligibleCount} = await board();
    assert.deepEqual([eligibleCount,rows.some((r:{pseudonym:string}) => r.pseudonym === 'Late Winner')], [12,false]);
    const mine = await me(people[0].secret);
    assert.deepEqual([mine.rank,mine.metrics.twrPct,mine.metrics.closedCycles,mine.eligibility.requirements.map((r:{have:number}) => r.have)], [null,0,0,[1,0]]);
  });

  await t.test('coming back starts over', async () => {
    await prefs(people[12].secret,{optIn:false});
    await owner.query("UPDATE ul_enrollments SET opted_out_at=now()-interval '8 days' WHERE user_id=$1",[people[12].id]);
    assert.equal((await prefs(people[12].secret,{optIn:true,pseudonym:'Fox NN'})).status, 200);
    assert.deepEqual((await me(people[12].secret)).eligibility.requirements.map((r:{have:number}) => r.have), [0,0]);
    await joinedOn(people[12].id,'2026-12-06');
  });

  await t.test('missing prices do not empty the board, leaving still removes at once, and the next good run replaces it', async () => {
    // Three of the twelve hold a ticker the feed cannot price on Tuesday. Only their own Monday-to-Friday cycle counts.
    for (const [i,m] of people.entries()) if (i) await place(m.id,noon(nextWeek[1]),{strike:300,ticker:i > 9 ? 'QQQ' : 'SPY'});
    const before = await board(), out = await job(nextWeek[1],flat(510,['QQQ']));
    assert.deepEqual([out.status,out.skipped,(await board()).status], ['ok',3,'published']);
    assert.deepEqual((await board()).rows, before.rows, 'the last complete run stays');
    assert.equal((await board()).asOf, before.asOf);
    await prefs(people[1].secret,{optIn:false});
    const {rows,eligibleCount} = await board();
    assert.deepEqual([eligibleCount,rows[0].pseudonym,rows.length], [11,'Fox BB',10]);
    const good = await job(nextWeek[1]);
    assert.deepEqual([good.skipped,good.published], [0,3]);
    assert.notEqual((await board()).asOf, before.asOf);
    // Too few for any other reason is still published as it is.
    for (const m of people.slice(2,4)) await prefs(m.secret,{optIn:false});
    await job(nextWeek[2],flat(510,['QQQ']));
    assert.equal((await board()).status, 'cohort_building');
  });

  await t.test('names: reserved words, look-alikes and every username get one and the same answer', async () => {
    const spare = await member(), known = people[5];
    const answer = async (pseudonym:string) => { const {status,data} = await prefs(spare.secret,{optIn:true,pseudonym}); return [status,data.code,data.error]; };
    const expected = [409,'pseudonym_taken','That name is not available. Choose another one.'];
    for (const name of ['Admin','ADM1N','Adm-in 7','Options Lab','0ptions-Lab','Options Lab Official','Support Team','Moderator','M0D','5upport','Moderater','System','Root','Staff','The 0wner',
      'Fox EE','fox-ee','F0x EE','F0X_EE',known.username.replace('.',' '),known.username.replace('.','-').toUpperCase(),known.displayName.replace('.','_')])
      assert.deepEqual(await answer(name), expected, name);
    assert.equal((await answer('Plain Fox'))[0], 200);
  });

  await t.test('one rename in 7 days, and the old name waits 7 days for its owner', async () => {
    const m = people[6], thief = await member(), other = await member();
    assert.equal((await prefs(m.secret,{optIn:true,pseudonym:'Fresh Fox'})).status, 200);
    assert.equal((await prefs(m.secret,{optIn:true,pseudonym:'Fresh Fox'})).status, 200, 'the same name is no rename');
    const again = await prefs(m.secret,{optIn:true,pseudonym:'Third Fox'});
    assert.deepEqual([again.status,again.data.code], [409,'rename_limit']);
    assert.equal((await prefs(thief.secret,{optIn:true,pseudonym:'F0x FF'})).data.code, 'pseudonym_taken');
    await owner.query("UPDATE ul_enrollments SET renamed_at=now()-interval '8 days' WHERE user_id=$1",[m.id]);
    assert.equal((await prefs(m.secret,{optIn:true,pseudonym:'Fox FF'})).status, 200, 'its owner may take it back');
    assert.equal((await prefs(thief.secret,{optIn:true,pseudonym:'Fresh Fox'})).data.code, 'pseudonym_taken');
    await owner.query("UPDATE ul_names SET released_at=now()-interval '8 days' WHERE released_at IS NOT NULL");
    const both = await Promise.all([thief,other].map(p => prefs(p.secret,{optIn:true,pseudonym:'Fresh Fox'})));
    assert.deepEqual(both.map(r => r.status).sort(), [200,409], 'and then one other member');
  });

  await t.test('without migration 018 nobody joins and nothing is ranked, but leaving works', async () => {
    await owner.query('DROP TRIGGER ul_enrollment_rules ON ul_enrollments; ALTER TABLE ul_names RENAME TO ul_names_later');
    try {
      const {status,rows,asOf} = await board();
      assert.deepEqual([status,rows,asOf], ['cohort_building',[],null]);
      const join = await prefs((await member()).secret,{optIn:true,pseudonym:'Early Bird'});
      assert.deepEqual([join.status,join.data.code], [503,'ranked_unavailable']);
      const run = await job(nextWeek[3]);
      assert.deepEqual([run.status,run.published], ['ok',0]);
      assert.ok(run.navRows > 0);
      assert.equal((await me(people[7].secret)).rank, null);
      assert.deepEqual((await prefs(people[7].secret,{optIn:false})).data.optedIn, false);
      assert.equal((await call('ranked-paper/account',{secret:people[7].secret})).data.status, 'open');
    } finally {
      await owner.query(`ALTER TABLE ul_names_later RENAME TO ul_names; CREATE TRIGGER ul_enrollment_rules BEFORE INSERT OR UPDATE ON ul_enrollments
        FOR EACH ROW EXECUTE FUNCTION auth_api.ul_enrollment_rules()`);
    }
  });
});
