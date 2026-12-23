import test from 'node:test';
import assert from 'node:assert/strict';
import {asUser} from '../src/db.ts';
import {publicMarketEngine} from '../src/services/marketDataEngine.ts';
import {appendEvents,lockAccount,placeRankedOrder,rankedAccount,replay} from '../src/services/rankedPaper.ts';
import type {ChainSource,LedgerEvent,RankedOrder} from '../src/services/rankedPaper.ts';
import {AccountError} from '../src/services/userAuthStore.ts';
import {publicBoard,runUserLeaderboard,windowMetrics} from '../src/services/userLeaderboard.ts';
import type {CloseSource} from '../src/services/userLeaderboard.ts';
import {aggregateCycles,maxDrawdown,MIN_PUBLIC_COHORT,percentile,scoreCohort,smoothedWinRate,timeWeightedReturn} from '../src/services/userLeaderboardScoring.ts';
import {configured,cronSecret,feed as quotes,leaderboardDatabase,order} from './leaderboardDatabase.ts';

// Expected values come from docs/obsidian/06-v64-Swarm-Contracts.md, section 4.
const near = (actual:number, expected:number, tolerance = 1e-9) => assert.ok(Math.abs(actual-expected) <= tolerance, `${actual} is not ${expected}`);

test('time-weighted return ignores deposits and withdrawals', () => {
  // Day 1: 100,000 earns 1% = 101,000, then 20,000 arrives before the close: 121,000.
  // Day 2: 121,000 earns 0.98% = 122,185.80, then 10,000 leaves: 112,185.80.
  // 1.01 x 1.0098 - 1 = +1.99%. The raw balance change would claim +12.19%, and net of flows +2.19%.
  near(timeWeightedReturn([{nav:100_000,flow:0},{nav:121_000,flow:20_000},{nav:112_185.8,flow:-10_000}]), .019898);
  near(timeWeightedReturn([{nav:100_000,flow:0},{nav:150_000,flow:50_000}]), 0);
  near(timeWeightedReturn([{nav:100_000,flow:0},{nav:90_000,flow:0},{nav:99_000,flow:0}]), -.01);
  for (const short of [[],[{nav:100_000,flow:0}]]) assert.equal(timeWeightedReturn(short), 0);
  // A total loss, then a deposit: nothing may turn into NaN or Infinity.
  assert.ok(Number.isFinite(timeWeightedReturn([{nav:100_000,flow:0},{nav:0,flow:0},{nav:5_000,flow:5_000}])));
});

test('drawdown, smoothed win rate and tied percentiles', () => {
  near(maxDrawdown([1,1.2,.9,1.3,1.17]), .25);             // 1.2 to 0.9
  assert.equal(maxDrawdown([1,1.1,1.2]), 0);
  assert.equal(maxDrawdown([]), 0);
  near(smoothedWinRate(0,0), .5);
  near(smoothedWinRate(1,1), 6/11);                        // One lucky win is 54.5%, not 100%
  near(smoothedWinRate(18,20), 23/30);
  assert.ok(smoothedWinRate(18,20) > smoothedWinRate(1,1));
  near(percentile([5,5,5],5), 50);
  near(percentile([1,2,2,3],2), 50);
  const list = [1,2,3,4,5];
  assert.ok(percentile(list,5) > percentile(list,4) && percentile(list,1) < percentile(list,2));
  near(percentile(list,5)+percentile(list,1), 100);
  assert.ok([percentile([7],7),percentile([],1)].every(p => Number.isFinite(p) && p >= 0 && p <= 100));
  assert.equal(MIN_PUBLIC_COHORT, 10);
});

type Row = Parameters<typeof scoreCohort>[0][number];
const member = (id:string, change:Partial<Row> = {}):Row =>
  ({id,twr:.02,maxDrawdown:.02,downsideDev:.005,wins:5,closed:10,enrolledAt:'2026-12-01T00:00:00.000Z',...change});
const ranking = (rows:Row[], window:Parameters<typeof scoreCohort>[1] = 'monthly') => scoreCohort(rows,window).map(r => r.id);

test('the score is 55 risk-adjusted, 25 return and 20 win rate', () => {
  // Three members, each metric strictly ordered, so every percentile is low, mid (50) or high = 100 - low.
  // Risk-adjusted (twr / drawdown): A .04/.02 = 2, C .05/.05 = 1, B .06/.60 = 0.1. TWR and win rate: B > C > A.
  const rows = [member('B',{twr:.06,maxDrawdown:.6,wins:9}),member('A',{twr:.04,maxDrawdown:.02,wins:1}),member('C',{twr:.05,maxDrawdown:.05,wins:5})];
  const ranked = scoreCohort(rows,'monthly'), by = Object.fromEntries(ranked.map(r => [r.id,r]));
  const gap = percentile([1,2,3],3)-50;                    // Distance of the best rank from the middle
  near(by.C.score, 50, .06);
  near(by.A.score, 50+gap*(.55-.25-.2), .06);
  near(by.B.score, 50-gap*(.55-.25-.2), .06);
  assert.deepEqual(ranked.map(r => [r.id,r.rank]), [['A',1],['C',2],['B',3]]);
  // Return outweighs win rate by 5 points: D leads only TWR, E leads only win rate. Drawdowns hold the risk value level.
  const pair = scoreCohort([member('E',{twr:.04,maxDrawdown:.04,wins:9}),member('D',{twr:.05,maxDrawdown:.05,wins:1})],'monthly');
  assert.deepEqual(pair.map(r => r.id), ['D','E']);
  near(pair[0].score-pair[1].score, .05*(percentile([1,2],2)-percentile([1,2],1)), .11);
  assert.deepEqual(scoreCohort([],'weekly'), []);
});

