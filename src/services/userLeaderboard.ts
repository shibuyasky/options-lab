// The user leaderboard: public board, a user's own standing, consent, and the job that settles, values and publishes.
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {sessionHours} from '../../public/components/sessionHours.js';
import {appPool, asUser, jobPool, leaderboardMissing} from '../db.ts';
import {DAY_MS, marketDate} from '../market-date.ts';
import {hash} from '../security.ts';
import {blackScholes} from './blackScholes.ts';
import {yahooSymbol} from './equityTape.ts';
import {lastRegularClose, tapeSession} from './marketCalendar.ts';
import {riskFreeRate} from './marketDataEngine.ts';
import {marketDataFeeds, positive} from './marketDataFeeds.ts';
import {appendEvents, botMarks, contractKey, lastClose, lockAccount, looksSplit, MAX_SPREAD, readEvents, replay, requireBot, saveBotStatus, spreadOf, STARTING_CENTS} from './rankedPaper.ts';
import type {FillQuote, LedgerEvent, NewEvent} from './rankedPaper.ts';
import type {LegFill, QuoteMark, StrategyPosition} from './botTypes.ts';
import {intrinsicCents, settleStrategy, strategyValue} from './rankedStrategies.ts';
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

/** Migration 018 enforces what ranking people relies on: when they joined and what they are called. Without it nobody can join and nothing is ranked. */
const RULES_READY = "to_regclass('public.ul_names') IS NOT NULL";

