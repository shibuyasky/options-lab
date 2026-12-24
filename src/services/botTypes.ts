// Shared shapes of the strategy bots. Types only. The rules behind them are in docs/obsidian/07-Strategy-Bots-Contract.md.
import type {PoolClient} from 'pg';
import type {RankedOrder} from './rankedPaper.ts';

export type OptionKind = 'PUT' | 'CALL';
/** Every type a ledger can describe. CSP and CC keep using the plain STO/BTC events; the rest are multi-leg positions. */
export type StrategyType = 'bull_put_spread' | 'bear_call_spread' | 'bull_call_spread' | 'bear_put_spread' | 'iron_condor' | 'pmcc_diagonal' | 'long_call' | 'long_put';
export type QuoteSource = 'Tradier' | 'Alpaca' | 'Yahoo Delayed';

/** What a feed said about one contract, in dollars. `quoteAt` is null when the feed gives no time (Yahoo). */
export type MarketContract = {symbol: string; kind: OptionKind; strike: number; expiration: string; bid: number | null; ask: number | null;
  delta: number | null; deltaSource: 'reported' | 'estimated_bs'; iv: number | null; openInterest: number | null; volume: number | null;
  quoteAt: string | null; multiplier: number | null};
export type MarketChain = {ticker: string; expiration: string; spot: number; spotAsOf: string | null; source: QuoteSource; retrievedAt: string;
  calls: MarketContract[]; puts: MarketContract[]};
export interface BotMarket {
  /** Listed expirations, ascending, none today or earlier. Empty when unknown. */
  expirations(ticker: string): Promise<string[]>;
  /** Null when missing, simulated, too old or from a feed bots may not use. `fresh` skips this run's cache; every fill asks for it. */
  chain(ticker: string, expiration: string, options?: {fresh?: boolean}): Promise<MarketChain | null>;
  /** Official daily closes, oldest first, split-adjusted. Empty when unknown. */
  closes(ticker: string): Promise<number[]>;
  /** Next earnings date, or null when unknown. */
  earnings(ticker: string): Promise<string | null>;
}

export type LegSpec = {side: 'LONG' | 'SHORT'; kind: OptionKind; strikeCents: number; expiration: string};
/** One contract line of a strategy event. `priceCents` is per share, never negative; the action gives the sign. */
export type LegFill = LegSpec & {action: 'BTO' | 'STO' | 'STC' | 'BTC' | 'SETTLE'; contracts: number; priceCents: number; quoteSource: QuoteSource | 'official close' | 'model';
  quote?: {bid: number | null; ask: number | null; spot: number; quoteAt: string | null; retrievedAt: string; iv: number | null; delta: number | null}};

/** `maxRiskCents` is the most the order may lose, fees left out. The executor prices again from a fresh chain and refuses above it. */
export type StrategyOrder =
  | {action: 'open'; type: StrategyType; ticker: string; contracts: number; legs: LegSpec[]; maxRiskCents: number; reason: string}
  | {action: 'close'; positionId: string; reason: string}
  /** PMCC only: buys the short call back and, when `next` is given, sells the next one in the same event. With no short held it only sells. */
  | {action: 'roll_short'; positionId: string; next: LegSpec | null; reason: string};
export type BotOrder = StrategyOrder | {action: 'wheel'; order: Omit<RankedOrder, 'idempotencyKey'>; reason: string};

export type HeldLeg = LegSpec & {contracts: number; entryPriceCents: number};
export type StrategyPosition = {id: string; type: StrategyType; ticker: string; contracts: number; openedAt: Date; legs: HeldLeg[];
  /** Signed cash so far without fees, for the whole position: positive is a credit. */
  netCents: number; feeCents: number;
  /** Cash held back against the position: the gross width of a credit spread, zero for a debit. */
  holdCents: number;
  /** The most it can still lose from here on what was paid in, fees left out. */
  maxRiskCents: number};
export type BotAccount = {cashCents: number; holdCents: number; freeCents: number; strategies: StrategyPosition[];
  shorts: {ticker: string; kind: OptionKind; strikeCents: number; expiration: string; contracts: number}[];
  /** One entry for each 100 shares. The adjusted basis is the entry less the premium that cycle has kept, per share. */
  lots: {ticker: string; basisCents: number; adjustedBasisCents: number; free: boolean}[]};

/** Runs inside the fill's own transaction, just before it commits: the run log row and the fill exist together or not at all. */
export type FillRecorder = (c: PoolClient) => Promise<void>;
export type BotFill = {eventId: string; replayed: boolean; ticker: string; netCents: number; feeCents: number; quoteSource: QuoteSource};
/** Real quotes read during a run, used to value what is held. */
export type QuoteMark = {ticker: string; kind: OptionKind; strikeCents: number; expiration: string; bid: number; ask: number; spot: number; at: number};

/** One bot on the public board. No username, id or trade. */
export type BotRow = {strategyId: string; strategyLabel: string; name: string; equity: number; totalReturnPct: number;
  /** Over the last 30 calendar days, or since the start when `days` is less than 30. */
  return30dPct: number; days: number; maxDrawdownPct: number; winRatePct: number | null; closedTrades: number; openPositions: number;
  quoteSource: string | null; delayed: boolean; asOf: string | null};

/** Added to the ranked account view, in dollars. */
export type StrategyView = {id: string; type: StrategyType; ticker: string; contracts: number; openedAt: string; net: number; fees: number; maxRisk: number;
  /** What closing it would bring (positive) or cost (negative) at the last mark; null before the first one. */
  mark: number | null; unrealized: number | null;
  legs: {side: 'LONG' | 'SHORT'; kind: OptionKind; strike: number; expiration: string; contracts: number; entryPrice: number; mark: number | null}[]};
export type JournalEntry = {id: string; positionId: string; at: string; event: 'open' | 'adjust' | 'close' | 'settle'; strategy: StrategyType | 'csp' | 'cc' | 'shares'; ticker: string;
  contracts: number; net: number; fees: number; realized: number | null; quoteSource: string | null; reason: string | null;
  legs: {action: string; side: 'LONG' | 'SHORT'; kind: OptionKind; strike: number; expiration: string; contracts: number; price: number}[]};