test('risk floors: drawdown 2% for months, downside deviation 0.5% for weeks', () => {
  // A 0.01% drawdown must not turn a tiny gain into a huge ratio: .01/.02 = 0.5 against .03/.03 = 1.
  assert.deepEqual(ranking([member('tiny',{twr:.01,maxDrawdown:.0001}),member('real',{twr:.03,maxDrawdown:.03})]), ['real','tiny']);
  // Weekly reads downside deviation, not drawdown: .01/.005 = 2 against .03/.03 = 1. Same win rate.
  const week = scoreCohort([member('calm',{twr:.01,downsideDev:.0001,maxDrawdown:.9}),member('wild',{twr:.03,downsideDev:.03,maxDrawdown:.0001})],'weekly');
  assert.deepEqual(week.map(r => r.id), ['calm','wild']);
});

test('each tie-breaker decides in the published order', () => {
  // Equal score, different risk. Against Q, P stands one rank higher on risk (+55), three lower on return (-75) and one higher on wins (+20).
  const row = (id:string, risk:number, twr:number, wins:number) => member(id,{twr,maxDrawdown:twr/risk,wins});
  const risk = scoreCohort([row('Q',1,.08,2),row('P',1.5,.05,4),row('x',.2,.06,0),row('y',2,.07,6)],'monthly');
  const scores = Object.fromEntries(risk.map(r => [r.id,r.score]));
  near(scores.P,scores.Q,1e-9);
  assert.ok(risk.findIndex(r => r.id === 'P') < risk.findIndex(r => r.id === 'Q'), 'higher risk-adjusted value first');

  // Equal score and risk, different return: P stands four ranks higher on return (+100) and five lower on wins (-100).
  const twr = scoreCohort([row('Q',1,.03,9),row('P',1,.07,0),row('a',.5,.04,2),row('b',.6,.05,3),row('c',.7,.06,4),row('d',1.7,.08,6)],'monthly');
  const tied = Object.fromEntries(twr.map(r => [r.id,r.score]));
  near(tied.P,tied.Q,1e-9);
  assert.ok(twr.findIndex(r => r.id === 'P') < twr.findIndex(r => r.id === 'Q'), 'higher return first');

  // From here every scored input is equal.
  assert.deepEqual(ranking([member('a',{maxDrawdown:.3}),member('b',{maxDrawdown:.1})],'weekly'), ['b','a'], 'lower drawdown');
  // (0+5)/(0+10) = (10+5)/(20+10) = 50%
  assert.deepEqual(ranking([member('a',{wins:0,closed:0}),member('b',{wins:10,closed:20})]), ['b','a'], 'more closed cycles');
  assert.deepEqual(ranking([member('a',{enrolledAt:'2026-12-02T00:00:00.000Z'}),member('b')]), ['b','a'], 'earlier enrolment');
  assert.deepEqual(ranking([member('c'),member('a'),member('b')]), ['a','b','c'], 'id');
  assert.deepEqual(scoreCohort([member('c'),member('a')],'all').map(r => r.rank), [1,2]);
});

test('input order never changes the ranking', () => {
  const rows = Array.from({length:12},(_,i) => member('m'+String(i).padStart(2,'0'),{twr:((i*7)%12-5)/100,maxDrawdown:((i*5)%12)/100,wins:(i*11)%10}));
  const expected = ranking(rows);
  for (let turn = 1; turn < 12; turn++) assert.deepEqual(ranking([...rows.slice(turn),...rows.slice(0,turn)]), expected);
});

const event = (type:LedgerEvent['type'], change:Partial<LedgerEvent> = {}):LedgerEvent => ({id:crypto.randomUUID(),type,ticker:'ABC',kind:'PUT',strikeCents:10_000,
  expiration:'2027-01-15',contracts:1,priceCents:0,feeCents:0,rollOf:null,evidence:{},at:new Date('2026-12-16T16:00:00Z'),...change});
const cyclesOf = (events:LedgerEvent[]) => aggregateCycles(replay(events).cycles);

