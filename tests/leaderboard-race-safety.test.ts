import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {sorts,settledSorts} from '../src/services/leaderboardEngine.ts';
import type {Row} from '../src/services/leaderboardEngine.ts';

const client='../public/lib/safeFetch.js';
const {latestRequest,readJson}=await import(client);

test('late success, late failure and standalone AbortError leave the latest rows and busy state alone',async()=>{
  const requests=latestRequest(), changes:string[]=[];
  async function load(pending:Promise<string>){
    const task=requests.start();
    try {
      const value=await pending;
      if(task.current()) changes.push(value);
    } catch(error) {
      if(!task.ignore(error)) changes.push('error');
    } finally {
      if(task.current()) changes.push('idle');
    }
  }
  let resolve!:(value:string)=>void,reject!:(error:Error)=>void;
  const first=load(new Promise(done=>{resolve=done;}));
  const second=load(new Promise((_,fail)=>{reject=fail;}));
  const third=load(Promise.resolve('last'));
  reject(new Error('old network failure'));
  await Promise.all([second,third]);
  resolve('stale');
  await first;
  assert.deepEqual(changes,['last','idle']);
  await load(Promise.reject(new DOMException('cancelled','AbortError')));
  assert.deepEqual(changes,['last','idle','idle']);
});

test('retry only once on 5xx, recognize 429, cancel backoff immediately',async t=>{
  const requests=latestRequest();
  let status=503;
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({}, {status,headers:{'Retry-After':'1'}}));
  await assert.rejects(readJson('/board',requests.start()),{status:503});
  assert.equal(mock.mock.callCount(),2);
  status=429;
  let limited=false;
  await assert.rejects(readJson('/board',requests.start(),()=>{limited=true;requests.cancel();}),{name:'AbortError'});
  assert.ok(limited);
  assert.equal(mock.mock.callCount(),3);
  status=400;
  await assert.rejects(readJson('/board',requests.start()),{status:400});
  assert.equal(mock.mock.callCount(),4);
});

test('HTTP leaderboard sorts every active and settled column both ways during a burst',async t=>{
  // Isolate the actual route and JSON store from developer archives, providers and Redis.
  const cwd=process.cwd(), dir=await mkdtemp(join(tmpdir(),'board-race-'));
  const env={...process.env};
  t.after(async()=>{process.chdir(cwd);process.env=env;await rm(dir,{recursive:true,force:true});});
  for(const key of ['DATABASE_URL','APP_DATABASE_URL','VERCEL','UPSTASH_REDIS_REST_URL']) delete process.env[key];
  process.chdir(dir);
  const {default:handler}=await import('../api/[...route].ts');
  const {sampleSnapshots}=await import('../src/services/leaderboardRefresh.ts');
  const active=sampleSnapshots(),week='2026-12-07';
  const base=active.find(s=>s.strategy==='csp')!;
  const rows:Row[]=base.rows.slice(0,50).map((row,i)=>({...row,is_winner:true,entry_mark:i+1,exit_mark:i%7,
    exit_stock_price:30+i,decay_pct:i,realized_profit_per_contract:50-i,realized_roc_pct:i,
    realized_annualized_yield_pct:i*52,outcome_status:i%2?'won_called_away':'won_expired_otm'}));
  const past={...base,week_start:week,snapshot_mode:'settled' as const,rows};
  // Optional dedicated disposable database. Never use the developer's archive.
  if(env.LEADERBOARD_RACE_TEST_DATABASE_URL){
    assert.ok(['localhost','127.0.0.1'].includes(new URL(env.LEADERBOARD_RACE_TEST_DATABASE_URL).hostname),'disposable local database only');
    process.env.DATABASE_URL=env.LEADERBOARD_RACE_TEST_DATABASE_URL;
    const {saveSnapshots,saveSettled}=await import('../src/services/leaderboardStore.ts');
    const fixture=(s:typeof base)=>({...s,status:'ready',data_source:'Tradier' as const,
      rows:s.rows.map(r=>({...r,source:'Tradier' as const}))});
    await saveSnapshots(active.map(fixture));
    await saveSettled([{...fixture(past),settlement_source:'december_ohlc_backfill'}],true);
  }else{
    await mkdir('data');
    await writeFile('data/leaderboard-snapshots.json',JSON.stringify([...active,past]));
  }
  t.mock.method(console,'info',()=>{});
  const server=createServer(handler).listen(0,'127.0.0.1');
  t.after(()=>{server.close();});
  await once(server,'listening');
  const address=server.address();
  assert.ok(address && typeof address!=='string');
  const url='http://127.0.0.1:'+address.port+'/api/leaderboard';
  assert.ok(settledSorts.includes('exit_stock_price'));
  assert.ok(settledSorts.includes('realized_profit_per_contract'));
  const queries=[...sorts.map(key=>({key,past:false})),...settledSorts.map(key=>({key,past:true}))];
  await Promise.all(queries.flatMap(({key,past})=>['asc','desc'].map(async direction=>{
    const query='?page=1&'+(past?'week='+week+'&':'')+'sortBy='+key+'&sortDir='+direction;
    const response=await fetch(url+query);
    assert.equal(response.status,200,query);
    assert.match(response.headers.get('cache-control')!,past?/s-maxage=300, stale-while-revalidate=600/:/s-maxage=30, stale-while-revalidate=120/);
    const {rows:list}=await response.json() as {rows:Row[]};
    assert.equal(list.length,past?50:20,query);
    const value=(r:Row)=>past && key==='stock_price'?r.exit_stock_price:r[key];
    if(past) assert.ok(list.every(row=>row.is_winner),query);
    for(let i=1;i<list.length;i++){
      const prev=value(list[i-1]),now=value(list[i]);
      if(now!=null) assert.ok(prev!=null && (direction==='asc'?prev<=now:prev>=now),query);
    }
  })));
  // The old shared tape bucket stopped serving both reads after 120 hits.
  for(let i=0;i<60;i++){
    const r=await fetch(url+'/weeks');
    assert.equal(r.status,200);
    assert.match(r.headers.get('cache-control')!,/s-maxage=30,/);
    assert.equal((await r.json()).length,2);
  }
});
