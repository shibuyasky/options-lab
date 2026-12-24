// Fills of the strategy bots on Ranked Paper. Only the bot runner calls this file; no HTTP route does. Nothing here reaches a broker.
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {asUser, leaderboardMissing} from '../db.ts';
import {marketDate} from '../market-date.ts';
import {hash} from '../security.ts';
import type {BotAccount, BotFill, BotMarket, FillRecorder, HeldLeg, LegFill, LegSpec, QuoteMark, QuoteSource, StrategyOrder, StrategyPosition} from './botTypes.ts';
import {yahooCloses} from './userLeaderboard.ts';
import {appendEvents, botAccountOf, botMarks, checkOpen, contractKey, lastClose, lockAccount, looksSplit, placeRankedOrder, readEvents, refuse, replay, requireBot, saveBotStatus, toCents} from './rankedPaper.ts';
import type {NewEvent, RankedOrder} from './rankedPaper.ts';
import {applyStrategy, feeOf, knownSource, netOf, priceClose, priceOpen, quoteFresh, validateStrategy} from './rankedStrategies.ts';
import {AccountError} from './userAuthStore.ts';
import type {CloseSource} from './userLeaderboard.ts';
export {settleBot} from './userLeaderboard.ts';

type FillOptions = {market: BotMarket; now?: () => number; key: string; record?: FillRecorder};

/** Without the database or a migration there is no account to fill. */
const unavailable = (error: unknown): never => {
  if (leaderboardMissing(error)) throw new AccountError(503, 'ranked_unavailable', 'Ranked Paper is not available on this deployment yet.');
  throw error;
};

/** The same order gives the same text, whatever its reason and the order of its fields. */
const fingerprint = (o: StrategyOrder) => {
  const leg = (l: LegSpec) => [l.side, l.kind, l.strikeCents, l.expiration];
  return hash(JSON.stringify(o.action === 'open' ? [o.action, o.type, o.ticker, o.contracts, o.legs.map(leg), o.maxRiskCents] :
    o.action === 'close' ? [o.action, o.positionId] : [o.action, o.positionId, o.next && leg(o.next)]));
};

const positionOf = (events: Parameters<typeof replay>[0], id: string) => {
  const position = replay(events).strategies.find(s => s.id === id);
  if (!position) throw refuse('position_missing', 'The account does not hold this position.');
  return position;
};

/** Every contract line an order trades: what it closes comes first. */
function plan(order: StrategyOrder, held: StrategyPosition | null): (LegSpec & {contracts: number; closes: boolean})[] {
  if (order.action === 'open') return order.legs.map(l => ({...l, contracts: order.contracts, closes: false}));
  const closing = order.action === 'close' ? held!.legs : held!.legs.filter(l => l.side === 'SHORT');
  if (order.action === 'roll_short') {
    if (held!.type !== 'pmcc_diagonal') throw refuse('invalid_roll', 'Only a diagonal can roll its short call.');
    if (order.next && (order.next.side !== 'SHORT' || order.next.kind !== 'CALL')) throw refuse('invalid_roll', 'A diagonal rolls into a short call.');
    if (!closing.length && !order.next) throw refuse('invalid_roll', 'There is nothing to roll.');
  }
  const next = order.action === 'roll_short' && order.next ? [{...order.next, contracts: held!.contracts, closes: false}] : [];
  return [...closing.map(({entryPriceCents: _, ...l}: HeldLeg) => ({...l, closes: true})), ...next];
}

/** Reads each leg again from the feed, one chain and so one stock price for each expiration. */
async function readLegs(market: BotMarket, ticker: string, lines: ReturnType<typeof plan>) {
  const chains = new Map(await Promise.all([...new Set(lines.map(l => l.expiration))].map(async expiration =>
    [expiration, await market.chain(ticker, expiration, {fresh: true}).catch(() => null)] as const)));
  const quotes = lines.map(line => {
    const chain = chains.get(line.expiration);
    const quote = chain && knownSource(chain.source) && chain.ticker === ticker && chain.spot > 0 ?
      (line.kind === 'CALL' ? chain.calls : chain.puts).find(q => toCents(q.strike) === line.strikeCents && q.expiration === line.expiration) : undefined;
    if (!chain || !quote) throw refuse('quote_unavailable', 'Not filled. A real quote is missing for one of the legs.');
    const priceCents = (line.closes ? priceClose : priceOpen)(quote, line.side);
    if (priceCents === null) throw refuse('illiquid', line.closes ? 'Not filled. A leg has no valid quote to close it at.' :
      'Not filled. Opening needs a bid of at least $0.05, a spread of 25% or less and a volatility on every leg.');
    return {line, chain, quote, priceCents};
  });
  return quotes;
}

