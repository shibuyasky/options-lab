import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import pg from 'pg';
import {queryEntries,rank,strategies,weekStart} from './leaderboardEngine.ts';
import type {Entry,Pulse,Strategy} from './leaderboardEngine.ts';

export const migration = `
CREATE TABLE IF NOT EXISTS weekly_leaderboard_snapshots (
 id bigserial PRIMARY KEY, week_start date NOT NULL, week_label text NOT NULL,
 strategy text NOT NULL CHECK(strategy IN ('csp','cc')), refreshed_at timestamptz NOT NULL,
 market_context_json jsonb NOT NULL, universe_count integer NOT NULL, total_contracts integer NOT NULL,
 data_source text NOT NULL CHECK(data_source IN ('Tradier','Alpaca','Yahoo Delayed')), status text NOT NULL,
 UNIQUE (week_start,strategy)
);
CREATE TABLE IF NOT EXISTS weekly_leaderboard_entries (
 id bigserial PRIMARY KEY, snapshot_id bigint NOT NULL REFERENCES weekly_leaderboard_snapshots(id) ON DELETE CASCADE,
 rank_index integer NOT NULL, ticker text NOT NULL, company_name text NOT NULL,
 strategy text NOT NULL CHECK(strategy IN ('csp','cc')), strike double precision NOT NULL,
 expiration_date date NOT NULL, dte integer NOT NULL, mark_price double precision NOT NULL,
 bid double precision NOT NULL, ask double precision NOT NULL, spread_pct double precision NOT NULL,
 stock_price double precision NOT NULL, day_change_pct double precision, roc_pct double precision NOT NULL,
 annualized_yield_pct double precision NOT NULL, days_to_er integer, otm_pct double precision NOT NULL,
 iv_pct double precision, delta double precision NOT NULL, delta_source text NOT NULL CHECK(delta_source IN ('broker','estimated_bs')),
 open_interest bigint, volume bigint, wheel_score integer NOT NULL CHECK(wheel_score BETWEEN 0 AND 100),
 earnings_safe boolean NOT NULL, reason_summary text NOT NULL, source text NOT NULL, UNIQUE(snapshot_id,rank_index)
);
CREATE INDEX IF NOT EXISTS weekly_lb_score ON weekly_leaderboard_entries(snapshot_id,wheel_score DESC);
CREATE INDEX IF NOT EXISTS weekly_lb_otm ON weekly_leaderboard_entries(snapshot_id,otm_pct DESC);
CREATE INDEX IF NOT EXISTS weekly_lb_yield ON weekly_leaderboard_entries(snapshot_id,annualized_yield_pct DESC);
CREATE INDEX IF NOT EXISTS weekly_lb_spot ON weekly_leaderboard_entries(snapshot_id,stock_price);
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='options_lab_runtime') THEN
  GRANT SELECT,INSERT,UPDATE,DELETE ON weekly_leaderboard_snapshots,weekly_leaderboard_entries TO options_lab_runtime;
  GRANT USAGE ON SEQUENCE weekly_leaderboard_snapshots_id_seq,weekly_leaderboard_entries_id_seq TO options_lab_runtime;
 END IF;
END $$;`;