test('an assignment stays open until the shares leave, and an underwater one is not a win', () => {
  // Sell the 100 put at 2.00 (+200 - 0.65), then buy 100 shares at 100 (-10,000).
  const sold = event('STO',{priceCents:200,feeCents:65}), assigned = event('ASSIGN');
  assert.deepEqual(cyclesOf([sold,assigned]), [{id:sold.id,status:'open',pnl:null,win:null}], 'the kept premium is not a win');
  // A covered call at 90 for 1.00, called away: +200 - 0.65 - 10,000 + 100 - 0.65 + 9,000 = -701.30.
  const low = event('STO',{kind:'CALL',strikeCents:9_000,expiration:'2027-02-19',priceCents:100,feeCents:65});
  assert.equal(cyclesOf([sold,assigned,low])[0].status, 'open');
  assert.deepEqual(cyclesOf([sold,assigned,low,event('CALLED',{kind:'CALL',strikeCents:9_000,expiration:'2027-02-19'})]),
    [{id:sold.id,status:'closed',pnl:-701.3,win:false}]);
  // An expired call leaves the shares, so the cycle is still open.
  assert.equal(cyclesOf([sold,assigned,low,event('EXPIRE',{kind:'CALL',strikeCents:9_000,expiration:'2027-02-19'})])[0].status, 'open');
  // Called away at 105: 200 - 10,000 + 100 + 10,500 - 1.30 = 798.70.
  const high = {kind:'CALL',strikeCents:10_500,expiration:'2027-02-19'} as const;
  assert.deepEqual(cyclesOf([sold,assigned,event('STO',{...high,priceCents:100,feeCents:65}),event('CALLED',high)]), [{id:sold.id,status:'closed',pnl:798.7,win:true}]);
  assert.deepEqual(cyclesOf([event('STO',{priceCents:200}),event('BTC',{priceCents:200})]).map(c => c.win), [false], 'break-even is not a win');
});

test('linked rolls are one cycle, unlinked trades are two', () => {
  const first = event('STO',{priceCents:200,feeCents:65}), close = event('BTC',{priceCents:350,feeCents:65});
  const later = {strikeCents:9_500,expiration:'2027-02-19'};
  const reopened = event('STO',{...later,priceCents:400,feeCents:65,rollOf:close.id}), done = event('EXPIRE',later);
  assert.equal(cyclesOf([first,close,reopened])[0].status, 'open');
  // 200 - 350 + 400 - 3 x 0.65 = 248.05. Unlinked it would be a loss of 151.30 and a separate win.
  assert.deepEqual(cyclesOf([first,close,reopened,done]), [{id:first.id,status:'closed',pnl:248.05,win:true}]);
  assert.deepEqual(cyclesOf([first,close,{...reopened,rollOf:null},done]).map(c => [c.pnl,c.win]), [[-151.3,false],[399.35,true]]);
});

