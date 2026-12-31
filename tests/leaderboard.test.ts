import pg from 'pg';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import handler from '../api/[...route].ts';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {evaluateContract,queryEntries,rank,settledSorts,sorts,weekStart} from '../src/services/leaderboardEngine.ts';
import {sampleSnapshots,scanMarket} from '../src/services/leaderboardRefresh.ts';
import {pageFrom,readSnapshots,saveSnapshots} from '../src/services/leaderboardStore.ts';
import type {Snapshot} from '../src/services/leaderboardStore.ts';

const time=Date.parse('2026-12-14T17:00Z');
const contract={symbol:'NVDA',kind:'PUT' as const,bid:1.8,ask:2.2,strike:90,expiration:'2027-01-13',multiplier:100,
  delta:-.21,volume:310,openInterest:600,iv:.37,gamma:null,theta:null,vega:null,rho:null,last:null};
const quote={price:100,previousClose:99};
const put=evaluateContract('NVDA',quote,contract,'2027-01-20',time,'Tradier')!;
const call=evaluateContract('NVDA',quote,{...contract,kind:'CALL',strike:110,delta:.23},null,time,'Tradier')!;
test('midpoint ROC, simple annualization and signed OTM use strategy collateral',()=>{
  for(const r of [put,call]){
    assert.equal(r.mark_price,2);
    assert.equal(r.dte,30);
    assert.equal(r.otm_pct,10);
    assert.equal(r.roc_pct,2/(r.strategy==='csp'?90:100)*100);
    assert.equal(r.annualized_yield_pct,r.roc_pct*365/30);
    assert.ok(Math.abs(r.spread_pct-20)<1e-10);
  }
  assert.equal(call.days_to_er,null);
  assert.equal(call.earnings_safe,false);
});
test('cushion and liquidity outrank event lotteries, broken contracts are discarded',()=>{
  const rate=(overrides:object,er:string|null=null)=>evaluateContract('NVDA',quote,{...contract,...overrides},er,time,'Tradier');
  const trap=rate({strike:99,delta:-.48,iv:2,bid:4,ask:9,openInterest:2,volume:0},'2026-12-15')!;
  // Score v2 caps a contract with a disqualifier (here a 77% spread) at 44.
  assert.ok(trap.wheel_score<=44);
  assert.ok(put.wheel_score>trap.wheel_score+40);
  assert.ok(put.wheel_score>rate({},'2026-12-20')!.wheel_score);
  for(const patch of [{bid:0},{bid:3},{expiration:'2026-12-14'},{ask:NaN},{multiplier:null}]) assert.equal(rate(patch),null);
  assert.equal(evaluateContract('NVDA',{price:0},contract,null,time,'Tradier'),null);
  for(const kind of ['CALL','PUT']){
    const r=rate({kind,strike:kind==='CALL'?110:90,delta:null})!;
    assert.equal(r.delta_source,'estimated_bs');
    assert.equal(Math.sign(r.delta),kind==='CALL'?1:-1);
  }
});
const samples=sampleSnapshots(time);
test('all sort keys order both ways with stable ties and nulls last',()=>{
  for(const sortBy of sorts) for(const sortDir of ['asc','desc']){
    const values=sortBy==='ticker'?['ZZZ','AAA']:sortBy==='expiration_date'?['2027-02-01','2027-01-01']:
      sortBy==='delta'?[-.1,-.3]:sortBy==='dte'?[45,1]:[200,120];
    const rows=values.map((value,i)=>({...put,[sortBy]:value,rank_index:sortBy==='rank_index'?Number(value):i+1}));
    const result=queryEntries(rows,new URLSearchParams({sortBy,sortDir,excludeEarningsInDte:'false'}));
    assert.deepEqual(result.rows.map(r=>r[sortBy]),sortDir==='desc'?values:values.reverse());
  }
  assert.equal(queryEntries([call,put],new URLSearchParams('sortBy=days_to_er')).rows[1],call);
});
test('filters and page bounds on both strategies',()=>{
  for(const snapshot of samples){
    for(const p of [0,1,2,3,100]){
      const {pagination,rows}=pageFrom(samples,new URLSearchParams({page:String(p),strategy:snapshot.strategy}));
      assert.equal(pagination.page,Math.max(1,Math.min(p,pagination.totalPages)));
      assert.ok(pagination.totalPages>=3);
      assert.equal(rows[0].strategy,snapshot.strategy);
      assert.equal(rows[0].rank_index,(pagination.page-1)*20+1);
    }
    const page=queryEntries(snapshot.rows,new URLSearchParams('minStockPrice=50&maxStockPrice=150&pageSize=50'));
    assert.ok(page.rows.length>0 && page.rows.every(r=>r.stock_price>=50 && r.stock_price<=150));
  }
  const entries=[put,{...put,days_to_er:30},{...put,days_to_er:31},call];
  const count=(q:string)=>queryEntries(entries,new URLSearchParams(q)).pagination.totalItems;
  assert.equal(count(''),3);
  assert.equal(count('excludeEarnings31d=true'),2);
  assert.equal(count('excludeEarningsInDte=false'),4);
  assert.equal(count('minStrike=100&search=vidi'),1);
});
test('ET Monday boundary and frozen weekly JSON archive',async()=>{
  assert.equal(weekStart(Date.parse('2026-12-14T04:59Z')),'2026-12-07');
  const dir=await mkdtemp(join(tmpdir(),'weekly-')),file=join(dir,'archive.json');
  try {
    await saveSnapshots(samples,time,file);
    await saveSnapshots(sampleSnapshots(time+1000),time+1000,file);
    const next=time+7*86400000;
    await saveSnapshots(sampleSnapshots(next),next,file);
    await assert.rejects(saveSnapshots(samples,next,file));
    const all:Snapshot[]=JSON.parse(await readFile(file,'utf8'));
    assert.equal(all.length,4);
    assert.equal(all[0].refreshed_at,new Date(time+1000).toISOString());
    assert.equal(pageFrom(all,new URLSearchParams()).availableWeeks[0].week_start,'2026-12-21');
  } finally {await rm(dir,{recursive:true});}
});
test('Tradier chain and reported greeks use existing parser',async()=>{
  const expiration=new Date(Date.now()+20*86400000).toISOString().slice(0,10);
  const batch=await scanMarket({fast:true,symbols:['SPY'],env:{TRADIER_API_TOKEN:'fixture'},fetcher:async input=>{
    const {pathname}=new URL(String(input));
    if(pathname.endsWith('quotes')) return Response.json({quotes:{quote:{last:100,prevclose:98}}});
    if(pathname.endsWith('expirations')) return Response.json({expirations:{date:[expiration]}});
    if(pathname.endsWith('chains')) return Response.json({options:{option:{symbol:'SPY',root_symbol:'SPY',contract_size:100,
      option_type:'put',strike:90,bid:1,ask:1.1,open_interest:500,volume:30,greeks:{delta:-.2,mid_iv:.3}}}});
    return Response.json({chart:{result:[{meta:{regularMarketPrice:20},indicators:{quote:[{close:[19,20]}]}}]}});
  }});
  assert.equal(batch[0].data_source,'Tradier');
  assert.equal(batch[0].market_context_json.vix,20);
  assert.equal(batch[0].rows[0].delta_source,'broker');
});
test('refresh fails closed before touching the archive',async()=>{
  const before=process.env.CRON_SECRET;
  const server=createServer(handler).listen(0,'127.0.0.1');
  try {
    await once(server,'listening');
    const address=server.address();
    assert.ok(address && typeof address!=='string');
    const url='http://127.0.0.1:'+address.port+'/api/leaderboard/refresh';
    delete process.env.CRON_SECRET;
    assert.equal((await fetch(url,{method:'POST'})).status,401);
    process.env.CRON_SECRET='test-only-secret-value';
    assert.equal((await fetch(url,{method:'POST',headers:{Authorization:'Bearer invalid'}})).status,401);
    assert.equal((await fetch(url)).status,405);
  } finally {
    server.close();
    if(before) process.env.CRON_SECRET=before; else delete process.env.CRON_SECRET;
  }
});
test('disposable Postgres round trip and upsert',{skip:!process.env.LEADERBOARD_TEST_DATABASE_URL},async()=>{
  const before=process.env.DATABASE_URL, appBefore=process.env.APP_DATABASE_URL;
  try {
    process.env.DATABASE_URL=process.env.LEADERBOARD_TEST_DATABASE_URL;
    const data=sampleSnapshots().map(s=>({...s,status:'ready',data_source:'Tradier' as const}));
    await assert.rejects(saveSnapshots(data),/Sample rows/);
    for(const s of data) s.rows=s.rows.map(r=>({...r,source:'Tradier' as const}));
    await saveSnapshots(data);
    await saveSnapshots(data);
    for(const strategy of ['csp','cc']){
      const rows=await readSnapshots(new URLSearchParams({strategy}));
      assert.equal(rows.filter(s=>s.snapshot_mode==='active').length,1);
      assert.equal(rows[0].rows.length,data.find(s=>s.strategy===strategy)!.rows.length);
      assert.equal(rows[0].rows[0].ticker,data.find(s=>s.strategy===strategy)!.rows[0].ticker);
    }
    // The deployed app has only APP_DATABASE_URL, whose role may not create tables.
    const url=new URL(process.env.DATABASE_URL!);
    url.username='options_lab_runtime';
    delete process.env.DATABASE_URL;
    process.env.APP_DATABASE_URL=url.href;
    const fresh='../src/services/leaderboardStore.ts?runtime';
    const runtime=await import(fresh) as typeof import('../src/services/leaderboardStore.ts');
    assert.equal((await runtime.readSnapshots(new URLSearchParams()))[0].rows.length,data.find(s=>s.strategy==='csp')!.rows.length);
    await runtime.saveSnapshots(data);
    // Before migration 015 that role cannot add the provenance columns, and the page must still work. Own schema: other tests share this database.
    const owner=new pg.Client({connectionString:process.env.LEADERBOARD_TEST_DATABASE_URL});
    await owner.connect();
    try {
      await owner.query('DROP SCHEMA IF EXISTS before_015 CASCADE; CREATE SCHEMA before_015; GRANT USAGE ON SCHEMA before_015 TO options_lab_runtime');
      const scoped=(href:string)=>{const u=new URL(href);u.searchParams.set('options','-csearch_path=before_015');return u.href;};
      const load=(tag:string)=>import('../src/services/leaderboardStore.ts?'+tag) as Promise<typeof import('../src/services/leaderboardStore.ts')>;
      process.env.APP_DATABASE_URL=scoped(process.env.LEADERBOARD_TEST_DATABASE_URL!);
      await (await load('create-015')).saveSnapshots(data);
      await owner.query(`ALTER TABLE before_015.weekly_leaderboard_entries DROP spot_quote_at,DROP option_quote_at,DROP retrieved_at,DROP gamma,
        DROP theta,DROP greeks_source,DROP realtime_feed`);
      process.env.APP_DATABASE_URL=scoped(url.href);
      const unmigrated=await load('before-015');
      await unmigrated.saveSnapshots(data);
      assert.equal((await unmigrated.readSnapshots(new URLSearchParams()))[0].rows.length,data.find(s=>s.strategy==='csp')!.rows.length);
    } finally {
      await owner.query('DROP SCHEMA IF EXISTS before_015 CASCADE');
      await owner.end();
    }
  } finally {
    if(before) process.env.DATABASE_URL=before; else delete process.env.DATABASE_URL;
    if(appBefore) process.env.APP_DATABASE_URL=appBefore; else delete process.env.APP_DATABASE_URL;
  }
});

