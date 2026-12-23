// Ranked Paper: one permanent $100,000 account per user, filled only from the server's own quotes. Nothing is shared with Practice.
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {asUser, leaderboardMissing} from '../db.ts';
import {DAY_MS, marketDate} from '../market-date.ts';
import {hash} from '../security.ts';
import {marketState} from './marketCalendar.ts';
import {marketDataEngine} from './marketDataEngine.ts';
import {AccountError} from './userAuthStore.ts';
import {yahooCloses} from './userLeaderboard.ts';
import type {CloseSource} from './userLeaderboard.ts';
import type {CycleEvent} from './userLeaderboardScoring.ts';

export const STARTING_CENTS = 10_000_000;
const FEE_CENTS = 65, MAX_QUOTE_AGE_MS = 60_000, CLOCK_SKEW_MS = 5_000;
// Every ticker costs the daily job a price request, every order is replayed on each read, and the pricing model drifts with time.
const MAX_TICKERS = 20, MAX_DAILY_ORDERS = 100, MAX_DAYS_OUT = 60;

type Kind = 'PUT' | 'CALL';
export type RankedOrder = {idempotencyKey: string; action: 'STO' | 'BTC' | 'ROLL'; ticker: string; kind: Kind; strike: number;
  expiration: string; contracts: number; rollTo?: {strike: number; expiration: string}};
type Contract = {ticker: string; kind: Kind; strikeCents: number; expiration: string};
/**
 * DIVIDEND: `contracts` lots of 100 shares each received `priceCents`. SPLIT: every share became `contracts` shares. ADJUST: a special
 * dividend lowered every open strike of the ticker by `priceCents`. All carry their effective date in `evidence.date`, a dividend also its
 * `evidence.cycleId`; their contract fields only describe the holding.
 * A SPLIT or ADJUST with `evidence.settled` closed the whole ticker in cash instead: shares at `priceCents`, each contract at its price there.
 */
export type LedgerEvent = Contract & {id: string; type: Exclude<CycleEvent['type'], 'CASHED'>; contracts: number; priceCents: number; feeCents: number;
  rollOf: string | null; evidence: {iv?: number | null; date?: string; cycleId?: string; settled?: Record<string, number>; [key: string]: unknown}; at: Date};
export type NewEvent = LedgerEvent & {key: string; requestHash: string};
type Chain = Awaited<ReturnType<typeof marketDataEngine.chain>>;
export type ChainSource = (ticker: string, expiration: string) => Promise<Pick<Chain, 'dataSource' | 'spot' | 'provider' | 'calls' | 'puts'>>;

const MAX_SPREAD = .25, spreadOf = (bid: number, ask: number) => (ask - bid) / ((ask + bid) / 2);
const toCents = (dollars: number) => Math.round(dollars * 100);
export const contractKey = (c: Contract) => [c.ticker, c.kind, c.strikeCents, c.expiration].join(' ');
const refuse = (code: string, message: string) => new AccountError(422, code, message);

type Lot = {ticker: string; basisCents: number; cycleId: string; acquiredAt: Date; covered: boolean};
/** The last market quote seen at one of the account's own fills, in dollars. */
export type FillQuote = {mid: number; bid: number; spot: number; at: number};
type Unit = Contract & {openId: string; cycleId: string; priceCents: number; openedAt: Date; lot: Lot | null};

