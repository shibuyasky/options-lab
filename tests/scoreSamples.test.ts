import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import type {Entry} from '../src/services/leaderboardEngine.ts';
import {evaluateContract} from '../src/services/leaderboardEngine.ts';
import {drawSample} from '../src/services/scoreSamples.ts';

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

test('PostgreSQL keeps one sample a week, settles it at the bid and shows the site nothing',{skip:!process.env.LEADERBOARD_TEST_DATABASE_URL},async t=>{
  const before=process.env.DATABASE_URL, commit=process.env.GITHUB_SHA;
  process.env.GITHUB_SHA='abc123';
  process.env.DATABASE_URL=process.env.LEADERBOARD_TEST_DATABASE_URL;
  const db=new pg.Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  t.after(async()=>{ await db.query('TRUNCATE score_samples'); await db.end(); if(before) process.env.DATABASE_URL=before; else delete process.env.DATABASE_URL;
    if(commit) process.env.GITHUB_SHA=commit; else delete process.env.GITHUB_SHA; });
  const {saveScoreSample,settleScoreSamples}=await import('../src/services/scoreSamples.ts');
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
  // The site's role reads nothing.
  await db.query('BEGIN; SET LOCAL ROLE options_lab_runtime');
  await assert.rejects(db.query('SELECT 1 FROM score_samples'),{code:'42501'});
  await db.query('ROLLBACK');
  // Before migration 020 nothing is recorded and nothing fails.
  await db.query('ALTER TABLE score_samples RENAME TO score_samples_away');
  try { assert.deepEqual([await saveScoreSample(scored,week,at),await settleScoreSamples({now:at})],[null,null]); }
  finally { await db.query('ALTER TABLE score_samples_away RENAME TO score_samples'); }
});
