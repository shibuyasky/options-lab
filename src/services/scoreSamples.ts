// Out-of-sample evidence for Wheel Score v2 (docs/obsidian/research/09-wheel-score-v2-validation.md). The public Picks keep only the best
// 150, so their results cannot show whether a higher score does better. This keeps a random sample of everything scored, in its own table.
import {DAY_MS} from '../market-date.ts';
import {closeTime,strategies} from './leaderboardEngine.ts';
import type {Entry,Row} from './leaderboardEngine.ts';
import {database,quotesLive,transaction} from './leaderboardStore.ts';
import {settleRow,weekBars} from './leaderboardSettlement.ts';
import {return30dPct,wheelScore} from './wheelScore.ts';

const STRATA = 5, PER_STRATUM = 5;
/** What the study draws from: each ticker's two expirations nearest 24 days, the earlier one on a tie. The site may scan more of them.
 * Fixed for the study (research note 14, amendment 4): a wider pool would mix short-dated contracts into later weeks. */
export const studyDates=(listed:string[], dte:(date:string)=>number)=>
  [...listed].sort((a,b)=>Math.abs(dte(a)-24)-Math.abs(dte(b)-24) || dte(a)-dte(b)).slice(0,2);
/** `study` holds each ticker's study dates as listed by the exchange. A ticker without them is out: another date must never stand in for one that failed to load. */
export const studyPool=(entries:Entry[], study:Map<string,string[]>)=>entries.filter(e=>study.get(e.ticker)?.includes(e.expiration_date));

/** 25 puts and 25 calls, five from each fifth of the v2 scores. `weight` is how many scored contracts one row stands for. */
export function drawSample(entries:Entry[], random:()=>number=Math.random) {
  return strategies.flatMap(strategy=>{
    const all=entries.filter(e=>e.strategy===strategy);
    // Shuffled first, because the sort keeps the order of equal scores: many rows tie at the cap of 44, and scan order must not pick their fifth.
    for(let i=all.length-1;i>0;i--) { const j=Math.floor(random()*(i+1)); [all[i],all[j]]=[all[j],all[i]]; }
    all.sort((a,b)=>a.wheel_score-b.wheel_score);
    return Array.from({length:STRATA},(_,i)=>all.slice(Math.floor(i*all.length/STRATA),Math.floor((i+1)*all.length/STRATA))).flatMap((pool,i)=>{
      const size=pool.length, picked=Array.from({length:Math.min(PER_STRATUM,size)},()=>pool.splice(Math.floor(random()*pool.length),1)[0]);
      return picked.map(row=>({row,stratum:i+1,weight:size/picked.length}));
    });
  });
}

const columns=['draw','strategy','stratum','weight','ticker','strike','expiration_date','dte','bid','ask','stock_price','delta','delta_source','iv_pct',
  'volume','open_interest','days_to_er','wheel_score','old_score','annualized_yield_pct','source','score_version','entry_at'];
/** Migration 020 has not run on this database. Nothing is recorded then, and nothing else may fail over it. */
const missingTable=(e:unknown)=>{ if((e as {code?:string}).code==='42P01') return null; throw e; };

/** The first full scan of a week inside a session records its sample. Returns the rows written, or null before migration 020.
 * Only GitHub Actions sets the commit. A run by hand cannot be traced to one, and would take the week from the scheduled job. */
export async function saveScoreSample(entries:Entry[], week:string, at:number, random?:()=>number):Promise<number|null> {
  const sha=process.env.GITHUB_SHA?.trim();
  if(!sha || !process.env.DATABASE_URL || !quotesLive(at) || entries.some(e=>e.source==='Sample Snapshot')) return 0;
  const rows=drawSample(entries,random).map(({row,stratum,weight},draw)=>{
    const collateral=row.strategy==='csp' ? row.strike : row.stock_price;
    return {...row,draw,stratum,weight,score_version:sha,entry_at:row.retrieved_at ?? new Date(at).toISOString(),
      annualized_yield_pct:row.bid/collateral*100*365/row.dte,
      old_score:wheelScore({absDelta:Math.abs(row.delta),return30dPct:return30dPct(row.bid,collateral,row.dte),spreadPct:row.spread_pct,
        openInterest:row.open_interest,volume:row.volume}).score};
  });
  return transaction(async db=>{
    // Its own statement, so the insert after it sees what a run that held the lock has stored. 352001 is the migrations' lock.
    await db.query('SELECT pg_advisory_xact_lock(352002,hashtext($1))',[week]);
    return (await db.query(`INSERT INTO score_samples (week_start,${columns}) SELECT $1,${columns}
      FROM jsonb_populate_recordset(NULL::score_samples,$2::jsonb) WHERE NOT EXISTS (SELECT 1 FROM score_samples WHERE week_start=$1)
      ON CONFLICT DO NOTHING`,[week,JSON.stringify(rows)])).rowCount;
  }).catch(missingTable);
}

type Open=Row & {week_start:string; draw:number; bid:number};
/** Settles expired samples at the official close, sold at the bid and held. One without a close, or with a split, stays unsettled and is
 * given up after 30 days, so an analysis must count those. Returns the rows settled, or null before migration 020. */
export async function settleScoreSamples({now=Date.now(),fetcher=fetch}:{now?:number; fetcher?:typeof fetch}={}):Promise<number|null> {
  if(!process.env.DATABASE_URL) return 0;
  const db=await database();
  const found=await db.query<{row:Open}>(`SELECT to_jsonb(s) AS row FROM score_samples s WHERE settled_at IS NULL AND expiration_date>=$1`,
    [new Date(now-30*DAY_MS).toISOString().slice(0,10)]).catch(missingTable);
  if(!found) return null;
  const open=found.rows.map(r=>r.row).filter(r=>closeTime(r.expiration_date)<=now), done:object[]=[];
  for(const key of new Set(open.map(r=>r.week_start+' '+r.expiration_date))) {
    const [week,end]=key.split(' '), rows=open.filter(r=>r.week_start===week && r.expiration_date===end);
    const bars=await weekBars([...new Set(rows.map(r=>r.ticker))],week,end,{fetcher});
    for(const r of rows) {
      const close=bars.get(r.ticker)?.find(b=>b.date===end)?.close;
      if(!close) continue;
      const result=settleRow({...r,entry_mark:r.bid,entry_stock_price:r.stock_price},end,close);
      done.push({week_start:week,draw:r.draw,exit_stock_price:close,profit_per_contract:result.realized_profit_per_contract,roc_pct:result.realized_roc_pct});
    }
  }
  const saved=done.length ? await db.query(`UPDATE score_samples s SET exit_stock_price=n.exit_stock_price,profit_per_contract=n.profit_per_contract,
    roc_pct=n.roc_pct,settled_at=$2 FROM jsonb_populate_recordset(NULL::score_samples,$1::jsonb) n
    WHERE s.week_start=n.week_start AND s.draw=n.draw AND s.settled_at IS NULL`,[JSON.stringify(done),new Date(now).toISOString()]) : null;
  return saved?.rowCount ?? 0;
}
