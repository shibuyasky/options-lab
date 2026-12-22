import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {calendarDay, underlyingTicker, uuid, text, ValidationError} from '../security.ts';
import {marketDate, optionDte} from '../market-date.ts';
export async function journal(c: PoolClient, u: {id: string}, method: string, path: string, b: Record<string, unknown>) {
  if (method === 'GET' && path === 'journal/list') {
    return (await c.query(`SELECT id, account_id, note, created_at FROM journal
      WHERE user_id=$1 AND account_id IS NOT NULL ORDER BY created_at DESC LIMIT 100`, [u.id])).rows;
  }
  if (method === 'POST' && path === 'journal/create') {
    const accountId = uuid(b.accountId);
    const {id} = await tradeJournal(c, u.id, method, undefined, {accountId, note: b.note});
    return {id};
  }
  return null;
}

const fields = `id, account_id AS "accountId", ticker, strategy, traded_on::text AS "tradedOn", tags,
  note, source, trade_snapshot AS "trade", advice, created_at AS "createdAt", COALESCE(updated_at, created_at) AS "updatedAt"`;

export function journalEntryRoute(path: string) {
  if (path === 'journal') return {id: undefined, allow: ['GET', 'POST']};
  const match = /^journal\/([a-f0-9-]{36})$/i.exec(path);
  if (match) return {id: match[1], allow: ['GET', 'PATCH', 'DELETE']};
  return null;
}

function readTags(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 12) throw new ValidationError('Enter up to 12 tags.');
  const tags = new Map<string, string>();
  for (const raw of value) {
    const tag = text(raw, 32);
    if (/[\r\n\0]/.test(tag)) throw new ValidationError('Enter each tag on a single line.');
    if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  return [...tags.values()];
}

const entryFields = {
  accountId: {column: 'account_id', parse: (value: unknown) => value === null ? null : uuid(value)},
  ticker: {column: 'ticker', parse: (value: unknown) => value === null ? null : underlyingTicker(value)},
  strategy: {column: 'strategy', parse: (value: unknown) => value === null ? null : text(value, 80)},
  tradedOn: {column: 'traded_on', parse: (value: unknown) => value === null ? null : calendarDay(value, 'trade date')},
  tags: {column: 'tags', parse: readTags},
  // An empty note is allowed on edits so auto-tracked trades can be cleared; manual rows stay non-empty in the database.
  note: {column: 'note', parse: (value: unknown) => {
    if (typeof value !== 'string' || value.length > 4000 || value.includes('\0')) throw new ValidationError('Invalid text');
    return value.trim();
  }},
};

const sourceFilters = {all: '', auto: ` AND source <> 'manual'`, manual: ` AND source = 'manual'`};
// Realized P&L in cents, as the workspace reads it: the first `options-lab:pnl:v1:<cents>` tag, else an auto-tracked fill's
// realizedPnl rounded like JavaScript's Math.round(x * 100). Kept numeric so no stored value can overflow the sum.
const realizedCents = `COALESCE(
  (SELECT substring(tag FROM '^options-lab:pnl:v1:(-?[0-9]{1,12})$')::numeric FROM unnest(tags) WITH ORDINALITY AS t(tag, n)
    WHERE tag ~ '^options-lab:pnl:v1:-?[0-9]{1,12}$' ORDER BY n LIMIT 1),
  CASE WHEN jsonb_typeof(trade_snapshot->'realizedPnl') = 'number'
    THEN floor((trade_snapshot->>'realizedPnl')::float8 * 100 + 0.5)::numeric END)`;

