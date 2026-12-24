// Multi-leg positions of the strategy bots: pure integer-cent maths, no database, clock or network.
// The rules are in docs/obsidian/07-Strategy-Bots-Contract.md.
import {calendarDte} from '../market-date.ts';
import type {HeldLeg, LegFill, LegSpec, MarketContract, QuoteSource, StrategyPosition, StrategyType} from './botTypes.ts';

export const FEE_CENTS = 65;
const QUOTE_MS = 60_000, DELAYED_SPOT_MS = 20 * 60_000, SKEW_MS = 5_000, MAX_SPREAD = .25, MIN_BID = .05;
const SOURCES: readonly string[] = ['Tradier', 'Alpaca', 'Yahoo Delayed'] satisfies QuoteSource[];

/** Legs by rising strike, L(ong) or S(hort) and P(ut) or C(all). One order of strikes also keeps the wings of a condor apart. */
const SHAPES: Record<StrategyType, string> = {bull_put_spread: 'LP SP', bear_put_spread: 'SP LP', bull_call_spread: 'LC SC', bear_call_spread: 'SC LC',
  iron_condor: 'LP SP SC LC', pmcc_diagonal: 'LC SC', long_call: 'LC', long_put: 'LP'};
const CREDIT: readonly StrategyType[] = ['bull_put_spread', 'bear_call_spread', 'iron_condor'];
const byStrike = <T extends LegSpec>(legs: T[]) => [...legs].sort((a, b) => a.strikeCents - b.strikeCents);

/** Distance between the strikes of a vertical, per share. A condor has two: the wider one counts, because only one side can lose. */
function widthCents(legs: LegSpec[]) {
  return Math.max(0, ...['PUT', 'CALL'].map(kind => {
    const strikes = legs.filter(l => l.kind === kind).map(l => l.strikeCents);
    return strikes.length === 2 ? Math.abs(strikes[0] - strikes[1]) : 0;
  }));
}
/** Cash already holds the credit, so the gross width is held back, never the width less the credit. */
export const holdCents = (type: StrategyType, legs: LegSpec[], contracts: number) => CREDIT.includes(type) ? widthCents(legs) * 100 * contracts : 0;
/** `netCents` is the signed cash of the whole position so far, without fees. */
export const maxRiskCents = (type: StrategyType, legs: LegSpec[], contracts: number, netCents: number) =>
  Math.max(0, holdCents(type, legs, contracts) - netCents);

/** Why this position may not exist, or null. `netCents` is its cash so far without fees, for a PMCC over all its rolls; every leg held must still have a day to run. */
export function validateStrategy(type: StrategyType, legs: LegSpec[], contracts: number, netCents: number, now: number): string | null {
  if (!Number.isInteger(contracts) || contracts < 1) return 'The size must be a whole number of contracts.';
  if (legs.some(l => !Number.isInteger(l.strikeCents) || l.strikeCents < 1)) return 'Every leg needs a strike.';
  if (!legs.every(l => calendarDte(l.expiration, now) >= 1)) return 'Every leg needs at least 1 day to expiration.';
  const sorted = byStrike(legs), shape = sorted.map(l => l.side[0] + l.kind[0]).join(' ');
  if (shape !== SHAPES[type]) return 'The legs do not form this strategy.';
  if (sorted.some((l, i) => i > 0 && l.strikeCents === sorted[i - 1].strikeCents)) return 'Two legs have the same strike.';
  const perShare = netCents / (100 * contracts);
  if (type === 'pmcc_diagonal') {
    const [long, short] = sorted;
    if (short.expiration > long.expiration) return 'The short call expires after the long one.';
    return short.strikeCents < long.strikeCents - perShare ? 'The short strike is below the long strike plus what was paid.' : null;
  }
  if (legs.some(l => l.expiration !== legs[0].expiration)) return 'All legs must expire on the same day.';
  if (CREDIT.includes(type)) return perShare > 0 && perShare < widthCents(legs) ? null : 'The credit must be above zero and below the width.';
  if (legs.length === 1) return perShare < 0 ? null : 'A long option must cost something.';
  return perShare < 0 && -perShare < widthCents(legs) ? null : 'The debit must be above zero and below the width.';
}

type Quoted = Pick<MarketContract, 'bid' | 'ask' | 'iv' | 'multiplier'>;
// Rounded against the account when a feed quotes fractions of a cent.
const buyCents = (ask: number) => Math.ceil(ask * 100 - 1e-6), sellCents = (bid: number) => Math.floor(bid * 100 + 1e-6);
/** Cents per share to open a leg, or null when its quote is not good enough: two-sided, not wide, a standard contract, with a volatility. */
export function priceOpen({bid, ask, iv, multiplier}: Quoted, side: LegSpec['side']): number | null {
  if (bid === null || ask === null || !(bid >= MIN_BID) || !(ask > bid) || !((ask - bid) / ((ask + bid) / 2) <= MAX_SPREAD) || multiplier !== 100 || !(iv! > 0)) return null;
  return side === 'LONG' ? buyCents(ask) : sellCents(bid);
}
/**
 * Cents per share to close a leg, or null without a quote to rely on: a bid of 0.05 against an ask of 5.00 would turn a sound position
 * into its full loss. A quote at most ten cents wide always counts, so a worthless long leg may still go for nothing.
 */
