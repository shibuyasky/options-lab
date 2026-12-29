import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import pg from 'pg';
import {DAY_MS} from '../market-date.ts';
import {sessionHours} from '../../public/components/sessionHours.js';
import {marketState,tapeSession} from './marketCalendar.ts';
import {activeWeek,closeTime,daysUntil,MAX_PICK_DELTA,validDte,queryEntries,rank,strategies,weekEnd} from './leaderboardEngine.ts';
import type {Entry,Pulse,Row} from './leaderboardEngine.ts';

// The lock makes a second process wait instead of racing to create the same tables (one simple query is one transaction).
export const migration = `
SELECT pg_advisory_xact_lock(hashtext('weekly_leaderboard_migration'));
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
ALTER TABLE weekly_leaderboard_snapshots
 ADD COLUMN IF NOT EXISTS week_end date,
 ADD COLUMN IF NOT EXISTS snapshot_mode text NOT NULL DEFAULT 'active' CHECK(snapshot_mode IN ('active','settled')),
 ADD COLUMN IF NOT EXISTS settlement_source text CHECK(settlement_source IN ('live_tracked','december_ohlc_backfill')),
 ADD COLUMN IF NOT EXISTS settled_at timestamptz,
 ADD COLUMN IF NOT EXISTS summary_stats_json jsonb;
ALTER TABLE weekly_leaderboard_entries
 ALTER COLUMN bid DROP NOT NULL, ALTER COLUMN ask DROP NOT NULL, ALTER COLUMN spread_pct DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS entry_mark numeric,
 ADD COLUMN IF NOT EXISTS entry_stock_price numeric,
 ADD COLUMN IF NOT EXISTS entry_at timestamptz,
 ADD COLUMN IF NOT EXISTS exit_mark numeric,
 ADD COLUMN IF NOT EXISTS exit_stock_price numeric,
 ADD COLUMN IF NOT EXISTS decay_pct numeric,
 ADD COLUMN IF NOT EXISTS realized_profit_per_contract numeric,
 ADD COLUMN IF NOT EXISTS realized_roc_pct numeric,
 ADD COLUMN IF NOT EXISTS realized_annualized_yield_pct numeric,
 ADD COLUMN IF NOT EXISTS outcome_status text NOT NULL DEFAULT 'pending'
  CHECK(outcome_status IN ('pending','won_expired_otm','won_theta_decay','won_called_away','assigned_or_loss','carried_over')),
 ADD COLUMN IF NOT EXISTS is_winner boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS settled_in_week date,
 ADD COLUMN IF NOT EXISTS week_high_price numeric,
 ADD COLUMN IF NOT EXISTS week_low_price numeric,
 ADD COLUMN IF NOT EXISTS spot_quote_at timestamptz,
 ADD COLUMN IF NOT EXISTS option_quote_at timestamptz,
 ADD COLUMN IF NOT EXISTS retrieved_at timestamptz,
 ADD COLUMN IF NOT EXISTS gamma double precision,
 ADD COLUMN IF NOT EXISTS theta double precision,
 ADD COLUMN IF NOT EXISTS greeks_source text,
 ADD COLUMN IF NOT EXISTS realtime_feed boolean;
-- A separate statement: within one ALTER, Postgres adds constraints before it drops them.
ALTER TABLE weekly_leaderboard_entries DROP CONSTRAINT IF EXISTS weekly_leaderboard_entries_outcome_status_check,
 ADD CONSTRAINT weekly_leaderboard_entries_outcome_status_check
  CHECK(outcome_status IN ('pending','won_expired_otm','won_theta_decay','won_called_away','assigned_or_loss','carried_over'));
CREATE INDEX IF NOT EXISTS weekly_lb_winners ON weekly_leaderboard_entries(snapshot_id,is_winner,decay_pct DESC,realized_roc_pct DESC);
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='options_lab_runtime') THEN
  GRANT SELECT,INSERT,UPDATE,DELETE ON weekly_leaderboard_snapshots,weekly_leaderboard_entries TO options_lab_runtime;
  GRANT USAGE ON SEQUENCE weekly_leaderboard_snapshots_id_seq,weekly_leaderboard_entries_id_seq TO options_lab_runtime;
 END IF;
END $$;`;

