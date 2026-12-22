// Re-exported by src/services/wheelScoreV2.ts.
export type FactorKey = 'yield' | 'ivEdge' | 'safetyPop' | 'liquidity' | 'portfolioFit';
export const FACTOR_WEIGHTS: Record<FactorKey, number>; // 0.25, 0.20, 0.25, 0.20, 0.10
export const FACTOR_LABELS: Record<FactorKey, string>;
export type Factor = {score: number; weight: number; known: boolean; tags: string[]}; // score 0-100
export type EarningsWarning = {status: 'clear' | 'overlap' | 'unknown' | 'exempt'; date: string | null; daysTo: number | null; label: string};
export type ScoreInput = {
  kind: 'PUT' | 'CALL'; strike: number; spot: number; dte: number;   // dte = whole New York calendar days
  bid: number | null; ask: number | null; delta: number | null; gamma?: number | null; theta?: number | null;
  iv: number | null;                      // decimal, 0.35 = 35%
  openInterest: number | null; volume: number | null;
  collateral?: number | null;             // per share; default PUT strike, CALL spot
  ivRank?: number | null; hv?: number | null; chainMedianIv?: number | null; putSkew?: number | null; // hv, medians decimal; putSkew = OTM put IV - ATM IV
  earningsDate?: string | null; earningsExempt?: boolean; exDividendDate?: string | null; dividend?: number | null; today?: string;
  portfolio?: {equity: number | null; tickerExposure: number | null; freeCash: number | null; openPutCollateral: number | null;
    strikeFloor?: number | null; coverable?: boolean | null} | null;  // dollars; strikeFloor = FIFO floor per share
  contracts?: number;                     // default 1
};
export type WheelScoreV2 = {
  version: 2; wheelScore: number;         // integer 0-100
  factorBreakdown: Record<FactorKey, Factor>;
  earningsWarning: EarningsWarning; disqualified: string[]; tags: string[];
  metrics: {annualizedPct: number | null; termPct: number | null; pop: number | null; probTouch: number | null;
    breakeven: number | null; cushionPct: number | null; otmPct: number | null; spreadPct: number | null};
};
export function scoreContract(input: ScoreInput): WheelScoreV2;
export function explainLeaderboardRow(row: object): WheelScoreV2 | null; // from stored row fields only
