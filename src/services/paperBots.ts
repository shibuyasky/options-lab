// What each strategy bot wants to do. Plans only: rankedStrategyOrders.ts prices every order again and fills or refuses it.
// The rules are in docs/obsidian/07-Strategy-Bots-Contract.md. The numbers are design choices, not results.
import type {BotDefinition} from '../config/strategyBots.ts';
import {funds, universe} from '../config/leaderboardUniverse.ts';
import {calendarDte, marketDate} from '../market-date.ts';
import type {BotAccount, BotMarket, BotOrder, HeldLeg, LegSpec, MarketChain, OptionKind, StrategyPosition, StrategyType} from './botTypes.ts';
import {FEE_CENTS, priceClose, priceOpen} from './rankedStrategies.ts';
import {scoreContract} from './wheelScoreV2.ts';

type Range = readonly [min: number, max: number];
const SOLD_OPEN_INTEREST = 100, BOUGHT_OPEN_INTEREST = 50;
/** A larger order could not count on the quoted price. The open interest filters leave room for five contracts or more. */
const MAX_OPEN_INTEREST_SHARE = .10;
/** Room for the price to move between the plan and the fill. */
const PRICE_ROOM_PCT = 5;
/** The free feed allows about 110 requests a minute. */
const TICKERS_AT_ONCE = 4;
/** Every near-term range holds 30 days, so all six bots read the same two chains of a ticker. */
const TARGET_DTE = 30, EXPIRATIONS_PER_TICKER = 2;

const WHEEL_DTE: Range = [14, 45], WHEEL_DELTA: Range = [0, .35], WHEEL_TICKERS = 5, WHEEL_SLOT_CENTS = 2_000_000;
/** Bid / strike * 30 / DTE. */
const V2_YIELD: Range = [.05, .10], MAX_YIELD: Range = [.05, Infinity];

/** Six trades at the $15,000 cap leave about a tenth of a fresh account unused. */
const SPREAD_POSITIONS = 6, CREDIT_RISK_CENTS = 1_500_000, WIDTH_CENTS: Range = [500, 1000];
const PUT_SPREAD_DTE: Range = [14, 45], PUT_SPREAD_SHORT: Range = [.25, .30], PUT_SPREAD_LONG: Range = [.10, .15], MIN_RETURN_PCT = 15;
const CONDOR_DTE: Range = [21, 45], CONDOR_SHORT: Range = [.18, .22], CONDOR_FIRST = ['SPY', 'QQQ', 'IWM'];
const EXIT_DTE = {put_spread: 7, iron_condor: 14, debit_trend: 7};

const DEBIT_DTE: Range = [21, 45], DEBIT_LONG: Range = [.55, .65], DEBIT_SHORT: Range = [.30, .40], DEBIT_CENTS = 1_000_000;
const DEBIT_GAIN_PCT = 65, DEBIT_STOP_PCT = 55;

const PMCC_POSITIONS = 5, PMCC_CENTS = 2_000_000, PMCC_LONG_DTE: Range = [150, 240], PMCC_LONG: Range = [.75, .80];
const PMCC_SHORT_DTE: Range = [14, 35], PMCC_SHORT: Range = [.25, .30], PMCC_ROLL_DTE = 7, PMCC_LONG_EXIT_DTE = 60;
/** The middle of 150 to 240 days. One date only: no other bot reads these chains. */
const PMCC_LONG_TARGET_DTE = 195;
/** Five full positions would spend the whole account, and then no short call could be bought back. */
const PMCC_RESERVE_CENTS = 1_000_000;

const within = (value: number, [min, max]: Range) => value >= min && value <= max;
const toCents = (dollars: number) => Math.round(dollars * 100);

/** A contract that may be opened. Prices in cents per share, delta without its sign. */
type Quote = {kind: OptionKind; strikeCents: number; expiration: string; dte: number; spot: number; bid: number; ask: number; delta: number;
  iv: number; openInterest: number; volume: number | null};
/** `cashCents` is what an order of that size may take from free cash, fees included. */
type Idea = {ticker: string; rank: number; most: number; cashCents: (contracts: number) => number; order: (contracts: number) => BotOrder};