test('ranked Paper in PostgreSQL', {skip:!configured}, async t => {
  const db = await leaderboardDatabase(t), {call} = db;
  const member = async () => (await db.member()).id;
  const open = Date.parse('2026-12-16T16:00:00Z');         // Wednesday 11:00 in New York
  const feed = (...change:[object?,object?]) => quotes(open,...change);
  const place = (id:string, change:Partial<RankedOrder> = {}, chain = feed(), now = () => open) => placeRankedOrder(id,order(change),{chain,now});
  const refused = (code:string, status = 422) => (e:unknown) => e instanceof AccountError && e.code === code && e.status === status;
  /** Holds the account's row until every order is queued behind it, so the orders really overlap instead of finishing one by one. */
  async function together<T>(id:string, count:number, go:() => Promise<T>) {
    await db.owner.query('BEGIN');
    await db.owner.query('SELECT 1 FROM ul_accounts WHERE user_id=$1 FOR UPDATE',[id]);
    const results = Promise.allSettled(Array.from({length:count},go));
    try {
      for (let tries = 0;; tries++) {
        const {rows:[{n:queued}]} = await db.owner.query(`SELECT count(DISTINCT pid)::int n FROM pg_locks WHERE NOT granted
          AND pid IN (SELECT pid FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND relation='public.ul_accounts'::regclass)`);
        if (queued === count) break;
        assert.ok(tries < 300, `only ${queued} of ${count} orders overlapped`);
        await new Promise(resolve => setTimeout(resolve,10));
      }
    } finally { await db.owner.query('COMMIT'); }
    return results;
  }
  const money = async (id:string) => { const {cash,reserved,buyingPower} = await rankedAccount(id); return {cash,reserved,buyingPower}; };

  await t.test('a refused first order opens nothing, an accepted one opens $100,000', async () => {
    const id = await member();
    assert.equal((await rankedAccount(id)).status, 'not_opened');
    await assert.rejects(place(id,{contracts:3}), refused('insufficient_cash'));       // 150,000 of collateral
    await assert.rejects(place(id,{kind:'CALL'}), refused('insufficient_shares'));
    assert.equal((await rankedAccount(id)).status, 'not_opened');
    const {order:fill,account} = await place(id);
    // Sold at the 2.10 bid, never the 2.20 ask: 100,000 + 210 - 0.65.
    assert.deepEqual([fill.type,fill.price,fill.fee,account.cash,account.reserved,account.buyingPower], ['STO',2.1,.65,100_209.35,50_000,50_209.35]);
    assert.equal((await rankedAccount(id)).status, 'open');
  });

  await t.test('simultaneous orders cannot spend the same cash twice', async () => {
    const id = await member();
    await place(id,{strike:80,contracts:1});               // Opens the account; 8,000 reserved
    // Six orders of 60,000 each reach a 92,000 balance together: one fits.
    const results = await together(id,6,() => place(id,{strike:600}));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    for (const r of results) if (r.status === 'rejected') assert.ok(refused('insufficient_cash')(r.reason), String(r.reason));
    assert.deepEqual(await money(id), {cash:100_418.7,reserved:68_000,buyingPower:32_418.7});
  });

  await t.test('simultaneous first orders open one account', async () => {
    const id = await member();
    const results = await Promise.allSettled(Array.from({length:4},() => place(id,{strike:600})));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal((await rankedAccount(id)).reserved, 60_000);
  });

  await t.test('one key fills once, however often it is sent', async () => {
    const id = await member(), same = order({strike:80});
    const go = (input = same, chain = feed()) => placeRankedOrder(id,input,{chain,now:() => open});
    await place(id,{action:'STO',strike:90});              // Opens the account, so there is a row to queue on
    const all = (await together(id,5,() => go())).map(r => { assert.ok(r.status === 'fulfilled',String((r as PromiseRejectedResult).reason)); return r.value; });
    assert.deepEqual(all.map(r => r.replayed).sort(), [false,true,true,true,true]);
    assert.equal(new Set(all.map(r => r.order.id)).size, 1);
    assert.equal((await rankedAccount(id)).recent.length, 2);
    // A replay answers from the record even when the feed is gone and the market is shut.
    const late = await placeRankedOrder(id,same,{chain:async () => { throw Error('feed down'); },now:() => Date.parse('2026-12-19T16:00:00Z')});
    assert.deepEqual([late.replayed,late.order.id,late.order.price], [true,all[0].order.id,2.1]);
    // The replayed order is the original; the account beside it is today's.
    await place(id,{strike:80,expiration:'2027-02-05'});
    const current = await go();
    assert.deepEqual([current.order.id,current.account.reserved], [all[0].order.id,25_000]);
    for (const change of [{contracts:2},{strike:90},{action:'BTC' as const}]) await assert.rejects(go({...same,...change}), refused('idempotency_conflict',409));
    // Another member may use the same key and gets their own fill.
    assert.equal((await placeRankedOrder(await member(),same,{chain:feed(),now:() => open})).replayed, false);
  });

  await t.test('only a fresh, real and liquid quote in an open market fills', async () => {
    const id = await member(), at = (ms:number) => new Date(open+ms).toISOString();
    for (const [code,chain,now] of [
      ['quote_stale',feed({quoteAt:at(-61_000)})],
      ['quote_stale',feed({quoteAt:at(6_000)})],
      ['quote_unavailable',feed({quoteAt:null})],
      ['quote_unavailable',feed({},{dataSource:'simulated'})],
      ['quote_unavailable',async () => { throw Error('feed down'); }],
      ['illiquid',feed({bid:.04,ask:.04})],
      ['illiquid',feed({openInterest:49})],
      ['illiquid',feed({openInterest:null})],
      ['illiquid',feed({bid:2,ask:2.6})],                   // 0.60 / 2.30 = 26%
      ['market_closed',feed(),() => Date.parse('2026-12-16T13:00:00Z')],
      ['market_closed',feed(),() => Date.parse('2026-12-19T16:00:00Z')],
    ] as [string,ChainSource,(() => number)?][]) await assert.rejects(place(id,{},chain,now ?? (() => open)), refused(code), code);
    // Fresh when fetched, but over a minute old by the time the account lock is held.
    let clock = open;
    await assert.rejects(place(id,{},async (...args) => { const page = await feed()(...args); clock += 55_000; return page; },() => clock), refused('quote_stale'));
    assert.equal((await rankedAccount(id)).status, 'not_opened');
    await place(id,{},feed({quoteAt:at(-60_000),bid:1.75,ask:2.25,openInterest:50}));      // Every limit exactly met
  });

  await t.test('partial close, roll and full close reconcile to the cent', async () => {
    const id = await member();
    await place(id,{strike:100,contracts:3});              // +630 - 1.95 = 100,628.05
    await assert.rejects(place(id,{action:'BTC',strike:100,contracts:4}), refused('position_missing'));
    // Bought back at the 2.20 ask: -220 - 0.65 = 100,407.40. Two contracts stay reserved.
    assert.deepEqual((await place(id,{action:'BTC',strike:100})).account.positions.map(p => p.contracts), [2]);
    assert.deepEqual(await money(id), {cash:100_407.4,reserved:20_000,buyingPower:80_407.4});
    for (const rollTo of [{strike:105,expiration:'2027-02-05'},{strike:95,expiration:'2027-01-15'},{strike:95,expiration:'2027-01-08'}])
      await assert.rejects(place(id,{action:'ROLL',strike:100,contracts:2,rollTo}), refused('invalid_roll'));
    // Both legs at once: -440 + 420 - 4 x 0.65 = 100,384.80, reserve 19,000.
    const rolled = await place(id,{action:'ROLL',strike:100,contracts:2,rollTo:{strike:95,expiration:'2027-02-05'}});
    assert.deepEqual(rolled.account.positions.map(p => [p.strike,p.expiration,p.contracts]), [[95,'2027-02-05',2]]);
    assert.deepEqual(await money(id), {cash:100_384.8,reserved:19_000,buyingPower:81_384.8});
    // The new leg cannot open: the old leg must not close either.
    const before = await rankedAccount(id);
    const half:ChainSource = (ticker,expiration) => feed(expiration === '2027-02-12' ? {bid:.01} : {})(ticker,expiration);
    await assert.rejects(place(id,{action:'ROLL',strike:95,expiration:'2027-02-05',contracts:2,rollTo:{strike:90,expiration:'2027-02-12'}},half), refused('illiquid'));
    assert.deepEqual(await rankedAccount(id), before);
    await place(id,{action:'BTC',strike:95,expiration:'2027-02-05',contracts:2});          // -440 - 1.30
    assert.deepEqual(await money(id), {cash:99_943.5,reserved:0,buyingPower:99_943.5});
  });

  await t.test('covered calls need free assigned shares and never roll under their entry', async () => {
    const id = await member();
    await place(id,{strike:100});
    await asUser(id, async c => {
      const {id:_id,...put} = event('ASSIGN',{ticker:'SPY',at:new Date(open)});
      await appendEvents(c,await lockAccount(c,id),id,[{...put,id:crypto.randomUUID(),key:'assign',requestHash:'a'.repeat(64)}]);
    });
    assert.deepEqual((await rankedAccount(id)).shares, [{ticker:'SPY',shares:100,available:100,costBasis:100}]);
    await place(id,{kind:'CALL',strike:95});               // Allowed to open; the roll floor is the 100 entry
    await assert.rejects(place(id,{kind:'CALL',strike:105}), refused('insufficient_shares'));
    const roll = (strike:number) => place(id,{action:'ROLL',kind:'CALL',strike:95,rollTo:{strike,expiration:'2027-02-05'}});
    await assert.rejects(roll(90), refused('invalid_roll'));
    await assert.rejects(roll(95), refused('invalid_roll'));
    assert.deepEqual((await roll(100)).account.shares, [{ticker:'SPY',shares:100,available:0,costBasis:100}]);
  });
});

