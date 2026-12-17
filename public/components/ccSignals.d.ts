export type CcRules = {greenDay: number; nearDay: number; ivDay: number; ivRank: number; nearPct: number; minDte: number; maxDte: number;
  minDelta: number; maxDelta: number; belowBasis: boolean; repairTicker?: string; premium?: number};
export type CcLot = {ticker: string; shares: number; unlockedShares?: number; capacity: number; basis: number | null; watch?: boolean; covers?: (strike: number) => boolean};
export type CcContract = {ticker: string; strike: number; expiration: string; dte: number; delta: number; bid: number; ask: number;
  monthly: number; score: number; quoteAt: string; source: string; freshUntil?: number | null; repair?: boolean};
export type CcSignal = {ticker: string; watch: boolean; capacity: number; price: number; pctChange: number; ivRank: number | null;
  reasons: string[]; practice: boolean; source: string; asOf: string; contracts: CcContract[]; gateNote: string | null; ivWarning: string | null;
  unlockedShares?: number; verdict: 'OPEN TODAY'; freshUntil: number};
export type CcChain = {symbol: string; expiration: string; expirations: {date: string; dte: number}[]; dataSource: string; spot: number;
  calls: object[]; puts: object[]; [field: string]: unknown};
type Mark = {price: number; pctChange: number | null; asOf: string; dataSource?: string};
export const CC_RULES: Readonly<CcRules>;
export const MAX_WATCH: number;
export function scoreLabel(score: number): string;
export function ccTrigger(input: {pctChange: number | null; price: number; resistance?: number; ivRank?: number | null}, rules?: CcRules): string[] | null;
export function liveLots(accounts: {positions?: object[]}[]): CcLot[];
export function paperLots(account: {holdings: object[]; coverLots: (ticker: string, strike: number, contracts: number) => unknown}): CcLot[];
export function ccCandidates(lots: CcLot[], watch?: string[]): CcLot[];
export function rankCalls(chains: CcChain[], lot: CcLot, rules?: CcRules, now?: number, ivRank?: number | null):
  {contracts: CcContract[]; gateNote: string | null; ivWarning: string | null};
export function scanCcSignals(input: {lots: CcLot[]; watch?: string[]; quotes: (tickers: string[]) => Promise<Map<string, Mark>>;
  ivRanks: (tickers: string[], liveMarks: Map<string, Mark>) => Promise<Map<string, unknown>>; bars: (ticker: string) => Promise<object[]>;
  chain: (ticker: string, expiration?: string) => Promise<CcChain>; rules?: CcRules; clock?: () => number; signal?: AbortSignal}):
  Promise<{signals: CcSignal[]; notes: {ticker: string; text: string; verdict: 'WAIT' | null; capacity: number; pctChange?: number}[]}>;