/** The only source of cash, collateral and shares. One unit is one short contract, one lot is 100 shares, both first in, first out. */
export function replay(events: LedgerEvent[], cash = STARTING_CENTS) {
  let units: Unit[] = [], lots: Lot[] = [];
  const closedBy = new Map<string, Unit[]>(), cycles: CycleEvent[] = [], quotes = new Map<string, FillQuote>();
  const openedToday = new Map<string, string>();
  // Listed late, a cash settlement comes before orders and expirations booked on contracts that were already gone. Those have no effect.
  const cashed = new Set<string>();
  // By time, not by number: the job records Friday's settlement, or this morning's split, after orders that came later.
  for (const e of [...events].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    if (e.type === 'DIVIDEND') {
      cash += e.priceCents * e.contracts;
      cycles.push({cycleId: e.evidence.cycleId!, type: e.type, contracts: e.contracts, cash: e.priceCents * e.contracts / 100});
      continue;
    }
    if (e.evidence.settled) {
      const mine = (h: {ticker: string}) => h.ticker === e.ticker, paid = new Map<string, number>();
      const pay = (cycleId: string, cents: number) => paid.set(cycleId, (paid.get(cycleId) ?? 0) + cents);
      for (const l of lots.filter(mine)) pay(l.cycleId, e.priceCents * 100);
      for (const u of units.filter(mine)) {
        const price = e.evidence.settled[contractKey(u)];
        if (price === undefined) throw Error('Ranked ledger has no cash price for a contract it settles');
        pay(u.cycleId, -price * 100);
      }
      lots = lots.filter(l => !mine(l));
      units = units.filter(u => !mine(u));
      cashed.add(e.ticker);
      for (const [cycleId, cents] of paid) {
        cash += cents;
        cycles.push({cycleId, type: 'CASHED', contracts: 0, cash: cents / 100});
      }
      continue;
    }
    if (e.type === 'SPLIT') {
      const n = e.contracts, times = [...Array(n).keys()], mine = (h: {ticker: string}) => h.ticker === e.ticker;
      for (const cycleId of new Set([...units, ...lots].filter(mine).map(h => h.cycleId))) cycles.push({cycleId, type: e.type, contracts: n, cash: 0});
      const parts = new Map(lots.filter(mine).map(l => [l, times.map(() => ({...l, basisCents: l.basisCents / n}))]));
      lots = lots.flatMap(l => parts.get(l) ?? [l]);
      const seen = new Map(quotes); // One strike's new key can be another's old one.
      units = units.flatMap(u => {
        if (!mine(u)) return [u];
        const next = {...u, strikeCents: Math.round(u.strikeCents / n), priceCents: u.priceCents / n}, q = seen.get(contractKey(u));
        if (q) quotes.set(contractKey(next), {...q, mid: q.mid / n, bid: q.bid / n, spot: q.spot / n});
        // A covered lot's first part goes with the contract's first part, and so on.
        return times.map(i => ({...next, lot: u.lot && parts.get(u.lot)![i]}));
      });
      continue;
    }
    if (e.type === 'ADJUST') {
      const seen = new Map(quotes);
      units = units.map(u => {
        if (u.ticker !== e.ticker) return u;
        const next = {...u, strikeCents: u.strikeCents - e.priceCents}, q = seen.get(contractKey(u));
        if (q && q.spot * 100 > e.priceCents) quotes.set(contractKey(next), {...q, spot: q.spot - e.priceCents / 100});
        return next;
      });
      continue;
    }
    const perContract = (e.type === 'STO' ? e.priceCents : e.type === 'BTC' ? -e.priceCents :
      e.type === 'ASSIGN' ? -e.strikeCents : e.type === 'CALLED' ? e.strikeCents : 0) * 100 - e.feeCents / e.contracts;
    const {bid, ask, spot} = e.evidence;
    // A wide quote at a buy-back proves no new price, so the earlier one stays.
    if (typeof bid === 'number' && typeof ask === 'number' && typeof spot === 'number' && spreadOf(bid, ask) <= MAX_SPREAD) quotes.set(contractKey(e), {mid: (bid + ask) / 2, bid, spot, at: e.at.getTime()});
    let touched: Unit[];
    if (e.type === 'STO') {
      // A rolled call keeps the lots its closing leg just released.
      const rolled = e.rollOf ? closedBy.get(e.rollOf) : undefined;
      // One order or ten: puts opened in the same contract on the same market day are one cycle, so splitting an order wins nothing.
      const today = contractKey(e) + ' ' + marketDate(e.at.getTime());
      if (!openedToday.has(today)) openedToday.set(today, rolled?.[0]?.cycleId ?? e.id);
      touched = Array.from({length: e.contracts}).flatMap((_, i) => {
        const lot = e.kind === 'CALL' ? rolled?.[i]?.lot ?? lots.find(l => l.ticker === e.ticker && !l.covered) : null;
        if (lot === undefined) {
          if (!cashed.has(e.ticker)) throw Error('Ranked ledger sold a call without shares');
          return [];
        }
        if (lot) lot.covered = true;
        return [{ticker: e.ticker, kind: e.kind, strikeCents: e.strikeCents, expiration: e.expiration, openId: e.id,
          cycleId: rolled?.[i]?.cycleId ?? lot?.cycleId ?? openedToday.get(today)!, priceCents: e.priceCents, openedAt: e.at, lot}];
      });
      units.push(...touched);
    } else {
      touched = units.filter(u => contractKey(u) === contractKey(e)).slice(0, e.contracts);
      if (touched.length < e.contracts && !cashed.has(e.ticker)) throw Error('Ranked ledger closed more contracts than it holds');
      const closed = new Set(touched);
      units = units.filter(u => !closed.has(u));
      for (const u of touched) if (u.lot) u.lot.covered = false;
      if (e.type === 'CALLED') lots = lots.filter(l => !touched.some(u => u.lot === l));
      if (e.type === 'ASSIGN') lots.push(...touched.map(u => ({ticker: e.ticker, basisCents: e.strikeCents, cycleId: u.cycleId, acquiredAt: e.at, covered: false})));
      closedBy.set(e.id, touched);
    }
    cash += perContract * touched.length;
    for (const cycleId of new Set(touched.map(u => u.cycleId))) {
      const contracts = touched.filter(u => u.cycleId === cycleId).length;
      cycles.push({cycleId, type: e.type, contracts, cash: perContract * contracts / 100});
    }
  }
  const reserved = units.reduce((sum, u) => sum + (u.kind === 'PUT' ? u.strikeCents * 100 : 0), 0);
  return {cash, reserved, units, lots, cycles, quotes};
}