/** By strike, so that the first of two equal candidates does not depend on the order of the feed. */
function openable(chain: MarketChain, kind: OptionKind, minOpenInterest: number, delta: Range, now: number): Quote[] {
  const dte = calendarDte(chain.expiration, now);
  if (!(dte >= 1)) return [];
  return (kind === 'PUT' ? chain.puts : chain.calls).flatMap(c => {
    const bid = priceOpen(c, 'SHORT'), ask = priceOpen(c, 'LONG');
    if (bid === null || ask === null || c.delta === null || c.expiration !== chain.expiration ||
        (c.openInterest ?? 0) < minOpenInterest || !within(Math.abs(c.delta), delta)) return [];
    return [{kind, strikeCents: toCents(c.strike), expiration: c.expiration, dte, spot: chain.spot, bid, ask, delta: Math.abs(c.delta), iv: c.iv!,
      openInterest: c.openInterest!, volume: c.volume}];
  }).sort((a, b) => a.strikeCents - b.strikeCents);
}
const sold = (chain: MarketChain, kind: OptionKind, delta: Range, now: number) => openable(chain, kind, SOLD_OPEN_INTEREST, delta, now);
const bought = (chain: MarketChain, kind: OptionKind, delta: Range, now: number) => openable(chain, kind, BOUGHT_OPEN_INTEREST, delta, now);

const sizeLimit = (...quotes: Quote[]) => Math.floor(Math.min(...quotes.map(q => q.openInterest)) * MAX_OPEN_INTEREST_SHARE);
const leg = (side: LegSpec['side'], {kind, strikeCents, expiration}: Quote): LegSpec => ({side, kind, strikeCents, expiration});
/** The highest score. The first one wins a tie, and candidates come by expiration, then strike. */
const best = <T>(items: T[], score: (item: T) => number) =>
  items.reduce<T | null>((top, item) => top === null || score(item) > score(top) ? item : top, null);

/** In the order given. Stops after the batch that brings enough. */
async function eachTicker<T>(tickers: string[], read: (ticker: string) => Promise<T | null>, enough = Infinity) {
  const found: T[] = [];
  for (let i = 0; i < tickers.length && found.length < enough; i += TICKERS_AT_ONCE) {
    const batch = await Promise.all(tickers.slice(i, i + TICKERS_AT_ONCE).map(read));
    found.push(...batch.filter(item => item !== null));
  }
  return found;
}

/** The chains closest to the target inside the range, earliest first. */
async function chains(market: BotMarket, ticker: string, range: Range, now: number, target = TARGET_DTE, count = EXPIRATIONS_PER_TICKER) {
  const away = (expiration: string) => Math.abs(calendarDte(expiration, now) - target);
  const dates = (await market.expirations(ticker)).filter(date => within(calendarDte(date, now), range)).sort()
    .sort((a, b) => away(a) - away(b)).slice(0, count).sort();
  const pages: MarketChain[] = [];
  for (const date of dates) {
    const page = await market.chain(ticker, date);
    if (page) pages.push(page);
  }
  return pages;
}

const heldTickers = (account: BotAccount) => new Set([...account.strategies, ...account.shorts, ...account.lots].map(h => h.ticker));
const freeTickers = (held: Set<string>) => Object.keys(universe).filter(ticker => !held.has(ticker)).sort();
const byRank = (ideas: Idea[]) => ideas.sort((a, b) => b.rank - a.rank); // Stable, and the ideas arrive by ticker.

/** Takes ideas in order while places and free cash last. */
function place(ideas: Idea[], places: number, freeCents: number) {
  const orders: BotOrder[] = [];
  for (const idea of ideas) {
    if (orders.length >= places) break;
    let contracts = idea.most;
    while (contracts > 0 && idea.cashCents(contracts) > freeCents) contracts--;
    if (contracts < 1) continue;
    freeCents -= idea.cashCents(contracts);
    orders.push(idea.order(contracts));
  }
  return orders;
}

/**
 * `risk` is per share in cents: what is paid, or the width less the credit. Cash falls by exactly that plus fees.
 * `ruleRisk` is the most it may be before the trade breaks its own rule, so the room for a price move never goes past it.
 */
function strategyIdea(ticker: string, type: StrategyType, quotes: [side: LegSpec['side'], quote: Quote][], risk: number, ruleRisk: number, capCents: number,
    rank: number, reason: string): Idea {
  const maxRiskCents = (contracts: number) => Math.min(capCents, risk * (100 + PRICE_ROOM_PCT) * contracts, ruleRisk * 100 * contracts);
  return {ticker, rank, most: Math.min(Math.floor(capCents / (risk * 100)), sizeLimit(...quotes.map(([, quote]) => quote))),
    cashCents: contracts => maxRiskCents(contracts) + FEE_CENTS * quotes.length * contracts,
    order: contracts => ({action: 'open', type, ticker, contracts, legs: quotes.map(([side, quote]) => leg(side, quote)),
      maxRiskCents: maxRiskCents(contracts), reason})};
}

