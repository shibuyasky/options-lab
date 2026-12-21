export interface ExitInput {
  kind: 'PUT' | 'CALL';
  strike: number;
  entry: number;
  buyback: number | null;
  opened?: string | null;
  expiration: string;
  today: string;
  contracts?: number;
  riskBasis?: number | null;
  priorMark?: number | null;
}
export interface ExitAdvice {
  profitCapturedPct: number; profitUsd: number; remainingDte: number; remainingPace30d: number;
  rawDaysHeld: number | null; daysHeld: number | null; originalDte: number | null; timeElapsedPct: number | null;
  velocityRatio: number | null; entryPace30d: number | null; oneDayOptionDropPct: number | null;
  signal: 'PRICE_SHOCK_EXIT' | 'EARLY_VELOCITY_EXIT' | null; rules: string[];
  recommendation: 'CLOSE' | 'ROLL_OR_CLOSE' | null; reason: string;
}
export function earlyExit(trade: ExitInput, settings?: {profitTakeTargetPct?: number; shockWindowDays?: number}): ExitAdvice | null;
export function exitBadge(advice: ExitAdvice): string;