export function snapshots(entries:Entry[], pulse:Pulse, time:number, partial=false) {
  const week_start = weekStart(time);
  const week_label = 'Week of '+new Date(week_start).toLocaleString('en-US',{dateStyle:'medium',timeZone:'UTC'});
  return strategies.flatMap(strategy=>{
    const rows = rank(entries,strategy);
    if (!rows.length) return [];
    const sources = new Set(rows.map(r=>r.source));
    const data_source = sources.has('Yahoo Delayed') ? 'Yahoo Delayed' : rows[0].source;
    return [{week_start,week_label,strategy,refreshed_at:new Date(time).toISOString(),market_context_json:pulse,
      universe_count:new Set(entries.map(r=>r.ticker)).size,total_contracts:rows.length,data_source,
      status:data_source==='Sample Snapshot' ? 'sample' : [partial?'partial':'ready',sources.size>1?'mixed':''].join(' ').trim(),rows}];
  });
}
export type Snapshot = ReturnType<typeof snapshots>[number];
const cache = join(process.env.VERCEL ? tmpdir() : 'data','leaderboard-snapshots.json');
// The worker connects as the owner. The deployed app only has its restricted role.
export const archiveUrl = () => process.env.DATABASE_URL || process.env.APP_DATABASE_URL;
let pool:pg.Pool|undefined, schema:Promise<unknown>|undefined;
// The app role may not CREATE, and Postgres checks that before IF NOT EXISTS, so migrate only when the tables are missing.
async function migrate(db:pg.Pool){
  const {rows}=await db.query("SELECT to_regclass('weekly_leaderboard_entries') IS NOT NULL AS ready");
  if(!rows[0].ready) await db.query(migration);
}
async function database(){
  if(!pool){
    pool=new pg.Pool({connectionString:archiveUrl(),max:3,connectionTimeoutMillis:3000,allowExitOnIdle:true});
    pool.on('error',()=>console.error(JSON.stringify({event:'database_idle_connection_error',database:'leaderboard'})));
  }
  await (schema ??= migrate(pool).catch(e=>{schema=undefined;throw e;}));
  return pool;
}
async function local(file:string):Promise<Snapshot[]> {
  try { return JSON.parse(await readFile(file,'utf8')); }
  catch(e) { if((e as NodeJS.ErrnoException).code==='ENOENT') return []; throw e; }
}
let pending = Promise.resolve();
export async function saveSnapshots(batch:Snapshot[], now=Date.now(), file=cache) {
  if (batch.some(s=>s.week_start!==weekStart(now))) throw Error('Only the current ET week can be refreshed');
  if (!batch.length) return;
  if (!archiveUrl() || file!==cache) {
    const write = pending.then(async()=>{
      const all = await local(file);
      for(const next of batch){
        const i=all.findIndex(s=>s.strategy===next.strategy && s.week_start===next.week_start);
        if(i<0) all.push(next);
        else if(all[i].status==='sample' || (next.status!=='sample' && all[i].refreshed_at<=next.refreshed_at)) all[i]=next;
      }
      await mkdir(dirname(file),{recursive:true});
      const temp=file+'.'+randomUUID();
      await writeFile(temp,JSON.stringify(all));
      await rename(temp,file);
    });
    pending=write.catch(()=>{});
    return write;
  }
  const db=await (await database()).connect();
  try {
    await db.query('BEGIN');
    for (const s of batch) {
      if(s.status==='sample' || s.rows.some(r=>r.source==='Sample Snapshot')) throw Error('Sample rows cannot enter the permanent archive');
      const result=await db.query(`INSERT INTO weekly_leaderboard_snapshots AS old
        (week_start,week_label,strategy,refreshed_at,market_context_json,universe_count,total_contracts,data_source,status)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9
        WHERE $1::date = date_trunc('week',now() AT TIME ZONE 'America/New_York')::date
        ON CONFLICT (week_start,strategy) DO UPDATE SET refreshed_at=excluded.refreshed_at,
        market_context_json=excluded.market_context_json,universe_count=excluded.universe_count,
        total_contracts=excluded.total_contracts,data_source=excluded.data_source,status=excluded.status
        WHERE old.refreshed_at<=excluded.refreshed_at RETURNING id`,
        [s.week_start,s.week_label,s.strategy,s.refreshed_at,s.market_context_json,s.universe_count,s.total_contracts,s.data_source,s.status]);
      const id=result.rows[0]?.id;
      if (!id) continue;
      await db.query('DELETE FROM weekly_leaderboard_entries WHERE snapshot_id=$1',[id]);
      await db.query(`INSERT INTO weekly_leaderboard_entries
        SELECT nextval(pg_get_serial_sequence('weekly_leaderboard_entries','id')), $1, r.rank_index,r.ticker,r.company_name,
        r.strategy,r.strike,r.expiration_date,r.dte,r.mark_price,r.bid,r.ask,r.spread_pct,r.stock_price,r.day_change_pct,
        r.roc_pct,r.annualized_yield_pct,r.days_to_er,r.otm_pct,r.iv_pct,r.delta,r.delta_source,r.open_interest,r.volume,
        r.wheel_score,r.earnings_safe,r.reason_summary,r.source
        FROM jsonb_populate_recordset(NULL::weekly_leaderboard_entries,$2::jsonb) r`,[id,JSON.stringify(s.rows)]);
    }
    await db.query('COMMIT');
  } catch(e){await db.query('ROLLBACK');throw e;}
  finally {db.release();}
}

export function pageFrom(all:Snapshot[],q:URLSearchParams) {
  const strategy=q.get('strategy')==='cc'?'cc':'csp';
  const weeks=all.filter(s=>s.strategy===strategy).sort((a,b)=>b.week_start.localeCompare(a.week_start));
  const availableWeeks=weeks.map(({week_start,week_label,refreshed_at,total_contracts,status})=>
    ({week_start,week_label,refreshed_at,total_contracts,status,current:week_start===weekStart()}));
  const selected=q.get('week') ? weeks.find(s=>s.week_start===q.get('week')) : weeks[0];
  const {rows,market_context_json,...snapshot}=selected??{rows:[],market_context_json:null};
  return {snapshot:selected?snapshot:null,marketContext:market_context_json,availableWeeks,...queryEntries(rows,q)};
}
export async function readSnapshots(q:URLSearchParams):Promise<Snapshot[]> {
  if (!archiveUrl()) return local(cache);
  // Fetch only the requested week's bounded set (<=200) and metadata for the archive in one MVCC snapshot.
  const db=await database();
  const result=await db.query(`WITH weeks AS (
    SELECT *, row_number() OVER (ORDER BY week_start DESC) AS n FROM weekly_leaderboard_snapshots WHERE strategy=$1
  ) SELECT to_jsonb(w)-'n' || jsonb_build_object('rows',CASE WHEN
    (CASE WHEN $2::text='' THEN n=1 ELSE week_start::text=$2 END) THEN
    (SELECT jsonb_agg(e ORDER BY rank_index) FROM weekly_leaderboard_entries e WHERE snapshot_id=w.id)
    ELSE '[]'::jsonb END) AS item FROM weeks w`,[q.get('strategy')==='cc'?'cc':'csp',q.get('week')||'']);
  return result.rows.map(r=>r.item);
}