/** winRatePct = winners ÷ settled. Contracts still open (carried over) are not in the denominator until they expire. */
export type Summary = {trackedCount:number; settledCount:number; carriedOverCount:number; winnersCount:number; expiredOtmWins:number;
  calledAwayWins:number; lossesCount:number; winRatePct:number|null; avgDecayPct:number|null; avgRealizedRocPct:number|null;
  topRealizedYieldPct:number|null};
export type Snapshot = {week_start:string; week_end?:string|null; week_label:string; strategy:Entry['strategy']; refreshed_at:string;
  market_context_json:Pulse; universe_count:number; total_contracts:number; data_source:Entry['source']; status:string;
  snapshot_mode?:'active'|'settled'; settlement_source?:'live_tracked'|'december_ohlc_backfill'|null; settled_at?:string|null;
  summary_stats_json?:Summary|null; rows:Row[]};
export const weekLabel = (week:string) => 'Week of '+new Date(week).toLocaleString('en-US',{dateStyle:'medium',timeZone:'UTC'});

export function snapshots(entries:Entry[], pulse:Pulse, time:number, partial=false):Snapshot[] {
  const week_start = activeWeek(time);
  const week_label = weekLabel(week_start);
  return strategies.flatMap(strategy=>{
    const rows = rank(entries,strategy);
    if (!rows.length) return [];
    const sources = new Set(rows.map(r=>r.source));
    const data_source = sources.has('Yahoo Delayed') ? 'Yahoo Delayed' : rows[0].source;
    return [{week_start,week_end:weekEnd(week_start),snapshot_mode:'active',week_label,strategy,refreshed_at:new Date(time).toISOString(),market_context_json:pulse,
      universe_count:new Set(entries.map(r=>r.ticker)).size,total_contracts:rows.length,data_source,
      status:data_source==='Sample Snapshot' ? 'sample' : [partial?'partial':'ready',sources.size>1?'mixed':''].join(' ').trim(),rows}];
  });
}
// The week's first in-session capture is frozen above this rank, beside the live ranking. Settlement scores those rows,
// so picks that later fall out of the ranking still count and the win rate has no survivorship bias.
const OPENING = 1000;
// Feeds can lag 15 minutes, so a capture just after the open still holds pre-open quotes and is not frozen.
export const quotesLive = (at:number) => marketState(at)==='open' && marketState(at-15*60_000)==='open';
const opening = (s:Snapshot):Row[] => !quotesLive(Date.parse(s.refreshed_at)) ? [] : s.rows.map(r=>({...r,
  rank_index:OPENING+r.rank_index,entry_mark:r.mark_price,entry_stock_price:r.stock_price,entry_at:s.refreshed_at}));
