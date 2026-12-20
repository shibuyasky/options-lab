import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import handler from '../api/[...route].ts';
import {universe} from '../src/config/leaderboardUniverse.ts';
import {activeWeek,evaluateContract,queryEntries,settledSorts,weekEnd} from '../src/services/leaderboardEngine.ts';
import type {Row,Strategy} from '../src/services/leaderboardEngine.ts';
import {sampleSnapshots} from '../src/services/leaderboardRefresh.ts';
import {backfillWeek,settleFinishedWeeks,settleRow,settled,summarize} from '../src/services/leaderboardSettlement.ts';
import type {Bar} from '../src/services/leaderboardSettlement.ts';
import {pageFrom,refileLateCaptures,saveSettled,saveSnapshots} from '../src/services/leaderboardStore.ts';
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
test('covered calls: expiring worthless wins, called away is not a decay win',()=>{
  assert.equal(settleRow(opened('cc',110,friday),friday,110).outcome_status,'won_expired_otm');
  const away=settleRow(opened('cc',110,friday),friday,111);
  assert.deepEqual([away.outcome_status,away.is_winner,away.exit_mark],['won_called_away',false,1]);
  near(away.realized_roc_pct,1);
});
test('contracts that outlive the week need 25% decay while out of the money',()=>{
  const r=opened('csp',90,'2027-01-08');
  const won=settleRow(r,friday,104,.5);
  assert.deepEqual([won.outcome_status,won.is_winner,won.decay_pct],['won_theta_decay',true,75]);
  near(won.realized_profit_per_contract,150);
  assert.equal(settleRow(r,friday,104,1.5).is_winner,true);
  assert.deepEqual([1.51,2.4].map(mark=>settleRow(r,friday,104,mark).outcome_status),['pending','assigned_or_loss']);
  assert.equal(settleRow(r,friday,89,.5).outcome_status,'assigned_or_loss');
  for(const unknown of [settleRow(r,friday,104,null),settleRow(r,friday,null,1)]) assert.equal(unknown.exit_mark,undefined);
});
const head={week_start:week,week_label:'Week of Dec 14, 2026',strategy:'csp' as const,refreshed_at:new Date(monday).toISOString(),
  market_context_json:{sp500:1,sp500Pct:0,nasdaq:1,nasdaqPct:0,vix:1,vixPct:0},universe_count:1,data_source:'Tradier' as const,status:'ready'};
const scored=[...Array.from({length:80},(_,i)=>settleRow(opened('csp',90,friday,1+i/100),friday,95)),
  ...Array.from({length:20},()=>settleRow(opened('csp',90,friday),friday,80))];
test('pruning keeps the best 50 winners and totals for every tracked contract',()=>{
  const s=settled(head,scored,'live_tracked',monday), stats=s.summary_stats_json!;
  assert.equal(s.rows.length,50);
  assert.ok(s.rows.every((r,i)=>r.is_winner && r.rank_index===i+1 && (!i || r.realized_roc_pct!<=s.rows[i-1].realized_roc_pct!)));
  assert.deepEqual([stats.trackedCount,stats.winnersCount,stats.winRatePct,stats.pureThetaWins,stats.avgDecayPct],[100,80,80,80,100]);
  near(stats.topRealizedYieldPct,s.rows[0].realized_roc_pct!);
  assert.equal(summarize([]).winRatePct,null);
});
test('settled queries sort every outcome column both ways and page by 20',()=>{
  const rows=settled(head,scored,'live_tracked',monday).rows.map(r=>({...r,exit_stock_price:60+r.rank_index}));
  for(const sortBy of settledSorts) for(const sortDir of ['asc','desc']){
    const list=queryEntries(rows,new URLSearchParams({sortBy,sortDir,pageSize:'50'}),true).rows.map(r=>(sortBy==='stock_price'?r.exit_stock_price:r[sortBy])!);
    assert.ok(list.every((v,i)=>!i || (sortDir==='asc'?v>=list[i-1]:v<=list[i-1])),sortBy+' '+sortDir);
  }
  assert.equal(queryEntries(rows,new URLSearchParams('page=3'),true).rows.length,10);
  assert.equal(queryEntries(rows,new URLSearchParams('minStockPrice=100'),true).pagination.totalItems,11);
});

const days=Array.from({length:56},(_,i)=>new Date(Date.UTC(2026,9,26+i))).filter(d=>d.getUTCDay()%6).map(d=>d.toISOString().slice(0,10));
const bars=new Map<string,Bar[]>(['^GSPC','^IXIC','^VIX',...Object.keys(universe)].map((ticker,i)=>[ticker,
  days.map((date,d)=>{const open=40+i*3+Math.sin(d*1.7+i)*2;return {date,open,close:open+Math.cos(d+i)};})]));
test('December backfill settles on the real close, tags its source and never repeats or replaces a live result',()=>scratch(async file=>{
  const batch=backfillWeek(week,bars,monday);
  assert.deepEqual(batch.map(s=>s.strategy),['csp','cc']);
  for(const s of batch){
    assert.deepEqual([s.snapshot_mode,s.settlement_source,s.week_end],['settled','december_ohlc_backfill',friday]);
    assert.ok(s.rows.length>0 && s.rows.length<=50 && s.summary_stats_json!.trackedCount>=s.summary_stats_json!.winnersCount);
    for(const r of s.rows){
      const list=bars.get(r.ticker)!;
      assert.equal(r.entry_stock_price,list.find(b=>b.date===week)!.open);
      assert.equal(r.exit_stock_price,list.find(b=>b.date===friday)!.close);
      assert.deepEqual([r.bid,r.ask,r.delta_source,r.expiration_date,r.outcome_status],[null,null,'estimated_bs',friday,'won_expired_otm']);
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
  assert.deepEqual([done.trackedCount,done.winnersCount],[3,done.total_contracts]);
  const [saved]=await load(file);
  assert.deepEqual([saved.snapshot_mode,saved.settlement_source],['settled','live_tracked']);
  const nvda=saved.rows.find(r=>r.ticker==='NVDA')!;
  assert.deepEqual([nvda.entry_mark,nvda.exit_mark,nvda.exit_stock_price],[2,0,99]);
  assert.ok(!saved.rows.some(r=>r.ticker==='AMD'),'a loss that left the ranking is counted, not listed');
  assert.deepEqual(await settleFinishedWeeks({now:after,quotes:false,fetcher,env:{},file}),[]);
}));
test('missing closes leave the week open',()=>scratch(async file=>{
  const {entry_mark:_,...r}=opened('csp',90,friday);
  await saveSnapshots([{...head,total_contracts:1,rows:[{...r,rank_index:1}]}],monday,file);
  const fetcher:typeof fetch=async()=>Response.json({chart:{result:[{timestamp:[]}]}});
  await assert.rejects(settleFinishedWeeks({now:Date.parse('2026-12-18T21:30Z'),quotes:false,fetcher,env:{},file}),/closes are missing/);
  assert.notEqual((await load(file))[0].snapshot_mode,'settled');
}));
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
