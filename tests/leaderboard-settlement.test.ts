import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import handler from '../api/[...route].ts';
import {createHealthCheck} from '../src/health.ts';
import {universe} from '../src/config/leaderboardUniverse.ts';
import {activeWeek,evaluateContract,queryEntries,settledSorts,weekEnd} from '../src/services/leaderboardEngine.ts';
import type {Row,Strategy} from '../src/services/leaderboardEngine.ts';
import {mayReplace,sampleSnapshots} from '../src/services/leaderboardRefresh.ts';
import {backfillWeek,earningsCalendar,settleFinishedWeeks,settleRow,settled,summarize} from '../src/services/leaderboardSettlement.ts';
import type {Bar} from '../src/services/leaderboardSettlement.ts';
import {pageFrom,refileLateCaptures,saveSettled,saveSnapshots,settlementStatus} from '../src/services/leaderboardStore.ts';
import type {Snapshot} from '../src/services/leaderboardStore.ts';

const week='2026-12-14', friday='2026-12-18', monday=Date.parse('2026-12-14T15:00Z');
function opened(strategy:Strategy,strike:number,expiration:string,mark=2,ticker='NVDA'):Row {
  const kind=strategy==='csp'?'PUT' as const:'CALL' as const;
  const r=evaluateContract(ticker,{price:100},{symbol:ticker,kind,strike,bid:mark-.1,ask:mark+.1,expiration,multiplier:100,iv:.5,
    delta:kind==='PUT'?-.25:.25,gamma:null,theta:null,vega:null,rho:null,last:null,volume:200,openInterest:900},null,monday,'Tradier')!;
  return {...r,entry_mark:r.mark_price,entry_stock_price:100,entry_at:new Date(monday).toISOString()};
}
const near=(a:number|null|undefined,b:number)=>assert.ok(Math.abs(a!-b)<1e-9,a+' ≠ '+b);
async function scratch(run:(file:string)=>Promise<void>) {
  const dir=await mkdtemp(join(tmpdir(),'settle-'));
  try { await run(join(dir,'archive.json')); } finally { await rm(dir,{recursive:true}); }
}
const load=async(file:string):Promise<Snapshot[]>=>JSON.parse(await readFile(file,'utf8'));

