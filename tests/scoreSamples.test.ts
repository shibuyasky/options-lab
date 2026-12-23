import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import type {Entry} from '../src/services/leaderboardEngine.ts';
import {evaluateContract} from '../src/services/leaderboardEngine.ts';
import {recordsSample} from '../src/services/leaderboardRefresh.ts';
import {universe} from '../src/config/leaderboardUniverse.ts';
import {drawSample,saveScoreSample,studyPool} from '../src/services/scoreSamples.ts';

const at=Date.parse('2026-12-21T16:17:00Z'), week='2026-12-21';
/** 400 scored contracts: 300 puts and 100 calls, of every quality. */
const scored:Entry[]=Array.from({length:400},(_,i)=>{
  const put=i%4>0, strike=put ? 80+i%19 : 101+i%19, bid=.2+i%37/10;
  return evaluateContract(['AAPL','MSFT','KO','F'][i%4],{price:100,previousClose:99,pctChange:1,quoteAt:null},{symbol:'x'+i,kind:put?'PUT':'CALL',strike,bid,ask:bid*1.08,
    volume:i,openInterest:i*7,expiration:i%2?'2026-12-24':'2027-01-08',multiplier:100,last:null,iv:.2+i%9/20,delta:null,gamma:null,theta:null,vega:null,rho:null},
    null,at,'Yahoo Delayed',new Date(at).toISOString())!;
});
const seeded=(seed=1)=>()=>{ seed=seed*16807%2147483647; return seed/2147483647; };

test('the sample takes five from each fifth of the scores, for puts and calls, and knows what each row stands for',()=>{
  assert.ok(scored.every(Boolean));
  const sample=drawSample(scored,seeded());
  assert.equal(sample.length,50);
  assert.equal(new Set(sample.map(s=>s.row)).size,50,'no contract twice');
  for(const [strategy,total] of [['csp',300],['cc',100]] as const) {
    const mine=sample.filter(s=>s.row.strategy===strategy);
    assert.deepEqual([1,2,3,4,5].map(n=>mine.filter(s=>s.stratum===n).length),[5,5,5,5,5]);
    assert.equal(mine.reduce((sum,s)=>sum+s.weight,0),total,'the weights add up to everything scored');
    for(const n of [1,2,3,4]) assert.ok(Math.max(...mine.filter(s=>s.stratum===n).map(s=>s.row.wheel_score))<=Math.min(...mine.filter(s=>s.stratum===n+1).map(s=>s.row.wheel_score)));
  }
  // Unbiased: over many draws the weighted mean score is the mean of everything scored, unlike the best 150.
  const puts=scored.filter(e=>e.strategy==='csp'), mean=puts.reduce((s,e)=>s+e.wheel_score,0)/puts.length, random=seeded(7);
  let sum=0;
  for(let i=0;i<400;i++) sum+=drawSample(puts,random).reduce((s,x)=>s+x.row.wheel_score*x.weight,0)/puts.length;
  assert.ok(Math.abs(sum/400-mean)<.3,`${sum/400} against ${mean}`);
  assert.deepEqual(drawSample([]),[]);
  assert.deepEqual(drawSample(scored.filter(e=>e.strategy==='cc').slice(0,3)).map(s=>s.weight),[1,1,1]);
});

test('equal scores are split between the fifths at random, not in scan order',()=>{
  const tied=scored.filter(e=>e.strategy==='csp').slice(0,100).map(e=>({...e,wheel_score:44})), at=(row:Entry)=>tied.indexOf(row as typeof tied[number]);
  const input=[...tied], counts=[0,0,0,0,0], lowest:number[][]=[];
  for(let seed=1;seed<=400;seed++) {
    const sample=drawSample(tied,seeded(seed*7919));
    assert.equal(sample.length,25);
    assert.equal(new Set(sample.map(s=>s.row)).size,25);
    assert.equal(sample.reduce((sum,s)=>sum+s.weight,0),tied.length);
    lowest.push(sample.filter(s=>s.stratum===1).map(s=>at(s.row)).sort((a,b)=>a-b));
    for(const s of sample) if(at(s.row)<20) counts[s.stratum-1]++;
  }
  assert.deepEqual(tied,input,'the caller\'s list keeps its order');
  assert.ok(new Set(lowest.map(String)).size>350,'different draws give different rows');
  // The first 20 rows of the scan make up a fifth of every stratum: about 400 of 2,000 picks each. In scan order all 2,000 fell in the first.
  assert.ok(counts.every(n=>n>300 && n<500),String(counts));
  // Untied scores still decide the fifth.
  const mixed=drawSample([...tied,...tied.map(e=>({...e,wheel_score:80}))],seeded(3));
  assert.ok(mixed.every(s=>s.stratum===3 || (s.row.wheel_score===80)===(s.stratum>3)));
});

