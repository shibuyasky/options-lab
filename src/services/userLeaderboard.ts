// The user leaderboard: public board, a user's own standing, consent, and the job that settles, values and publishes.
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {sessionHours} from '../../public/components/sessionHours.js';
import {appPool, asUser, leaderboardMissing} from '../db.ts';
import {DAY_MS, marketDate} from '../market-date.ts';
import {hash} from '../security.ts';
import {blackScholes} from './blackScholes.ts';
import {yahooSymbol} from './equityTape.ts';
import {lastRegularClose, tapeSession} from './marketCalendar.ts';
import {riskFreeRate} from './marketDataEngine.ts';
import {marketDataFeeds, positive} from './marketDataFeeds.ts';
import {appendEvents, contractKey, lockAccount, readEvents, replay, STARTING_CENTS} from './rankedPaper.ts';
import type {LedgerEvent} from './rankedPaper.ts';
import {AccountError} from './userAuthStore.ts';
import {aggregateCycles, maxDrawdown, MIN_PUBLIC_COHORT, scoreCohort, timeWeightedReturn} from './userLeaderboardScoring.ts';
import type {Window} from './userLeaderboardScoring.ts';

export type Mode = 'paper' | 'live';
type Status = 'published' | 'cohort_building' | 'unavailable' | 'disabled';
/** `sessions` is the window length; the other two are the minimums to be ranked in it. */
const WINDOWS: Record<Window, {sessions: number; navDays: number; closedCycles: number}> = {
  weekly: {sessions: 5, navDays: 5, closedCycles: 1},
  monthly: {sessions: 21, navDays: 15, closedCycles: 3},
  all: {sessions: Infinity, navDays: 20, closedCycles: 5},
};
const windows = Object.keys(WINDOWS) as Window[];
const liveEnabled = () => process.env.RANKED_LIVE_ENABLED?.trim() === 'true';
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
const isoDay = (day: number) => new Date(day).toISOString().slice(0, 10);

/** Null means the query names a mode or window that does not exist. */
export function boardQuery(params: URLSearchParams): {mode: Mode; window: Window} | null {
  const mode = params.get('mode') ?? 'paper', window = params.get('window') ?? 'weekly';
  return (mode === 'paper' || mode === 'live') && Object.hasOwn(WINDOWS, window) ? {mode, window: window as Window} : null;
}

export async function publicBoard(mode: Mode, window: Window) {
  const board = {mode, window, status: 'unavailable' as Status, asOf: null as string | null, minCohort: MIN_PUBLIC_COHORT, eligibleCount: 0,
    rows: [] as {rank: number; pseudonym: string; score: number; twrPct: number; maxDrawdownPct: number; winRatePct: number | null; closedCycles: number}[]};
  if (mode === 'live' && !liveEnabled()) return {...board, status: 'disabled' as const};
  try {
    const pool = appPool();
    const {rows: [state]} = await pool.query('SELECT published_at, eligible_count FROM auth_api.ul_public_status($1,$2)', [mode, window]);
    const {rows} = await pool.query(`SELECT rank, pseudonym, score, twr_pct, max_drawdown_pct, win_rate_pct, closed_cycles
      FROM public.v_ul_public_top10 WHERE mode=$1 AND period=$2 ORDER BY rank`, [mode, window]);
    return {...board, status: rows.length ? 'published' as const : 'cohort_building' as const,
      asOf: state.published_at?.toISOString() ?? null, eligibleCount: state.eligible_count as number,
      rows: rows.map(r => ({rank: r.rank, pseudonym: r.pseudonym, score: round(r.score, 1), twrPct: round(r.twr_pct, 2),
        maxDrawdownPct: round(r.max_drawdown_pct, 2), winRatePct: r.win_rate_pct === null ? null : round(r.win_rate_pct, 1), closedCycles: r.closed_cycles}))};
  } catch (error) {
    if (leaderboardMissing(error)) return board;
    throw error;
  }
}