// ---- Wheel bots ----

/** The best contract of a ticker for this bot: Wheel Score v2 as the Leaderboard computes it, or plain bid yield. */
async function wheelPick(bot: BotDefinition, market: BotMarket, ticker: string, kind: OptionKind, now: number, accept: (q: Quote) => boolean) {
  const quotes = (await chains(market, ticker, WHEEL_DTE, now)).flatMap(chain => sold(chain, kind, WHEEL_DELTA, now))
    .filter(q => (kind === 'PUT' ? q.strikeCents < q.spot * 100 : q.strikeCents > q.spot * 100) && accept(q));
  if (!quotes.length) return null;
  if (bot.strategyId === 'yield_max') {
    const rank = (q: Quote) => q.bid / (kind === 'PUT' ? q.strikeCents : q.spot * 100) * 365 / q.dte;
    const quote = best(quotes, rank)!;
    return {quote, rank: rank(quote), reason: `Highest bid yield: ${(quote.bid / quote.strikeCents * 100).toFixed(2)}% of the strike for ${quote.dte} days`};
  }
  const exempt = funds.has(ticker), earningsDate = exempt ? null : await market.earnings(ticker);
  const rank = (q: Quote) => scoreContract({kind, strike: q.strikeCents / 100, spot: q.spot, dte: q.dte, bid: q.bid / 100, ask: q.ask / 100,
    delta: kind === 'PUT' ? -q.delta : q.delta, iv: q.iv, openInterest: q.openInterest, volume: q.volume, today: marketDate(now),
    earningsDate, earningsExempt: exempt}).wheelScore;
  const quote = best(quotes, rank)!;
  return {quote, rank: rank(quote), reason: `Wheel Score v2 ${rank(quote)}, delta ${quote.delta.toFixed(2)}, ${quote.dte} days`};
}

async function wheelEntries(bot: BotDefinition, account: BotAccount, market: BotMarket, now: number): Promise<BotOrder[]> {
  const sell = (ticker: string, {kind, strikeCents, expiration}: Quote, contracts: number, reason: string): BotOrder =>
    ({action: 'wheel', order: {action: 'STO', ticker, kind, strike: strikeCents / 100, expiration, contracts}, reason});

  const lots = account.lots.filter(lot => lot.free);
  const calls = await eachTicker([...new Set(lots.map(lot => lot.ticker))].sort(), async ticker => {
    const mine = lots.filter(lot => lot.ticker === ticker), floor = Math.max(...mine.map(lot => lot.adjustedBasisCents));
    const pick = await wheelPick(bot, market, ticker, 'CALL', now, q => q.strikeCents >= floor);
    return pick && sell(ticker, pick.quote, Math.min(mine.length, sizeLimit(pick.quote)), pick.reason);
  });

  // A ticker with a put or shares gets no second put, so the slot limit holds through assignment.
  const held = heldTickers(account), places = WHEEL_TICKERS - held.size, range = bot.strategyId === 'wheel_v2' ? V2_YIELD : MAX_YIELD;
  if (places < 1) return calls;
  const puts = await eachTicker(freeTickers(held), async (ticker): Promise<Idea | null> => {
    const pick = await wheelPick(bot, market, ticker, 'PUT', now, q =>
      q.strikeCents * 100 <= WHEEL_SLOT_CENTS && within(q.bid * 30 / (q.strikeCents * q.dte), range));
    if (!pick) return null;
    const {quote, rank, reason} = pick;
    return {ticker, rank, most: Math.min(Math.floor(WHEEL_SLOT_CENTS / (quote.strikeCents * 100)), sizeLimit(quote)),
      cashCents: contracts => ((quote.strikeCents - quote.bid) * 100 + FEE_CENTS) * contracts,
      order: contracts => sell(ticker, quote, contracts, reason)};
  });
  return [...calls, ...place(byRank(puts), places, account.freeCents)];
}

// ---- Credit spreads ----