const week = ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
const monday = Date.parse('2026-12-07T16:00:00Z'), friday = Date.parse('2026-12-11T22:00:00Z');   // Friday 17:00, an hour after the close

test('window metrics count sessions, and start from the $100,000 the account opened with', () => {
  const days = week.map((date,i) => ({date,nav:10_000_000+(i+1)*100_000,flow:0}));                  // Up $1,000 a day
  const cycle = {date:'2026-12-08',win:true,opened:'2026-12-07T16:00:00Z'}, joined = Date.parse('2026-12-06T00:00:00Z');
  const m = windowMetrics(days,[cycle],'weekly','2026-12-11',joined);
  near(m.twr,.05);
  assert.deepEqual([m.maxDrawdown,m.downsideDev,m.wins,m.closed], [0,0,1,1]);
  assert.deepEqual(m.requirements.map(r => [r.key,r.have,r.need]), [['navDays',5,5],['closedCycles',1,1]]);
  // The next Tuesday's week starts on Wednesday 9 December, so Tuesday's 102,000 is the base and Tuesday's cycle is out.
  const later = windowMetrics([...days,{date:'2026-12-14',nav:10_500_000,flow:0},{date:'2026-12-15',nav:10_710_000,flow:0}],[cycle],'weekly','2026-12-15',joined);
  near(later.twr,.05);
  assert.equal(later.closed, 0);
  assert.deepEqual((['monthly','all'] as const).map(w => windowMetrics([],[],w,'2026-12-11',joined).requirements.map(r => r.need)), [[15,3],[20,5]]);
});