test('short puts: at or above the strike wins all premium, below it is a loss',()=>{
  for(const close of [90,97]){
    const r=settleRow(opened('csp',90,friday),friday,close);
    assert.deepEqual([r.outcome_status,r.is_winner,r.exit_mark,r.decay_pct],['won_expired_otm',true,0,100]);
    near(r.realized_profit_per_contract,200);
    near(r.realized_roc_pct,2/90*100);
    near(r.realized_annualized_yield_pct,2/90*100*365/4);
  }
  const lost=settleRow(opened('csp',90,friday),friday,85);
  assert.deepEqual([lost.outcome_status,lost.is_winner,lost.exit_mark,lost.decay_pct],['assigned_or_loss',false,5,-100]);
  near(lost.realized_profit_per_contract,-300);
  assert.equal(queryEntries([lost],new URLSearchParams(),true).rows.length,0);
  assert.equal(queryEntries([lost],new URLSearchParams('winnersOnly=false'),true).rows.length,1);
});
test('covered calls are scored by the position\'s realized ROC: premium plus the share move capped at the strike',()=>{
  const kept=settleRow(opened('cc',110,friday),friday,110);
  assert.deepEqual([kept.outcome_status,kept.is_winner,kept.decay_pct],['won_expired_otm',true,100]);
  near(kept.realized_roc_pct,12); // $2 premium + $10 share gain on $100
  const fell=settleRow(opened('cc',110,friday),friday,97);
  assert.deepEqual([fell.outcome_status,fell.is_winner,fell.exit_mark],['assigned_or_loss',false,0],'call expired worthless but the shares lost more than the premium');
  near(fell.realized_profit_per_contract,-100);
  assert.equal(settleRow(opened('cc',110,friday),friday,99).is_winner,true,'a $1 drop is covered by the $2 premium');
  const away=settleRow(opened('cc',110,friday),friday,115);
  assert.deepEqual([away.outcome_status,away.is_winner,away.exit_mark,away.decay_pct],['won_called_away',true,5,100]);
  near(away.realized_profit_per_contract,(2+110-100)*100); // premium plus the shares' gain to the strike
  near(away.realized_roc_pct,12);
  const below={...opened('cc',110,friday),strike:95}; // stock 100: the strike sits below the entry price
  const lost=settleRow(below,friday,99);
  assert.deepEqual([lost.outcome_status,lost.is_winner],['assigned_or_loss',false]);
  assert.equal(queryEntries([kept,away,lost],new URLSearchParams(),true).rows.length,2);
  assert.equal(queryEntries([kept,away,lost],new URLSearchParams('winnersOnly=false'),true).rows.length,3);
});
test('contracts that outlive the week carry over with their week-end mark and stay out of the win rate',()=>{
  const r=opened('csp',90,'2027-01-08');
  const open=settleRow(r,friday,104,.5,{high:106,low:97});
  assert.deepEqual([open.outcome_status,open.is_winner,open.exit_mark,open.decay_pct,open.realized_roc_pct,open.week_low_price],['carried_over',false,.5,75,null,97]);
  const stats=summarize([open,settleRow(opened('csp',90,friday),friday,95),settleRow(opened('csp',90,friday),friday,80)]);
  assert.deepEqual([stats.trackedCount,stats.settledCount,stats.carriedOverCount,stats.winnersCount,stats.lossesCount,stats.winRatePct],[3,2,1,1,1,50]);
  const later=settleRow(open,'2027-01-08',88);
  assert.deepEqual([later.outcome_status,later.settled_in_week,later.exit_mark],['assigned_or_loss','2027-01-04',2]);
  assert.equal(settleRow(r,friday,null).outcome_status,'pending');
});
const head={week_start:week,week_label:'Week of Dec 14, 2026',strategy:'csp' as const,refreshed_at:new Date(monday).toISOString(),
  market_context_json:{sp500:1,sp500Pct:0,nasdaq:1,nasdaqPct:0,vix:1,vixPct:0},universe_count:1,data_source:'Tradier' as const,status:'ready'};
const scored=[...Array.from({length:80},(_,i)=>settleRow(opened('csp',90,friday,1+i/100),friday,95)),
  ...Array.from({length:20},()=>settleRow(opened('csp',90,friday),friday,80))];
test('pruning keeps the best 50 winners and the largest losses, 75 rows, after nothing is carried over',()=>{
  const s=settled(head,scored,'live_tracked',monday), stats=s.summary_stats_json!;
  assert.equal(s.rows.length,70);
  assert.ok(s.rows.slice(0,50).every((r,i)=>r.is_winner && r.rank_index===i+1 && (!i || r.realized_roc_pct!<=s.rows[i-1].realized_roc_pct!)));
  assert.ok(s.rows.slice(50).every(r=>r.outcome_status==='assigned_or_loss'));
  assert.equal(settled(head,[...scored,...scored],'live_tracked',monday).rows.length,75);
  assert.deepEqual([stats.trackedCount,stats.winnersCount,stats.winRatePct,stats.expiredOtmWins,stats.avgDecayPct],[100,80,80,80,100]);
  const open=settled(head,[...scored,settleRow(opened('csp',90,'2027-01-08'),friday,95,1)],'live_tracked',monday);
  assert.equal(open.rows.length,101,'nothing is pruned while a contract is open');
  near(stats.topRealizedYieldPct,s.rows[0].realized_roc_pct!);
  assert.equal(summarize([]).winRatePct,null);
});
test('settled queries sort every outcome column both ways and page by 20',()=>{
  const rows=settled(head,scored,'live_tracked',monday).rows.filter(r=>r.is_winner).map(r=>({...r,exit_stock_price:60+r.rank_index}));
  for(const sortBy of settledSorts) for(const sortDir of ['asc','desc']){
    const list=queryEntries(rows,new URLSearchParams({sortBy,sortDir,pageSize:'50'}),true).rows.map(r=>(sortBy==='stock_price'?r.exit_stock_price:r[sortBy])!);
    assert.ok(list.every((v,i)=>!i || (sortDir==='asc'?v>=list[i-1]:v<=list[i-1])),sortBy+' '+sortDir);
  }
  assert.equal(queryEntries(rows,new URLSearchParams('page=3'),true).rows.length,10);
  assert.equal(queryEntries(rows,new URLSearchParams('minStockPrice=100'),true).pagination.totalItems,11);
});

