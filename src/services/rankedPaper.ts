// Ranked Paper: one permanent $100,000 account per user, filled only from the server's own quotes. Nothing is shared with Practice.
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {asUser, leaderboardMissing} from '../db.ts';
import {hash} from '../security.ts';
import {marketState} from './marketCalendar.ts';
import {marketDataEngine} from './marketDataEngine.ts';
import {AccountError} from './userAuthStore.ts';
import type {CycleEvent} from './userLeaderboardScoring.ts';

export const STARTING_CENTS = 10_000_000;
const FEE_CENTS = 65, MAX_QUOTE_AGE_MS = 60_000, CLOCK_SKEW_MS = 5_000;

type Kind = 'PUT' | 'CALL';
export type RankedOrder = {idempotencyKey: string; action: 'STO' | 'BTC' | 'ROLL'; ticker: string; kind: Kind; strike: number;
  expiration: string; contracts: number; rollTo?: {strike: number; expiration: string}};
type Contract = {ticker: string; kind: Kind; strikeCents: number; expiration: string};
export type LedgerEvent = Contract & {id: string; type: CycleEvent['type']; contracts: number; priceCents: number; feeCents: number;
  rollOf: string | null; evidence: {iv?: number | null; [key: string]: unknown}; at: Date};
type Chain = Awaited<ReturnType<typeof marketDataEngine.chain>>;
export type ChainSource = (ticker: string, expiration: string) => Promise<Pick<Chain, 'dataSource' | 'spot' | 'provider' | 'calls' | 'puts'>>;

const toCents = (dollars: number) => Math.round(dollars * 100);
export const contractKey = (c: Contract) => [c.ticker, c.kind, c.strikeCents, c.expiration].join(' ');
const refuse = (code: string, message: string) => new AccountError(422, code, message);

type Lot = {ticker: string; basisCents: number; cycleId: string; acquiredAt: Date; covered: boolean};
type Unit = Contract & {openId: string; cycleId: string; priceCents: number; openedAt: Date; lot: Lot | null};

/** The only source of cash, collateral and shares. One unit is one short contract, one lot is 100 shares, both first in, first out. */
export function replay(events: LedgerEvent[], cash = STARTING_CENTS) {
  let units: Unit[] = [], lots: Lot[] = [];
  const closedBy = new Map<string, Unit[]>(), cycles: CycleEvent[] = [], ivs = new Map<string, number>();
  for (const e of events) {
    const perContract = (e.type === 'STO' ? e.priceCents : e.type === 'BTC' ? -e.priceCents :
      e.type === 'ASSIGN' ? -e.strikeCents : e.type === 'CALLED' ? e.strikeCents : 0) * 100 - e.feeCents / e.contracts;
    cash += perContract * e.contracts;
    if (e.evidence.iv) ivs.set(contractKey(e), e.evidence.iv);
    let touched: Unit[];
    if (e.type === 'STO') {
      // A rolled call keeps the lots its closing leg just released.
      const rolled = e.rollOf ? closedBy.get(e.rollOf) : undefined;
      touched = Array.from({length: e.contracts}, (_, i) => {
        const lot = e.kind === 'CALL' ? rolled?.[i].lot ?? lots.find(l => l.ticker === e.ticker && !l.covered) : null;
        if (lot === undefined) throw Error('Ranked ledger sold a call without shares');
        if (lot) lot.covered = true;
        return {ticker: e.ticker, kind: e.kind, strikeCents: e.strikeCents, expiration: e.expiration, openId: e.id,
          cycleId: rolled?.[i].cycleId ?? lot?.cycleId ?? e.id, priceCents: e.priceCents, openedAt: e.at, lot};
      });
      units.push(...touched);
    } else {
      touched = units.filter(u => contractKey(u) === contractKey(e)).slice(0, e.contracts);
      if (touched.length < e.contracts) throw Error('Ranked ledger closed more contracts than it holds');
      const gone = new Set(touched);
      units = units.filter(u => !gone.has(u));
      for (const u of touched) if (u.lot) u.lot.covered = false;
      if (e.type === 'CALLED') lots = lots.filter(l => !touched.some(u => u.lot === l));
      if (e.type === 'ASSIGN') lots.push(...touched.map(u => ({ticker: e.ticker, basisCents: e.strikeCents, cycleId: u.cycleId, acquiredAt: e.at, covered: false})));
      closedBy.set(e.id, touched);
    }
    for (const cycleId of new Set(touched.map(u => u.cycleId))) {
      const contracts = touched.filter(u => u.cycleId === cycleId).length;
      cycles.push({cycleId, type: e.type, contracts, cash: perContract * contracts / 100});
    }
  }
  const reserved = units.reduce((sum, u) => sum + (u.kind === 'PUT' ? u.strikeCents * 100 : 0), 0);
  return {cash, reserved, units, lots, cycles, ivs};
}