/** Fills one multi-leg order as one event: all legs or none. `now` and `market` are arguments so tests can supply their own. */
export async function executeStrategyOrder(userId: string, order: StrategyOrder, {market, now = Date.now, key, record}: FillOptions): Promise<BotFill> {
  const requestHash = fingerprint(order);
  const saved = async (c: PoolClient): Promise<BotFill | null> => {
    const {rows: [row]} = await c.query('SELECT id, account_id, request_hash FROM public.ul_events WHERE user_id=$1 AND idempotency_key=$2', [userId, key]);
    if (!row) return null;
    if (row.request_hash !== requestHash) throw new AccountError(409, 'idempotency_conflict', 'This order key was already used for a different order.');
    const e = (await readEvents(c, row.account_id)).find(event => event.id === row.id)!;
    return {eventId: e.id, replayed: true, ticker: e.ticker, netCents: e.netCents!, feeCents: e.feeCents, quoteSource: e.evidence.quoteSource as QuoteSource};
  };
  try {
    const first = await asUser(userId, async c => {
      await requireBot(c, userId);
      const fill = await saved(c);
      if (fill) return {fill};
      checkOpen(now());
      if (order.action === 'open') return {held: null};
      const {rows: [account]} = await c.query(`SELECT id FROM public.ul_accounts WHERE user_id=$1 AND mode='paper'`, [userId]);
      return {held: positionOf(account ? await readEvents(c, account.id) : [], order.positionId)};
    });
    if (first.fill) return first.fill;
    const ticker = order.action === 'open' ? order.ticker : first.held!.ticker, lines = plan(order, first.held);
    // Quotes are fetched before the lock, so a slow feed never holds the account. Their age is checked again inside.
    const quotes = await readLegs(market, ticker, lines);
    return await asUser(userId, async c => {
      await requireBot(c, userId);
      await c.query('INSERT INTO public.ul_accounts(user_id,opened_at) VALUES($1,$2) ON CONFLICT DO NOTHING', [userId, new Date(now())]);
      const account = await lockAccount(c, userId), again = await saved(c);
      if (again) return again;
      if (account.paused) throw refuse('account_paused', account.paused);
      const time = now();
      checkOpen(time);
      if (!quotes.every(({chain, quote}) => quoteFresh({source: chain.source, quoteAt: quote.quoteAt, retrievedAt: chain.retrievedAt, spotAsOf: chain.spotAsOf}, time))) {
        throw refuse('quote_stale', 'Not filled. A quote is too old.');
      }
      const events = await readEvents(c, account.id), held = order.action === 'open' ? null : positionOf(events, order.positionId);
      if (JSON.stringify(plan(order, held)) !== JSON.stringify(lines)) throw refuse('position_changed', 'Not filled. The position changed while its quotes were read.');
      const {marks} = await lastClose(c, account.id);
      // Until a split is recorded, the old strikes would be priced as if they were different contracts.
      if (held && marks[ticker] && quotes.some(({chain}) => looksSplit(marks[ticker], chain.spot * 100))) {
        throw refuse('quote_unavailable', 'Not filled. This stock moved so far since its last recorded close that it may have split.');
      }
      const legs = quotes.map(({line: {closes, ...leg}, chain, quote, priceCents}): LegFill => ({...leg, priceCents, quoteSource: chain.source,
        action: closes ? leg.side === 'LONG' ? 'STC' : 'BTC' : leg.side === 'LONG' ? 'BTO' : 'STO',
        quote: {bid: quote.bid, ask: quote.ask, spot: chain.spot, quoteAt: quote.quoteAt, retrievedAt: chain.retrievedAt, iv: quote.iv, delta: quote.delta}}));
      const opening = order.action === 'open' ? order : null, id = randomUUID(), contracts = held?.contracts ?? opening!.contracts, netCents = netOf(legs);
      const quoteSource = legs.some(l => l.quoteSource === 'Yahoo Delayed') ? 'Yahoo Delayed' : quotes[0].chain.source;
      const event: NewEvent = {id, type: opening ? 'STRAT_OPEN' : order.action === 'close' ? 'STRAT_CLOSE' : 'STRAT_ADJUST', ticker,
        kind: legs[0].kind, strikeCents: legs[0].strikeCents, expiration: legs[0].expiration, contracts, priceCents: Math.round(Math.abs(netCents) / (100 * contracts)),
        feeCents: feeOf(legs), rollOf: null, evidence: {reason: order.reason, quoteSource}, strategyType: held?.type ?? opening!.type,
        // The ledger is replayed by time, so a server whose clock runs behind must not date this order before the last one.
        at: new Date(events.reduce((last, e) => Math.max(last, e.at.getTime()), time)), positionId: held?.id ?? id, legs, netCents, key, requestHash};
      const position = applyStrategy(held ?? undefined, event);
      if (opening || (order.action === 'roll_short' && order.next)) {
        const problem = validateStrategy(position.type, position.legs, contracts, position.netCents, time);
        // Over its rolls a diagonal may take in more than it cost, but never when it opens.
        if (problem || (opening?.type === 'pmcc_diagonal' && netCents >= 0)) throw refuse('invalid_strategy', 'Not filled. ' + (problem ?? 'The long call must cost more than the short one brings in.'));
      }
      if (opening && position.maxRiskCents > opening.maxRiskCents) throw refuse('risk_cap', 'Not filled. At these quotes the position risks more than its limit.');
      // Wide quotes can ask for more than the width. Expiration never does.
      if (order.action === 'close' && position.netCents < -held!.maxRiskCents) {
        throw refuse('illiquid', 'Not filled. At these quotes closing costs more than the position can lose.');
      }
      const after = replay([...events, event]);
      if (after.cash < after.reserved) throw refuse('insufficient_cash', 'The ranked account does not have enough free cash for this order.');
      await appendEvents(c, account, userId, [event]);
      await record?.(c);
      return {eventId: id, replayed: false, ticker, netCents, feeCents: event.feeCents, quoteSource};
    });
  } catch (error) {
    return unavailable(error);
  }
}