// Sort modes. Each orders by its key, then created_at, then id ASC, so every row has one fixed position.
type SortKey = {expr: string; type: 'date' | 'numeric' | 'text'; desc: boolean; nullsLast: boolean};
const tradeDate = `COALESCE(traded_on, (created_at AT TIME ZONE 'America/New_York')::date)`;
const key = (expr: string, type: SortKey['type'], desc: boolean, nullsLast = false): SortKey => ({expr, type, desc, nullsLast});
const journalSorts: Record<string, [SortKey, boolean]> = {
  date_desc: [key(tradeDate, 'date', true), true],
  date_asc: [key(tradeDate, 'date', false), false],
  pnl_desc: [key(realizedCents, 'numeric', true, true), true],
  pnl_asc: [key(realizedCents, 'numeric', false, true), true],
  ticker_asc: [key('UPPER(ticker)', 'text', false, true), true],
  strategy_asc: [key('LOWER(strategy)', 'text', false, true), true],
};
const createdFormat = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const uuidFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const keyFormats = {date: /^\d{4}-\d{2}-\d{2}$/, numeric: /^-?\d{1,400}$/, text: /^[^\0]{0,4000}$/};
// A well-formed but impossible date (month 13, Feb 30) is a bad request, not a database error.
const realDate = (value: string) => {
  const at = new Date(value.length === 10 ? value + 'T00:00:00Z' : value);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, value.length === 10 ? 10 : 23) === value.slice(0, value.length === 10 ? 10 : 23);
};

