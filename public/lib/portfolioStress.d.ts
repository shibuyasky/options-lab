// Re-exported by src/services/portfolioStress.ts.
export type StressPosition =
  | {type: 'stock'; ticker: string; shares: number; spot: number | null}
  | {type: 'option'; ticker: string; kind: 'PUT' | 'CALL'; strike: number; expiration: string; dte: number; contracts: number; // positive = short contracts
      mark: number | null; iv?: number | null; spot: number | null};
export type StressScenario = {shockPct: number; netEquity: number; equityChange: number; equityChangePct: number | null;
  putsItm: number; callsItm: number; assignmentCash: number; cashAvailable: number; cashAfter: number; status: 'surplus' | 'deficit'};
export type StressTest = {scenarios: StressScenario[]; missing: string[]; assumptions: string[]};
export const STRESS_SHOCKS: number[]; // [-0.05, -0.10, -0.15, -0.20]
export function stressPortfolio(input: {cash: number; positions: StressPosition[]}): StressTest;
export function expiryConcentration(positions: StressPosition[]): {expiration: string; dte: number; contracts: number; putCollateral: number; tickers: string[]}[];