test('the daily job, the public board and consent in PostgreSQL', {skip:!configured}, async t => {
  const {call,member,siteOwner,owner,joinedOn} = await leaderboardDatabase(t);
  const prefs = (secret:string, body:object) => call('leaderboard/users/preferences',{method:'PATCH',secret,body});
  const board = async (window = 'weekly') => (await call('leaderboard/users?mode=paper&window='+window)).data;
  const counts = async () => (await owner.query(`SELECT (SELECT count(*)::int FROM ul_daily_nav) nav,(SELECT count(*)::int FROM ul_events) events,
    (SELECT count(*)::int FROM ul_closed_cycles) cycles,(SELECT count(*)::int FROM ul_runs) runs,(SELECT count(*)::int FROM ul_results) results`)).rows[0];
  const fixed = (prices:Record<string,number|null>):CloseSource => async () =>
    ({splits:[],closes:Object.fromEntries(Object.entries(prices).filter((e):e is [string,number] => e[1] !== null))});
  const flat = fixed(Object.fromEntries(week.map(day => [day,510])));
  const job = (closes = flat, now = () => friday) => runUserLeaderboard({now,closes});

  await t.test('the cron route and reconcile report counts, with nobody enrolled yet', async () => {
    const cron = await call('cron/covered-call-watch',{headers:{Authorization:'Bearer '+cronSecret}});
    assert.equal(cron.status, 200);
    assert.equal(cron.data.status, 'no_tickers', 'the watch keeps its own answer');
    assert.equal(cron.data.leaderboard.status, 'ok');
    const boss = await siteOwner(), done = await call('admin/leaderboard/users/reconcile',{method:'POST',secret:boss.secret});
    assert.equal(done.status, 200);
    for (const key of ['accounts','navRows','published']) assert.equal(done.data[key], 0, key);
    assert.equal((await call('admin/leaderboard/users/reconcile',{method:'POST',secret:boss.secret,body:{userId:boss.id}})).status, 400);
    assert.deepEqual([(await board()).status,(await board()).rows], ['cohort_building',[]]);
    assert.deepEqual([(await call('leaderboard/users?mode=live')).data.status,(await call('leaderboard/users?window=daily')).status], ['disabled',400]);
  });
  await owner.query('TRUNCATE public.ul_job_checkpoints, public.ul_runs CASCADE');

  // Twelve members sell the 300 put at 2.10 and buy it back at 1.00 + 0.10 x i. The first keeps the most.
  // Member i ends the week at 100,000 + 210 - 100 - 10i - 1.30, so 0.1087% less 0.01% a place.
  const people:Awaited<ReturnType<typeof member>>[] = [];
  for (let i = 0; i < 12; i++) {
    const m = await member();
    const saved = await prefs(m.secret,{mode:'paper',optIn:true,pseudonym:'Fox '+String(i).padStart(2,'0')});
    assert.deepEqual([saved.status,saved.data], [200,{mode:'paper',optedIn:true,pseudonym:'Fox '+String(i).padStart(2,'0'),cooldownUntil:null}]);
    await joinedOn(m.id,'2026-12-06');
    for (const [action,ask] of [['STO',2.2],['BTC',1+i/10]] as const)
      await placeRankedOrder(m.id,order({action,strike:300}),{chain:quotes(monday,{ask,bid:action === 'STO' ? 2.1 : .9}),now:() => monday});
    people.push(m);
  }

  await t.test('two jobs at once and a rerun write every row once', async () => {
    const both = await Promise.all([job(),job()]);
    assert.deepEqual(both.map(r => r.status).sort(), ['busy','ok'], 'the lease lets one through');
    const first = both.find(r => r.status === 'ok')!;
    assert.deepEqual([first.accounts,first.navRows,first.skipped,first.published], [12,60,0,3]);
    const after = await counts();
    assert.deepEqual([after.nav,after.events,after.cycles,after.runs], [60,24,12,3]);
    const again = await job();
    assert.deepEqual([again.status,again.navRows,again.settled,again.published], ['ok',0,0,0]);
    assert.deepEqual(await counts(), after);
    // A crashed worker's lease blocks until it runs out, then the next run takes over.
    await owner.query("UPDATE ul_job_checkpoints SET lease_until=now()+interval '1 minute'");
    assert.equal((await job()).status, 'busy');
    await owner.query("UPDATE ul_job_checkpoints SET lease_until=now()-interval '1 second'");
    assert.equal((await job()).status, 'ok');
    assert.deepEqual(await counts(), after);
  });

  await t.test('without the lease, row locks and keys alone still prevent duplicates', async () => {
    const extra = await member();
    await placeRankedOrder(extra.id,order({strike:300}),{chain:quotes(monday),now:() => monday});
    const before = await counts();
    // Clearing the lease while the first run waits for prices lets a second run in beside it.
    let waiting = 0, release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow:CloseSource = async (...args) => { if (++waiting === 2) release(); await gate; return flat(...args); };
    const one = job(slow);
    while (!waiting) await new Promise(resolve => setTimeout(resolve,5));
    await owner.query("UPDATE ul_job_checkpoints SET lease_until=now()-interval '1 second'");
    const pair = await Promise.all([one,job(slow)]);
    assert.deepEqual(pair.map(r => r.status), ['ok','ok']);
    assert.equal((await counts()).nav, before.nav+5);
    await owner.query('DELETE FROM app_users WHERE id=$1',[extra.id]);
  });

  await t.test('the board shows the first ten of twelve and only what the contract lists', async () => {
    const response = await call('leaderboard/users?mode=paper&window=weekly'), {data} = response;
    assert.equal(response.cache, 'public, max-age=10, stale-while-revalidate=20');
    assert.deepEqual([data.status,data.eligibleCount,data.minCohort,data.rows.length], ['published',12,10,10]);
    assert.deepEqual(data.rows.map((r:{rank:number;pseudonym:string}) => [r.rank,r.pseudonym]), Array.from({length:10},(_,i) => [i+1,'Fox 0'+i]));
    // (210 - 100 - 1.30) / 100,000 = 0.11%; one of one cycle won.
    assert.deepEqual([data.rows[0].twrPct,data.rows[0].maxDrawdownPct,data.rows[0].winRatePct,data.rows[0].closedCycles], [.11,0,100,1]);
    assert.deepEqual([(await board('monthly')).status,(await board('monthly')).rows], ['cohort_building',[]], 'five days are not fifteen');
    const me = (await call('leaderboard/users/me?mode=paper&window=weekly',{secret:people[10].secret}));
    assert.equal(me.cache, 'no-store');
    assert.deepEqual([me.data.rank,me.data.optedIn,me.data.pseudonym,me.data.eligibility.eligible], [11,true,'Fox 10',true]);
    const last = (await call('leaderboard/users/me?window=monthly',{secret:people[11].secret})).data;
    assert.deepEqual([last.rank,last.eligibility.eligible,last.metrics.winRatePct], [null,false,0], '210 - 210 - 1.30 is a loss');
    assert.deepEqual(last.eligibility.requirements.map((r:{have:number;need:number}) => [r.have,r.need]), [[5,15],[1,3]]);
  });

  await t.test('opting out promotes number 11 to 10 at once, and coming back takes 7 days', async () => {
    const out = await prefs(people[3].secret,{mode:'paper',optIn:false});
    assert.deepEqual([out.status,out.data.optedIn], [200,false]);
    const wait = Date.parse(out.data.cooldownUntil)-Date.now();
    assert.ok(Math.abs(wait-7*86_400_000) < 60_000, 'cooldown '+wait);
    const {rows,eligibleCount} = await board();
    assert.equal(eligibleCount, 11);
    assert.deepEqual(rows.map((r:{pseudonym:string}) => r.pseudonym), ['Fox 00','Fox 01','Fox 02','Fox 04','Fox 05','Fox 06','Fox 07','Fox 08','Fox 09','Fox 10']);
    assert.deepEqual(rows.map((r:{rank:number}) => r.rank), [1,2,3,4,5,6,7,8,9,10]);
    const back = () => prefs(people[3].secret,{mode:'paper',optIn:true,pseudonym:'Fox 03'});
    const age = (interval:string) => owner.query('UPDATE ul_enrollments SET opted_out_at=now()-$2::interval WHERE user_id=$1',[people[3].id,interval]);
    assert.deepEqual([(await back()).status,(await back()).data.code], [409,'cooldown_active']);
    // Leaving twice must not be a way around it, nor restart it.
    await prefs(people[3].secret,{mode:'paper',optIn:false});
    await age('6 days 23 hours 59 minutes');
    assert.equal((await back()).data.code, 'cooldown_active');
    await age('7 days 1 minute');
    assert.deepEqual([(await back()).status,(await board()).eligibleCount], [200,12]);
    const flag = async () => (await owner.query('SELECT leaderboard_opt_in on_ FROM app_users WHERE id=$1',[people[3].id])).rows[0].on_;
    assert.equal(await flag(), true);
    await prefs(people[3].secret,{mode:'paper',optIn:false});
    assert.equal(await flag(), false);
  });

  await t.test('fewer than ten consenting members show nobody', async () => {
    await prefs(people[4].secret,{mode:'paper',optIn:false});
    assert.equal((await board()).rows.length, 10, 'exactly ten is enough');
    // A disabled account counts as gone too.
    await owner.query("UPDATE app_users SET status='disabled' WHERE id=$1",[people[5].id]);
    const {status,rows,eligibleCount} = await board();
    assert.deepEqual([status,rows,eligibleCount], ['cohort_building',[],9]);
    assert.equal((await call('leaderboard/users/me',{secret:people[0].secret})).data.rank, null);
    await owner.query("UPDATE app_users SET status='active' WHERE id=$1",[people[5].id]);
  });

  await t.test('pseudonyms are unique, well formed and never the account name', async () => {
    const m = await member(), tryName = async (pseudonym?:string) => { const r = await prefs(m.secret,{mode:'paper',optIn:true,pseudonym}); return [r.status,r.data.code]; };
    for (const bad of [undefined,'','ab','x'.repeat(21),'_abc','a<b>c',m.username.replace('.','_'),m.displayName.replace('.','-'),m.username.replace('.',' ').toUpperCase()])
      assert.deepEqual(await tryName(bad), [400,'invalid_pseudonym'], String(bad));
  });
  await t.test('a taken pseudonym is refused whatever its case, and Live stays shut', async () => {
    const m = await member();
    const taken = await prefs(m.secret,{mode:'paper',optIn:true,pseudonym:'fOX 00'});
    assert.deepEqual([taken.status,taken.data.code], [409,'pseudonym_taken']);
    const live = await prefs(m.secret,{mode:'live',optIn:true,pseudonym:'Somebody'});
    assert.deepEqual([live.status,live.data.code], [409,'live_unavailable']);
    assert.equal((await prefs(m.secret,{mode:'paper',optIn:true,pseudonym:'Somebody',userId:people[0].id})).status, 400, 'the body cannot name an account');
  });

  await t.test('a put that expires in the money is assigned at the official close and valued from it', async () => {
    const m = await member();
    // Monday: the 100 put for Friday at 2.10. Cash 100,209.35.
    await placeRankedOrder(m.id,order({ticker:'ABC',strike:100,expiration:'2026-12-11'}),{chain:quotes(monday),now:() => monday});
    const path = {'2026-12-07':100,'2026-12-08':98,'2026-12-09':96,'2026-12-10':94};
    await owner.query('UPDATE ul_job_checkpoints SET after_account=NULL');
    // Friday's close is not out: four days are kept, the rest waits.
    const early = await job(fixed(path));
    assert.deepEqual([early.navRows,early.settled,early.skipped], [4,0,1]);
    const rest = await job(fixed({...path,'2026-12-11':90}));
    assert.deepEqual([rest.navRows,rest.settled,rest.skipped], [1,1,0]);
    const {rows} = await owner.query(`SELECT n.nav_date::text d,n.nav_cents::float8/100 nav,n.estimated FROM ul_daily_nav n WHERE user_id=$1 ORDER BY 1`,[m.id]);
    assert.deepEqual(rows.map(r => [r.d,r.estimated]), week.map((d,i) => [d,i < 4]), 'open options make the value an estimate');
    // Friday: 100,209.35 - 10,000 + 100 shares at 90 = 99,209.35.
    assert.equal(rows[4].nav, 99_209.35);
    // Thursday: the put is worth 6.00 plus a few cents of time. The 10,000 of collateral is not taken off again.
    assert.ok(rows[3].nav <= 99_609.35 && rows[3].nav > 99_590, 'Thursday '+rows[3].nav);
    const account = await rankedAccount(m.id);
    assert.deepEqual([account.cash,account.reserved,account.netLiq,account.shares], [90_209.35,0,99_209.35,[{ticker:'ABC',shares:100,available:100,costBasis:100}]]);
    assert.equal((await owner.query('SELECT count(*)::int n FROM ul_closed_cycles WHERE user_id=$1',[m.id])).rows[0].n, 0, 'still open, so neither a win nor a loss');
  });
});