type Vertical = {short: Quote; long: Quote; width: number; credit: number};
function creditSpreads(chain: MarketChain, kind: OptionKind, shortDelta: Range, longDelta: Range, now: number): Vertical[] {
  const longs = bought(chain, kind, longDelta, now);
  return sold(chain, kind, shortDelta, now).flatMap(short => longs.map(long => ({short, long,
    width: kind === 'PUT' ? short.strikeCents - long.strikeCents : long.strikeCents - short.strikeCents, credit: short.bid - long.ask})))
    .filter(({width, credit}) => within(width, WIDTH_CENTS) && credit > 0 && credit < width);
}
const returnOnRisk = ({width, credit}: {width: number; credit: number}) => credit / (width - credit);

/** The risk at which the credit is still 15% of it. */
const mostRisk = ({width}: Vertical) => Math.floor(width * 100 / (100 + MIN_RETURN_PCT));

async function putSpread(market: BotMarket, ticker: string, now: number): Promise<Idea | null> {
  const spread = best((await chains(market, ticker, PUT_SPREAD_DTE, now)).flatMap(chain => creditSpreads(chain, 'PUT', PUT_SPREAD_SHORT, PUT_SPREAD_LONG, now))
    .filter(s => s.width - s.credit <= mostRisk(s)), returnOnRisk);
  return spread && strategyIdea(ticker, 'bull_put_spread', [['SHORT', spread.short], ['LONG', spread.long]], spread.width - spread.credit,
    mostRisk(spread), CREDIT_RISK_CENTS, returnOnRisk(spread), `Credit is ${(returnOnRisk(spread) * 100).toFixed(1)}% of the risk, ${spread.short.dte} days`);
}

/** Ranked by the implied volatility nearest the stock price. */
async function condor(market: BotMarket, ticker: string, now: number): Promise<Idea | null> {
  const found = (await chains(market, ticker, CONDOR_DTE, now)).flatMap(chain => {
    const calls = creditSpreads(chain, 'CALL', CONDOR_SHORT, [0, 1], now);
    return creditSpreads(chain, 'PUT', CONDOR_SHORT, [0, 1], now).flatMap(put => calls.map(call =>
      ({chain, put, call, width: Math.max(put.width, call.width), credit: put.credit + call.credit})))
      .filter(c => c.credit < c.width && c.put.short.strikeCents < c.call.short.strikeCents);
  });
  const pick = best(found, returnOnRisk);
  if (!pick) return null;
  const {chain, put, call, width, credit} = pick;
  const nearest = best([...chain.puts, ...chain.calls].filter(c => c.iv), c => -Math.abs(c.strike - chain.spot));
  return strategyIdea(ticker, 'iron_condor', [['SHORT', put.short], ['LONG', put.long], ['SHORT', call.short], ['LONG', call.long]],
    width - credit, width - 1, CREDIT_RISK_CENTS, nearest!.iv!, `Credit is ${(returnOnRisk(pick) * 100).toFixed(1)}% of the risk, ${put.short.dte} days`);
}

async function condorEntries(account: BotAccount, market: BotMarket, now: number) {
  const tickers = freeTickers(heldTickers(account)), places = SPREAD_POSITIONS - account.strategies.length;
  const ideas = await eachTicker(CONDOR_FIRST.filter(ticker => tickers.includes(ticker)), ticker => condor(market, ticker, now));
  if (ideas.length < places) ideas.push(...byRank(await eachTicker(tickers.filter(ticker => !funds.has(ticker)), ticker => condor(market, ticker, now))));
  return place(ideas, places, account.freeCents);
}

// ---- Trend bots ----

/** The gap between the 20 and 50 day averages when the last close agrees with it, else null. Positive is an uptrend. */
function trend(closes: number[]) {
  if (closes.length < 50) return null;
  const mean = (days: number) => closes.slice(-days).reduce((sum, close) => sum + close, 0) / days;
  const short = mean(20), long = mean(50), last = closes.at(-1)!;
  return (short > long && last > short) || (short < long && last < short) ? short / long - 1 : null;
}
/** Strongest gap first, whichever way it points. */
async function trending(account: BotAccount, market: BotMarket) {
  const found = await eachTicker(freeTickers(heldTickers(account)), async ticker => {
    const gap = trend(await market.closes(ticker));
    return gap === null ? null : {ticker, gap};
  });
  return found.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
}

