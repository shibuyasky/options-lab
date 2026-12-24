// One run of the strategy bots: settle, exits, entries, marks. Safe to repeat: what a trade date has done is in bot_run_log.
import type {QueryResultRow} from 'pg';
import type {BotDefinition} from '../config/strategyBots.ts';
import {strategyBots} from '../config/strategyBots.ts';
import {appPool, leaderboardMissing} from '../db.ts';
import {marketDate} from '../market-date.ts';
import {createBotMarket} from './botMarket.ts';
import type {BotAccount, BotFill, BotMarket, BotOrder, FillRecorder, LegFill, LegSpec, QuoteMark, QuoteSource, StrategyOrder} from './botTypes.ts';
import {marketState, tapeSession} from './marketCalendar.ts';
import * as paperBots from './paperBots.ts';
import {STARTING_CENTS} from './rankedPaper.ts';
import type {RankedOrder} from './rankedPaper.ts';
import {FEE_CENTS, maxRiskCents, priceClose, priceOpen, validateStrategy} from './rankedStrategies.ts';
import * as rankedStrategyOrders from './rankedStrategyOrders.ts';
import {AccountError} from './userAuthStore.ts';
import {yahooCloses} from './userLeaderboard.ts';
import type {CloseSource} from './userLeaderboard.ts';

const MINUTE_MS = 60_000;
type Slot = 'morning' | 'afternoon';
/** The first quarter hour and the last two minutes are left out: quotes are widest there. Null means nothing may trade. */
export function botSlot(at: number): Slot | null {
  if (marketState(at) !== 'open') return null;
  const {open, close} = tapeSession(at);
  if (at < open + 15 * MINUTE_MS || at >= close - 2 * MINUTE_MS) return null;
  return at < open + 240 * MINUTE_MS ? 'morning' : 'afternoon';
}

export function actionKey(order: BotOrder) {
  if (order.action === 'open') return 'open:' + order.ticker;
  if (order.action === 'wheel') return ['wheel', order.order.ticker, order.order.kind].join(':');
  return (order.action === 'close' ? 'close:' : 'roll:') + order.positionId;
}

type FillOptions = {market: BotMarket; now: () => number; key: string; record: FillRecorder};
export type BotEngine = {
  executeStrategyOrder(userId: string, order: StrategyOrder, options: FillOptions): Promise<BotFill>;
  executeWheelOrder(userId: string, order: Omit<RankedOrder, 'idempotencyKey'>, options: FillOptions & {reason: string; closes: CloseSource}): Promise<BotFill>;
  readBotAccount(userId: string): Promise<BotAccount>;
  settleBot(userId: string, options: {now: () => number; closes: CloseSource}): Promise<{navRows: number; settled: number; complete: boolean}>;
  markBot(userId: string, marks: QuoteMark[], options: {now: () => number; quoteSource: QuoteSource | null}): Promise<unknown>;
};
export type BotPlanner = Record<'planExits' | 'planEntries', (bot: BotDefinition, account: BotAccount, market: BotMarket, now: number) => Promise<BotOrder[]>>;
type Database = {query(sql: string, values?: unknown[]): Promise<{rows: QueryResultRow[]}>};

export type BotResult = {strategyId: string; settled: number; closed: number; opened: number; already: number; refused: number;
  /** `waiting`: a close is missing, so it may not trade. `postponed`: time or quotes ran out, the next run goes on. */
  state: 'ok' | 'waiting' | 'postponed' | 'failed'; planned: BotOrder[]};
export type BotRun = {status: 'ok' | 'not_ready'; tradeDate: string; slot: Slot | null; bots: BotResult[]};

const freshAccount = (): BotAccount => ({cashCents: STARTING_CENTS, holdCents: 0, freeCents: STARTING_CENTS, strategies: [], shorts: [], lots: []});
const codeOf = (error: unknown) => (error as {code?: unknown} | null)?.code;
/** Another run holds the log row, or the ledger already has this action's key with that run's quotes. */
const doneElsewhere = (error: unknown) => codeOf(error) === '23505' || codeOf(error) === 'idempotency_conflict';
const refusal = (error: unknown) => error instanceof AccountError && error.status >= 400 && error.status < 500;

/** Bot accounts that exist and are enrolled, by strategy. Null without 023, the database or any such account. */
async function enrolled(db: Database) {
  try {
    const {rows: [{ready}]} = await db.query("SELECT to_regclass('public.bot_run_log') IS NOT NULL AS ready");
    if (!ready) return null;
    const {rows} = await db.query(`SELECT u.bot_strategy_id AS strategy, u.id FROM public.app_users u
      JOIN public.ul_accounts a ON a.user_id=u.id AND a.mode='paper' WHERE u.is_bot AND u.status='active'`);
    return rows.length ? new Map(rows.map(r => [r.strategy as string, r.id as string])) : null;
  } catch (error) {
    if (leaderboardMissing(error)) return null;
    throw error;
  }
}