export async function publicBoard(mode: Mode, window: Window) {
  const board = {mode, window, status: 'unavailable' as Status, asOf: null as string | null, minCohort: MIN_PUBLIC_COHORT, eligibleCount: 0,
    rows: [] as {rank: number; pseudonym: string; score: number; twrPct: number; maxDrawdownPct: number; winRatePct: number | null; closedCycles: number}[]};
  if (mode === 'live' && !liveEnabled()) return {...board, status: 'disabled' as const};
  try {
    const pool = appPool();
    const {rows: [state]} = await pool.query(`SELECT published_at, eligible_count, ${RULES_READY} AS ready FROM auth_api.ul_public_status($1,$2)`, [mode, window]);
    if (!state.ready) return {...board, status: 'cohort_building' as const};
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
type ClosedCycle = {date: string; win: boolean; opened: string | Date};
/**
 * `days` are the recorded sessions, oldest first, up to `session`. Only what follows `since`, the moment of joining, counts: sessions that
 * opened later and cycles opened later. The recorded day before the first counted session, or the starting cash, is the base.
 */
export function windowMetrics(days: NavDay[], cycles: ClosedCycle[], window: Window, session: string, since: number) {
  const {sessions, navDays, closedCycles} = WINDOWS[window];
  let from = window === 'all' ? '' : session;
  for (let left = sessions - 1; from && left > 0; left--) from = shiftSession(from, -1);
  const counts = (d: NavDay) => d.date >= from && hoursOf(d.date).open >= since, inside = days.filter(counts);
  const series = [days.filter(d => !counts(d)).at(-1) ?? {nav: STARTING_CENTS, flow: 0}, ...inside];
  const daily = inside.map((_, i) => timeWeightedReturn(series.slice(i, i + 2))), index = [1];
  for (const r of daily) index.push(index.at(-1)! * (1 + r));
  const closed = cycles.filter(c => c.date >= from && new Date(c.opened).getTime() > since);
  return {twr: timeWeightedReturn(series), maxDrawdown: maxDrawdown(index), wins: closed.filter(c => c.win).length, closed: closed.length,
    downsideDev: daily.length ? Math.sqrt(daily.reduce((sum, r) => sum + Math.min(0, r) ** 2, 0) / daily.length) : 0,
    requirements: [{key: 'navDays', label: 'Trading days recorded', have: inside.length, need: navDays},
      {key: 'closedCycles', label: 'Wheel cycles closed', have: closed.length, need: closedCycles}]};
}
const eligible = (m: ReturnType<typeof windowMetrics>) => m.requirements.every(r => r.have >= r.need);

export async function myStanding(userId: string, mode: Mode, window: Window, now = Date.now()) {
  const none = windowMetrics([], [], window, finishedSession(now).date, Infinity);
  const me = {mode, window, status: 'unavailable' as Status, optedIn: false, pseudonym: null as string | null, cooldownUntil: null as string | null,
    rank: null as number | null, score: null as number | null, eligibility: {eligible: false, requirements: none.requirements},
    metrics: {twrPct: null as number | null, maxDrawdownPct: null as number | null, winRatePct: null as number | null, closedCycles: 0}};
  const {status} = await publicBoard(mode, window);
  if (status === 'disabled' || status === 'unavailable') return {...me, status};
  return asUser(userId, async c => {
    const {rows: [saved]} = await c.query('SELECT opted_in, pseudonym, opted_out_at, enrolled_at FROM public.ul_enrollments WHERE user_id=$1 AND mode=$2', [userId, mode]);
    const {rows: days} = await c.query(`SELECT n.nav_date::text AS date, n.nav_cents::float8 AS nav, n.flow_cents::float8 AS flow
      FROM public.ul_daily_nav n JOIN public.ul_accounts a ON a.id=n.account_id WHERE a.user_id=$1 AND a.mode=$2 ORDER BY n.nav_date`, [userId, mode]);
    const {rows: cycles} = await c.query(`SELECT k.closed_on::text AS date, k.win, e.at AS opened FROM public.ul_closed_cycles k
      JOIN public.ul_events e ON e.id=k.cycle_id JOIN public.ul_accounts a ON a.id=k.account_id WHERE a.user_id=$1 AND a.mode=$2`, [userId, mode]);
    const {rows: [result]} = await c.query('SELECT rank, score FROM auth_api.ul_my_result($1,$2)', [mode, window]);
    const m = days.length && saved?.opted_in ? windowMetrics(days, cycles, window, days.at(-1).date, saved.enrolled_at.getTime()) : none;
    return {...me, status, optedIn: saved?.opted_in ?? false, pseudonym: saved?.pseudonym ?? null,
      cooldownUntil: saved && !saved.opted_in ? cooldown(saved.opted_out_at.getTime() + 7 * DAY_MS, now) : null,
      ...(status === 'published' && result && {rank: result.rank, score: round(result.score, 1)}),
      eligibility: {eligible: eligible(m), requirements: m.requirements},
      metrics: m.requirements[0].have ? {twrPct: round(m.twr * 100, 2), maxDrawdownPct: round(m.maxDrawdown * 100, 2),
        winRatePct: m.closed ? round(m.wins / m.closed * 100, 1) : null, closedCycles: m.closed} : me.metrics};
  });
}
const cooldown = (until: number, now: number) => until > now ? new Date(until).toISOString() : null;

/** The same folding as `auth_api.ul_name_key`: case, spaces and dashes do not count, 0 reads as o, and 1 and l read as i. */
const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/0/g, 'o').replace(/[1l]/g, 'i');
const OFFICIAL = ['admin', 'moderat', 'support', 'system', 'staff', 'official', 'owner', 'optionslab', 'optionlab'].map(nameKey);
const officialName = (name: string) => {
  const key = nameKey(name).replace(/5/g, 's');
  // Only the seeded accounts carry a bot's name.
  return OFFICIAL.some(word => key.includes(word)) || /^(mods?|root)$/.test(key) || /(^|[^a-z])(ai)?b[o0]ts?($|[^a-z])/i.test(name);
};

export async function setPreferences(userId: string, {mode, optIn, pseudonym}: {mode: Mode; optIn: boolean; pseudonym?: string | null}) {
  const invalid = (message: string) => new AccountError(400, 'invalid_pseudonym', message, 'pseudonym');
  if (mode === 'live' && optIn && !liveEnabled()) throw new AccountError(409, 'live_unavailable', 'The Live leaderboard is not open yet.');
  const name = pseudonym?.trim() ?? '';
  if (optIn && !/^[A-Za-z0-9][A-Za-z0-9 _-]{2,19}$/.test(name)) throw invalid('Use 3 to 20 letters, numbers, spaces, dashes or underscores.');
  // One answer for every reason, so it never tells that a name is somebody's username.
  const notAvailable = () => new AccountError(409, 'pseudonym_taken', 'That name is not available. Choose another one.', 'pseudonym');
  const closed = () => new AccountError(503, 'ranked_unavailable', 'The user leaderboard is not available on this deployment yet.');
  if (optIn && officialName(name)) throw notAvailable();
  try {
    const row = await asUser(userId, async c => {
      // Leaving always works.
      if (optIn && !(await c.query(`SELECT ${RULES_READY} AS ready`)).rows[0].ready) throw closed();
      return (await c.query('SELECT * FROM auth_api.ul_set_consent($1,$2,$3)', [mode, optIn, optIn ? name : null])).rows[0];
    });
    return {mode, optedIn: row?.opted_in ?? false, pseudonym: row?.pseudonym ?? null,
      cooldownUntil: row?.cooldown_until ? cooldown(row.cooldown_until.getTime(), Date.now()) : null};
  } catch (error) {
    const code = (error as {code?: string}).code;
    if (code === 'UL001') throw new AccountError(409, 'cooldown_active', 'You left the leaderboard less than 7 days ago. Try again later.');
    if (code === 'UL002') throw invalid('Choose a pseudonym that is not your username, name or email.');
    if (code === 'UL003') throw new AccountError(409, 'rename_limit', 'You can change your leaderboard name once every 7 days.', 'pseudonym');
    if (code === '23505') throw notAvailable();
    if (leaderboardMissing(error)) throw closed();
    throw error;
  }
}

// ---- Daily job ----

function shiftSession(date: string, step: 1 | -1) {
  let day = Date.parse(date) + step * DAY_MS;
  while (!sessionHours(day)) day += step * DAY_MS;
  return isoDay(day);
}
const hoursOf = (date: string) => tapeSession(Date.parse(date + 'T17:00:00Z')), closeOf = (date: string) => hoursOf(date).close;
/** The session an option last trades in: an expiration on a day without one ends at the close before it. */
const lastSession = (expiration: string) => sessionHours(Date.parse(expiration)) ? expiration : shiftSession(expiration, -1);
/** Half an hour after the bell the daily bar holds the official closing price. */
export function finishedSession(now: number) {
  const close = lastRegularClose(now - 30 * 60_000);
  return {date: marketDate(close), close};
}

/**
 * Official closes, splits and cash dividends by effective date, in the feed's own terms: every price and amount before a split is
 * already divided by that split's `ratio` (new shares for one old share). Null when the feed did not answer.
 */
export type CloseSource = (ticker: string, from: string, to: string) => Promise<{closes: Record<string, number>;
  splits: {date: string; ratio: number}[]; dividends?: {date: string; amount: number}[]} | null>;
type YahooDaily = {chart?: {result?: {timestamp?: number[]; indicators?: {quote?: {close?: (number | null)[]}[]};
  events?: {splits?: Record<string, {date: number; numerator?: number; denominator?: number}>; dividends?: Record<string, {date: number; amount?: number}>}}[]}};
export function yahooCloses(fetcher = fetch): CloseSource {
  const get = marketDataFeeds(fetcher, Date.now, 8000);
  return async (ticker, from, to) => {
    const url = new URL('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(yahooSymbol(ticker)));
    url.search = new URLSearchParams({interval: '1d', events: 'div,split', period1: String(Date.parse(from) / 1000),
      period2: String((Date.parse(to) + 2 * DAY_MS) / 1000)}).toString();
    const result = (await get<YahooDaily>(url, 60_000, {'User-Agent': 'Mozilla/5.0 (compatible; OptionsLab/1.0)'}))?.chart?.result?.[0];
    if (!result) return null;
    const values = result.indicators?.quote?.[0]?.close ?? [];
    const splits = Object.values(result.events?.splits ?? {}).map(s => ({date: marketDate(s.date * 1000), ratio: (positive(s.numerator) ?? NaN) / (positive(s.denominator) ?? NaN)}));
    // Without its ratio a split makes every earlier price unreadable.
    if (splits.some(s => !(s.ratio > 0))) return null;
    return {splits, dividends: Object.values(result.events?.dividends ?? {}).flatMap(d => positive(d.amount) ? [{date: marketDate(d.date * 1000), amount: d.amount!}] : []),
      closes: Object.fromEntries((result.timestamp ?? []).flatMap((time, i) => {
        const close = positive(values[i]);
        return close === null ? [] : [[marketDate(time * 1000), close]];
      }))};
  };
}

type Prices = Map<string, Awaited<ReturnType<CloseSource>>>;
type Page = NonNullable<Awaited<ReturnType<CloseSource>>>;
/** Turns the feed's split-adjusted figures back into what was quoted on that date. */
const unadjust = (page: Page, date: string) => page.splits.reduce((factor, s) => s.date > date ? factor * s.ratio : factor, 1);
/** Closing price in cents as it was quoted that day, or null. */
function closeCents(prices: Prices, ticker: string, date: string) {
  const page = prices.get(ticker), close = page?.closes[date];
  return close === undefined ? null : Math.round(close * 100 * unadjust(page!, date));
}

type Marked = {kind: 'PUT' | 'CALL'; strikeCents: number; expiration: string; priceCents: number};
const modelPrice = (u: Marked, spot: number, at: number, volatility: number) => blackScholes(u.kind, {spot, strike: u.strikeCents / 100,
  years: (closeOf(lastSession(u.expiration)) - at) / DAY_MS / 365, volatility, riskFreeRate}).price;
/** The volatility at which the model gives the middle of the quote the account last filled at. Null when none does. */
function fittedVolatility(u: Marked, quote: FillQuote) {
  let low = .005, high = 5;
  if (modelPrice(u, quote.spot, quote.at, low) > quote.mid || modelPrice(u, quote.spot, quote.at, high) < quote.mid) return null;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (modelPrice(u, quote.spot, quote.at, middle) < quote.mid) low = middle; else high = middle;
  }
  return high;
}
/**
 * What it costs to buy the contract back at the close, in cents. The model is fitted to a real quote, so its own errors (it knows no
 * dividends or early exercise) never pay the seller. When it cannot be, the contract stays at that quote until a new fill or its
 * settlement says otherwise.
 */
export function optionMark(u: Marked, close: number, until: number, quote?: FillQuote) {
  const volatility = quote ? fittedVolatility(u, quote) : null;
  const value = volatility ? modelPrice(u, close / 100, until, volatility) * 100 : quote ? quote.mid * 100 : u.priceCents;
  return Math.round(Math.max(value, intrinsicCents(u, close)));
}

const back = (date: string, sessions: number) => { for (let i = 0; i < sessions; i++) date = shiftSession(date, -1); return date; };
const splitOn = (page: Page, date: string) => page.splits.reduce((ratio, s) => s.date === date ? ratio * s.ratio : ratio, 1);

/** The fill quotes of a ledger, or what the bot runner has read since then. Nothing from before a split or a lowered strike of the ticker. */
function newestQuotes(state: ReturnType<typeof replay>, marks: QuoteMark[], until: number) {
  const changed = new Map(state.steps.filter(({event: e}) => e.type === 'SPLIT' || e.type === 'ADJUST').map(({event: e}) => [e.ticker, e.at.getTime()]));
  for (const {bid, ask, spot, at, ...contract} of marks) {
    const key = contractKey(contract), saved = state.quotes.get(key);
    if (at <= until && at >= (changed.get(contract.ticker) ?? 0) && !(saved && saved.at >= at) && spreadOf(bid, ask) <= MAX_SPREAD) state.quotes.set(key, {mid: (bid + ask) / 2, bid, spot, at});
  }
  return state.quotes;
}
/** A STRAT_SETTLE or STRAT_ADJUST that no order made. */
function strategySettlement(s: StrategyPosition, type: 'STRAT_SETTLE' | 'STRAT_ADJUST', legs: LegFill[], netCents: number, at: number, evidence: LedgerEvent['evidence']): NewEvent {
  const key = ['strategy', evidence.date, s.id].join(':'), [first] = legs;
  return {id: randomUUID(), type, ticker: s.ticker, kind: first.kind, strikeCents: first.strikeCents, expiration: first.expiration, contracts: s.contracts,
    priceCents: Math.round(Math.abs(netCents) / (100 * s.contracts)), feeCents: 0, rollOf: null, evidence, at: new Date(at), strategyType: s.type, positionId: s.id,
    legs, netCents, key, requestHash: hash(key)};
}

/** Why an account waits. A later run gets past it. */
type Stop = {reason: string};
/** Dividends of a date in one sum, as quoted then: a feed may list a regular and a special one apart. */
function dividendsOf(page: Page) {
  const byDate = new Map<string, number>();
  for (const {date, amount} of page.dividends ?? []) byDate.set(date, (byDate.get(date) ?? 0) + amount * unadjust(page, date));
  return byDate;
}

/**
 * Splits and cash dividends up to `day` that touch this ledger and are not in it yet, a few days late or not. An uneven or reverse split
 * and a spin-off leave contracts that no longer stand for 100 shares, so the ticker is settled in cash at the last close before them. So is
 * one listed after its old contracts were closed or settled. Its cycles close at that result, win or loss.
 */
function corporateActions(events: LedgerEvent[], prices: Prices, day: string, session: string, recordable: boolean, botQuotes: QuoteMark[]): NewEvent[] | Stop {
  const added: NewEvent[] = [];
  for (const ticker of new Set(events.map(e => e.ticker))) {
    const page = prices.get(ticker);
    if (!page) continue;
    // Whoever holds at the opening bell of the effective date has held since the day before: nothing fills or settles in between.
    const heldAt = (date: string) => {
      const at = hoursOf(date).open, state = replay([...events, ...added].filter(e => e.at.getTime() <= at)), {units, lots, strategies} = state;
      return {quotes: newestQuotes(state, botQuotes, at), units: units.filter(u => u.ticker === ticker), lots: lots.filter(l => l.ticker === ticker),
        strategies: strategies.filter(s => s.ticker === ticker)};
    };
    // The feed may correct a date: the same one again within a week is not a new one. Weekly payers are 7 days apart.
    const known = (type: LedgerEvent['type'], date: string, size: number, cycleId?: string) => [...events, ...added].some(e =>
      e.type === type && e.ticker === ticker && e.evidence.cycleId === cycleId && (e.evidence.date === date ||
        (type === 'SPLIT' ? e.evidence.ratio === size && !page.splits.some(s => s.date === e.evidence.date) : e.evidence.perLot === size) && Math.abs(Date.parse(e.evidence.date!) - Date.parse(date)) < 7 * DAY_MS));
    const record = (type: 'DIVIDEND' | 'SPLIT' | 'ADJUST', date: string, strikeCents: number, contracts: number, priceCents: number, evidence: {ratio?: number; perLot?: number; eveClose?: number; settled?: Record<string, number>}, cycleId?: string) => {
      const key = [type.toLowerCase(), ticker, date, ...(cycleId ? [cycleId] : [])].join(':');
      if (known(type, date, evidence.ratio ?? evidence.perLot!, cycleId)) return;
      added.push({ticker, kind: 'PUT', strikeCents: Math.round(strikeCents), expiration: date, id: randomUUID(), type, contracts, priceCents, feeCents: 0,
        rollOf: null, evidence: {...evidence, date, ...(cycleId && {cycleId})}, at: new Date(hoursOf(date).open), key, requestHash: hash(key)});
    };
    const works = () => { try { replay([...events, ...added]); return true; } catch { return false; } };
    /** The newest close of the 6 sessions before a date. */
    const closeBefore = (date: string) => {
      let eve = shiftSession(date, -1), close = closeCents(prices, ticker, eve);
      for (let i = 0; close === null && i < 5; i++) close = closeCents(prices, ticker, eve = shiftSession(eve, -1));
      return close === null ? null : {eve, close};
    };
    /** A position of several legs is never carried over a split or a lowered strike: it ends in cash at the close before. */
    const settleStrategies = (date: string) => {
      const {strategies, quotes} = heldAt(date), last = strategies.length ? closeBefore(date) : null;
      if (strategies.length && !last) return false;
      for (const s of strategies) {
        const priceOf = (leg: StrategyPosition['legs'][number]) => optionMark({...leg, priceCents: leg.entryPriceCents}, last!.close, closeOf(last!.eve), quotes.get(contractKey({ticker, ...leg})));
        const legs = s.legs.map(({entryPriceCents: _, ...leg}, i): LegFill => ({...leg, action: 'SETTLE', priceCents: priceOf(s.legs[i]), quoteSource: 'model'}));
        added.push(strategySettlement(s, 'STRAT_SETTLE', legs, strategyValue(s, priceOf), hoursOf(date).open, {date, close: last!.close / 100, reason: 'corporate action', quoteSource: 'model'}));
      }
      return true;
    };
    /** Closes everything held of the ticker, contracts at the value a recorded day gives them. False when no close is known. */
    const settleInCash = (type: 'SPLIT' | 'ADJUST', date: string, evidence: {ratio?: number; perLot?: number}) => {
      const {units, quotes} = heldAt(date);
      const last = closeBefore(date);
      if (!last) return false;
      const {eve, close} = last;
      const price = Math.round(type === 'ADJUST' ? close / splitOn(page, date) : close);
      record(type, date, price, 1, price, {...evidence, settled: Object.fromEntries(units.map(u => [contractKey(u), optionMark(u, price, closeOf(eve), quotes.get(contractKey(u)))]))});
      return true;
    };
    for (const {date, ratio} of page.splits.filter(s => s.date <= day).sort((a, b) => a.date < b.date ? -1 : 1)) {
      if (!settleStrategies(date)) return {reason: `no ${ticker} close before its split on ${date}`};
      const {units, lots} = heldAt(date);
      if ((!units.length && !lots.length) || known('SPLIT', date, ratio)) continue;
      if (!recordable) return {reason: `${ticker} split on ${date}; migration 018 is needed to record it`};
      if (Number.isInteger(ratio) && ratio >= 2) {
        record('SPLIT', date, units[0]?.strikeCents ?? lots[0].basisCents, ratio, 0, {ratio});
        if (works()) continue;
        added.pop();
      }
      if (!settleInCash('SPLIT', date, {ratio})) return {reason: `no ${ticker} close before its split on ${date}`};
    }
    // Without migration 018 dividends wait here, and are credited once it has run.
    for (const [date, perShare] of recordable ? dividendsOf(page) : []) {
      if (date > day) continue;
      const {units, lots, quotes, strategies} = heldAt(date), eve = shiftSession(date, -1), eveClose = closeCents(prices, ticker, eve);
      if (!units.length && !lots.length && !strategies.length) continue;
      if (eveClose === null) return {reason: `no ${ticker} close for ${eve}, the day before its dividend`};
      const cents = perShare * 100, perLot = Math.round(perShare * 10_000), before = eveClose / splitOn(page, date);
      // The exchange lowers strikes by a special dividend. Over 5% of the price stands in for "special", which the feed does not say.
      const special = cents > before * .05, cut = Math.round(cents);
      if (special) settleStrategies(date);
      if (!units.length && !lots.length) continue;
      if (special && units.length) {
        const size = added.length, fits = units.every(u => u.strikeCents > cut);
        if (fits) record('ADJUST', date, units[0].strikeCents, 1, cut, {perLot, eveClose: before / 100});
        if (!known('ADJUST', date, perLot) || (added.length > size && !works())) {
          added.length = size;
          // The price before the dividend already holds it, so nothing more is paid.
          settleInCash('ADJUST', date, {perLot});
          continue;
        }
      }
      // R5: the holder of an in-the-money call with less time value than the dividend exercises the day before, and is paid instead.
      // Time value is read from the bid: the middle of a wide market would show some where there is none.
      const exercised = (u: typeof units[number]) => {
        const fill = quotes.get(contractKey(u)), quote = fill && {...fill, mid: fill.bid}, inside = intrinsicCents(u, before);
        return inside > 0 && (!quote || fittedVolatility(u, quote) === null || optionMark(u, before, closeOf(eve), quote) - inside < cents);
      };
      const lost = new Set(special ? [] : units.filter(u => u.lot && exercised(u)).map(u => u.lot)), paid = lots.filter(l => !lost.has(l));
      for (const cycleId of new Set(paid.map(l => l.cycleId))) {
        const mine = paid.filter(l => l.cycleId === cycleId);
        if (perLot > 0) record('DIVIDEND', date, mine[0].basisCents, mine.length, perLot, {perLot}, cycleId);
      }
    }
    if (page.splits.some(s => s.date > session)) {
      const {units, lots, strategies} = replay(events);
      if ([...units, ...lots, ...strategies].some(h => h.ticker === ticker)) return {reason: `${ticker} has a split ahead, and its listed prices may or may not include it`};
    }
  }
  return added;
}

/**
 * The feed may list a split late. Until it does, its prices and this ledger's strikes speak of different shares, and a settlement made
 * from them could never be undone. True means wait: either the feed rewrote the past, or the price jumped in one of the newest sessions.
 */
function maybeSplit(prices: Prices, marks: Record<string, number>, ticker: string, day: string, session: string) {
  const marked = marks[ticker], close = closeCents(prices, ticker, day), before = closeCents(prices, ticker, shiftSession(day, -1));
  if (!marked || close === null) return false;
  if (before !== null && looksSplit(marked, before)) return true;
  const page = prices.get(ticker)!, expected = marked / splitOn(page, day) - (dividendsOf(page).get(day) ?? 0) * 100;
  if (!looksSplit(expected, close)) return false;
  // Near a usual split ratio a crash has to stand for 5 sessions without one being listed, otherwise for one.
  const jump = Math.max(expected / close, close / expected);
  return day > back(session, [2, 3, 4, 5, 10, 20].some(n => Math.abs(jump / n - 1) <= .1) ? 5 : 1);
}

/** The tickers this account's missing sessions need, in the order they need them, each with its first trade date. A day trade needs none. */
async function neededCloses(c: PoolClient, accountId: string, session: string) {
  const events = await readEvents(c, accountId);
  if (!events.length) return new Map<string, string>();
  const {rows: [{last}]} = await c.query('SELECT max(nav_date)::text AS last FROM public.ul_daily_nav WHERE account_id=$1', [accountId]);
  const tickers = new Set<string>();
  // Shares of the last week too, so a dividend listed late still finds shares that have left since.
  let day = last ?? marketDate(events[0].at.getTime());
  if (last) day = back(day, 5);
  // A strategy closed on the day of a split or special dividend, before the feed listed it, is settled as of that morning after all.
  for (const e of events) if (e.strategyType && !(last && marketDate(e.at.getTime()) <= last)) tickers.add(e.ticker);
  // A broken ledger is reported once, by bringForward.
  try {
    for (; day <= session; day = shiftSession(day, 1)) {
      const until = closeOf(day), {units, lots, strategies} = replay(events.filter(e => e.at.getTime() <= until));
      for (const held of last && day <= last ? lots : [...units, ...lots, ...strategies]) tickers.add(held.ticker);
    }
  } catch { /* reported there */ }
  return new Map([...tickers].map(ticker => [ticker, marketDate(events.reduce((first, e) => e.ticker === ticker ? Math.min(first, e.at.getTime()) : first, Infinity))]));
}

/** The first session that ends after a moment. */
const firstSession = (at: number) => {
  const date = marketDate(at);
  return sessionHours(Date.parse(date)) && closeOf(date) >= at ? date : shiftSession(date, 1);
};
/**
 * Settles and values every finished session this account still lacks. Stops at the first missing price and keeps what is done.
 * A bot's account counts from the day it was opened, with or without a trade, and says why it waits instead of logging it: its log is public.
 */
async function bringForward(c: PoolClient, userId: string, prices: Prices, session: string, recordable: boolean, bot = false) {
  const account = await lockAccount(c, userId), events = await readEvents(c, account.id);
  const {rows: [{last}]} = await c.query('SELECT max(nav_date)::text AS last FROM public.ul_daily_nav WHERE account_id=$1', [account.id]);
  let navRows = 0, settled = 0;
  const pause = async (stop: Stop | null) => {
    // Releases before cash settlement paused an account for good. Bringing it forward ends that.
    if (!stop && account.paused && !bot) await c.query('UPDATE public.ul_accounts SET paused=NULL WHERE id=$1', [account.id]);
    if (stop && !bot) console.warn(JSON.stringify({event: 'ranked_account_waiting', accountId: account.id, ...stop}));
    return {navRows, settled, complete: !stop, waiting: stop?.reason ?? null};
  };
  const botQuotes = bot ? await botMarks(c, account.id) : [];
  let {marks} = await lastClose(c, account.id);
  for (let day = last ? shiftSession(last, 1) : bot ? firstSession(account.openedAt.getTime()) : marketDate(events[0].at.getTime()); day <= session; day = shiftSession(day, 1)) {
    const until = closeOf(day), past = () => replay(events.filter(e => e.at.getTime() <= until));
    // A day is recorded as a whole or not at all, so a missing price never leaves new shares beside old marks.
    const actions = corporateActions(events, prices, day, session, recordable, botQuotes), noPrice = (ticker: string) => pause({reason: `no ${ticker} close for ${day}`});
    if ('reason' in actions) return pause(actions);
    events.push(...actions);
    const start = past(), due = new Map<string, LedgerEvent>();
    const jumped = [...start.units, ...start.lots, ...start.strategies].find(h => maybeSplit(prices, marks, h.ticker, day, session));
    if (jumped) return pause({reason: `${jumped.ticker} moved like a split on ${day} and none is listed`});
    for (const u of start.units.filter(u => lastSession(u.expiration) <= day)) {
      const key = contractKey(u), last = lastSession(u.expiration), close = closeCents(prices, u.ticker, last);
      if (close === null) return noPrice(u.ticker);
      const event = due.get(key);
      if (event) { event.contracts++; continue; }
      due.set(key, {ticker: u.ticker, kind: u.kind, strikeCents: u.strikeCents, expiration: u.expiration, id: randomUUID(), contracts: 1,
        type: u.kind === 'PUT' && close < u.strikeCents ? 'ASSIGN' : u.kind === 'CALL' && close > u.strikeCents ? 'CALLED' : 'EXPIRE',
        priceCents: 0, feeCents: 0, rollOf: null, evidence: {close: close / 100, date: last, provider: 'official close'}, at: new Date(closeOf(last))});
    }
    const settlements: NewEvent[] = [...due].map(([key, e]) => ({...e, key: 'settle:' + key, requestHash: hash(key)}));
    for (const s of start.strategies) {
      const over = s.legs.map(l => lastSession(l.expiration)).filter(end => end <= day).sort();
      if (!over.length) continue;
      const close = closeCents(prices, s.ticker, over[0]);
      if (close === null) return noPrice(s.ticker);
      const {type, legs, netCents} = settleStrategy(s, close, expiration => lastSession(expiration) === over[0]);
      settlements.push(strategySettlement(s, type, legs, netCents, closeOf(over[0]), {date: over[0], close: close / 100, reason: 'expiration', quoteSource: 'official close'}));
    }
    events.push(...settlements);

    const state = past(), {cash, lots, units, strategies, cycles} = state, quotes = newestQuotes(state, botQuotes, until);
    marks = {};
    let nav = cash;
    for (const lot of lots) {
      const close = closeCents(prices, lot.ticker, day);
      if (close === null) return noPrice(lot.ticker);
      marks[lot.ticker] = close;
      nav += close * 100;
    }
    for (const u of units) {
      const close = closeCents(prices, u.ticker, day), key = contractKey(u);
      if (close === null) return noPrice(u.ticker);
      marks[u.ticker] = close;
      // shortcut: the volatility never moves after the fill, store a daily reading if marks drift.
      marks[key] ??= optionMark(u, close, until, quotes.get(key));
      nav -= marks[key] * 100;
    }
    for (const s of strategies) {
      const close = closeCents(prices, s.ticker, day);
      if (close === null) return noPrice(s.ticker);
      marks[s.ticker] = close;
      nav += strategyValue(s, leg => {
        const key = contractKey({ticker: s.ticker, ...leg});
        return marks[key] ??= optionMark({...leg, priceCents: leg.entryPriceCents}, close, until, quotes.get(key));
      });
    }
    if (actions.length || settlements.length) await appendEvents(c, account, userId, [...actions, ...settlements]);
    settled += settlements.length;
    // A dividend is part of the value and never a flow, so it counts as return.
    await c.query(`INSERT INTO public.ul_daily_nav(account_id,user_id,nav_date,nav_cents,estimated,marks_jsonb) VALUES($1,$2,$3,$4,$5,$6)`,
      [account.id, userId, day, Math.round(nav), units.length > 0 || strategies.length > 0, JSON.stringify(marks)]);
    navRows++;
    const closed = aggregateCycles(cycles).filter(k => k.status === 'closed')
      .map(k => ({cycle_id: k.id, pnl_cents: Math.round(k.pnl! * 100), win: k.win}));
    if (closed.length) await c.query(`INSERT INTO public.ul_closed_cycles(cycle_id,account_id,user_id,closed_on,pnl_cents,win)
      SELECT cycle_id,$1,$2,$3,pnl_cents,win FROM jsonb_to_recordset($4) AS k(cycle_id uuid, pnl_cents bigint, win boolean)
      ON CONFLICT ${recordable ? `(cycle_id) DO UPDATE SET pnl_cents=excluded.pnl_cents, win=excluded.win
      WHERE ul_closed_cycles.pnl_cents<>excluded.pnl_cents` : 'DO NOTHING'}`, [account.id, userId, day, JSON.stringify(closed)]);
    if (bot) await saveBotStatus(c, account, userId, events, botQuotes, new Date(until), null);
  }
  return pause(null);
}

/** Brings one bot's account up to the last finished session. With `complete` false it lacks a price, and nothing may trade on it. */
export async function settleBot(userId: string, {now = Date.now, closes = yahooCloses()}: {now?: () => number; closes?: CloseSource} = {}) {
  const {date: session} = finishedSession(now()), today = marketDate(now()), done = {navRows: 0, settled: 0, complete: true, waiting: null as string | null};
  const need = await asUser(userId, async c => {
    await requireBot(c, userId);
    const {rows: [account]} = await c.query(`SELECT a.id, EXISTS (SELECT 1 FROM public.ul_daily_nav n WHERE n.account_id=a.id AND n.nav_date>=$2) AS valued
      FROM public.ul_accounts a WHERE a.user_id=$1 AND a.mode='paper'`, [userId, session]);
    return account && !account.valued ? neededCloses(c, account.id, session) : null;
  });
  if (!need) return done;
  const prices: Prices = new Map();
  for (const [ticker, day] of need) prices.set(ticker, await closes(ticker, day, today).catch(() => null));
  return asUser(userId, c => bringForward(c, userId, prices, session, true, true));
}

async function publish(session: string, close: number) {
  const {rows} = await appPool().query('SELECT account_id, enrolled_at, valued, days, cycles FROM auth_api.ul_job_members($1,$2,$3)', ['paper', session, new Date(close)]);
  if (!rows.some(r => r.valued)) return 0;
  let published = 0;
  const aWeekAgo = back(session, 5);
  for (const window of windows) {
    const measure = (r: typeof rows[number], day: string) => ({id: r.account_id as string, enrolledAt: r.enrolled_at.toISOString() as string,
      ...windowMetrics(r.days, r.cycles, window, day, r.enrolled_at.getTime())});
    const cohort = rows.filter(r => r.valued).map(r => measure(r, session)).filter(eligible);
    // Members who only lack this session's prices must not empty the board: the last run stays up. After a week they no longer hold it back.
    const waiting = rows.filter(r => !r.valued && r.days.at(-1)?.date >= aWeekAgo && eligible(measure(r, r.days.at(-1).date)));
    if (cohort.length < MIN_PUBLIC_COHORT && cohort.length + waiting.length >= MIN_PUBLIC_COHORT) continue;
    const results = scoreCohort(cohort, window).map(({id, rank, score, twr, maxDrawdown, wins, closed}) => ({id, rank, score, twr, maxDrawdown, wins, closed}));
    const {rows: [{done}]} = await jobPool().query('SELECT auth_api.ul_publish_run($1,$2,$3,$4) AS done', ['paper', window, session, JSON.stringify(results)]);
    if (done) published++;
  }
  return published;
}

/**
 * Settles, values and publishes the last finished session. Safe to run at any time and in parallel: each account is one transaction
 * under its row lock, and every row it writes has a unique key. The lease only saves duplicate work. It is a row, not an advisory
 * lock, because a pooled Neon connection may change servers between statements, which would leak or drop a session-level lock.
 * `requests` is what the price feed answers in a minute. An account that no longer fits is postponed and the next run starts with it; one
 * that could never fit gets what the others leave. Returns counts only: the GitHub Actions log is public.
 */
export async function runUserLeaderboard({now = Date.now, closes = yahooCloses(), budgetMs = 60_000, requests = 120}:
    {now?: () => number; closes?: CloseSource; budgetMs?: number; requests?: number} = {}) {
  const total = {status: 'ok' as 'ok' | 'partial' | 'busy' | 'unavailable', accounts: 0, navRows: 0, settled: 0, skipped: 0, postponed: 0, published: 0};
  const stopAt = performance.now() + budgetMs, late = () => performance.now() >= stopAt;
  const {date: session, close} = finishedSession(now()), today = marketDate(now()), lease = randomUUID();
  try {
    // Read before the lease is taken, so a failure here leaves nothing held.
    const {rows: [{ready}]} = await appPool().query(`SELECT ${RULES_READY} AS ready`);
    const {rows: [claim]} = await appPool().query(`INSERT INTO public.ul_job_checkpoints AS j(session_date,lease,lease_until)
      VALUES($1,$2,now()+$3*interval '1 millisecond') ON CONFLICT (session_date) DO UPDATE SET lease=excluded.lease, lease_until=excluded.lease_until
      WHERE j.lease_until<=now() RETURNING after_account`, [session, lease, budgetMs + 60_000]);
    if (!claim) return {...total, status: 'busy' as const};
    let resume: {after: string | null} | undefined;
    try {
      type Turn = {account: string; user: string; before: string | null; need: Map<string, string>};
      const prices: Prices = new Map(), fetchedFrom = new Map<string, string>(), oversize: Turn[] = [];
      let cursor: string | null = claim.after_account, used = 0;
      /** The next run starts with the first account that was put off. Account ids sort the same here and in PostgreSQL. */
      const putOff = ({before}: Turn) => {
        total.status = 'partial';
        if (!resume || before === null || (resume.after !== null && before < resume.after)) resume = {after: before};
      };
      const missing = (turn: Turn) => [...turn.need].filter(([ticker, day]) => !(fetchedFrom.get(ticker)! <= day));
      const read = async (wanted: [string, string][]) => {
        for (let i = 0; i < wanted.length; i += 8) {
          if (late()) return false;
          await Promise.all(wanted.slice(i, i + 8).map(async ([ticker, day]) => {
            fetchedFrom.set(ticker, day);
            prices.set(ticker, await closes(ticker, day, today).catch(() => null));
          }));
        }
        return true;
      };
      const work = async (turn: Turn) => {
        const done = await asUser(turn.user, c => bringForward(c, turn.user, prices, session, ready)).catch(error => {
          // A database fault stops the run. Anything else, a value the tables refuse included (classes 22 and 23), is one broken
          // ledger, which must not hold up the others.
          const {code} = error as {code?: string};
          if (code && !/^2[23]...$/.test(code)) { putOff(turn); throw error; }
          console.error(JSON.stringify({event: 'ranked_account_skipped', accountId: turn.account, code, reason: code ? undefined : (error as Error).message}));
          return {navRows: 0, settled: 0, complete: false};
        });
        total.accounts++;
        total.navRows += done.navRows;
        total.settled += done.settled;
        if (!done.complete) total.skipped++;
      };

      pass: for (;;) {
        const {rows: batch} = await appPool().query('SELECT account_id, user_id FROM auth_api.ul_job_accounts($1,$2,$3,$4,25)',
          ['paper', session, new Date(close), cursor]);
        if (!batch.length) break;
        const turns: Turn[] = [], from = new Map<string, string>(), wanted = new Map<string, string>(), next: Turn[] = [];
        for (const {account_id, user_id} of batch) {
          const need = await asUser(user_id, c => neededCloses(c, account_id, session));
          turns.push({account: account_id, user: user_id, before: cursor, need});
          cursor = account_id;
          for (const [ticker, day] of need) if (!(from.get(ticker)! <= day)) from.set(ticker, day);
        }
        for (const turn of turns) {
          const more = missing(turn).filter(([ticker]) => !wanted.has(ticker));
          if (used + more.length <= requests) {
            for (const [ticker] of more) wanted.set(ticker, from.get(ticker)!);
            used += more.length;
            next.push(turn);
          } else if (turn.need.size > requests) oversize.push(turn);
          else { putOff(turn); total.postponed++; }
        }
        if (next.length && !await read([...wanted])) { putOff(next[0]); break; }
        for (const turn of next) {
          if (late()) { putOff(turn); break pass; }
          await work(turn);
        }
      }
      for (const turn of oversize) {
        const some = missing(turn).slice(0, requests - used);
        used += some.length;
        if (!late() && await read(some)) await work(turn);
        else total.skipped++;
      }
      if (total.status === 'ok') {
        const {rows: [{runs}]} = await appPool().query(
          `SELECT count(DISTINCT period)::int AS runs FROM public.ul_runs WHERE mode='paper' AND session_date=$1 AND status='published'`, [session]);
        // A run that ran out of time recorded values without publishing them. It left its place behind, so this one publishes for both.
        if (ready && (total.navRows || claim.after_account || runs < windows.length)) total.published = await publish(session, close);
      }
    } finally {
      await appPool().query('UPDATE public.ul_job_checkpoints SET lease_until=now(), after_account=$2 WHERE session_date=$3 AND lease=$1',
        [lease, resume?.after ?? null, session]).catch(() => console.warn('Could not release the leaderboard lease; it expires on its own.'));
    }
    return total;
  } catch (error) {
    if (leaderboardMissing(error)) return {...total, status: 'unavailable' as const};
    throw error;
  }
}