const cache = join(process.env.VERCEL ? tmpdir() : 'data','leaderboard-snapshots.json');
// The worker connects as the owner. The deployed app only has its restricted role.
export const archiveUrl = () => process.env.DATABASE_URL || process.env.APP_DATABASE_URL;
let pool:pg.Pool|undefined, schema:Promise<unknown>|undefined;
// The app role may not CREATE, and Postgres checks that before IF NOT EXISTS, so migrate only when the newest column is missing.
async function migrate(db:pg.Pool){
  const {rows}=await db.query(`SELECT EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('weekly_leaderboard_entries')
    AND attname='realtime_feed' AND NOT attisdropped) AS ready`);
  if(rows[0].ready) return;
  try { await db.query(migration); }
  catch(e) {
    // 42501: the app role cannot ALTER. An archive that lacks only the quote-provenance columns still reads and saves.
    if((e as {code?:string}).code!=='42501' || !(await db.query(`SELECT EXISTS(SELECT FROM pg_attribute WHERE
      attrelid=to_regclass('weekly_leaderboard_entries') AND attname='week_low_price') AS usable`)).rows[0].usable) throw e;
    entryColumns=entryColumns.filter(c=>!provenance.includes(c));
  }
}
export async function database(){
  if(!pool){
    // A web request gives up quickly. The scheduled jobs wait for a database that is still waking up.
    pool=new pg.Pool({connectionString:archiveUrl(),max:3,connectionTimeoutMillis:process.env.VERCEL ? 3000 : 20_000,allowExitOnIdle:true});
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
const usesFile = (file:string) => !archiveUrl() || file!==cache;
function editFile(file:string, change:(all:Snapshot[])=>void) {
  const write = pending.then(async()=>{
    const all = await local(file);
    change(all);
    await mkdir(dirname(file),{recursive:true});
    const temp=file+'.'+randomUUID();
    await writeFile(temp,JSON.stringify(all));
    await rename(temp,file);
  });
  pending=write.catch(()=>{});
  return write;
}
export async function transaction<T>(run:(db:pg.PoolClient)=>Promise<T>):Promise<T> {
  const db=await (await database()).connect();
  try {
    await db.query('BEGIN');
    const result=await run(db);
    await db.query('COMMIT');
    return result;
  } catch(e){await db.query('ROLLBACK');throw e;}
  finally {db.release();}
}
const snapshotColumns=['week_start','week_label','strategy','refreshed_at','market_context_json','universe_count','total_contracts',
  'data_source','status','week_end','snapshot_mode','settlement_source','settled_at','summary_stats_json'];
const provenance=['spot_quote_at','option_quote_at','retrieved_at','gamma','theta','greeks_source','realtime_feed'];
let entryColumns=['rank_index','ticker','company_name','strategy','strike','expiration_date','dte','mark_price','bid','ask','spread_pct',
  'stock_price','day_change_pct','roc_pct','annualized_yield_pct','days_to_er','otm_pct','iv_pct','delta','delta_source','open_interest',
  'volume','wheel_score','earnings_safe','reason_summary','source','entry_mark','entry_stock_price','entry_at','exit_mark',
  'exit_stock_price','decay_pct','realized_profit_per_contract','realized_roc_pct','realized_annualized_yield_pct','settled_in_week',
  'week_high_price','week_low_price',...provenance];
function checkSource(s:Snapshot) {
  if(s.status==='sample' || s.rows.some(r=>r.source==='Sample Snapshot')) throw Error('Sample rows cannot enter the permanent archive');
}
/** Returns the snapshot id, or undefined when `replace` (a fixed SQL condition) refuses to overwrite the stored week. */
async function upsert(db:pg.PoolClient, s:Snapshot, insert:string, replace:string):Promise<string|undefined> {
  const {rows,...head}=s;
  const result=await db.query(`INSERT INTO weekly_leaderboard_snapshots AS old (${snapshotColumns})
    SELECT ${snapshotColumns} FROM jsonb_populate_record(NULL::weekly_leaderboard_snapshots,$1::jsonb) WHERE ${insert}
    ON CONFLICT (week_start,strategy) DO UPDATE SET ${snapshotColumns.map(c=>c+'=excluded.'+c)} WHERE ${replace} RETURNING id`,
    [JSON.stringify(head)]);
  return result.rows[0]?.id;
}
const insertRows=(db:pg.PoolClient, id:string, rows:Row[])=>db.query(`INSERT INTO weekly_leaderboard_entries
  (snapshot_id,${entryColumns},outcome_status,is_winner)
  SELECT $1,${entryColumns},coalesce(outcome_status,'pending'),coalesce(is_winner,false)
  FROM jsonb_populate_recordset(NULL::weekly_leaderboard_entries,$2::jsonb)`,[id,JSON.stringify(rows)]);

export async function saveSnapshots(batch:Snapshot[], now=Date.now(), file=cache, freeze=true) {
  if (batch.some(s=>s.week_start!==activeWeek(now))) throw Error('Only the active ET week can be refreshed');
  if (!batch.length) return;
  if (usesFile(file)) return editFile(file,all=>{
    for(const next of batch){
      const i=all.findIndex(s=>s.strategy===next.strategy && s.week_start===next.week_start), old=all[i];
      if(old && old.status!=='sample' && (next.status==='sample' || old.snapshot_mode==='settled' || old.refreshed_at>next.refreshed_at)) continue;
      const frozen=old && old.status!=='sample' ? old.rows.filter(r=>r.rank_index>OPENING) : [];
      const saved={...next,rows:[...next.rows,...(frozen.length ? frozen : freeze ? opening(next) : [])]};
      if(i<0) all.push(saved); else all[i]=saved;
    }
  });
  await transaction(async db=>{
    for (const s of batch) {
      checkSource(s);
      const id=await upsert(db,s,"week_start-date_trunc('week',now() AT TIME ZONE 'America/New_York')::date IN (0,7)",
        "old.refreshed_at<=excluded.refreshed_at AND old.snapshot_mode='active'");
      if (!id) continue;
      await db.query('DELETE FROM weekly_leaderboard_entries WHERE snapshot_id=$1 AND rank_index<=$2',[id,OPENING]);
      const frozen=await db.query('SELECT FROM weekly_leaderboard_entries WHERE snapshot_id=$1 LIMIT 1',[id]);
      await insertRows(db,id,frozen.rowCount || !freeze ? s.rows : [...s.rows,...opening(s)]);
    }
  });
}

/** Closes finished weeks. A live settlement replaces an active week or updates its own live-tracked week as carried-over
 * contracts expire. A backfill only fills a gap, or with `force` replaces an earlier backfill. A backfill never
 * overwrites a live-tracked week. Returns the weeks written. */
export async function saveSettled(batch:Snapshot[], force=false, file=cache) {
  const saved:Snapshot[]=[];
  const live=(s:Snapshot)=>s.settlement_source==='live_tracked';
  if (usesFile(file)) {
    await editFile(file,all=>{
      for(const next of batch){
        const i=all.findIndex(s=>s.strategy===next.strategy && s.week_start===next.week_start), old=all[i];
        if(old && !(live(next) ? old.snapshot_mode!=='settled' || live(old) : force && old.settlement_source==='december_ohlc_backfill')) continue;
        if(i<0) all.push(next); else all[i]=next;
        saved.push(next);
      }
    });
    return saved;
  }
  await transaction(async db=>{
    for(const s of batch){
      checkSource(s);
      const id=await upsert(db,s,'true',live(s) ? "(old.snapshot_mode='active' OR old.settlement_source='live_tracked')" : force ? "old.settlement_source='december_ohlc_backfill'" : 'false');
      if(!id) continue;
      await db.query('DELETE FROM weekly_leaderboard_entries WHERE snapshot_id=$1',[id]);
      await insertRows(db,id,s.rows);
      saved.push(s);
    }
  });
  return saved;
}

/** Weeks with work left: finished weeks still active (their frozen opening rows) and settled weeks holding carried-over
 * contracts (all their rows, so the totals can be recomputed when those expire). */
export async function openWeeks(now=Date.now(), file=cache):Promise<Snapshot[]> {
  const week=activeWeek(now);
  const carried=(s:Snapshot)=>s.snapshot_mode==='settled' && s.rows.some(r=>r.outcome_status==='carried_over');
  const all:Snapshot[]=usesFile(file) ? await local(file) : (await (await database()).query(`SELECT to_jsonb(s) || jsonb_build_object('rows',
    (SELECT coalesce(jsonb_agg(e ORDER BY rank_index),'[]') FROM weekly_leaderboard_entries e WHERE snapshot_id=s.id
      AND (s.snapshot_mode='settled' OR rank_index>$2))) AS item
    FROM weekly_leaderboard_snapshots s WHERE (snapshot_mode='active' AND week_start<$1) OR EXISTS (SELECT FROM weekly_leaderboard_entries
      WHERE snapshot_id=s.id AND outcome_status='carried_over')`,[week,OPENING])).rows.map(r=>r.item);
  return all.filter(s=>s.status!=='sample' && (carried(s) || s.snapshot_mode!=='settled' && s.week_start<week))
    .map(s=>carried(s) ? s : {...s,rows:s.rows.filter(r=>r.rank_index>OPENING)}).filter(s=>s.rows.length);
}

const iso=(time:number)=>new Date(time).toISOString().slice(0,10);
/** Whether the archive is doing its weekly jobs. The opening freeze is due 90 minutes after the week's first session opens. */
export async function settlementStatus(now=Date.now(), file=cache) {
  const week=activeWeek(now), since=iso(Date.parse(week)-35*DAY_MS);
  type Week={week_start:string; snapshot_mode?:string; settled_at?:string|null; frozen:number};
  const weeks:Week[]=usesFile(file) ? (await local(file)).filter(s=>s.week_start>=since && s.status!=='sample').map(s=>({week_start:s.week_start,
      snapshot_mode:s.snapshot_mode,settled_at:s.settled_at,frozen:s.rows.filter(r=>r.rank_index>OPENING).length}))
    : (await (await database()).query(`SELECT week_start::text,snapshot_mode,settled_at,(SELECT count(*)::int FROM weekly_leaderboard_entries
      WHERE snapshot_id=s.id AND rank_index>$2) AS frozen FROM weekly_leaderboard_snapshots s WHERE week_start>=$1`,[since,OPENING])).rows;
  let first=Date.parse(week);
  while(!sessionHours(first)) first+=DAY_MS;
  const due=now>=tapeSession(first+17*3600000).open+90*60000;
  const frozenMondayRows=weeks.filter(w=>w.week_start===week).reduce((n,w)=>n+w.frozen,0);
  const unsettledWeeks=[...new Set(weeks.filter(w=>w.week_start<week && (w.snapshot_mode!=='settled' || !w.settled_at)).map(w=>w.week_start))].sort();
  const lastSettledWeek=weeks.filter(w=>w.snapshot_mode==='settled').map(w=>w.week_start).sort().at(-1) ?? null;
  return {activeWeek:week,frozenMondayRows,lastSettledWeek,unsettledWeeks,
    status:unsettledWeeks.length ? 'week_not_settled' as const : due && !frozenMondayRows ? 'missing_monday_freeze' as const : 'ok' as const};
}

/** Captures taken after a week's last close are picks for the next week. Files them there, once, unless it already exists. */
export async function refileLateCaptures(file=cache) {
  const moved:string[]=[];
  const move=(s:Snapshot)=>{
    const week=activeWeek(Date.parse(s.refreshed_at));
    if(s.snapshot_mode==='settled' || Date.parse(s.refreshed_at)<closeTime(weekEnd(s.week_start)) || week===s.week_start) return null;
    return {week_start:week,week_end:weekEnd(week),week_label:weekLabel(week)};
  };
  if(usesFile(file)) await editFile(file,all=>{
    for(const s of all){
      const to=move(s);
      if(!to || all.some(o=>o.strategy===s.strategy && o.week_start===to.week_start)) continue;
      moved.push(s.week_start+' '+s.strategy+' → '+to.week_start);
      Object.assign(s,to);
    }
  });
  else await transaction(async db=>{
    const {rows}=await db.query("SELECT to_jsonb(s) AS item FROM weekly_leaderboard_snapshots s WHERE snapshot_mode='active' FOR UPDATE");
    for(const {item:s} of rows){
      const to=move(s);
      if(!to) continue;
      const done=await db.query(`UPDATE weekly_leaderboard_snapshots SET week_start=$2,week_end=$3,week_label=$4 WHERE id=$1
        AND NOT EXISTS (SELECT FROM weekly_leaderboard_snapshots WHERE week_start=$2 AND strategy=$5)`,
        [s.id,to.week_start,to.week_end,to.week_label,s.strategy]);
      if(done.rowCount) moved.push(s.week_start+' '+s.strategy+' → '+to.week_start);
    }
  });
  return moved;
}

/** A finished week in which no tracked contract has expired yet, so it has no winners to show. */
const awaitingExpiry=({snapshot_mode,summary_stats_json:stats}:Pick<Snapshot,'snapshot_mode'|'summary_stats_json'>)=>
  snapshot_mode==='settled' && stats?.settledCount===0 && stats.carriedOverCount>0;
const short=(date:string)=>new Date(date).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
function weekTitle(s:Snapshot, current:boolean) {
  if(current) return 'This Week (Active)';
  const span=short(s.week_start)+' – '+short(weekEnd(s.week_start)), rate=s.summary_stats_json?.winRatePct;
  return span+(s.snapshot_mode!=='settled' ? ' (Not settled)' : awaitingExpiry(s) ? ' (Open · Awaiting Expiry)' : ' (Finished'+(rate==null ? ')' : ' · '+Math.round(rate)+'% Win Rate)'));
}
export function pageFrom(all:Snapshot[],q:URLSearchParams) {
  const strategy=q.get('strategy')==='cc'?'cc':'csp';
  const weeks=all.filter(s=>s.strategy===strategy).sort((a,b)=>b.week_start.localeCompare(a.week_start));
  const active=activeWeek();
  const availableWeeks=weeks.map(s=>{
    const {week_start,week_label,refreshed_at,total_contracts,status}=s, current=week_start===active;
    return {week_start,week_label,refreshed_at,total_contracts,status,current,week_end:weekEnd(week_start),label:weekTitle(s,current),
      snapshot_mode:s.snapshot_mode??'active',settlement_source:s.settlement_source??null,settled_at:s.settled_at??null,
      summary_stats:s.summary_stats_json??null,awaiting_expiry:awaitingExpiry(s)};
  });
  const selected=q.get('week') ? weeks.find(s=>s.week_start===q.get('week')) : weeks[0];
  if(!selected) return {snapshot:null,marketContext:null,availableWeeks,...queryEntries([],q)};
  const {rows,market_context_json,...snapshot}=selected;
  const settled=snapshot.snapshot_mode==='settled';
  if(settled) q=new URLSearchParams({pageSize:'50',...(awaitingExpiry(snapshot) && {winnersOnly:'false',sortBy:'wheel_score'}),...Object.fromEntries(q)});
  const current=!settled && snapshot.week_start===active;
  const now=Date.now();
  const visible=rows.filter(r=>r.rank_index<=OPENING && (!current || validDte(daysUntil(r.expiration_date,now))));
  const expirations=settled ? [] : [...new Set(visible.filter(r=>validDte(r.dte) && Math.abs(r.delta)<=MAX_PICK_DELTA)
    .map(r=>r.expiration_date))].sort();
  return {snapshot,marketContext:market_context_json,availableWeeks,expirations,...queryEntries(visible,q,settled)};
}
export async function readSnapshots(q:URLSearchParams):Promise<Snapshot[]> {
  if (!archiveUrl()) return local(cache);
  // Fetch only the requested week's bounded set (<=150) and metadata for the archive in one MVCC snapshot.
  const db=await database();
  const result=await db.query(`WITH weeks AS (
    SELECT *, row_number() OVER (ORDER BY week_start DESC) AS n FROM weekly_leaderboard_snapshots WHERE strategy=$1
  ) SELECT to_jsonb(w)-'n' || jsonb_build_object('rows',CASE WHEN
    (CASE WHEN $2::text='' THEN n=1 ELSE week_start::text=$2 END) THEN
    (SELECT coalesce(jsonb_agg(e ORDER BY rank_index),'[]'::jsonb) FROM weekly_leaderboard_entries e WHERE snapshot_id=w.id AND rank_index<=$3)
    ELSE '[]'::jsonb END) AS item FROM weeks w`,[q.get('strategy')==='cc'?'cc':'csp',q.get('week')||'',OPENING]);
  return result.rows.map(r=>r.item);
}
