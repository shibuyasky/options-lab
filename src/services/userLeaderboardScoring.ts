// Pure scoring for the user leaderboard. No database, clock or network.
export type Window = 'weekly' | 'monthly' | 'all';
export type Metrics = {id: string; twr: number; maxDrawdown: number; downsideDev: number; wins: number; closed: number; enrolledAt: string};
export type Ranked = Metrics & {score: number; rank: number};
/**
 * One fill, settlement, dividend or split, already attributed to its cycle. `cash` is signed dollars after fees; a split's `contracts` is its
 * ratio. CASHED: a corporate action settled everything the cycle still held.
 */
export type CycleEvent = {cycleId: string; type: 'STO' | 'BTC' | 'EXPIRE' | 'ASSIGN' | 'CALLED' | 'DIVIDEND' | 'SPLIT' | 'ADJUST' | 'CASHED'; contracts: number; cash: number};

export const MIN_PUBLIC_COHORT = 10;

/** The first day is the base. A flow lands before that day's close, so it is taken out of that day's gain. */
export function timeWeightedReturn(days: {nav: number; flow: number}[]) {
  let growth = 1;
  for (let i = 1; i < days.length; i++) {
    // An account with nothing left cannot grow again.
    if (days[i - 1].nav <= 0) return -1;
    growth *= (days[i].nav - days[i].flow) / days[i - 1].nav;
  }
  return growth - 1;
}

export function maxDrawdown(returnsIndex: number[]) {
  let peak = -Infinity, worst = 0;
  for (const value of returnsIndex) {
    peak = Math.max(peak, value);
    if (peak > 0) worst = Math.max(worst, (peak - value) / peak);
  }
  return worst;
}

export const smoothedWinRate = (wins: number, closed: number) => (wins + 5) / (closed + 10);

/** 0 for the lowest value, 100 for the highest. Ties share the mid rank; a lone value is 50. */
export function percentile(values: number[], value: number) {
  if (values.length < 2) return 50;
  const below = values.filter(v => v < value).length, equal = values.filter(v => v === value).length;
  return (below + Math.max(0, equal - 1) / 2) / (values.length - 1) * 100;
}

const riskAdjusted = (m: Metrics, window: Window) =>
  m.twr / (window === 'weekly' ? Math.max(m.downsideDev, .005) : Math.max(m.maxDrawdown, .02));

export function scoreCohort(rows: Metrics[], window: Window): Ranked[] {
  const risk = rows.map(m => riskAdjusted(m, window)), twr = rows.map(m => m.twr);
  const wins = rows.map(m => smoothedWinRate(m.wins, m.closed));
  return rows.map((m, i) => ({m, risk: risk[i],
    // Rounded so that floating-point noise cannot decide a tie.
    score: Math.round((.55 * percentile(risk, risk[i]) + .25 * percentile(twr, m.twr) + .2 * percentile(wins, wins[i])) * 1e6) / 1e6}))
    .sort((a, b) => b.score - a.score || b.risk - a.risk || b.m.twr - a.m.twr || a.m.maxDrawdown - b.m.maxDrawdown ||
      b.m.closed - a.m.closed || Date.parse(a.m.enrolledAt) - Date.parse(b.m.enrolledAt) || (a.m.id < b.m.id ? -1 : 1))
    .map(({m, score}, i) => ({...m, score, rank: i + 1}));
}

/** A cycle is closed once it holds no short option and no shares, so an assignment alone never closes or wins one. */
export function aggregateCycles(events: CycleEvent[]) {
  const cycles = new Map<string, {options: number; lots: number; cents: number}>();
  for (const {cycleId, type, contracts, cash} of events) {
    const cycle = cycles.get(cycleId) ?? {options: 0, lots: 0, cents: 0};
    cycles.set(cycleId, cycle);
    cycle.cents += Math.round(cash * 100);
    if (type === 'DIVIDEND') continue;
    if (type === 'CASHED') { cycle.options = cycle.lots = 0; continue; }
    if (type === 'SPLIT') { cycle.options *= contracts; cycle.lots *= contracts; continue; }
    cycle.options += type === 'STO' ? contracts : -contracts;
    cycle.lots += type === 'ASSIGN' ? contracts : type === 'CALLED' ? -contracts : 0;
  }
  return [...cycles].map(([id, {options, lots, cents}]) => options || lots
    ? {id, status: 'open' as const, pnl: null, win: null}
    : {id, status: 'closed' as const, pnl: cents / 100, win: cents > 0});
}