type NavDay = {date: string; nav: number; flow: number};
type ClosedCycle = {date: string; win: boolean};
/** `days` are the recorded sessions, oldest first, up to `session`. The day before the window, or the starting cash, is the base. */
export function windowMetrics(days: NavDay[], cycles: ClosedCycle[], window: Window, session: string) {
  const {sessions, navDays, closedCycles} = WINDOWS[window];
  let from = window === 'all' ? '' : session;
  for (let left = sessions - 1; from && left > 0; left--) from = shiftSession(from, -1);
  const inside = days.filter(d => d.date >= from);
  const series = [days.filter(d => d.date < from).at(-1) ?? {nav: STARTING_CENTS, flow: 0}, ...inside];
  const daily = inside.map((_, i) => timeWeightedReturn(series.slice(i, i + 2))), index = [1];
  for (const r of daily) index.push(index.at(-1)! * (1 + r));
  const closed = cycles.filter(c => c.date >= from);
  return {twr: timeWeightedReturn(series), maxDrawdown: maxDrawdown(index), wins: closed.filter(c => c.win).length, closed: closed.length,
    downsideDev: daily.length ? Math.sqrt(daily.reduce((sum, r) => sum + Math.min(0, r) ** 2, 0) / daily.length) : 0,
    requirements: [{key: 'navDays', label: 'Trading days recorded', have: inside.length, need: navDays},
      {key: 'closedCycles', label: 'Wheel cycles closed', have: closed.length, need: closedCycles}]};
}
const eligible = (m: ReturnType<typeof windowMetrics>) => m.requirements.every(r => r.have >= r.need);

export async function myStanding(userId: string, mode: Mode, window: Window, now = Date.now()) {
  const none = windowMetrics([], [], window, finishedSession(now).date);
  const me = {mode, window, status: 'unavailable' as Status, optedIn: false, pseudonym: null as string | null, cooldownUntil: null as string | null,
    rank: null as number | null, score: null as number | null, eligibility: {eligible: false, requirements: none.requirements},
    metrics: {twrPct: null as number | null, maxDrawdownPct: null as number | null, winRatePct: null as number | null, closedCycles: 0}};
  const {status} = await publicBoard(mode, window);
  if (status === 'disabled' || status === 'unavailable') return {...me, status};
  return asUser(userId, async c => {
    const {rows: [saved]} = await c.query('SELECT opted_in, pseudonym, opted_out_at FROM public.ul_enrollments WHERE user_id=$1 AND mode=$2', [userId, mode]);
    const {rows: days} = await c.query(`SELECT n.nav_date::text AS date, n.nav_cents::float8 AS nav, n.flow_cents::float8 AS flow
      FROM public.ul_daily_nav n JOIN public.ul_accounts a ON a.id=n.account_id WHERE a.user_id=$1 AND a.mode=$2 ORDER BY n.nav_date`, [userId, mode]);
    const {rows: cycles} = await c.query(`SELECT k.closed_on::text AS date, k.win FROM public.ul_closed_cycles k
      JOIN public.ul_accounts a ON a.id=k.account_id WHERE a.user_id=$1 AND a.mode=$2`, [userId, mode]);
    const {rows: [result]} = await c.query('SELECT rank, score FROM auth_api.ul_my_result($1,$2)', [mode, window]);
    const m = days.length ? windowMetrics(days, cycles, window, days.at(-1).date) : none;
    return {...me, status, optedIn: saved?.opted_in ?? false, pseudonym: saved?.pseudonym ?? null,
      cooldownUntil: saved && !saved.opted_in ? cooldown(saved.opted_out_at.getTime() + 7 * DAY_MS, now) : null,
      ...(status === 'published' && result && {rank: result.rank, score: round(result.score, 1)}),
      eligibility: {eligible: eligible(m), requirements: m.requirements},
      metrics: days.length ? {twrPct: round(m.twr * 100, 2), maxDrawdownPct: round(m.maxDrawdown * 100, 2),
        winRatePct: m.closed ? round(m.wins / m.closed * 100, 1) : null, closedCycles: m.closed} : me.metrics};
  });
}
const cooldown = (until: number, now: number) => until > now ? new Date(until).toISOString() : null;