// shortcut: replays the whole history on every read, add a checkpoint once accounts pass a few thousand events.
export async function readEvents(c: PoolClient, accountId: string): Promise<LedgerEvent[]> {
  return (await c.query(`SELECT id, type, ticker, kind, strike_cents AS "strikeCents", expiration::text, contracts, price_cents AS "priceCents",
    fee_cents AS "feeCents", roll_of AS "rollOf", quote_evidence_jsonb AS evidence, at
    FROM public.ul_events WHERE account_id=$1 ORDER BY seq`, [accountId])).rows;
}

/** Takes the account's row lock. Every writer goes through here before it reads events. */
export async function lockAccount(c: PoolClient, userId: string): Promise<{id: string; seq: number}> {
  return (await c.query(`SELECT id, event_seq AS seq FROM public.ul_accounts WHERE user_id=$1 AND mode='paper' FOR UPDATE`, [userId])).rows[0];
}

export async function appendEvents(c: PoolClient, account: {id: string; seq: number}, userId: string,
    events: (LedgerEvent & {key: string; requestHash: string})[]) {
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

function accountView(events: LedgerEvent[], marks: Record<string, number>) {
  const {cash, reserved, units, lots} = replay(events);
  const positions = new Map<string, {id: string; ticker: string; kind: Kind; strike: number; expiration: string; contracts: number;
    entryPrice: number; openedAt: string}>();
  for (const u of units) {
    const held = positions.get(u.openId);
    if (held) held.contracts++;
    else positions.set(u.openId, {id: u.openId, ticker: u.ticker, kind: u.kind, strike: u.strikeCents / 100, expiration: u.expiration,
      contracts: 1, entryPrice: u.priceCents / 100, openedAt: u.openedAt.toISOString()});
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
    buyingPower: (cash - reserved) / 100, netLiq: Math.round(netLiq) / 100, positions: [...positions.values()], shares,
    recent: [...events].reverse().sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 20).map(orderView)};
}

async function lastMarks(c: PoolClient, accountId: string): Promise<Record<string, number>> {
  return (await c.query('SELECT marks_jsonb AS marks FROM public.ul_daily_nav WHERE account_id=$1 ORDER BY nav_date DESC LIMIT 1',
    [accountId])).rows[0]?.marks ?? {};
}

export async function rankedAccount(userId: string) {
  const none = accountView([], {});
  try {
    return await asUser(userId, async c => {
      const {rows: [account]} = await c.query(`SELECT id FROM public.ul_accounts WHERE user_id=$1 AND mode='paper'`, [userId]);
      return account ? accountView(await readEvents(c, account.id), await lastMarks(c, account.id)) : {...none, status: 'not_opened' as const};
    });
  } catch (error) {
    if (leaderboardMissing(error)) return {...none, status: 'unavailable' as const};
    throw error;
  }
}