const days=Array.from({length:56},(_,i)=>new Date(Date.UTC(2026,9,26+i))).filter(d=>d.getUTCDay()%6).map(d=>d.toISOString().slice(0,10));
const bars=new Map<string,Bar[]>(['^GSPC','^IXIC','^VIX',...Object.keys(universe)].map((ticker,i)=>[ticker,
  days.map((date,d)=>{const open=40+i*3+Math.sin(d*1.7+i)*2, close=open+Math.cos(d+i);return {date,open,close,high:Math.max(open,close)+.5,low:Math.min(open,close)-.5};})]));
test('December backfill settles on the real close, tags its source and never repeats or replaces a live result',()=>scratch(async file=>{
  const batch=backfillWeek(week,bars,monday);
  assert.deepEqual(batch.map(s=>s.strategy),['csp','cc']);
  for(const s of batch){
    assert.deepEqual([s.snapshot_mode,s.settlement_source,s.week_end],['settled','december_ohlc_backfill',friday]);
    assert.ok(s.rows.length>0 && s.rows.length<=75 && s.summary_stats_json!.trackedCount>=s.summary_stats_json!.winnersCount);
    for(const r of s.rows.filter(r=>r.is_winner)){
      const list=bars.get(r.ticker)!;
      assert.equal(r.entry_stock_price,list.find(b=>b.date===week)!.open);
      assert.equal(r.exit_stock_price,list.find(b=>b.date===friday)!.close);
      assert.deepEqual([r.bid,r.ask,r.delta_source,r.expiration_date,r.outcome_status],[null,null,'estimated_bs',friday,r.strategy==='csp' || r.exit_stock_price!<=r.strike ? 'won_expired_otm' : 'won_called_away']);
      assert.ok(r.week_high_price!>=r.exit_stock_price! && r.week_low_price!<=r.exit_stock_price!);
      assert.ok(Math.abs(r.delta)<=.35 && Math.abs(r.delta)>=.1);
    }
  }
  assert.equal((await saveSettled(batch,false,file)).length,2);
  assert.equal((await saveSettled(batch,false,file)).length,0);
  assert.equal((await saveSettled(batch,true,file)).length,2);
  assert.equal((await load(file)).length,2);
  const live=(await load(file)).map(s=>({...s,settlement_source:'live_tracked' as const}));
  await writeFile(file,JSON.stringify(live));
  assert.equal((await saveSettled(batch,true,file)).length,0);
  assert.equal((await load(file))[0].settlement_source,'live_tracked');
}));
test('holiday weeks end on Thursday and live picks roll over at the last close',()=>{
  assert.deepEqual([weekEnd('2026-12-21'),weekEnd(week)],['2026-12-24',friday]);
  for(const [time,expected] of [['2026-12-18T20:59Z',week],['2026-12-18T21:00Z','2026-12-21'],['2026-12-24T17:59Z','2026-12-21'],['2026-12-24T18:00Z','2026-12-28']])
    assert.equal(activeWeek(Date.parse(time)),expected,time);
});
test('late captures move to the coming week once',()=>scratch(async file=>{
  const late=sampleSnapshots(monday).map(s=>({...s,status:'ready',refreshed_at:'2026-12-20T02:26:50.726Z'}));
  await writeFile(file,JSON.stringify(late));
  assert.equal((await refileLateCaptures(file)).length,2);
  assert.equal((await refileLateCaptures(file)).length,0);
  assert.deepEqual((await load(file)).map(s=>[s.week_start,s.week_end]),[['2026-12-21','2026-12-24'],['2026-12-21','2026-12-24']]);
}));
test('a tracked week settles from its first capture, including picks that later leave the ranking',()=>scratch(async file=>{
  const snap=(rows:Row[],time:number):Snapshot=>({...head,refreshed_at:new Date(time).toISOString(),total_contracts:rows.length,rows:rows.map((r,i)=>({...r,rank_index:i+1}))});
  const bare=(...args:Parameters<typeof opened>)=>{const {entry_mark:_,entry_stock_price:__,entry_at:___,...r}=opened(...args);return r as Row;};
  await saveSnapshots([snap([bare('csp',90,friday),bare('csp',95,friday,3,'AMD'),bare('csp',90,'2027-01-08',2,'SPY')],monday)],monday,file);
  const later=monday+2*86400000;
  await saveSnapshots([snap([bare('csp',90,friday,.4)],later)],later,file); // AMD and SPY fell out; NVDA is cheaper now.
  const page=pageFrom(await load(file),new URLSearchParams({week}));
  assert.equal(page.pagination.totalItems,1,'frozen rows stay out of the live ranking');
  const after=Date.parse('2026-12-18T21:30Z');
  assert.deepEqual(await settleFinishedWeeks({now:Date.parse('2026-12-18T20:30Z'),file}),[],'nothing settles before the close');
  const prices:Record<string,number>={NVDA:99,AMD:92,SPY:101};
  const fetcher:typeof fetch=async input=>{
    const symbol=decodeURIComponent(new URL(String(input)).pathname.split('/').at(-1)!), close=prices[symbol]??20;
    const days=['2026-12-11',friday].map(d=>Date.parse(d+'T14:30Z')/1000);
    return Response.json({chart:{result:[{timestamp:days,indicators:{quote:[{open:days.map(()=>close),close:days.map(()=>close)}]}}]}});
  };
  const [done]=await settleFinishedWeeks({now:after,quotes:false,fetcher,env:{},file});
  assert.deepEqual([done.trackedCount,done.settledCount,done.carriedOverCount,done.winnersCount,done.winRatePct],[3,2,1,1,50]);
  const [saved]=await load(file);
  assert.deepEqual([saved.snapshot_mode,saved.settlement_source],['settled','live_tracked']);
  const nvda=saved.rows.find(r=>r.ticker==='NVDA')!;
  assert.deepEqual([nvda.entry_mark,nvda.exit_mark,nvda.exit_stock_price],[2,0,99]);
  assert.equal(saved.rows.find(r=>r.ticker==='AMD')!.outcome_status,'assigned_or_loss','a loss that left the ranking still counts');
  assert.equal(saved.rows.find(r=>r.ticker==='SPY')!.outcome_status,'carried_over');
  assert.deepEqual(await settleFinishedWeeks({now:after,quotes:false,fetcher,env:{},file}),[],'nothing new until SPY expires');
  // SPY expires Jan 8 above its strike: the original week's totals update and the week is pruned.
  const january:typeof fetch=async input=>{
    const days=['2026-12-11',friday,'2027-01-08'].map(d=>Date.parse(d+'T14:30Z')/1000);
    const symbol=decodeURIComponent(new URL(String(input)).pathname.split('/').at(-1)!), close=symbol==='SPY'?95:prices[symbol]??20;
    return Response.json({chart:{result:[{timestamp:days,indicators:{quote:[{open:days.map(()=>close),close:days.map(()=>close),high:days.map(()=>close+3),low:days.map(()=>close-3)}]}}]}});
  };
  const [jan]=await settleFinishedWeeks({now:Date.parse('2027-01-08T22:00Z'),quotes:false,fetcher:january,env:{},file});
  assert.deepEqual([jan.week_start,jan.settledCount,jan.carriedOverCount,jan.winnersCount],[week,3,0,2]);
  near(jan.winRatePct,200/3);
  const spy=(await load(file))[0].rows.find(r=>r.ticker==='SPY')!;
  assert.deepEqual([spy.outcome_status,spy.settled_in_week,spy.exit_mark,spy.week_low_price],['won_expired_otm','2027-01-04',0,92]);
}));
test('missing closes leave the week open',()=>scratch(async file=>{
  const {entry_mark:_,...r}=opened('csp',90,friday);
  await saveSnapshots([{...head,total_contracts:1,rows:[{...r,rank_index:1}]}],monday,file);
  const fetcher:typeof fetch=async()=>Response.json({chart:{result:[{timestamp:[]}]}});
  await assert.rejects(settleFinishedWeeks({now:Date.parse('2026-12-18T21:30Z'),quotes:false,fetcher,env:{},file}),/closes are missing/);
  assert.notEqual((await load(file))[0].snapshot_mode,'settled');
}));
test('holiday week: Thursday Dec 24 closes at 13:00 ET and settles that evening',()=>scratch(async file=>{
  const xmas='2026-12-21', at=Date.parse('2026-12-21T15:00Z');
  const {entry_mark:_,entry_stock_price:__,entry_at:___,...r}=opened('csp',90,'2026-12-24');
  await saveSnapshots([{...head,week_start:xmas,week_label:'Week of Dec 21, 2026',refreshed_at:new Date(at).toISOString(),total_contracts:1,
    rows:[{...r,rank_index:1}]}],at,file);
  const days=['2026-12-18','2026-12-24'].map(d=>Date.parse(d+'T14:30Z')/1000);
  const fetcher:typeof fetch=async()=>Response.json({chart:{result:[{timestamp:days,indicators:{quote:[{open:[99,99],close:[99,99]}]}}]}});
  assert.deepEqual(await settleFinishedWeeks({now:Date.parse('2026-12-24T17:59Z'),quotes:false,fetcher,env:{},file}),[]);
  const [done]=await settleFinishedWeeks({now:Date.parse('2026-12-24T21:30Z'),quotes:false,fetcher,env:{},file});
  assert.deepEqual([done.week_start,done.winnersCount],[xmas,1]);
  assert.equal((await load(file))[0].settlement_source,'live_tracked');
}));
test('health reports a missing Monday freeze and a finished week left unsettled',()=>scratch(async file=>{
  await writeFile(file,'[]');
  const sunday=Date.parse('2026-12-20T18:00Z'), mondayLate=Date.parse('2026-12-21T16:30Z');
  assert.equal((await settlementStatus(sunday,file)).status,'ok','not due before the first session');
  assert.deepEqual(await settlementStatus(mondayLate,file),{activeWeek:'2026-12-21',frozenMondayRows:0,lastSettledWeek:null,unsettledWeeks:[],status:'missing_monday_freeze'});
  const {entry_mark:_,...r}=opened('csp',90,friday);
  await saveSnapshots([{...head,week_start:'2026-12-21',refreshed_at:'2026-12-21T15:00:00Z',total_contracts:1,rows:[{...r,rank_index:1}]}],Date.parse('2026-12-21T15:00Z'),file);
  assert.deepEqual(await settlementStatus(mondayLate,file),{activeWeek:'2026-12-21',frozenMondayRows:1,lastSettledWeek:null,unsettledWeeks:[],status:'ok'});
  const friday2=Date.parse('2026-12-28T16:00Z');
  assert.deepEqual((await settlementStatus(friday2,file)).unsettledWeeks,['2026-12-21']);
  assert.equal((await settlementStatus(friday2,file)).status,'week_not_settled');
  const report=await createHealthCheck({database:()=>'unconfigured',rls:()=>'unconfigured',encryption:()=>'unconfigured',
    marketFeed:()=>'configured',snaptrade:()=>'unconfigured'},undefined,()=>settlementStatus(friday2,file))();
  assert.equal(report.leaderboardSettlement.status,'week_not_settled');
  const broken=await createHealthCheck({database:()=>'unconfigured'},undefined,()=>Promise.reject(Error('down')))();
  assert.equal((await createHealthCheck({database:()=>'unconfigured'})()).leaderboardSettlement.status,'unconfigured','no app database, no archive query');
  assert.deepEqual(broken.leaderboardSettlement,{status:'unavailable'});
}));
test('a week with nothing expired opens on every tracked contract, best score first, and never lists an open one before a real result',()=>{
  const carried=(ticker:string,score:number)=>({...settleRow(opened('csp',90,'2027-01-15',2,ticker),friday,95,1.5),wheel_score:score});
  const open=settled(head,[carried('AMD',60),carried('SPY',90),carried('NVDA',75)],'live_tracked',monday);
  const page=(s:Snapshot,q='')=>pageFrom([s],new URLSearchParams('week='+week+q));
  const first=page(open);
  assert.deepEqual(first.rows.map(r=>r.ticker),['SPY','NVDA','AMD']);
  assert.deepEqual([first.availableWeeks[0].awaiting_expiry,first.availableWeeks[0].label],[true,'Dec 14 – Dec 18 (Open · Awaiting Expiry)']);
  assert.equal(page(open,'&winnersOnly=true').rows.length,0,'Winners Only still works when asked for');
  // One loss and one win settle: winners are the default again, and open contracts stay last in both directions.
  const partial=settled(head,[...open.rows,settleRow(opened('csp',90,friday),friday,80),settleRow(opened('csp',90,friday),friday,95)],'live_tracked',monday);
  assert.equal(page(partial).availableWeeks[0].awaiting_expiry,false);
  assert.ok(page(partial).rows.length===1 && page(partial).rows[0].is_winner);
  for(const sortBy of ['realized_profit_per_contract','realized_roc_pct','realized_annualized_yield_pct']) for(const sortDir of ['asc','desc']){
    const status=page(partial,'&winnersOnly=false&sortBy='+sortBy+'&sortDir='+sortDir).rows.map(r=>r.outcome_status);
    assert.deepEqual(status,[...sortDir==='asc'?['assigned_or_loss','won_expired_otm']:['won_expired_otm','assigned_or_loss'],...Array(3).fill('carried_over')],sortBy+' '+sortDir);
  }
});
test('Dec 24 (13:00 ET close) and Dec 31 (16:00 ET close) settle on their own close, and not in the 20 minutes after it',()=>scratch(async file=>{
  for(const [start,end,early,ready] of [['2026-12-21','2026-12-24','2026-12-24T18:16Z','2026-12-24T18:20Z'],['2026-12-28','2026-12-31','2026-12-31T21:16Z','2026-12-31T21:20Z']]){
    const at=Date.parse(start+'T15:00Z'), {entry_mark:_,entry_stock_price:__,entry_at:___,...r}=opened('csp',90,end);
    assert.equal(weekEnd(start),end);
    await writeFile(file,'[]');
    await saveSnapshots([{...head,week_start:start,refreshed_at:new Date(at).toISOString(),total_contracts:1,rows:[{...r,rank_index:1}]}],at,file);
    const days=[start,end].map(d=>Date.parse(d+'T14:30Z')/1000), prices=[80,99];
    const fetcher:typeof fetch=async()=>Response.json({chart:{result:[{timestamp:days,indicators:{quote:[{open:prices,close:prices}]}}]}});
    assert.deepEqual(await settleFinishedWeeks({now:Date.parse(early),quotes:false,fetcher,file}),[],early);
    const [done]=await settleFinishedWeeks({now:Date.parse(ready),quotes:false,fetcher,file});
    assert.deepEqual([done.week_start,done.settledCount,done.winnersCount],[start,1,1]);
    assert.equal((await load(file))[0].rows[0].exit_stock_price,99);
  }
}));
test('December backfill raises volatility for an earnings release inside the week',async()=>{
  const plain=backfillWeek(week,bars,monday).flatMap(s=>s.rows);
  const ticker=plain.find(r=>!['SPY','QQQ','IWM','GLD','TLT','XLF','SMH','IBIT'].includes(r.ticker))!.ticker;
  const raised=backfillWeek(week,bars,monday,new Map([[ticker,[{date:'2026-12-16',time:'time-after-hours'}]]])).flatMap(s=>s.rows);
  const before=settled(head,backfillWeek(week,bars,monday).flatMap(s=>s.strategy==='csp'?s.rows:[]),'december_ohlc_backfill',monday);
  assert.ok(before.rows.length>0);
  const mine=raised.filter(r=>r.ticker===ticker), theirs=plain.filter(r=>r.ticker===ticker);
  assert.ok(mine.length && mine.every(r=>r.reason_summary.includes('earnings 2026-12-16') && r.days_to_er===2 && !r.earnings_safe));
  assert.ok(mine.some(r=>r.iv_pct!>theirs[0].iv_pct!*1.5),'event variance raises the volatility input');
  // A pre-market release on Monday is already in Monday's open, and a Friday after-hours one comes after expiration.
  for(const event of [{date:week,time:'time-pre-market'},{date:friday,time:'time-after-hours'}])
    assert.ok(backfillWeek(week,bars,monday,new Map([[ticker,[event]]])).flatMap(s=>s.rows).filter(r=>r.ticker===ticker).every(r=>!r.reason_summary.includes('earnings')));
  const calendar=await earningsCalendar('2026-12-07','2026-12-09',async input=>Response.json({data:{rows:String(input).endsWith('12-09')?
    [{symbol:'AVGO',time:'time-after-hours'},{symbol:'ADBE',time:'time-after-hours'}]:[]}}));
  assert.deepEqual([...calendar],[['AVGO',[{date:'2026-12-09',time:'time-after-hours'}]]],'only tickers in the universe');
  await assert.rejects(earningsCalendar('2026-12-07','2026-12-07',async()=>new Response('',{status:503})),/unavailable for 2026-12-07/);
});
test('manual settlement fails closed',async()=>{
  const before=process.env.CRON_SECRET, server=createServer(handler).listen(0,'127.0.0.1');
  try {
    await once(server,'listening');
    const address=server.address();
    assert.ok(address && typeof address!=='string');
    const url='http://127.0.0.1:'+address.port+'/api/leaderboard/settle';
    delete process.env.CRON_SECRET;
    assert.equal((await fetch(url,{method:'POST'})).status,401);
    assert.equal((await fetch(url,{method:'POST',headers:{Authorization:'Bearer '}})).status,401);
    process.env.CRON_SECRET='test-only-secret-value';
    assert.equal((await fetch(url,{method:'POST',headers:{Authorization:'Bearer invalid'}})).status,401);
    const forged=await fetch(url,{method:'POST',headers:{Cookie:'__Host-ol='+'a'.repeat(43)}});
    assert.ok([401,403,503].includes(forged.status));
    assert.equal((await fetch(url)).status,405);
  } finally {
    server.close();
    if(before) process.env.CRON_SECRET=before; else delete process.env.CRON_SECRET;
  }
});
test('disposable Postgres settles a tracked week and refuses to replace it',{skip:!process.env.LEADERBOARD_TEST_DATABASE_URL},async()=>{
  const before=process.env.DATABASE_URL;
  process.env.DATABASE_URL=process.env.LEADERBOARD_TEST_DATABASE_URL;
  try {
    const fresh='../src/services/leaderboardStore.ts?settlement';
    const store=await import(fresh) as typeof import('../src/services/leaderboardStore.ts');
    const batch=backfillWeek(week,bars,monday);
    assert.equal((await store.saveSettled(batch)).length,2);
    assert.equal((await store.saveSettled(batch)).length,0);
    assert.equal((await store.saveSettled(batch,true)).length,2);
    const all=await store.readSnapshots(new URLSearchParams({week}));
    const page=store.pageFrom(all,new URLSearchParams({week}));
    assert.equal(page.availableWeeks.find(w=>w.week_start===week)!.settlement_source,'december_ohlc_backfill');
    assert.equal(page.pagination.totalItems,batch[0].rows.length);
    assert.equal(page.rows[0].realized_roc_pct,batch[0].rows[0].realized_roc_pct);
    assert.equal((await store.saveSettled(batch.map(s=>({...s,settlement_source:'live_tracked' as const})))).length,0);
  } finally {
    if(before) process.env.DATABASE_URL=before; else delete process.env.DATABASE_URL;
  }
});

