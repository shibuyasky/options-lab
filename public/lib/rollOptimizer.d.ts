// Re-exported by src/services/rollOptimizer.ts.
export type HeldShort = {kind: 'PUT' | 'CALL'; ticker: string; strike: number; expiration: string; contracts: number;
  entryCredit: number | null; ask: number | null; dte: number; lockedLotEntries?: number[]; netPremiumPerShare?: number | null};
export type RollQuote = {strike: number; expiration: string; dte: number; bid: number | null; ask: number | null;
  delta: number | null; openInterest: number | null; volume: number | null; iv?: number | null; fresh: boolean};
export type RollStyle = 'defensive' | 'time-yield' | 'repair';
export type RollCandidate = {style: RollStyle; label: string; strike: number; expiration: string; dte: number;
  netPerShare: number; netCredit: number;            // dollars for all contracts after $0 fees; negative = debit
  incrementalDte: number; incrementalAnnualizedPct: number | null; newBreakeven: number | null;
  collateralDelta: number; delta: number | null; reasons: string[]};
export type RollPlan = {rollCandidates: RollCandidate[]; unavailable: Partial<Record<RollStyle, string>>; warnings: string[]};
export function optimizeRoll(held: HeldShort, chain: RollQuote[], opts: {spot: number; now: number; maxDebitPct?: number}): RollPlan;