/** The same order a person can place on Ranked Paper, filled from the bot's own market. Every other rule of `placeRankedOrder` holds. */
export async function executeWheelOrder(userId: string, order: Omit<RankedOrder, 'idempotencyKey'>,
    {market, now = Date.now, key, record, reason, closes = yahooCloses()}: FillOptions & {reason?: string; closes?: CloseSource}): Promise<BotFill> {
  const {replayed, order: {id, ticker}} = await placeRankedOrder(userId, {...order, idempotencyKey: key}, {bot: {market, reason, record}, now, closes});
  // A roll is two events, and its opening one names the other.
  return asUser(userId, async c => {
    const {rows: [fill]} = await c.query(`SELECT sum(CASE e.type WHEN 'STO' THEN 1 ELSE -1 END * e.price_cents::float8 * 100 * e.contracts) AS net, sum(e.fee_cents)::float8 AS fees,
      min(e.quote_evidence_jsonb->>'quoteSource') AS source FROM public.ul_events o JOIN public.ul_events e ON e.id IN (o.id, o.roll_of) WHERE o.id=$1`, [id]);
    return {eventId: id, replayed, ticker, netCents: fill.net, feeCents: fill.fees, quoteSource: fill.source};
  });
}

/** Cash, holds and holdings as the planners need them. Before the first trade that is the starting cash. */
export async function readBotAccount(userId: string): Promise<BotAccount> {
  try {
    return await asUser(userId, async c => {
      const {rows: [account]} = await c.query(`SELECT id FROM public.ul_accounts WHERE user_id=$1 AND mode='paper'`, [userId]);
      return botAccountOf(account ? await readEvents(c, account.id) : []);
    });
  } catch (error) {
    return unavailable(error);
  }
}

/** Values the account at what closing it would bring, from quotes just read. A contract without a new one keeps its last mark. */
export async function markBot(userId: string, marks: QuoteMark[], {now = Date.now, quoteSource}: {now?: () => number; quoteSource: QuoteSource | null}): Promise<void> {
  await asUser(userId, async c => {
    await requireBot(c, userId);
    const account = await lockAccount(c, userId);
    if (!account) return;
    const events = await readEvents(c, account.id), {units, lots, strategies} = replay(events);
    const held = new Set([...units.map(contractKey), ...strategies.flatMap(s => s.legs.map(leg => contractKey({ticker: s.ticker, ...leg})))]), shares = new Set(lots.map(l => l.ticker));
    const {marks: closes} = await lastClose(c, account.id);
    // A quote no leg could close at is no value either. After a split the old strikes and shares wait for the settlement that records it.
    const real = marks.filter(m => m.bid >= 0 && m.ask > 0 && m.ask >= m.bid && m.spot > 0 && Number.isFinite(m.at) &&
      (held.has(contractKey(m)) ? priceClose({...m, iv: null, multiplier: 100}, 'SHORT') !== null : shares.has(m.ticker)) &&
      !(closes[m.ticker] && looksSplit(closes[m.ticker], m.spot * 100)));
    const kept = new Map((await botMarks(c, account.id)).filter(m => held.has(contractKey(m))).map(m => [contractKey(m), m]));
    for (const m of real) kept.set(contractKey(m), m);
    await saveBotStatus(c, account, userId, events, [...kept.values()], new Date(now()), quoteSource);
  });
}