// shortcut: replays the whole history on every read, add a checkpoint once accounts pass a few thousand events.
export async function readEvents(c: PoolClient, accountId: string): Promise<LedgerEvent[]> {
  return (await c.query(`SELECT id, type, ticker, kind, strike_cents AS "strikeCents", expiration::text, contracts, price_cents AS "priceCents",
    fee_cents AS "feeCents", roll_of AS "rollOf", quote_evidence_jsonb AS evidence, at
    FROM public.ul_events WHERE account_id=$1 ORDER BY seq`, [accountId])).rows;
}

/** Takes the account's row lock. Every writer goes through here before it reads events. */
export async function lockAccount(c: PoolClient, userId: string): Promise<{id: string; seq: number; paused: string | null}> {
  // The column comes with migration 018. Read this way it is simply null without it.
  return (await c.query(`SELECT id, event_seq AS seq, to_jsonb(ul_accounts)->>'paused' AS paused FROM public.ul_accounts WHERE user_id=$1 AND mode='paper' FOR UPDATE`, [userId])).rows[0];
}

export async function appendEvents(c: PoolClient, account: {id: string; seq: number}, userId: string,
    events: NewEvent[]) {
  for (const e of events) {
    await c.query(`INSERT INTO public.ul_events(id,account_id,user_id,seq,idempotency_key,request_hash,type,ticker,kind,strike_cents,expiration,
      contracts,price_cents,fee_cents,roll_of,quote_evidence_jsonb,at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [e.id, account.id, userId, ++account.seq, e.key, e.requestHash, e.type, e.ticker, e.kind, e.strikeCents, e.expiration,
        e.contracts, e.priceCents, e.feeCents, e.rollOf, JSON.stringify(e.evidence), e.at]);
  }
  await c.query('UPDATE public.ul_accounts SET event_seq=$2 WHERE id=$1', [account.id, account.seq]);
}

const orderView = (e: LedgerEvent) => ({id: e.id, type: e.type, ticker: e.ticker, kind: e.kind, strike: e.strikeCents / 100,
  expiration: e.expiration, contracts: e.contracts, price: e.priceCents / 100, fee: e.feeCents / 100, at: e.at.toISOString()});

const isAction = (e: LedgerEvent) => e.type === 'DIVIDEND' || e.type === 'SPLIT' || e.type === 'ADJUST';
const newest = (events: LedgerEvent[]) => [...events].reverse().sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 20);

function accountView(events: LedgerEvent[], {date, marks}: LastClose, paused: string | null = null) {
  const {cash, reserved, units, lots} = replay(events);
  const positions = new Map<string, {id: string; ticker: string; kind: Kind; strike: number; expiration: string; contracts: number;
    entryPrice: number; openedAt: string}>();
  for (const u of units) {
    const held = positions.get(u.openId);
    if (held) held.contracts++;
    else positions.set(u.openId, {id: u.openId, ticker: u.ticker, kind: u.kind, strike: u.strikeCents / 100, expiration: u.expiration,
      contracts: 1, entryPrice: Math.round(u.priceCents * 100) / 10_000, openedAt: u.openedAt.toISOString()});
  }
  const shares = [...new Set(lots.map(l => l.ticker))].map(ticker => {
    const held = lots.filter(l => l.ticker === ticker);
    return {ticker, shares: held.length * 100, available: held.filter(l => !l.covered).length * 100,
      costBasis: toCents(held.reduce((sum, l) => sum + l.basisCents, 0) / held.length / 100) / 100};
  });
  // Marks come from the last recorded close. A position opened since then is carried at its entry price.
  const netLiq = cash + lots.reduce((sum, l) => sum + (marks[l.ticker] ?? l.basisCents) * 100, 0) -
    units.reduce((sum, u) => sum + (marks[contractKey(u)] ?? u.priceCents) * 100, 0);
  return {status: 'open' as 'open' | 'not_opened' | 'unavailable', startingCash: STARTING_CENTS / 100, cash: cash / 100, reserved: reserved / 100,
    buyingPower: (cash - reserved) / 100, netLiq: Math.round(netLiq) / 100,
    // Only cash and shares at an official close are exact. Options carry a model value or their entry price.
    paused, netLiqAsOf: date, netLiqEstimated: units.length > 0 || lots.some(l => marks[l.ticker] === undefined), positions: [...positions.values()], shares,
    recent: newest(events.filter(e => !isAction(e))).map(orderView),
    corporateActions: newest(events.filter(isAction)).map(e => ({id: e.id, type: e.type, ticker: e.ticker, date: e.evidence.date!,
      shares: e.type === 'DIVIDEND' ? e.contracts * 100 : null, cash: e.type === 'DIVIDEND' ? e.priceCents * e.contracts / 100 : null,
      ratio: e.type === 'SPLIT' && !e.evidence.settled ? e.contracts : null, strikeCut: e.type === 'ADJUST' && !e.evidence.settled ? e.priceCents / 100 : null,
      settledAt: e.evidence.settled ? e.priceCents / 100 : null}))};
}

/** The last recorded session, null before the first, and its prices in cents by ticker and by contract. */
type LastClose = {date: string | null; marks: Record<string, number>};
export async function lastClose(c: PoolClient, accountId: string): Promise<LastClose> {
  return (await c.query('SELECT nav_date::text AS date, marks_jsonb AS marks FROM public.ul_daily_nav WHERE account_id=$1 ORDER BY nav_date DESC LIMIT 1',
    [accountId])).rows[0] ?? {date: null, marks: {}};
}

export async function rankedAccount(userId: string) {
  const none = accountView([], {date: null, marks: {}});
  try {
    return await asUser(userId, async c => {
      const {rows: [account]} = await c.query(`SELECT id, to_jsonb(ul_accounts)->>'paused' AS paused FROM public.ul_accounts WHERE user_id=$1 AND mode='paper'`, [userId]);
      return account ? accountView(await readEvents(c, account.id), await lastClose(c, account.id), account.paused) : {...none, status: 'not_opened' as const};
    });
  } catch (error) {
    if (leaderboardMissing(error)) return {...none, status: 'unavailable' as const};
    throw error;
  }
}

/** A move this large in one session is almost always a split of 3-for-2 or more, in either direction. */
export const looksSplit = (before: number, after: number) => Math.max(before / after, after / before) > 1.4;

async function readQuote(chain: ChainSource, contract: Contract) {
  const page = await chain(contract.ticker, contract.expiration).catch(() => null);
  const quote = page && page.dataSource !== 'simulated' ? (contract.kind === 'CALL' ? page.calls : page.puts)
    .find(q => toCents(q.strike) === contract.strikeCents && q.expiration === contract.expiration) : undefined;
  // No time means no proof of age: Yahoo and Cboe chains stop here. The refusal never names the provider.
  if (!page || !quote?.quoteAt || quote.multiplier !== 100) {
    throw refuse('quote_unavailable', 'Not filled. Ranked orders need a quote with a time stamp, and no data feed available to this account has one for this contract.');
  }
  return {...quote, quoteAt: quote.quoteAt, spot: page.spot, provider: page.provider, dataSource: page.dataSource};
}
type Quote = Awaited<ReturnType<typeof readQuote>>;

function checkFresh(quote: Quote, now: number) {
  const age = now - Date.parse(quote.quoteAt);
  if (!(age <= MAX_QUOTE_AGE_MS && age >= -CLOCK_SKEW_MS)) throw refuse('quote_stale', 'The quote is more than 60 seconds old. Try again.');
}
const checkOpen = (now: number) => {
  if (marketState(now) !== 'open') throw refuse('market_closed', 'Ranked orders fill only while the market is open.');
};
/** Rounds against the trader when a feed quotes fractions of a cent. */
function closingCents({bid, ask}: Quote) {
  if (ask === null || !(ask > 0) || (bid ?? 0) > ask) throw refuse('quote_unavailable', 'There is no valid ask to buy this contract back.');
  return Math.ceil(ask * 100 - 1e-6);
}
function openingCents({bid, ask, openInterest, iv}: Quote) {
  if (bid === null || ask === null || bid < .05 || ask < bid || (openInterest ?? 0) < 50 || spreadOf(bid, ask) > MAX_SPREAD) {
    throw refuse('illiquid', 'Opening needs a bid of at least $0.05, open interest of 50 and a spread of 25% or less.');
  }
  // A feed that cannot give a volatility for a two-sided quote does not stand behind that quote.
  if (!iv) throw refuse('quote_unavailable', 'This contract has no implied volatility, so its quote cannot be relied on.');
  return Math.floor(bid * 100 + 1e-6);
}
const evidence = (q: Quote) => ({symbol: q.symbol, provider: q.provider, dataSource: q.dataSource, bid: q.bid, ask: q.ask, quoteAt: q.quoteAt,
  openInterest: q.openInterest, iv: q.iv, delta: q.delta, spot: q.spot});

/**
 * True when a special dividend since the last recorded close has lowered this contract's strike, which the ledger learns only from the
 * daily job. Closing at the old strike before that could never be put right.
 */
async function specialPending(userId: string, held: Contract, spot: number, now: number, closes: CloseSource) {
  const known = await asUser(userId, async c => {
    const {rows: [account]} = await c.query(`SELECT id FROM public.ul_accounts WHERE user_id=$1 AND mode='paper'`, [userId]);
    if (!account) return null;
    const {date, marks} = await lastClose(c, account.id), fill = replay(await readEvents(c, account.id)).quotes.get(contractKey(held));
    return marks[held.ticker] ? {date: date!, price: marks[held.ticker] / 100} : fill ? {date: marketDate(fill.at), price: fill.spot} : null;
  });
  // shortcut: asks the price feed only after a fall of 3%, check every close if a rise ever hides a special dividend.
  if (!known || spot > known.price * .97) return false;
  const today = marketDate(now), page = await closes(held.ticker, known.date, today).catch(() => null);
  return (page?.dividends ?? []).reduce((sum, d) => d.date > known.date && d.date <= today ? sum + d.amount : sum, 0) > known.price * .05;
}

/** Fills one order. `chain` must read a server feed; `now` and `chain` are arguments so tests can supply their own. */
export async function placeRankedOrder(userId: string, input: RankedOrder,
    {chain = marketDataEngine.chain, now = Date.now, closes = yahooCloses()}: {chain?: ChainSource; now?: () => number; closes?: CloseSource} = {}) {
  const {action, contracts, rollTo} = input, key = input.idempotencyKey.toLowerCase();
  const held: Contract = {ticker: input.ticker.trim().toUpperCase(), kind: input.kind, strikeCents: toCents(input.strike), expiration: input.expiration};
  const next: Contract | null = action === 'ROLL' ? {...held, strikeCents: toCents(rollTo!.strike), expiration: rollTo!.expiration} :
    action === 'STO' ? held : null;
  const requestHash = hash(JSON.stringify([action, contractKey(held), contracts, next && contractKey(next)]));
  const saved = async (c: PoolClient) => {
    const {rows: [row]} = await c.query('SELECT id, account_id, request_hash FROM public.ul_events WHERE user_id=$1 AND idempotency_key=$2', [userId, key]);
    if (!row) return null;
    if (row.request_hash !== requestHash) throw new AccountError(409, 'idempotency_conflict', 'This order key was already used for a different order.');
    const events = await readEvents(c, row.account_id);
    return {replayed: true, order: orderView(events.find(e => e.id === row.id)!), account: accountView(events, await lastClose(c, row.account_id))};
  };
  try {
    const first = await asUser(userId, saved);
    if (first) return first;
    checkOpen(now());
    if (action === 'ROLL' && (next!.expiration <= held.expiration ||
        (held.kind === 'CALL' ? next!.strikeCents < held.strikeCents : next!.strikeCents > held.strikeCents))) {
      throw refuse('invalid_roll', 'A roll must move to a later expiration, never down on a call or up on a put.');
    }
    if (next && Date.parse(next.expiration) - Date.parse(marketDate(now())) > MAX_DAYS_OUT * DAY_MS) {
      throw refuse('expiration_too_far', `Ranked orders can open or roll to at most ${MAX_DAYS_OUT} days out.`);
    }
    // Quotes are fetched before the lock, so a slow feed never holds the account. Their age is checked again inside.
    const [closeQuote, openQuote] = await Promise.all([action === 'STO' ? null : readQuote(chain, held), next && readQuote(chain, next)]);
    if (closeQuote && await specialPending(userId, held, closeQuote.spot, now(), closes)) {
      throw refuse('quote_unavailable', `Not filled. ${held.ticker} paid a special dividend that lowers this strike. Closing opens again after the next daily update.`);
    }
    return await asUser(userId, async c => {
      await c.query('INSERT INTO public.ul_accounts(user_id,opened_at) VALUES($1,$2) ON CONFLICT DO NOTHING', [userId, new Date(now())]);
      const account = await lockAccount(c, userId);
      const again = await saved(c);
      if (again) return again;
      if (account.paused) throw refuse('account_paused', account.paused);
      const time = now();
      checkOpen(time);
      for (const quote of [closeQuote, openQuote]) if (quote) checkFresh(quote, time);

      const events = await readEvents(c, account.id), before = replay(events), last = await lastClose(c, account.id), {marks} = last;
      // A roll is one order: only its closing leg has no `rollOf`.
      const today = events.filter(e => (e.type === 'STO' || e.type === 'BTC') && !e.rollOf && marketDate(e.at.getTime()) === marketDate(time));
      if (today.length >= MAX_DAILY_ORDERS) throw refuse('daily_order_limit', `A ranked account can fill ${MAX_DAILY_ORDERS} orders a day. Try again on the next trading day.`);
      const tickers = new Set([...before.units, ...before.lots].map(h => h.ticker));
      if (action === 'STO' && !tickers.has(held.ticker) && tickers.size >= MAX_TICKERS) {
        throw refuse('too_many_tickers', `A ranked account can hold ${MAX_TICKERS} different tickers. Close one before you open another.`);
      }
      // The ledger is replayed by time, so a server whose clock runs behind must not date this order before the last one.
      const at = new Date(events.reduce((last, e) => Math.max(last, e.at.getTime()), time));
      const filled: NewEvent[] = [];
      const leg = (contract: Contract, type: 'STO' | 'BTC', priceCents: number, quote: Quote, legKey: string) => filled.push({...contract,
        id: randomUUID(), type, contracts, priceCents, feeCents: FEE_CENTS * contracts, rollOf: filled[0]?.id ?? null, evidence: evidence(quote), at,
        key: legKey, requestHash});
      if (closeQuote) {
        const units = before.units.filter(u => contractKey(u) === contractKey(held)).slice(0, contracts);
        if (units.length < contracts) throw refuse('position_missing', 'The ranked account does not hold that many of this contract.');
        // Until the job records a split, the old strike would be priced as if it were a different contract.
        if (marks[held.ticker] && looksSplit(marks[held.ticker], closeQuote.spot * 100)) {
          throw refuse('quote_unavailable', 'Not filled. This stock moved so far since its last recorded close that it may have split. Closing opens again once the daily update has confirmed the new price, which can take 5 trading days.');
        }
        if (next?.kind === 'CALL' && units.some(u => next.strikeCents < u.lot!.basisCents)) {
          throw refuse('invalid_roll', 'A rolled call must stay at or above the highest entry price of its shares.');
        }
        leg(held, 'BTC', closingCents(closeQuote), closeQuote, next ? key + ':close' : key);
      } else if (held.kind === 'CALL' && before.lots.filter(l => l.ticker === held.ticker && !l.covered).length < contracts) {
        throw refuse('insufficient_shares', 'A covered call needs 100 free shares for each contract. Shares come only from assignment.');
      }
      if (next && openQuote) leg(next, 'STO', openingCents(openQuote), openQuote, key);
      const all = [...events, ...filled], after = replay(all);
      if (after.cash < after.reserved) throw refuse('insufficient_cash', 'The ranked account does not have enough free cash for this order.');
      await appendEvents(c, account, userId, filled);
      return {replayed: false, order: orderView(filled.at(-1)!), account: accountView(all, last)};
    });
  } catch (error) {
    if (leaderboardMissing(error)) throw new AccountError(503, 'ranked_unavailable', 'Ranked Paper is not available on this deployment yet.');
    throw error;
  }
}