test('a scan replaces the week only when it is current, in session and deep enough',()=>{
  const scan=(refreshed_at:string,universe_count=60,status='ready',week_start='2026-12-21')=>[{refreshed_at,universe_count,status,week_start}];
  const old={universe_count:60,refreshed_at:'2026-12-21T16:17:00Z'}, open='2026-12-22T17:47:00Z', shut='2026-12-22T11:17:00Z', week='2026-12-21';
  assert.equal(mayReplace([],undefined,false,week),false);
  assert.equal(mayReplace(scan(open),old,false,week),true);
  assert.equal(mayReplace(scan(shut),old,false,week),false,'closed-market quotes never replace a ranking');
  assert.equal(mayReplace(scan(shut),undefined,false,week),true,'but they may fill an empty week');
  assert.equal(mayReplace(scan(open),old,false,'2026-12-28'),false,'the week ended during the scan');
  assert.deepEqual([47,48].map(n=>mayReplace(scan(open,n,'partial'),old,false,week)),[false,true]);
  assert.equal(mayReplace(scan(open,60,'partial'),old,true,week),false,'missing expirations despite full ticker count');
  assert.equal(mayReplace(scan(open,59,'partial'),old,true,week),false);
  assert.equal(mayReplace(scan(open,30,'partial'),{...old,refreshed_at:shut},false,week),true,'a pre-open ranking never blocks a session run');
});
test('only a capture whose delayed quotes are from the session freezes entry marks',async()=>{
  for(const [at,frozen] of [['14:29',false],['14:44',false],['14:45',true],['20:59',true],['21:00',false],['22:16',false]] as const)
    await scratch(async file=>{
      const time=Date.parse('2026-12-14T'+at+'Z'), {entry_mark:_,...r}=opened('csp',90,friday);
      await saveSnapshots([{...head,refreshed_at:new Date(time).toISOString(),total_contracts:1,rows:[{...r,rank_index:1}]}],time,file);
      assert.equal((await load(file))[0].rows.length,frozen?2:1,at);
    });
});