test('the study keeps each ticker\'s two expirations nearest 24 days, however many the site scans',()=>{
  const row=(ticker:string,dte:number)=>({...scored[0],ticker,dte,expiration_date:new Date(Date.parse('2026-12-28')+dte*864e5).toISOString().slice(0,10)});
  const kept=(...rows:Entry[])=>studyPool(rows).map(e=>e.ticker+e.dte);
  assert.deepEqual(kept(...[2,9,18,23,30,44].map(d=>row('AAPL',d)),row('AAPL',23),row('KO',4),row('KO',32),row('KO',39),row('F',11)),
    ['AAPL18','AAPL23','AAPL23','KO32','KO39','F11'],'a tie keeps the earlier date, and a ticker with one date keeps it');
  assert.equal(studyPool(scored).length,scored.length,'a scan of two dates loses nothing');
  assert.deepEqual(studyPool([]),[]);
});

test('a run without a commit records nothing and never opens the database',async()=>{
  const before={url:process.env.DATABASE_URL,commit:process.env.GITHUB_SHA};
  process.env.DATABASE_URL='postgresql://nobody@127.0.0.1:1/none'; // Any use of it is refused at once and would fail the test.
  try {
    for(const commit of [undefined,'','  \n']) {
      if(commit===undefined) delete process.env.GITHUB_SHA; else process.env.GITHUB_SHA=commit;
      assert.equal(await saveScoreSample(scored,week,at),0,JSON.stringify(commit));
    }
  } finally {
    if(before.url===undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL=before.url;
    if(before.commit===undefined) delete process.env.GITHUB_SHA; else process.env.GITHUB_SHA=before.commit;
  }
});

test('only a full worker scan of at least 95% of the tickers is recorded',()=>{
  const all=Object.keys(universe).length, least=Math.ceil(all*.95);
  assert.deepEqual([Math.floor(all*.8)+1,least-1,least,all].map(n=>recordsSample(n,false)),[false,false,true,true]);
  assert.equal(recordsSample(all,true),false,'a short web scan never records');
});

test('PostgreSQL keeps one sample a week, settles it at the bid and shows the site nothing',{skip:!process.env.LEADERBOARD_TEST_DATABASE_URL},async t=>{
  const before=process.env.DATABASE_URL, commit=process.env.GITHUB_SHA;
  process.env.GITHUB_SHA='abc123';
  process.env.DATABASE_URL=process.env.LEADERBOARD_TEST_DATABASE_URL;
  const db=new pg.Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  t.after(async()=>{ await db.query('TRUNCATE score_samples'); await db.end(); if(before) process.env.DATABASE_URL=before; else delete process.env.DATABASE_URL;
    if(commit) process.env.GITHUB_SHA=commit; else delete process.env.GITHUB_SHA; });
  const {settleScoreSamples}=await import('../src/services/scoreSamples.ts');
  await db.query('TRUNCATE score_samples');
  await (await import('../src/services/leaderboardStore.ts')).database(); // Creates the weekly tables, as the first refresh does.
  const picks=async()=>(await db.query('SELECT count(*)::int AS n FROM weekly_leaderboard_entries')).rows[0].n, shown=await picks();

  assert.equal(await saveScoreSample(scored,week,Date.parse('2026-12-21T14:35:00Z')),0,'quotes from before the open are not evidence');
  assert.equal(await saveScoreSample(scored.map(e=>({...e,source:'Sample Snapshot' as const})),week,at),0);
  assert.equal(await saveScoreSample(scored,week,at,seeded()),50);
  assert.equal(await saveScoreSample(scored,week,at,seeded(9)),0,'a later run of the week changes nothing');
  assert.equal(await picks(),shown,'the public Picks are untouched');
  const {rows}=await db.query('SELECT to_jsonb(s) AS r FROM score_samples s ORDER BY draw');
  for(const {r} of rows) {
    assert.equal(r.score_version,'abc123');
    assert.ok(r.bid>0 && r.ask>r.bid && r.iv_pct>0 && r.volume!==null && r.open_interest!==null && r.old_score>=0 && r.wheel_score>=0);
    assert.ok(Math.abs(r.annualized_yield_pct-r.bid/(r.strategy==='csp'?r.strike:100)*36500/r.dte)<1e-6);
  }

  // Christmas Eve's contracts expire at 95. KO has no close.
  const feed=(async(url:string|URL|Request)=>/\/KO\?/.test(String(url)) ? new Response('{}',{status:404}) : Response.json({chart:{result:[{
    timestamp:[Date.parse('2026-12-24T14:30:00Z')/1000],indicators:{quote:[{open:[96],high:[97],low:[94],close:[95]}]}}]}})) as typeof fetch;
  const due=rows.filter(({r})=>r.expiration_date==='2026-12-24'), priced=due.filter(({r})=>r.ticker!=='KO');
  assert.ok(priced.length>0 && priced.length<50);
  assert.equal(await settleScoreSamples({now:Date.parse('2026-12-23T22:00:00Z'),fetcher:feed}),0,'nothing before it expires');
  assert.equal(await settleScoreSamples({now:Date.parse('2026-12-24T22:00:00Z'),fetcher:feed}),priced.length);
  const settled=(await db.query('SELECT to_jsonb(s) AS r FROM score_samples s WHERE settled_at IS NOT NULL')).rows;
  assert.equal(settled.length,priced.length);
  for(const {r} of settled) {
    const profit=r.strategy==='csp' ? r.bid-Math.max(0,r.strike-95) : r.bid+Math.min(95,r.strike)-100;
    assert.equal(r.exit_stock_price,95);
    assert.ok(Math.abs(r.profit_per_contract-profit*100)<1e-6,r.ticker+r.strike);
  }
  // Two runs at once. The other one holds the week's lock and has stored one row it has not committed yet.
  const other='2026-12-28', later=Date.parse('2026-12-28T16:17:00Z');
  const locks=async(granted:boolean)=>(await db.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND classid=352002 AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND granted=$1",[granted])).rows[0].n;
  const stored=async()=>(await db.query('SELECT count(*)::int AS n FROM score_samples WHERE week_start=$1',[other])).rows[0].n;
  const rival=new pg.Client({connectionString:process.env.DATABASE_URL});
  await rival.connect();
  try {
    await rival.query('BEGIN');
    await rival.query('SELECT pg_advisory_xact_lock(352002,hashtext($1))',[other]);
    await rival.query('INSERT INTO score_samples SELECT (jsonb_populate_record(s,$1::jsonb)).* FROM score_samples s WHERE week_start=$2 AND draw=0',[JSON.stringify({week_start:other}),week]);
    const saving=saveScoreSample(scored,other,later);
    for(let i=0;i<100 && !await locks(false);i++) await new Promise(r=>setTimeout(r,50));
    assert.equal(await locks(false),1,'the second run waits for the lock');
    await rival.query('COMMIT');
    assert.equal(await saving,0);
    assert.equal(await stored(),1,'the two samples are not mixed');
  } finally { await rival.end(); }
  // A failed insert leaves no row and no lock, and the next run records the week.
  await db.query('DELETE FROM score_samples WHERE week_start=$1',[other]);
  await assert.rejects(saveScoreSample(scored.map(e=>({...e,ticker:null as unknown as string})),other,later),{code:'23502'});
  assert.deepEqual([await stored(),await locks(true)],[0,0]);
  assert.equal(await saveScoreSample(scored,other,later),50);
  assert.equal(await locks(true),0);
  for(const version of ['local','  ']) await assert.rejects(db.query('UPDATE score_samples SET score_version=$1 WHERE week_start=$2',[version,other]),{code:'23514'});

  // The site's role reads nothing.
  await db.query('BEGIN; SET LOCAL ROLE options_lab_runtime');
  await assert.rejects(db.query('SELECT 1 FROM score_samples'),{code:'42501'});
  await db.query('ROLLBACK');
  // Before migration 020 nothing is recorded and nothing fails.
  await db.query('ALTER TABLE score_samples RENAME TO score_samples_away');
  try { assert.deepEqual([await saveScoreSample(scored,week,at),await settleScoreSamples({now:at})],[null,null]); }
  finally { await db.query('ALTER TABLE score_samples_away RENAME TO score_samples'); }
});