export function priceClose({bid, ask, multiplier}: Quoted, side: LegSpec['side']): number | null {
  if (ask === null || !(ask > 0) || !((bid ?? 0) >= 0 && (bid ?? 0) <= ask) || multiplier !== 100) return null;
  const width = ask - (bid ?? 0);
  if (width > .1 + 1e-9 && width / ((ask + (bid ?? 0)) / 2) > MAX_SPREAD) return null;
  return side === 'SHORT' ? buyCents(ask) : sellCents(bid ?? 0);
}

export const knownSource = (source: unknown): source is QuoteSource => SOURCES.includes(source as string);
/** A timed feed proves its age by the quote's own time. Yahoo gives none, so there the time of reading and of the stock price stand in. */
export function quoteFresh({source, quoteAt, retrievedAt, spotAsOf}: {source: QuoteSource; quoteAt: string | null; retrievedAt: string; spotAsOf: string | null}, now: number) {
  const within = (at: string | null, limit: number) => { const age = now - Date.parse(at ?? ''); return age <= limit && age >= -SKEW_MS; };
  return source === 'Yahoo Delayed' ? within(retrievedAt, QUOTE_MS) && within(spotAsOf, DELAYED_SPOT_MS) : within(quoteAt, QUOTE_MS);
}

/** Signed cash of one event without fees: sales and settled long legs bring money in. */
export const netOf = (legs: LegFill[]) => legs.reduce((sum, l) =>
  sum + (l.action === 'STO' || l.action === 'STC' || (l.action === 'SETTLE' && l.side === 'LONG') ? 1 : -1) * l.priceCents * 100 * l.contracts, 0);
export const feeOf = (legs: LegFill[]) => legs.reduce((sum, l) => sum + (l.action === 'SETTLE' ? 0 : FEE_CENTS * l.contracts), 0);

export type StrategyEvent = {id: string; type: string; ticker: string; contracts: number; at: Date; feeCents: number;
  strategyType?: StrategyType | null; legs?: LegFill[] | null; netCents?: number | null};
/** The position after one ledger event. It is over once it holds no leg. */
export function applyStrategy(held: StrategyPosition | undefined, e: StrategyEvent): StrategyPosition {
  if (!held && e.type !== 'STRAT_OPEN') throw Error('Ranked ledger changed a strategy it does not hold');
  const base = held ?? {id: e.id, type: e.strategyType!, ticker: e.ticker, contracts: e.contracts, openedAt: e.at, legs: [], netCents: 0, feeCents: 0};
  let legs: HeldLeg[] = base.legs;
  for (const {action, side, kind, strikeCents, expiration, contracts, priceCents} of e.legs!) {
    if (action === 'BTO' || action === 'STO') { legs = [...legs, {side, kind, strikeCents, expiration, contracts, entryPriceCents: priceCents}]; continue; }
    const gone = legs.find(l => l.side === side && l.kind === kind && l.strikeCents === strikeCents && l.expiration === expiration && l.contracts === contracts);
    if (!gone) throw Error('Ranked ledger closed a strategy leg it does not hold');
    legs = legs.filter(l => l !== gone);
  }
  const netCents = base.netCents + e.netCents!;
  return {...base, legs, netCents, feeCents: base.feeCents + e.feeCents, holdCents: holdCents(base.type, legs, base.contracts),
    maxRiskCents: maxRiskCents(base.type, legs, base.contracts, netCents)};
}

/**
 * What closing brings in (positive) or costs (negative), from a price in cents for each leg. Held to what the position can be worth at all:
 * two legs priced apart, by a model or from wide quotes, may add up to a loss beyond the width that no expiration can cause.
 */
export function strategyValue({type, legs, contracts}: Pick<StrategyPosition, 'type' | 'legs' | 'contracts'>, priceOf: (leg: HeldLeg) => number) {
  const value = legs.reduce((sum, l) => sum + (l.side === 'LONG' ? 1 : -1) * priceOf(l) * 100 * l.contracts, 0);
  const most = CREDIT.includes(type) ? 0 : type === 'bull_call_spread' || type === 'bear_put_spread' ? widthCents(legs) * 100 * contracts : Infinity;
  return Math.min(most, Math.max(0 - holdCents(type, legs, contracts), value));
}

export const intrinsicCents = (leg: {kind: LegSpec['kind']; strikeCents: number}, close: number) =>
  Math.max(0, leg.kind === 'PUT' ? leg.strikeCents - close : close - leg.strikeCents);
/**
 * Cash settlement at an official close, without a fee. `expired` tells which expirations are over. Only a PMCC has two: its short call lapses
 * alone when it ends worthless, and otherwise takes the long call with it, as if that were exercised.
 */
export function settleStrategy(position: Pick<StrategyPosition, 'legs'>, close: number, expired: (expiration: string) => boolean):
    {type: 'STRAT_ADJUST' | 'STRAT_SETTLE'; legs: LegFill[]; netCents: number} {
  const over = position.legs.filter(l => expired(l.expiration));
  const settled = over.some(l => l.side === 'LONG' || intrinsicCents(l, close) > 0) ? position.legs : over;
  const legs = settled.map(({entryPriceCents: _, ...leg}): LegFill => ({...leg, action: 'SETTLE', priceCents: intrinsicCents(leg, close), quoteSource: 'official close'}));
  return {type: settled.length === position.legs.length ? 'STRAT_SETTLE' : 'STRAT_ADJUST', legs, netCents: netOf(legs)};
}