/** Notes whether each kind of data that was asked for came at all, so an outage is not taken for "nothing to trade". */
function watched(market: BotMarket) {
  const came = new Map<string, boolean>();
  const note = <T>(kind: string, value: T, ok: boolean) => { came.set(kind, ok || came.get(kind) === true); return value; };
  return {down: () => [...came.values()].includes(false), market: {...market,
    expirations: async ticker => { const dates = await market.expirations(ticker); return note('dates', dates, dates.length > 0); },
    chain: async (ticker, expiration, options) => { const chain = await market.chain(ticker, expiration, options); return note('chain', chain, chain !== null); },
    closes: async ticker => { const closes = await market.closes(ticker); return note('closes', closes, closes.length > 0); },
  } satisfies BotMarket as BotMarket};
}

const dollars = (cents: number) => '$' + (Math.abs(cents) / 100).toFixed(2);
type Trade = {leg: LegSpec; action: LegFill['action']; contracts: number};
/** The contract lines an order would trade, or null when the account does not hold what it closes. */
function tradesOf(order: BotOrder, account: BotAccount): {ticker: string; trades: Trade[]} | null {
  const opening = (leg: LegSpec, contracts: number): Trade => ({leg, contracts, action: leg.side === 'LONG' ? 'BTO' : 'STO'});
  const closing = (leg: LegSpec, contracts: number): Trade => ({leg, contracts, action: leg.side === 'LONG' ? 'STC' : 'BTC'});
  if (order.action === 'open') return {ticker: order.ticker, trades: order.legs.map(leg => opening(leg, order.contracts))};
  if (order.action === 'wheel') {
    const {action, ticker, kind, strike, expiration, contracts, rollTo} = order.order;
    const leg: LegSpec = {side: 'SHORT', kind, strikeCents: Math.round(strike * 100), expiration};
    return {ticker, trades: [action === 'STO' ? opening(leg, contracts) : closing(leg, contracts),
      ...(rollTo ? [opening({...leg, strikeCents: Math.round(rollTo.strike * 100), expiration: rollTo.expiration}, contracts)] : [])]};
  }
  const held = account.strategies.find(p => p.id === order.positionId);
  if (!held) return null;
  if (order.action === 'close') return {ticker: held.ticker, trades: held.legs.map(leg => closing(leg, leg.contracts))};
  return {ticker: held.ticker, trades: [...held.legs.filter(leg => leg.side === 'SHORT').map(leg => closing(leg, leg.contracts)),
    ...(order.next ? [opening(order.next, held.contracts)] : [])]};
}
/** What a dry run prints for one order: every leg at the side of the quote it would fill at, by the pricing rules of a real fill. */
async function describe(order: BotOrder, account: BotAccount, market: BotMarket, now: number) {
  const plan = tradesOf(order, account), name = order.action === 'open' ? 'open ' + order.type : order.action === 'wheel' ? 'wheel ' + order.order.action : order.action;
  if (!plan) return [`  ${name}: position not found`];
  const lines: string[] = [], sources = new Set<string>();
  let net = 0, fees = 0, refused = '';
  for (const {leg, action, contracts} of plan.trades) {
    const chain = await market.chain(plan.ticker, leg.expiration, {fresh: true});
    const quote = (leg.kind === 'CALL' ? chain?.calls : chain?.puts)?.find(q => Math.round(q.strike * 100) === leg.strikeCents);
    const price = quote ? (action === 'BTO' || action === 'STO' ? priceOpen : priceClose)(quote, leg.side) : null;
    if (chain) sources.add(chain.source);
    if (price === null) refused = 'a leg has no usable quote';
    net += (price ?? 0) * (action === 'BTO' || action === 'BTC' ? -1 : 1) * 100 * contracts;
    fees += FEE_CENTS * contracts;
    lines.push(`      ${action} ${contracts} ${plan.ticker} ${leg.expiration} ${leg.strikeCents / 100} ${leg.kind} @ ${price === null ? '-' : (price / 100).toFixed(2)}  (bid ${
      quote?.bid?.toFixed(2) ?? '-'}, ask ${quote?.ask?.toFixed(2) ?? '-'}, spot ${chain?.spot.toFixed(2) ?? '-'}, delta ${quote?.delta?.toFixed(2) ?? '-'}${
      quote?.deltaSource === 'estimated_bs' ? ' est.' : ''}, IV ${quote?.iv ? (quote.iv * 100).toFixed(0) + '%' : '-'}, OI ${quote?.openInterest ?? '-'})`);
  }
  let risk = '';
  if (order.action === 'open') {
    const cents = maxRiskCents(order.type, order.legs, order.contracts, net);
    risk = `max risk ${dollars(cents)}, `;
    refused ||= validateStrategy(order.type, order.legs, order.contracts, net, now) ?? (cents > order.maxRiskCents ? `the risk is above the planned ${dollars(order.maxRiskCents)}` : '');
  } else if (order.action === 'wheel' && order.order.action === 'STO') {
    const {kind, strike, contracts} = order.order;
    risk = kind === 'PUT' ? `max risk ${dollars(strike * 1e4 * contracts - net)}, ` : 'covered by shares, ';
  }
  return [`  ${name} ${plan.ticker}: ${refused ? `WOULD BE REFUSED, ${refused}` : `${net >= 0 ? 'credit' : 'debit'} ${dollars(net)}, ${risk}fees ${dollars(fees)}`}, quotes ${
    [...sources].join(', ') || 'none'}`, ...lines, '      why: ' + order.reason];
}