async function readQuote(chain: ChainSource, contract: Contract) {
  const page = await chain(contract.ticker, contract.expiration).catch(() => null);
  const quote = page && page.dataSource !== 'simulated' ? (contract.kind === 'CALL' ? page.calls : page.puts)
    .find(q => toCents(q.strike) === contract.strikeCents && q.expiration === contract.expiration) : undefined;
  // No time means no proof of age: Yahoo and Cboe chains stop here.
  if (!page || !quote?.quoteAt || quote.multiplier !== 100) {
    throw refuse('quote_unavailable', 'No real-time quote with a time stamp is available for this contract.');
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
  if (bid === null || ask === null || bid < .05 || ask < bid || (openInterest ?? 0) < 50 || (ask - bid) / ((ask + bid) / 2) > .25) {
    throw refuse('illiquid', 'Opening needs a bid of at least $0.05, open interest of 50 and a spread of 25% or less.');
  }
  // The daily close is marked from this volatility, so a contract without one could never be valued.
  if (!iv) throw refuse('quote_unavailable', 'This contract has no implied volatility to value it at the close.');
  return Math.floor(bid * 100 + 1e-6);
}
const evidence = (q: Quote) => ({symbol: q.symbol, provider: q.provider, dataSource: q.dataSource, bid: q.bid, ask: q.ask, quoteAt: q.quoteAt,
  openInterest: q.openInterest, iv: q.iv, delta: q.delta, spot: q.spot});

/** Fills one order. `chain` must read a server feed; `now` and `chain` are arguments so tests can supply their own. */
export async function placeRankedOrder(userId: string, input: RankedOrder,
    {chain = marketDataEngine.chain, now = Date.now}: {chain?: ChainSource; now?: () => number} = {}) {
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
    return {replayed: true, order: orderView(events.find(e => e.id === row.id)!), account: accountView(events, await lastMarks(c, row.account_id))};
  };
  try {
    const first = await asUser(userId, saved);
    if (first) return first;
    checkOpen(now());
    if (action === 'ROLL' && (next!.expiration <= held.expiration ||
        (held.kind === 'CALL' ? next!.strikeCents < held.strikeCents : next!.strikeCents > held.strikeCents))) {
      throw refuse('invalid_roll', 'A roll must move to a later expiration, never down on a call or up on a put.');
    }
    // Quotes are fetched before the lock, so a slow feed never holds the account. Their age is checked again inside.
    const [closeQuote, openQuote] = await Promise.all([action === 'STO' ? null : readQuote(chain, held), next && readQuote(chain, next)]);
    return await asUser(userId, async c => {
      await c.query('INSERT INTO public.ul_accounts(user_id,opened_at) VALUES($1,$2) ON CONFLICT DO NOTHING', [userId, new Date(now())]);
      const account = await lockAccount(c, userId);
      const again = await saved(c);
      if (again) return again;
      const at = new Date(now());
      checkOpen(at.getTime());
      for (const quote of [closeQuote, openQuote]) if (quote) checkFresh(quote, at.getTime());

      const events = await readEvents(c, account.id), before = replay(events);
      const filled: (LedgerEvent & {key: string; requestHash: string})[] = [];
      const leg = (contract: Contract, type: 'STO' | 'BTC', priceCents: number, quote: Quote, legKey: string) => filled.push({...contract,
        id: randomUUID(), type, contracts, priceCents, feeCents: FEE_CENTS * contracts, rollOf: filled[0]?.id ?? null, evidence: evidence(quote), at,
        key: legKey, requestHash});
      if (closeQuote) {
        const units = before.units.filter(u => contractKey(u) === contractKey(held)).slice(0, contracts);
        if (units.length < contracts) throw refuse('position_missing', 'The ranked account does not hold that many of this contract.');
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
      return {replayed: false, order: orderView(filled.at(-1)!), account: accountView(all, await lastMarks(c, account.id))};
    });
  } catch (error) {
    if (leaderboardMissing(error)) throw new AccountError(503, 'ranked_unavailable', 'Ranked Paper is not available on this deployment yet.');
    throw error;
  }
}