export async function setPreferences(userId: string, {mode, optIn, pseudonym}: {mode: Mode; optIn: boolean; pseudonym?: string | null}) {
  const invalid = (message: string) => new AccountError(400, 'invalid_pseudonym', message, 'pseudonym');
  if (mode === 'live' && optIn && !liveEnabled()) throw new AccountError(409, 'live_unavailable', 'The Live leaderboard is not open yet.');
  const name = pseudonym?.trim() ?? '';
  if (optIn && !/^[A-Za-z0-9][A-Za-z0-9 _-]{2,19}$/.test(name)) throw invalid('Use 3 to 20 letters, numbers, spaces, dashes or underscores.');
  try {
    const row = await asUser(userId, async c =>
      (await c.query('SELECT * FROM auth_api.ul_set_consent($1,$2,$3)', [mode, optIn, optIn ? name : null])).rows[0]);
    return {mode, optedIn: row?.opted_in ?? false, pseudonym: row?.pseudonym ?? null,
      cooldownUntil: row?.cooldown_until ? cooldown(row.cooldown_until.getTime(), Date.now()) : null};
  } catch (error) {
    const code = (error as {code?: string}).code;
    if (code === 'UL001') throw new AccountError(409, 'cooldown_active', 'You left the leaderboard less than 7 days ago. Try again later.');
    if (code === 'UL002') throw invalid('Choose a pseudonym that is not your username, name or email.');
    if (code === '23505') throw new AccountError(409, 'pseudonym_taken', 'That pseudonym is taken.', 'pseudonym');
    if (leaderboardMissing(error)) throw new AccountError(503, 'ranked_unavailable', 'The user leaderboard is not available on this deployment yet.');
    throw error;
  }
}

// ---- Daily job ----

function shiftSession(date: string, step: 1 | -1) {
  let day = Date.parse(date) + step * DAY_MS;
  while (!sessionHours(day)) day += step * DAY_MS;
  return isoDay(day);
}
const closeOf = (date: string) => tapeSession(Date.parse(date + 'T17:00:00Z')).close;
/** Half an hour after the bell the daily bar holds the official closing price. */
export function finishedSession(now: number) {
  const close = lastRegularClose(now - 30 * 60_000);
  return {date: marketDate(close), close};
}

/** Official closes by date, plus split dates. Null when the feed did not answer. */
export type CloseSource = (ticker: string, from: string, to: string) => Promise<{closes: Record<string, number>; splits: string[]} | null>;
type YahooDaily = {chart?: {result?: {timestamp?: number[]; indicators?: {quote?: {close?: (number | null)[]}[]};
  events?: {splits?: Record<string, {date: number}>}}[]}};