async function quoteMarks(account: BotAccount, market: BotMarket) {
  const marks = new Map<string, QuoteMark>();
  let quoteSource: QuoteSource | null = null;
  const held = [...account.strategies.flatMap(p => p.legs.map(leg => ({...leg, ticker: p.ticker}))), ...account.shorts];
  for (const {ticker, kind, strikeCents, expiration} of held) {
    const chain = await market.chain(ticker, expiration);
    const quote = (kind === 'CALL' ? chain?.calls : chain?.puts)?.find(q => Math.round(q.strike * 100) === strikeCents);
    // A contract nobody bids for still has a value: nothing.
    if (!chain || !quote?.ask || (quote.bid ?? 0) > quote.ask) continue;
    quoteSource = chain.source;
    marks.set([ticker, kind, strikeCents, expiration].join(' '), {ticker, kind, strikeCents, expiration, bid: quote.bid ?? 0, ask: quote.ask,
      spot: chain.spot, at: Date.parse(chain.spotAsOf ?? chain.retrievedAt)});
  }
  // Shares without a call are valued by the stock price that comes with any quote of the ticker.
  for (const ticker of new Set(account.lots.map(lot => lot.ticker))) {
    if ([...marks.values()].some(mark => mark.ticker === ticker)) continue;
    const [expiration] = await market.expirations(ticker), chain = expiration ? await market.chain(ticker, expiration) : null;
    const quote = [...chain?.calls ?? [], ...chain?.puts ?? []].find(q => q.ask && (q.bid ?? 0) <= q.ask);
    if (!chain || !quote) continue;
    quoteSource = chain.source;
    marks.set(ticker, {ticker, kind: quote.kind, strikeCents: Math.round(quote.strike * 100), expiration, bid: quote.bid ?? 0, ask: quote.ask!,
      spot: chain.spot, at: Date.parse(chain.spotAsOf ?? chain.retrievedAt)});
  }
  return {marks: [...marks.values()], quoteSource};
}

/**
 * A dry run writes nothing and works without a database, from a fresh account. `log` lines of a live run hold counts and strategy names
 * only: the GitHub Actions log is public.
 */