async function debitSpread(market: BotMarket, ticker: string, gap: number, now: number): Promise<Idea | null> {
  const kind = gap > 0 ? 'CALL' : 'PUT';
  const pairs = (await chains(market, ticker, DEBIT_DTE, now)).flatMap(chain => {
    const shorts = sold(chain, kind, DEBIT_SHORT, now);
    return bought(chain, kind, DEBIT_LONG, now).flatMap(long => shorts.map(short => ({long, short, debit: long.ask - short.bid,
      width: kind === 'CALL' ? short.strikeCents - long.strikeCents : long.strikeCents - short.strikeCents})));
  }).filter(p => p.debit > 0 && p.debit < p.width && p.debit * 100 <= DEBIT_CENTS);
  const pair = best(pairs, p => -Math.abs(p.long.delta - .60) - Math.abs(p.short.delta - .35));
  return pair && strategyIdea(ticker, gap > 0 ? 'bull_call_spread' : 'bear_put_spread', [['LONG', pair.long], ['SHORT', pair.short]], pair.debit,
    pair.width - 1, DEBIT_CENTS, Math.abs(gap), `20-day average ${Math.abs(gap * 100).toFixed(1)}% ${gap > 0 ? 'above' : 'below'} the 50-day, ${pair.long.dte} days`);
}

async function debitEntries(account: BotAccount, market: BotMarket, now: number) {
  const places = SPREAD_POSITIONS - account.strategies.length, trends = await trending(account, market);
  const gaps = new Map(trends.map(t => [t.ticker, t.gap]));
  return place(await eachTicker([...gaps.keys()], ticker => debitSpread(market, ticker, gaps.get(ticker)!, now), places), places, account.freeCents);
}

async function diagonal(market: BotMarket, ticker: string, now: number): Promise<Idea | null> {
  const shorts = (await chains(market, ticker, PMCC_SHORT_DTE, now)).flatMap(chain => sold(chain, 'CALL', PMCC_SHORT, now));
  if (!shorts.length) return null; // Before the far chain is asked for.
  const pairs = (await chains(market, ticker, PMCC_LONG_DTE, now, PMCC_LONG_TARGET_DTE, 1)).flatMap(chain => bought(chain, 'CALL', PMCC_LONG, now))
    .flatMap(long => shorts.map(short => ({long, short, debit: long.ask - short.bid})))
    .filter(p => p.debit > 0 && p.debit * 100 <= PMCC_CENTS && p.short.strikeCents >= p.long.strikeCents + p.debit);
  const pair = best(pairs, p => p.short.bid / p.debit);
  return pair && strategyIdea(ticker, 'pmcc_diagonal', [['LONG', pair.long], ['SHORT', pair.short]], pair.debit,
    pair.short.strikeCents - pair.long.strikeCents, PMCC_CENTS, 0,
    `Uptrend. Long call ${pair.long.dte} days, short call ${pair.short.dte} days`);
}

async function pmccEntries(account: BotAccount, market: BotMarket, now: number) {
  const places = PMCC_POSITIONS - account.strategies.length;
  const tickers = (await trending(account, market)).filter(t => t.gap > 0).map(t => t.ticker);
  return place(await eachTicker(tickers, ticker => diagonal(market, ticker, now), places), places, account.freeCents - PMCC_RESERVE_CENTS);
}

export async function planEntries(bot: BotDefinition, account: BotAccount, market: BotMarket, now: number): Promise<BotOrder[]> {
  if (bot.strategyId === 'wheel_v2' || bot.strategyId === 'yield_max') return wheelEntries(bot, account, market, now);
  if (account.strategies.length >= (bot.strategyId === 'pmcc' ? PMCC_POSITIONS : SPREAD_POSITIONS)) return [];
  if (bot.strategyId === 'iron_condor') return condorEntries(account, market, now);
  if (bot.strategyId === 'debit_trend') return debitEntries(account, market, now);
  if (bot.strategyId === 'pmcc') return pmccEntries(account, market, now);
  const ideas = await eachTicker(freeTickers(heldTickers(account)), ticker => putSpread(market, ticker, now));
  return place(byRank(ideas), SPREAD_POSITIONS - account.strategies.length, account.freeCents);
}

// ---- Exits ----

/** What closing one leg pays or costs, in cents per share. Null without a usable quote. */
async function closingPrice(market: BotMarket, ticker: string, {side, kind, strikeCents, expiration}: HeldLeg) {
  const chain = await market.chain(ticker, expiration);
  const quote = chain && (kind === 'PUT' ? chain.puts : chain.calls)
    .find(c => toCents(c.strike) === strikeCents && c.expiration === expiration && c.multiplier === 100);
  return quote ? priceClose(quote, side) : null;
}