export function yahooCloses(fetcher = fetch): CloseSource {
  // shortcut: the shared feed allows 120 requests a minute, so more tickers than that wait for the next run in 30 minutes.
  const get = marketDataFeeds(fetcher, Date.now, 8000);
  return async (ticker, from, to) => {
    const url = new URL('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(yahooSymbol(ticker)));
    url.search = new URLSearchParams({interval: '1d', events: 'split', period1: String(Date.parse(from) / 1000),
      period2: String((Date.parse(to) + 2 * DAY_MS) / 1000)}).toString();
    const result = (await get<YahooDaily>(url, 60_000, {'User-Agent': 'Mozilla/5.0 (compatible; OptionsLab/1.0)'}))?.chart?.result?.[0];
    if (!result) return null;
    const values = result.indicators?.quote?.[0]?.close ?? [];
    return {splits: Object.values(result.events?.splits ?? {}).map(s => marketDate(s.date * 1000)),
      closes: Object.fromEntries((result.timestamp ?? []).flatMap((time, i) => {
        const close = positive(values[i]);
        return close === null ? [] : [[marketDate(time * 1000), close]];
      }))};
  };
}

type Prices = Map<string, Awaited<ReturnType<CloseSource>>>;
/** Closing price in cents, or null. A split after `since` rescales old prices and strikes, so that holding counts as unpriced. */
function closeCents(prices: Prices, ticker: string, date: string, since: Date) {
  const page = prices.get(ticker), close = page?.closes[date];
  return close === undefined || page!.splits.some(split => split > marketDate(since.getTime())) ? null : Math.round(close * 100);
}

/** Tickers held now or traded since the last recorded close, each with its first trade date. */
async function neededCloses(c: PoolClient, accountId: string) {
  const events = await readEvents(c, accountId);
  const {rows: [{last}]} = await c.query('SELECT max(nav_date)::text AS last FROM public.ul_daily_nav WHERE account_id=$1', [accountId]);
  const recent = events.filter(e => !last || e.at.getTime() > closeOf(last)).map(e => e.ticker);
  let held: {ticker: string}[] = [];
  // A broken ledger is reported once, by bringForward.
  try { const state = replay(events); held = [...state.units, ...state.lots]; } catch { /* reported there */ }
  return [...new Set([...recent, ...held.map(h => h.ticker)])]
    .map(ticker => [ticker, marketDate(Math.min(...events.filter(e => e.ticker === ticker).map(e => e.at.getTime())))] as const);
}

/** Settles and values every finished session this account still lacks. Stops at the first missing price and keeps what is done. */
async function bringForward(c: PoolClient, userId: string, prices: Prices, session: string) {
  const account = await lockAccount(c, userId), events = await readEvents(c, account.id);
  const {rows: [{last}]} = await c.query('SELECT max(nav_date)::text AS last FROM public.ul_daily_nav WHERE account_id=$1', [account.id]);
  let navRows = 0, settled = 0;
  for (let day = last ? shiftSession(last, 1) : marketDate(events[0].at.getTime()); day <= session; day = shiftSession(day, 1)) {
    const until = closeOf(day), past = () => replay(events.filter(e => e.at.getTime() <= until));
    const due = new Map<string, LedgerEvent>();
    for (const u of past().units.filter(u => u.expiration <= day)) {
      const key = contractKey(u), close = closeCents(prices, u.ticker, u.expiration, u.openedAt);
      if (close === null) return {navRows, settled, complete: false};
      const event = due.get(key);
      if (event) { event.contracts++; continue; }
      due.set(key, {ticker: u.ticker, kind: u.kind, strikeCents: u.strikeCents, expiration: u.expiration, id: randomUUID(), contracts: 1,
        type: u.kind === 'PUT' && close < u.strikeCents ? 'ASSIGN' : u.kind === 'CALL' && close > u.strikeCents ? 'CALLED' : 'EXPIRE',
        priceCents: 0, feeCents: 0, rollOf: null, evidence: {close: close / 100, date: u.expiration, provider: 'official close'}, at: new Date(closeOf(u.expiration))});
    }
    const settlements = [...due].map(([key, e]) => ({...e, key: 'settle:' + key, requestHash: hash(key)}));
    if (settlements.length) await appendEvents(c, account, userId, settlements);
    events.push(...settlements);
    settled += settlements.length;

    const {cash, lots, units, ivs, cycles} = past(), marks: Record<string, number> = {};
    let nav = cash;
    for (const lot of lots) {
      const close = closeCents(prices, lot.ticker, day, lot.acquiredAt);
      if (close === null) return {navRows, settled, complete: false};
      marks[lot.ticker] = close;
      nav += close * 100;
    }
    for (const u of units) {
      const close = closeCents(prices, u.ticker, day, u.openedAt), key = contractKey(u);
      if (close === null) return {navRows, settled, complete: false};
      const intrinsic = Math.max(0, u.kind === 'PUT' ? u.strikeCents - close : close - u.strikeCents);
      // shortcut: the volatility is the one seen at the account's last fill of this contract, store a daily reading if marks drift.
      marks[key] ??= Math.round(Math.max(intrinsic, 100 * blackScholes(u.kind, {spot: close / 100, strike: u.strikeCents / 100,
        years: (closeOf(u.expiration) - until) / DAY_MS / 365, volatility: ivs.get(key)!, riskFreeRate}).price));
      nav -= marks[key] * 100;
    }
    await c.query(`INSERT INTO public.ul_daily_nav(account_id,user_id,nav_date,nav_cents,estimated,marks_jsonb) VALUES($1,$2,$3,$4,$5,$6)`,
      [account.id, userId, day, Math.round(nav), units.length > 0, JSON.stringify(marks)]);
    navRows++;
    const closed = aggregateCycles(cycles).filter(k => k.status === 'closed')
      .map(k => ({cycle_id: k.id, pnl_cents: Math.round(k.pnl! * 100), win: k.win}));
    if (closed.length) await c.query(`INSERT INTO public.ul_closed_cycles(cycle_id,account_id,user_id,closed_on,pnl_cents,win)
      SELECT cycle_id,$1,$2,$3,pnl_cents,win FROM jsonb_to_recordset($4) AS k(cycle_id uuid, pnl_cents bigint, win boolean)
      ON CONFLICT DO NOTHING`, [account.id, userId, day, JSON.stringify(closed)]);
  }
  return {navRows, settled, complete: true};
}

async function publish(session: string) {
  const {rows} = await appPool().query('SELECT account_id, enrolled_at, days, cycles FROM auth_api.ul_job_metrics($1,$2)', ['paper', session]);
  if (!rows.length) return 0;
  let published = 0;
  for (const window of windows) {
    const cohort = rows.map(r => ({id: r.account_id as string, enrolledAt: r.enrolled_at.toISOString() as string,
      ...windowMetrics(r.days, r.cycles, window, session)})).filter(eligible);
    const results = scoreCohort(cohort, window).map(({id, rank, score, twr, maxDrawdown, wins, closed}) => ({id, rank, score, twr, maxDrawdown, wins, closed}));
    const {rows: [{done}]} = await appPool().query('SELECT auth_api.ul_publish_run($1,$2,$3,$4) AS done', ['paper', window, session, JSON.stringify(results)]);
    if (done) published++;
  }
  return published;
}

/**
 * Settles, values and publishes the last finished session. Safe to run at any time and in parallel: each account is one transaction
 * under its row lock, and every row it writes has a unique key. The lease only saves duplicate work. It is a row, not an advisory
 * lock, because a pooled Neon connection may change servers between statements, which would leak or drop a session-level lock.
 * Returns counts only: the GitHub Actions log is public.
 */
export async function runUserLeaderboard({now = Date.now, closes = yahooCloses(), budgetMs = 60_000}:
    {now?: () => number; closes?: CloseSource; budgetMs?: number} = {}) {
  const total = {status: 'ok' as 'ok' | 'partial' | 'busy' | 'unavailable', accounts: 0, navRows: 0, settled: 0, skipped: 0, published: 0};
  const stopAt = performance.now() + budgetMs, late = () => performance.now() >= stopAt;
  const {date: session, close} = finishedSession(now()), today = marketDate(now()), lease = randomUUID();
  try {
    const {rows: [claim]} = await appPool().query(`INSERT INTO public.ul_job_checkpoints AS j(session_date,lease,lease_until)
      VALUES($1,$2,now()+$3*interval '1 millisecond') ON CONFLICT (session_date) DO UPDATE SET lease=excluded.lease, lease_until=excluded.lease_until
      WHERE j.lease_until<=now() RETURNING after_account`, [session, lease, budgetMs + 60_000]);
    if (!claim) return {...total, status: 'busy' as const};
    let after: string | null = claim.after_account;
    try {
      pass: for (;;) {
        const {rows: batch} = await appPool().query('SELECT account_id, user_id FROM auth_api.ul_job_accounts($1,$2,$3,$4,25)',
          ['paper', session, new Date(close), after]);
        if (!batch.length) { after = null; break; }
        const from = new Map<string, string>(), prices: Prices = new Map();
        for (const {account_id, user_id} of batch) {
          for (const [ticker, day] of await asUser(user_id, c => neededCloses(c, account_id))) {
            if (!(from.get(ticker)! <= day)) from.set(ticker, day);
          }
        }
        const wanted = [...from];
        for (let i = 0; i < wanted.length; i += 8) {
          if (late()) { total.status = 'partial'; break pass; }
          await Promise.all(wanted.slice(i, i + 8).map(async ([ticker, day]) => prices.set(ticker, await closes(ticker, day, today).catch(() => null))));
        }
        for (const {account_id, user_id} of batch) {
          if (late()) { total.status = 'partial'; break pass; }
          const done = await asUser(user_id, c => bringForward(c, user_id, prices, session)).catch(error => {
            // A database error stops the run. Anything else is one broken ledger, which must not hold up the others.
            if ((error as {code?: string}).code) throw error;
            return {navRows: 0, settled: 0, complete: false};
          });
          after = account_id;
          total.accounts++;
          total.navRows += done.navRows;
          total.settled += done.settled;
          if (!done.complete) total.skipped++;
        }
      }
      if (total.status === 'ok') {
        const {rows: [{runs}]} = await appPool().query(
          `SELECT count(DISTINCT period)::int AS runs FROM public.ul_runs WHERE mode='paper' AND session_date=$1 AND status='published'`, [session]);
        if (total.navRows || runs < windows.length) total.published = await publish(session);
      }
    } finally {
      await appPool().query('UPDATE public.ul_job_checkpoints SET lease_until=now(), after_account=$2 WHERE session_date=$3 AND lease=$1',
        [lease, after, session]).catch(() => console.warn('Could not release the leaderboard lease; it expires on its own.'));
    }
    return total;
  } catch (error) {
    if (leaderboardMissing(error)) return {...total, status: 'unavailable' as const};
    throw error;
  }
}