export async function runStrategyBots({dryRun = true, allowClosed = false, now = Date.now, market = createBotMarket({now, allowClosed}), closes = yahooCloses(),
    bots = strategyBots, log = console.log, db, engine = rankedStrategyOrders, planner = paperBots, budgetMs = 12 * MINUTE_MS}:
    {dryRun?: boolean; allowClosed?: boolean; now?: () => number; market?: BotMarket; closes?: CloseSource; bots?: readonly BotDefinition[];
      log?: (line: string) => void; db?: Database; engine?: BotEngine; planner?: BotPlanner; budgetMs?: number} = {}): Promise<BotRun> {
  if (allowClosed && !dryRun) throw new Error('Last-close quotes are for dry runs only.');
  const stopAt = now() + budgetMs, late = () => now() >= stopAt, tradeDate = marketDate(now());
  const slotNow = () => botSlot(now()) ?? (allowClosed ? 'morning' : null);
  const run: BotRun = {status: 'ok', tradeDate, slot: slotNow(), bots: []};
  const query: Database['query'] = async (sql, values) => (db ?? appPool()).query(sql, values);
  const users = await enrolled({query}).catch(error => { if (dryRun) return null; throw error; });
  if (!users && !dryRun) return {...run, status: 'not_ready'};
  const insert = `INSERT INTO public.bot_run_log(bot_username,trade_date,slot_window,action_key,status,summary) VALUES($1,$2,$3,$4,$5,$6)`;
  if (!run.slot) log('Outside trading hours (09:45 New York time to two minutes before the close). Nothing trades.');

  async function one(bot: BotDefinition, result: BotResult) {
    const userId = users?.get(bot.strategyId);
    if (!userId && !dryRun) { result.state = 'waiting'; return; }
    const account = async () => userId ? engine.readBotAccount(userId) : freshAccount();
    if (userId && !dryRun) {
      const {settled, complete} = await engine.settleBot(userId, {now, closes});
      result.settled = settled;
      if (!complete) result.state = 'waiting';
    }
    const done = new Set<string>(userId ? (await query('SELECT action_key FROM public.bot_run_log WHERE bot_username=$1 AND trade_date=$2', [bot.username, tradeDate]))
      .rows.map(r => r.action_key as string) : []);

    /** False when time ran out before every order was tried. */
    async function execute(orders: BotOrder[], held: BotAccount) {
      for (const order of orders) {
        const slot = slotNow(), action = actionKey(order);
        if (late() || !slot) return false;
        if (done.has(action)) { result.already++; continue; }
        result.planned.push(order);
        if (dryRun) { for (const line of await describe(order, held, market, now())) log(line); continue; }
        const options: FillOptions = {market, now, key: ['bot', tradeDate, action].join(':'), record: async c => {
          // The quote may have taken a minute to arrive.
          if (!botSlot(now()) || marketDate(now()) !== tradeDate) throw new AccountError(422, 'market_closed', 'Too close to the end of the session.');
          await c.query(insert, [bot.username, tradeDate, slot, action, 'filled', JSON.stringify({action: order.action, reason: order.reason})]);
        }};
        try {
          const fill = order.action === 'wheel' ? await engine.executeWheelOrder(userId!, order.order, {...options, reason: order.reason, closes}) : await engine.executeStrategyOrder(userId!, order, options);
          if (fill.replayed) result.already++;
          else if (order.action === 'open' || (order.action === 'wheel' && order.order.action === 'STO')) result.opened++;
          else result.closed++;
        } catch (error) {
          if (doneElsewhere(error)) result.already++;
          else if (refusal(error)) result.refused++;
          else throw error;
        }
        done.add(action);
      }
      return true;
    }

    const slot = slotNow();
    if (slot && result.state === 'ok') {
      const before = await account(), exits = watched(market);
      let finished = await execute(await planner.planExits(bot, before, exits.market, now()), before);
      const entries = 'entries:' + slot;
      if (finished && !late() && !done.has(entries)) {
        const held = await account(), feed = watched(market);
        const orders = await planner.planEntries(bot, held, feed.market, now());
        finished = !late() && await execute(orders, held) && !feed.down();
        if (finished && !dryRun) await query(insert, [bot.username, tradeDate, slot, entries, 'done',
          JSON.stringify({planned: orders.length, opened: result.opened, refused: result.refused})]).catch(error => { if (!doneElsewhere(error)) throw error; });
      }
      if (!finished || exits.down()) result.state = 'postponed';
    }
    // Outside trading hours bids are often missing, which would value a long option at nothing. Then the official close from settling stands.
    if (userId && !dryRun && slot) {
      const {marks, quoteSource} = await quoteMarks(await account(), market);
      await engine.markBot(userId, marks, {now, quoteSource});
    }
  }

  for (const bot of bots) {
    const result: BotResult = {strategyId: bot.strategyId, settled: 0, closed: 0, opened: 0, already: 0, refused: 0, state: 'ok', planned: []};
    run.bots.push(result);
    if (dryRun) log(`${bot.strategyLabel} (${users?.has(bot.strategyId) ? 'its account' : 'a fresh $100,000 account'})`);
    if (late()) result.state = 'postponed';
    else await one(bot, result).catch(error => {
      result.state = 'failed';
      // Messages can name a host or an account, codes cannot.
      log(`${bot.strategyLabel}: failed (${/^\w{3,40}$/.exec(String(codeOf(error) ?? (error as Error)?.name))?.[0] ?? 'error'})`);
    });
    if (dryRun) log(result.planned.length ? '' : `  no trades${result.state === 'ok' ? '' : ` (${result.state})`}\n`);
    else log(`${bot.strategyLabel}: ${result.state}, settled ${result.settled}, closed ${result.closed}, opened ${result.opened}, already done ${result.already}, refused ${result.refused}`);
  }
  return run;
}