test('ranked orders over HTTP', {skip:!configured}, async t => {
  const {call,member} = await leaderboardDatabase(t);
  const now = Date.parse('2026-12-16T16:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const chain = t.mock.method(publicMarketEngine,'chain',quotes(now) as unknown as typeof publicMarketEngine.chain);
  const post = (secret:string, body:object) => call('ranked-paper/orders',{method:'POST',secret,body});
  const a = await member(), b = await member();
  const bad:object[] = [{price:9.99},{bid:9.99},{limit:9.99},{quote:{bid:9}},{userId:b.id},{contracts:0},{contracts:1.5},{contracts:'1'},{strike:500.001}];
  for (const extra of bad) {
    const r = await post(a.secret,{...order(),...extra});
    assert.equal(r.status, 400, JSON.stringify(extra));
  }
  for (const body of [{...order(),action:'ROLL'},{...order(),rollTo:{strike:495,expiration:'2027-02-05'}},
    {...order(),action:'ROLL',rollTo:{strike:495,expiration:'2027-02-05',price:5}},{...order(),idempotencyKey:'1'}]) assert.equal((await post(b.secret,body)).status, 400);
  assert.equal(chain.mock.callCount(), 0, 'a bad order never reaches the feed');
  assert.equal((await call('ranked-paper/account',{secret:b.secret})).data.status, 'not_opened');

  const input = order(), first = await post(b.secret,input);
  assert.deepEqual([first.status,first.data.order.price,first.data.account.cash,Object.keys(first.data).sort()], [201,2.1,100_209.35,['account','order','replayed']]);
  assert.deepEqual([(await post(b.secret,input)).status,(await post(b.secret,input)).data.order.id], [200,first.data.order.id]);
  const conflict = await post(b.secret,{...input,contracts:2});
  assert.deepEqual([conflict.status,conflict.data.code], [409,'idempotency_conflict']);
  t.mock.timers.setTime(now+120_000);
  const stale = await post(b.secret,order());
  assert.deepEqual([stale.status,stale.data.code], [422,'quote_stale']);
  const {data} = await call('ranked-paper/account',{secret:b.secret});
  assert.deepEqual([data.status,data.startingCash,data.reserved,data.buyingPower,data.positions.length,data.recent.length], ['open',100_000,50_000,50_209.35,1,1]);
});

test('before migration 017 reads say unavailable', async t => {
  const previous = process.env.APP_DATABASE_URL;
  process.env.APP_DATABASE_URL = '';
  t.after(() => { if (previous === undefined) delete process.env.APP_DATABASE_URL; else process.env.APP_DATABASE_URL = previous; });
  assert.deepEqual([(await publicBoard('paper','weekly')).status,(await publicBoard('live','weekly')).status,(await rankedAccount(crypto.randomUUID())).status],
    ['unavailable','disabled','unavailable']);
  assert.equal((await runUserLeaderboard({now:() => friday})).status, 'unavailable');
  await assert.rejects(placeRankedOrder(crypto.randomUUID(),order()), (e:unknown) => e instanceof AccountError && e.status === 503 && e.code === 'ranked_unavailable');
});