/** Cursor = base64url JSON {s: sort, k: [sort key as text or null, created_at (UTC, µs), id]} of the last row sent. */
function readCursor(cursor: unknown, sort: string, type: SortKey['type'], nullable: boolean) {
  const bad = () => new ValidationError('Reload the journal and try again.');
  if (typeof cursor !== 'string' || cursor.length > 6000 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw bad();
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { throw bad(); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw bad();
  const {s, k, ...extra} = parsed as {s?: unknown; k?: unknown};
  if (Object.keys(extra).length || s !== sort || !Array.isArray(k) || k.length !== 3) throw bad();
  const [value, created, id] = k as unknown[];
  if (value === null ? !nullable : typeof value !== 'string' || !keyFormats[type].test(value) || (type === 'date' && !realDate(value))) throw bad();
  if (typeof created !== 'string' || !createdFormat.test(created) || !realDate(created)) throw bad();
  if (typeof id !== 'string' || !uuidFormat.test(id)) throw bad();
  return [value as string | null, created, id] as const;
}

/** Rows strictly after the cursor in ORDER BY order (key, created_at, id ASC), NULLS LAST included. */
function afterCursor(keys: {expr: string; type: string; desc: boolean; nullsLast: boolean}[], values: readonly (string | null)[],
  param: (value: string) => string) {
  const branches: string[] = [], equal: string[] = [];
  keys.forEach(({expr, type, desc, nullsLast}, i) => {
    const value = values[i];
    if (value !== null) {
      const at = param(value) + '::' + type;
      branches.push([...equal, `(${expr} ${desc ? '<' : '>'} ${at}${nullsLast ? ` OR ${expr} IS NULL` : ''})`].join(' AND '));
      equal.push(`${expr} = ${at}`);
    } else equal.push(`${expr} IS NULL`); // Nothing sorts after NULL within this key (NULLS LAST).
  });
  return '(' + branches.map(branch => '(' + branch + ')').join(' OR ') + ')';
}

/** One page of the journal plus summary metrics over every row the tenant owns, whatever the page or filter. */
async function journalPage(c: PoolClient, userId: string, query: Record<string, unknown>) {
  const {limit = '50', source = 'all', sort = 'date_desc', cursor, ...unknown} = query;
  if (Object.keys(unknown).length) throw new ValidationError('Use only limit, cursor, source and sort.');
  if (typeof limit !== 'string' || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 100) throw new ValidationError('Enter a limit from 1 to 100.');
  if (typeof source !== 'string' || !Object.hasOwn(sourceFilters, source)) throw new ValidationError('Filter by all, auto or manual.');
  if (typeof sort !== 'string' || !Object.hasOwn(journalSorts, sort)) throw new ValidationError('Choose a valid sort.');
  const [sortKey, createdDesc] = journalSorts[sort];
  const keys = [{...sortKey, expr: '(' + sortKey.expr + ')'}, {expr: 'created_at', type: 'timestamptz', desc: createdDesc, nullsLast: false},
    {expr: 'id', type: 'uuid', desc: false, nullsLast: false}];
  const after = cursor === undefined ? null : readCursor(cursor, sort, sortKey.type, sortKey.nullsLast);
  const size = Number(limit);
  const values: unknown[] = [userId, size + 1];
  const where = after ? ' AND ' + afterCursor(keys, after, value => '$' + values.push(value)) : '';
  const {rows} = await c.query(`SELECT ${fields}, ${keys[0].expr}::text AS "sortKey",
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt"
    FROM journal WHERE user_id=$1${sourceFilters[source as keyof typeof sourceFilters]}${where}
    ORDER BY ${keys.map(({expr, desc, nullsLast}) => `${expr} ${desc ? 'DESC' : 'ASC'}${nullsLast ? ' NULLS LAST' : ''}`).join(', ')}
    LIMIT $2`, values);
  const hasMore = rows.length > size;
  const entries = rows.slice(0, size);
  const last = entries[size - 1];
  const nextCursor = hasMore ? Buffer.from(JSON.stringify({s: sort, k: [last.sortKey ?? null, last.cursorAt, last.id]})).toString('base64url') : null;
  for (const entry of entries) { delete entry.cursorAt; delete entry.sortKey; }
  // Load more never reads the summary, so only the first page pays for the full-history aggregate.
  if (after) return {entries, hasMore, nextCursor};
  const {rows: [totals]} = await c.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE source <> 'manual')::int AS auto, count(*) FILTER (WHERE source = 'manual')::int AS manual,
      count(pnl)::int AS closed, count(*) FILTER (WHERE pnl > 0)::int AS wins, COALESCE(sum(pnl), 0)::text AS "netCents"
    FROM (SELECT source, ${realizedCents} AS pnl FROM journal WHERE user_id=$1) mine`, [userId]);
  return {entries, hasMore, nextCursor, summary: {...totals, netCents: Number(totals.netCents)}};
}

export async function tradeJournal(c: PoolClient, userId: string, method: string, id: string | undefined,
  body: Record<string, unknown>) {
  if (id !== undefined) uuid(id);
  if (method === 'GET') {
    if (id) return (await c.query(`SELECT ${fields} FROM journal WHERE user_id=$1 AND id=$2`, [userId, id])).rows[0] ?? null;
    return journalPage(c, userId, body);
  }
  if (method === 'DELETE') {
    const {rows: [entry]} = await c.query('DELETE FROM journal WHERE user_id=$1 AND id=$2 RETURNING id', [userId, id]);
    if (!entry) return null;
    await audit(c, userId, 'journal_deleted', {id: entry.id});
    return entry;
  }

  const changes = Object.entries(entryFields)
    .filter(([key]) => Object.hasOwn(body, key))
    .map(([key, field]) => ({column: field.column, value: field.parse(body[key])}));
  if (!changes.length || changes.length !== Object.keys(body).length) throw new ValidationError('Provide valid journal fields.');

  const values = changes.map(change => change.value);
  if (method === 'POST') {
    if (typeof body.note !== 'string' || !body.note.trim()) throw new ValidationError('Enter a trade note.');
    const columns = changes.map(change => change.column);
    const parameters = changes.map((_, index) => `$${index + 2}`);
    const {rows: [entry]} = await c.query(`INSERT INTO journal (user_id, ${columns.join(', ')})
      VALUES ($1, ${parameters.join(', ')}) RETURNING ${fields}`, [userId, ...values]);
    await audit(c, userId, 'journal_created', {id: entry.id});
    return entry;
  }

  const blankNote = changes.some(change => change.column === 'note' && !change.value);
  const structural = changes.some(change => change.column !== 'note');
  if (blankNote || structural) {
    const {rows: [row]} = await c.query('SELECT source FROM journal WHERE user_id=$1 AND id=$2', [userId, id]);
    if (!row) return null;
    const auto = row.source && row.source !== 'manual';
    if (auto && structural) throw new ValidationError('Only your note can be edited on an auto-tracked trade.');
    if (!auto && blankNote) throw new ValidationError('Enter a trade note.');
  }
  const assignments = changes.map((change, index) => `${change.column}=$${index + 3}`);
  const {rows: [entry]} = await c.query(`UPDATE journal SET ${assignments.join(', ')}, updated_at=statement_timestamp()
    WHERE user_id=$1 AND id=$2 RETURNING ${fields}`, [userId, id, ...values]);
  if (!entry) return null;
  await audit(c, userId, 'journal_updated', {id: entry.id});
  return entry;
}

// ---- Auto-tracked trades: a snapshot of the trade plus deterministic Options Lab advice. ----

export interface TradeSnapshot {
  ticker: string; strategy: string; side: 'PUT' | 'CALL' | 'SHARES'; action: string; strike: number | null; expiration: string | null;
  contracts: number | null; shares?: number | null; price: number | null; credit: number | null; delta: number | null; monthlyYieldPct: number | null;
  realizedPnl: number | null; quoteAt: string | null; currency: string;
}
export interface Advice {
  verdict: string; tone: 'good' | 'warn' | 'bad' | 'info'; takeaways: string[]; warnings: string[]; nextStep: string;
}
export interface AutoJournalEntry {
  source: 'proposal' | 'broker'; sourceRef: string; tradedOn: string; trade: TradeSnapshot; advice: Advice;
}

// Adopted Wheel gate (03-Wheel-Invariants): |Δ| ≤ 0.30, IV Rank 30–70, 1–45 DTE. Yield is reported, never a target.
const WHEEL = {maxDelta: 0.30, maxDte: 45, rollDte: 21} as const;
const WHEEL_RULES = '|Δ| ≤ 0.30, IV Rank 30–70 and 1–45 DTE';
const cents = (value: number) => Math.round(value * 100) / 100;
const usd = (value: number) => '$' + cents(value).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const strategyName = (side: 'PUT' | 'CALL') => side === 'PUT' ? 'Cash-secured put' : 'Covered call';

/** 30-day yield on the strike. Under one day to expiration it is not scaled (0-DTE is never annualized). */
export function monthlyYield(price: number, strike: number, dte: number) {
  if (!(price > 0) || !(strike > 0) || !Number.isFinite(dte) || dte < 1) return null;
  return cents(price / strike * 100 * 30 / dte);
}

interface ProposalForJournal {
  id: string;
  ticket: {ticker: string; strategy: 'covered-call' | 'cash-secured-put'; expiration: string; strike: number; contracts: number;
    limitPrice: number; quoteAt?: string | null};
  risk_checks: {checks: {code: string; status: string; message: string}[]};
}

export function proposalJournalEntry(proposal: ProposalForJournal, now: number): AutoJournalEntry {
  const {ticket} = proposal;
  const side = ticket.strategy === 'cash-secured-put' ? 'PUT' : 'CALL';
  const dte = optionDte(ticket.expiration, now);
  const yieldPct = monthlyYield(ticket.limitPrice, ticket.strike, dte);
  const credit = cents(ticket.limitPrice * 100 * ticket.contracts);
  const warnings = proposal.risk_checks.checks.filter(check => check.status !== 'pass').map(check => check.message);
  const inWindow = dte >= 1 && dte <= WHEEL.maxDte;
  const takeaways = [
    yieldPct === null ? 'Under one day to expiration: the 30-day yield is not scaled up.' :
      `${yieldPct.toFixed(2)}% per 30 days on the strike.`,
    inWindow ? `${Math.floor(dte)} days to expiration, inside the 1–45 day window.` : 'Expiration is outside the 1–45 day Wheel window.',
    'Delta and IV Rank were not recorded on the ticket, so the |Δ| ≤ 0.30 and IV Rank 30–70 rules could not be checked here.',
  ];
  const buyBack = usd(ticket.limitPrice / 2);
  const nextStep = side === 'PUT'
    ? `Take profit near 50% of the credit (buy back around ${buyBack}), or roll out at ${WHEEL.rollDte} DTE. If assigned, sell a covered call at or above ${usd(ticket.strike - ticket.limitPrice)}.`
    : `Take profit near 50% of the credit (buy back around ${buyBack}). If the stock nears ${usd(ticket.strike)}, roll up and out for a net credit; if called away, the shares sell at ${usd(ticket.strike)}.`;
  const verdict = warnings.length ? `Paper trade submitted with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` :
    inWindow ? 'Inside the DTE window (delta and IV Rank not checked)' : 'Paper trade is outside the Wheel DTE window';
  return {
    source: 'proposal', sourceRef: 'proposal:' + proposal.id, tradedOn: marketDate(now),
    trade: {ticker: ticket.ticker, strategy: strategyName(side), side, action: 'Sold to open (paper)', strike: ticket.strike,
      expiration: ticket.expiration, contracts: ticket.contracts, price: ticket.limitPrice, credit, delta: null,
      monthlyYieldPct: yieldPct, realizedPnl: null, quoteAt: ticket.quoteAt ?? null, currency: 'USD'},
    advice: {verdict, tone: warnings.length || !inWindow ? 'warn' : 'info', takeaways, warnings, nextStep},
  };
}

export interface BrokerJournalEvent {
  id: string; ticker: string; currency: string; date: string; action: string;
  contract: {kind: 'PUT' | 'CALL'; strike: number; expiration: string; multiplier: number}; contracts: number; netPremium: number; voided?: boolean;
}
export interface BrokerJournalCycle {
  netPremium: number; adjustedCostBasis: number | null;
  remainingContracts?: number; shares?: number; status?: string; entryCredit?: number;
}
/** Short-option lifecycle fills that get a journal row. Long options and share trades are not Wheel decisions. */
export const JOURNALED_ACTIONS = new Set(['open', 'close', 'expire', 'assign']);

/** `cycle` is the Wheel cycle as it stood right after this fill; `tradedOn` is the fill's New York trade date. */
export function brokerJournalEntry(accountId: string, event: BrokerJournalEvent, cycle: BrokerJournalCycle | null,
  tradedOn: string, realizedPnl: number | null = null): AutoJournalEntry | null {
  if (!JOURNALED_ACTIONS.has(event.action)) return null;
  const side = event.contract.kind;
  const {strike, expiration, multiplier} = event.contract;
  const shares = event.contracts * multiplier;
  const price = event.action === 'open' || event.action === 'close' ? cents(Math.abs(event.netPremium) / shares) : null;
  const basis = cycle?.adjustedCostBasis ?? null;
  const label = {open: 'Sold to open', close: 'Bought to close', expire: 'Expired', assign: side === 'PUT' ? 'Assigned' : 'Called away'}[
    event.action as 'open' | 'close' | 'expire' | 'assign'];
  const remaining = cycle?.remainingContracts ?? 0;
  const held = cycle?.shares ?? 0;
  const active = ['call_open', 'shares_held', 'put_open'].includes(cycle?.status ?? '');
  const outstanding = remaining ? [`${remaining} contract${remaining === 1 ? ' remains' : 's remain'} open.`] : [];
  const allocated = cycle?.entryCredit ? [`Entry credit for these contracts: ${usd(cycle.entryCredit)}.`] : [];
  let advice: Advice;
  if (event.voided) {
    advice = {verdict: 'Broker voided this fill', tone: 'info', warnings: [], takeaways: [],
      nextStep: 'This fill is excluded from Wheel totals.'};
  } else if (!cycle && event.action !== 'open') {
    advice = {verdict: 'Unmatched broker event', tone: 'info', warnings: [],
      takeaways: [], nextStep: 'Review the broker history for the original opening fill.'};
  } else if (event.action === 'open' && side === 'PUT') {
    advice = {verdict: 'Short put opened', tone: 'info', warnings: [], takeaways: [
      `Collected ${usd(event.netPremium)} for ${event.contracts} contract${event.contracts === 1 ? '' : 's'}.`,
      `Break-even ${usd(strike - (price ?? 0))}; assignment would buy ${shares} shares at ${usd(strike)}.`],
      nextStep: `Take profit near 50% of the credit, or roll out at ${WHEEL.rollDte} DTE if the put is tested.`};
  } else if (event.action === 'open') {
    const protects = basis === null ? null : strike >= basis;
    advice = {verdict: protects === false ? 'Covered call below your cost basis' : 'Covered call opened',
      tone: protects === false ? 'warn' : protects ? 'good' : 'info',
      warnings: protects === false ? [`Strike ${usd(strike)} is below your adjusted basis ${usd(basis!)}: assignment would lock in a loss.`] : [],
      takeaways: [`Collected ${usd(event.netPremium)} for ${event.contracts} contract${event.contracts === 1 ? '' : 's'}.`,
        protects ? `Strike ${usd(strike)} is at or above your adjusted basis ${usd(basis!)}, so assignment locks in a gain.` :
          'Adjusted cost basis was not available for this cycle.'],
      nextStep: 'Take profit near 50% of the credit; if the stock runs toward the strike, roll up and out for a net credit.'};
  } else if (event.action === 'close') {
    advice = {verdict: remaining ? 'Partially closed' : 'Position closed', tone: 'info', warnings: [], takeaways: [
      `Bought back for ${usd(Math.abs(event.netPremium))}.`, ...allocated,
      ...outstanding,
      ...(cycle ? [`Cycle net premium so far: ${usd(cycle.netPremium)}.`] : [])],
      nextStep: active ? 'Review the remaining Wheel exposure.' : `Re-enter only on a setup that fits ${WHEEL_RULES}.`};
  } else if (event.action === 'expire') {
    advice = {verdict: 'Expired worthless: full credit kept', tone: 'good', warnings: [], takeaways: [
      `${event.contracts} ${side.toLowerCase()} contract${event.contracts === 1 ? '' : 's'} at ${usd(strike)} expired.`, ...allocated, ...outstanding],
      nextStep: remaining ? 'Review the remaining contracts.' : side === 'PUT' ? 'Sell the next put to keep the Wheel turning.' :
        basis === null ? 'You still hold the shares; sell the next call at or above your adjusted basis.' :
          `You still hold the shares; sell the next call at or above ${usd(basis)}.`};
  } else if (side === 'PUT') {
    advice = {verdict: remaining ? 'Partially assigned: now holding shares' : 'Assigned: now holding shares',
      tone: 'info', warnings: [], takeaways: [
      `Bought ${shares} shares at ${usd(strike)}.`, ...allocated, ...outstanding,
      ...(basis === null ? [] : [`Adjusted cost basis after premiums: ${usd(basis)}.`])],
      nextStep: remaining ? 'Review remaining put collateral and assigned shares.' :
        basis === null ? 'Sell a covered call at or above your adjusted basis.' : `Sell a covered call at or above ${usd(basis)}.`};
  } else {
    advice = {verdict: active ? 'Called away: cycle still open' : 'Called away: cycle complete', tone: active ? 'info' : 'good',
      warnings: [], takeaways: [`Sold ${shares} shares at ${usd(strike)}.`, ...allocated, ...outstanding,
        ...(active ? [`${held} shares remain in this cycle.`] : []),
        ...(cycle ? [`Cycle net premium: ${usd(cycle.netPremium)}.`] : [])],
      nextStep: active ? 'Review remaining shares and open contracts.' : 'Restart the Wheel with a cash-secured put when a setup fits.'};
  }
  return {
    source: 'broker', sourceRef: `broker:${accountId}:${event.id}`, tradedOn,
    trade: {ticker: event.ticker, strategy: strategyName(side), side, action: event.voided ? 'Voided' : label, strike, expiration,
      contracts: event.voided ? null : event.contracts, price: event.voided ? null : price, credit: !event.voided && event.action === 'open' ? cents(event.netPremium) : null, delta: null,
      monthlyYieldPct: null, realizedPnl: realizedPnl === null ? null : cents(realizedPnl), quoteAt: null, currency: event.currency},
    advice,
  };
}

export interface ShareJournalEvent {
  id: string; ticker: string; currency: string; date: string; action: 'share_buy' | 'share_sell'; shares: number; price: number | null; amount: number | null;
  /** Share backfill version this fill was stored under (see SHARE_BACKFILL in wheelLedger.ts). */
  backfill?: number; voided?: boolean;
}
const shareWord = (n: number) => n === 1 ? 'share' : 'shares';

/** A share fill (e.g. BUY 300 GEMI). Shares are journaled for the record; they do not change Wheel cycle math. */
export function shareJournalEntry(accountId: string, event: ShareJournalEvent, tradedOn: string): AutoJournalEntry {
  if (event.voided) return {
    source: 'broker', sourceRef: `broker:${accountId}:${event.id}`, tradedOn,
    trade: {ticker: event.ticker, strategy: 'Shares', side: 'SHARES', action: 'Voided', strike: null,
      expiration: null, contracts: null, shares: null, price: null, credit: null, delta: null,
      monthlyYieldPct: null, realizedPnl: null, quoteAt: null, currency: event.currency},
    advice: {verdict: 'Broker voided this fill', tone: 'info', warnings: [], takeaways: [],
      nextStep: 'Review the corrected broker history.'},
  };
  const bought = event.action === 'share_buy';
  const total = event.price !== null ? cents(event.price * event.shares) : event.amount !== null ? cents(Math.abs(event.amount)) : null;
  return {
    source: 'broker', sourceRef: `broker:${accountId}:${event.id}`, tradedOn,
    trade: {ticker: event.ticker, strategy: 'Shares', side: 'SHARES', action: bought ? 'Bought shares' : 'Sold shares', strike: null,
      expiration: null, contracts: null, shares: event.shares, price: event.price, credit: null, delta: null, monthlyYieldPct: null,
      realizedPnl: null, quoteAt: null, currency: event.currency},
    advice: bought
      ? {verdict: `Bought ${event.shares} ${event.ticker} ${shareWord(event.shares)}`, tone: 'info', warnings: [], takeaways: [
          (event.price !== null ? `${event.shares} ${shareWord(event.shares)} at ${usd(event.price)}` : `${event.shares} ${shareWord(event.shares)}`) +
            (total !== null ? `, ${usd(total)} total.` : '.')],
        nextStep: event.shares >= 100
          ? `${Math.floor(event.shares / 100)} covered call${event.shares >= 200 ? 's are' : ' is'} possible: sell at or above your cost basis on a setup that fits ${WHEEL_RULES}.`
          : 'Under 100 shares: no covered call is possible on this lot yet.'}
      : {verdict: `Sold ${event.shares} ${event.ticker} ${shareWord(event.shares)}`, tone: 'info', warnings: [], takeaways: [
          (event.price !== null ? `${event.shares} ${shareWord(event.shares)} at ${usd(event.price)}` : `${event.shares} ${shareWord(event.shares)}`) +
            (total !== null ? `, ${usd(total)} total.` : '.')],
        nextStep: 'Check that any covered calls on this ticker are still covered.'},
  };
}

/** A stored broker_portfolios position (normalizePosition). Stored JSON, so every field is checked before use. */
export interface SyncedPosition {
  kind?: unknown; ticker?: unknown; quantity?: unknown; strike?: unknown; expiration?: unknown; putCall?: unknown; currency?: unknown;
}
const positionKey = (p: SyncedPosition) => p.kind === 'option'
  ? ['option', p.ticker, p.putCall, Number(p.strike), p.expiration].join(':') : 'shares:' + p.ticker;
/** Same-day evidence from two holdings snapshots. Provisional rows use this prefix and give way to the official fill. */
export const provisionalRef = (accountId: string, ticker: string, tradedOn: string) => `position:${accountId}:${ticker}:${tradedOn}`;

/**
 * Holdings changes between the previous and the new synced snapshot of one account, as provisional journal rows.
 * SnapTrade transaction history lags about a day, so these show today's trades now; the official fill replaces them.
 */
export function positionChangeEntries(accountId: string, before: readonly SyncedPosition[], after: readonly SyncedPosition[],
  tradedOn: string): AutoJournalEntry[] {
  const quantities = (list: readonly SyncedPosition[]) => {
    const map = new Map<string, {position: SyncedPosition; quantity: number}>();
    for (const position of list) {
      const quantity = Number(position.quantity);
      if (typeof position.ticker !== 'string' || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(position.ticker) || !Number.isFinite(quantity)) continue;
      if (position.kind === 'option' ? !(position.putCall === 'PUT' || position.putCall === 'CALL') : !['stock', 'etf', 'adr', 'cef', 'equity'].includes(String(position.kind))) continue;
      const key = positionKey(position);
      map.set(key, {position, quantity: (map.get(key)?.quantity ?? 0) + quantity});
    }
    return map;
  };
  const old = quantities(before), now = quantities(after);
  const changes = new Map<string, {ticker: string; lines: string[]; position: SyncedPosition; delta: number}>();
  for (const key of new Set([...old.keys(), ...now.keys()])) {
    const position = (now.get(key) ?? old.get(key))!.position;
    const delta = (now.get(key)?.quantity ?? 0) - (old.get(key)?.quantity ?? 0);
    if (!delta || !Number.isFinite(delta)) continue;
    const size = Math.abs(delta);
    const line = position.kind === 'option'
      ? `${delta < 0 ? 'Sold' : 'Bought'} ${size} ${String(position.putCall).toLowerCase()}${size === 1 ? '' : 's'} ${usd(Number(position.strike))} exp ${position.expiration}`
      : `${delta > 0 ? 'Bought' : 'Sold'} ${size} ${shareWord(size)}`;
    const ticker = position.ticker as string;
    const change = changes.get(ticker) ?? {ticker, lines: [], position, delta};
    change.lines.push(line);
    changes.set(ticker, change);
  }
  return [...changes.values()].map(({ticker, lines, position, delta}) => {
    const shares = position.kind !== 'option' && lines.length === 1;
    return {
      source: 'broker', sourceRef: provisionalRef(accountId, ticker, tradedOn), tradedOn,
      trade: {ticker, strategy: shares ? 'Shares' : 'Holdings change', side: shares ? 'SHARES' : position.kind === 'option' ? position.putCall as 'PUT' | 'CALL' : 'SHARES',
        action: lines.join(' · ') + ' (synced holdings)', strike: null, expiration: null, contracts: null,
        shares: shares ? Math.abs(delta) : null, price: null, credit: null, delta: null, monthlyYieldPct: null, realizedPnl: null,
        quoteAt: null, currency: typeof position.currency === 'string' ? position.currency : 'USD'},
      advice: {verdict: 'Holdings changed since the last sync', tone: 'info', warnings: [],
        takeaways: ['Seen in your synced holdings. Broker transaction history updates next day; this entry is then replaced by the exact fill.'],
        nextStep: 'Add your thesis now; your note carries over to the official fill.'},
    };
  });
}

/**
 * The official fill has arrived: drop the provisional holdings rows for that ticker and day, keeping any note the user wrote.
 * Returns the note to carry over (empty when none).
 */
export async function settleProvisional(c: PoolClient, userId: string, accountId: string, ticker: string, tradedOn: string) {
  const {rows} = await c.query<{note: string}>('DELETE FROM journal WHERE user_id=$1 AND source_ref=$2 RETURNING note',
    [userId, provisionalRef(accountId, ticker, tradedOn)]);
  return rows.map(row => row.note).filter(Boolean).join('\n');
}

/** Insert or refresh an auto-tracked row. The user's own note is never written here. */
/** A carried-over note fills only an empty note, so an existing user note is never replaced. */
export async function upsertAutoJournal(c: PoolClient, userId: string, entry: AutoJournalEntry, note = '') {
  await c.query(`INSERT INTO journal (user_id, ticker, strategy, traded_on, note, source, source_ref, trade_snapshot, advice)
    VALUES ($1, $2, $3, $4, $9, $5, $6, $7, $8)
    ON CONFLICT (user_id, source_ref) WHERE source_ref IS NOT NULL
    DO UPDATE SET trade_snapshot=EXCLUDED.trade_snapshot, advice=EXCLUDED.advice,
      ticker=EXCLUDED.ticker, strategy=EXCLUDED.strategy, traded_on=EXCLUDED.traded_on,
      note=CASE WHEN journal.note = '' THEN EXCLUDED.note ELSE journal.note END`,
  [userId, entry.trade.ticker, entry.trade.strategy, entry.tradedOn, entry.source, entry.sourceRef,
    JSON.stringify(entry.trade), JSON.stringify(entry.advice), note]);
}