/** Per share: positive when closing pays, negative when it costs. Null when any leg has no usable quote. */
async function closingValue(market: BotMarket, position: StrategyPosition) {
  let value = 0;
  for (const held of position.legs) {
    const price = await closingPrice(market, position.ticker, held);
    if (price === null) return null;
    value += held.side === 'LONG' ? price : -price;
  }
  return value;
}

function spreadExit(bot: 'put_spread' | 'iron_condor' | 'debit_trend', position: StrategyPosition, value: number, now: number) {
  const net = position.netCents, worth = value * 100 * position.contracts, dte = calendarDte(position.legs[0].expiration, now);
  if (bot === 'debit_trend') {
    const width = Math.abs(position.legs[0].strikeCents - position.legs[1].strikeCents) * 100 * position.contracts;
    if ((worth + net) * 100 >= DEBIT_GAIN_PCT * (width + net)) return `Gain reached ${DEBIT_GAIN_PCT}% of the most it can make`;
    if (worth * 100 <= DEBIT_STOP_PCT * -net) return `Worth ${DEBIT_STOP_PCT}% of its cost or less`;
  } else if (-worth * 2 <= net) return 'Half of the credit is earned';
  return dte <= EXIT_DTE[bot] ? `${dte} days to expiration` : null;
}

async function pmccExit(market: BotMarket, position: StrategyPosition, freeCents: number, now: number): Promise<{order: BotOrder; needCents: number} | null> {
  const {id: positionId, ticker, contracts, legs} = position, long = legs.find(l => l.side === 'LONG')!, short = legs.find(l => l.side === 'SHORT');
  const longDte = calendarDte(long.expiration, now);
  if (longDte <= PMCC_LONG_EXIT_DTE) {
    return await closingValue(market, position) === null ? null :
      {order: {action: 'close', positionId, reason: `Long call has ${longDte} days left`}, needCents: 0};
  }
  let buyback = 0, reason = 'No short call is open';
  if (short) {
    const price = await closingPrice(market, ticker, short), dte = calendarDte(short.expiration, now);
    if (price === null) return null;
    if (price * 2 <= short.entryPriceCents) reason = 'Half of the short call premium is earned';
    else if (dte <= PMCC_ROLL_DTE) reason = `Short call has ${dte} days left`;
    else return null;
    buyback = price;
  }
  // The new strike must cover everything paid so far, this buyback included, less the new premium.
  const floor = long.strikeCents - position.netCents / (100 * contracts) + buyback;
  const next = best((await chains(market, ticker, PMCC_SHORT_DTE, now)).flatMap(chain => sold(chain, 'CALL', PMCC_SHORT, now))
    .filter(q => q.strikeCents >= floor - q.bid && contracts <= sizeLimit(q) && !(q.strikeCents === short?.strikeCents && q.expiration === short.expiration)), q => q.bid);
  const fees = (short ? FEE_CENTS : 0) * contracts;
  const options = [...(next ? [{next: leg('SHORT', next), needCents: (buyback - next.bid) * 100 * contracts + fees + FEE_CENTS * contracts}] : []),
    ...(short ? [{next: null, needCents: buyback * 100 * contracts + fees}] : [])];
  const choice = options.find(o => o.needCents <= freeCents);
  return choice ? {order: {action: 'roll_short', positionId, next: choice.next, reason}, needCents: choice.needCents} : null;
}

/** Closes and PMCC rolls. The wheel bots hold to expiration, so they have no strategy positions and no exits. */
export async function planExits(bot: BotDefinition, account: BotAccount, market: BotMarket, now: number): Promise<BotOrder[]> {
  const orders: BotOrder[] = [], order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  let freeCents = account.freeCents;
  for (const position of [...account.strategies].sort((a, b) => order(a.ticker, b.ticker) || order(a.id, b.id))) {
    if (bot.strategyId === 'pmcc') {
      const exit = await pmccExit(market, position, freeCents, now);
      if (!exit) continue;
      orders.push(exit.order);
      freeCents -= Math.max(0, exit.needCents);
    } else if (bot.strategyId === 'put_spread' || bot.strategyId === 'iron_condor' || bot.strategyId === 'debit_trend') {
      const value = await closingValue(market, position), reason = value === null ? null : spreadExit(bot.strategyId, position, value, now);
      if (reason) orders.push({action: 'close', positionId: position.id, reason});
    }
  }
  return orders;
}