test('a short manual scan saves a ranking but never freezes the week',()=>scratch(async file=>{
  const time=Date.parse('2026-12-14T15:30Z'), {entry_mark:_,...r}=opened('csp',90,friday);
  const save=(freeze:boolean)=>saveSnapshots([{...head,refreshed_at:new Date(time).toISOString(),total_contracts:1,rows:[{...r,rank_index:1}]}],time,file,freeze);
  await save(false);
  assert.equal((await load(file))[0].rows.length,1);
  await save(true);
  assert.equal((await load(file))[0].rows.length,2,'the next full run still can');
}));

test('the workflow keeps off-peak triggers inside the session in both EST and EDT',async()=>{
  const yml=await readFile('.github/workflows/leaderboard-refresh.yml','utf8');
  const times=[...yml.matchAll(/cron: '(\d+) (\d+) \* \* 1-5'/g)].map(m=>[+m[2],+m[1]]);
  assert.ok(times.every(([,minute])=>minute%30!==0),'never on :00 or :30');
  // 09:45 ET is 14:45 UTC in winter; the 16:00 close is 20:00 UTC in summer.
  assert.ok(times.filter(([h,m])=>h*60+m>=885 && h*60+m<1200).length>=4);
});

test('estimated marks have no path to the archive',async()=>{
  const text=(name:string)=>readFile('src/services/'+name+'.ts','utf8');
  for(const writer of ['leaderboardRefresh','leaderboardStore','leaderboardSettlement'])
    assert.doesNotMatch(await text(writer),/from '\.\/(liveOptionEstimator|leaderboardLive|marketDataRouter)/,writer);
  assert.doesNotMatch(await text('leaderboardLive'),/save(Snapshots|Settled)/);
});

test('midweek expiration settles from its own close even when Friday reverses the outcome',()=>scratch(async file=>{
  const expiry='2026-12-16';
  const r=opened('csp',90,expiry);
  await saveSnapshots([{...head,total_contracts:1,rows:[{...r,rank_index:1}]}],monday,file);
  const fetcher:typeof fetch=async()=>{
    const timestamp=['2026-12-11',expiry,friday].map(d=>Date.parse(d+'T14:30Z')/1000);
    const close=[100,88,105];
    return Response.json({chart:{result:[{timestamp,indicators:{quote:[{open:close,close}]}}]}});
  };
  await settleFinishedWeeks({now:Date.parse('2026-12-18T22:00Z'),quotes:false,fetcher,env:{},file});
  const [saved]=await load(file);
  assert.deepEqual([saved.rows[0].exit_stock_price,saved.rows[0].exit_mark,saved.rows[0].outcome_status],[88,2,'assigned_or_loss']);
  assert.equal(settleRow({...r,entry_at:expiry+'T14:30Z'},expiry,95).realized_annualized_yield_pct,null);
}));