test('every sort key the page offers is one the server sorts',async()=>{
  const view=await readFile('public/components/leaderboardView.js','utf8');
  for(const [name,allowed] of [['fields',sorts],['outcomeFields',settledSorts]] as const){
    const block=view.match(new RegExp('const '+name+'\\s*=\\s*\\{([\\s\\S]*?)\\};'))![1];
    const keys=[...block.matchAll(/(\w+):'/g)].map(m=>m[1]);
    assert.ok(keys.length>10,name);
    assert.deepEqual(keys.filter(k=>!(allowed as readonly string[]).includes(k)),[],name);
  }
});

test('full and fast sweeps evaluate every distinct eligible date and rank v2 across horizons',async t=>{
  t.mock.method(Date,'now',()=>time);
  const date=(d:number)=>new Date(time+d*86400000).toISOString().slice(0,10);
  const valid=[1,5,14,15,30,31,35,45];
  for(const fast of [false,true]){
    const seen:string[]=[];
    const entries:import('../src/services/leaderboardEngine.ts').Entry[]=[];
    const [board]=await scanMarket({fast,entries,symbols:['SPY'],env:{TRADIER_API_TOKEN:'fixture'},fetcher:async input=>{
      const {pathname,searchParams}=new URL(String(input));
      if(pathname.endsWith('quotes')) return Response.json({quotes:{quote:{last:100,prevclose:98}}});
      if(pathname.endsWith('expirations')) return Response.json({expirations:{date:[46,0,5,...valid].map(date)}});
      if(pathname.endsWith('chains')){
        const expiration=searchParams.get('expiration')!;
        seen.push(expiration);
        const option={symbol:'SPY',root_symbol:'SPY',contract_size:100,option_type:'put',strike:90,
          bid:1.5,ask:1.55,open_interest:600,volume:80,greeks:{delta:expiration===date(1)?-.31:-.25,mid_iv:.3}};
        return Response.json({options:{option:[option,{...option,strike:91,ask:4}]}});
      }
      return Response.json({chart:{result:[{meta:{regularMarketPrice:20},indicators:{quote:[{close:[19,20]}]}}]}});
    }});
    assert.deepEqual(seen.sort(),valid.map(date));
    assert.equal(entries.length,valid.length*2);
    assert.ok(entries.filter(r=>r.strike===91).every(r=>r.wheel_score<=44));
    assert.deepEqual(board.rows.map(r=>r.dte).sort((a,b)=>a-b),valid);
    assert.ok(board.rows.every((r,i)=>!i || r.wheel_score<=board.rows[i-1].wheel_score));
    for(const [min,max,want] of [[1,14,[1,5,14]],[15,30,[15,30]],[31,45,[31,35,45]]] as const){
      const result=pageFrom([board],new URLSearchParams({minDte:String(min),maxDte:String(max)}));
      assert.deepEqual(result.rows.map(r=>r.dte).sort((a,b)=>a-b),want);
    }
    assert.deepEqual(pageFrom([board],new URLSearchParams({expiry:date(14)})).rows.map(r=>r.dte),[14]);
  }
  for(const d of [0,46]) assert.equal(evaluateContract('NVDA',quote,{...contract,expiration:date(d)},null,time,'Tradier'),null);
});

test('public floors cannot be relaxed by a URL and apply before either quota',()=>{
  const minimum={...put,bid:.07,ask:.09,spread_pct:25,volume:0,open_interest:25,wheel_score:40,delta:-.45};
  for(const patch of [{dte:0},{dte:46},{bid:.049,ask:.05},{ask:.07},{ask:.06},{ask:.091},{open_interest:24},
    {open_interest:null},{wheel_score:39},{delta:-.45001},{delta:-.0999}]){
    const bad={...minimum,...patch,roc_pct:99};
    assert.deepEqual(rank([bad],'csp'),[],JSON.stringify(patch));
    assert.equal(queryEntries([bad],new URLSearchParams('minOi=0&maxDelta=1')).pagination.totalItems,0);
  }
  assert.equal(rank([{...minimum,bid:.21,ask:.27}],'csp').length,1);
  for(const delta of [-.10,-.30,-.31,-.45]) assert.equal(rank([{...minimum,delta}],'csp').length,1);
});

test('both strategies retain 60 score leaders plus 40 distinct cycle ROC leaders per horizon, max three per ticker',()=>{
  for(const base of [put,call]){
    const pool=[14,30,45].flatMap(dte=>{
      const expiration_date=new Date(time+dte*86400000).toISOString().slice(0,10);
      const rows=Array.from({length:120},(_,i)=>({...base,dte,expiration_date,ticker:'T'+(i%60),strike:50+i,
        wheel_score:i<60?91:i<80?63:40,roc_pct:i/10,annualized_yield_pct:i/10*365/dte,delta:base.strategy==='cc'?.45:-.45}));
      return [...rows,...rows.slice(-5)];
    });
    const result=rank(pool,base.strategy);
    assert.equal(result.length,300);
    for(const dte of [14,30,45]){
      const rows=result.filter(r=>r.dte===dte);
      assert.equal(rows.length,100);
      assert.equal(rows.filter(r=>r.wheel_score===91).length,60);
      assert.deepEqual(rows.filter(r=>r.wheel_score===40).map(r=>r.roc_pct).sort((a,b)=>a-b),Array.from({length:40},(_,i)=>(80+i)/10));
      for(const row of rows) {
        const original=pool.find(p=>p.dte===dte && p.strike===row.strike)!;
        assert.deepEqual({...row,rank_index:0},original);
      }
    }
    const flood=pool.map(r=>({...r,ticker:'ONE'}));
    assert.equal(rank(flood,base.strategy).length,9);
  }
});

test('This Week uses New York days, preserves the snapshot score inputs and counts only incremental ER exclusions before paging',t=>{
  const now=Date.parse('2026-12-30T19:00Z');
  t.mock.method(Date,'now',()=>now);
  const rows=Array.from({length:55},(_,i)=>({...put,expiration_date:'2027-01-29',dte:31,days_to_er:i<25?31:45,
    delta:i===0?-.38:-.30,rank_index:i+1}));
  const board={...samples[0],week_start:'2026-12-28',refreshed_at:'2026-12-29T18:55:00Z',rows:[...rows,{...put,expiration_date:'2026-12-30'}]};
  const read=(q:string)=>pageFrom([board],new URLSearchParams(q));
  assert.equal(read('minDte=31').pagination.totalItems,0);
  const mid=read('minDte=15&maxDte=30');
  assert.deepEqual([mid.rows[0].dte,mid.pagination.totalItems,mid.earningsHidden],[31,30,25]);
  assert.equal(read('maxDelta=0.30').earningsHidden,24);
  assert.equal(read('excludeEarnings31d=true').earningsHidden,0);
  const all=read('excludeEarningsInDte=false');
  assert.deepEqual([all.earningsHidden,all.pagination.totalItems],[0,55]);
});
