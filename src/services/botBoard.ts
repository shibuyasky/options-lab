// The strategy bots on Top 10 Traders. A list of their own: they never count toward the people the ranking needs before it opens.
import {appPool, leaderboardMissing} from '../db.ts';
import {DAY_MS, marketDate} from '../market-date.ts';
import type {BotRow} from './botTypes.ts';
import {STARTING_CENTS} from './rankedPaper.ts';
import {maxDrawdown} from './userLeaderboardScoring.ts';

/** One row of auth_api.ul_bot_board(). pg returns bigint as text. */
export type BotRecord = {strategy_id: string; strategy_label: string; pseudonym: string; equity_cents: string | number | null; open_positions: number | null;
  quote_source: string | null; marked_at: Date | null; opened_at: Date; days: {date: string; nav: number}[]; cycles: {win: boolean}[]};
const pct = (value: number) => Math.round(value * 10_000) / 100;

export function botRow(r: BotRecord, now: number): BotRow {
  const today = marketDate(now), monthAgo = new Date(Date.parse(today) - 30 * DAY_MS).toISOString().slice(0, 10);
  const closes = r.days.map(d => d.nav), equity = Number(r.equity_cents ?? closes.at(-1) ?? STARTING_CENTS);
  const base = r.days.filter(d => d.date <= monthAgo).at(-1)?.nav ?? STARTING_CENTS;
  return {strategyId: r.strategy_id, strategyLabel: r.strategy_label, name: r.pseudonym, equity: equity / 100,
    totalReturnPct: pct(equity / STARTING_CENTS - 1), return30dPct: base > 0 ? pct(equity / base - 1) : 0,
    days: Math.max(0, (Date.parse(today) - Date.parse(marketDate(r.opened_at.getTime()))) / DAY_MS),
    maxDrawdownPct: pct(maxDrawdown([STARTING_CENTS, ...closes, equity])),
    winRatePct: r.cycles.length ? Math.round(r.cycles.filter(c => c.win).length / r.cycles.length * 1000) / 10 : null, closedTrades: r.cycles.length,
    openPositions: r.open_positions ?? 0, quoteSource: r.quote_source, delayed: /delayed/i.test(r.quote_source ?? ''),
    asOf: r.marked_at?.toISOString() ?? null};
}

/** Empty until migration 023 has run and the accounts are seeded. */
export async function botBoard(now = Date.now()): Promise<BotRow[]> {
  try {
    const {rows} = await appPool().query<BotRecord>('SELECT * FROM auth_api.ul_bot_board()');
    return rows.map(r => botRow(r, now)).sort((a, b) => b.totalReturnPct - a.totalReturnPct || (a.name < b.name ? -1 : 1));
  } catch (error) {
    // 42501: a migration run from an older copy of the repository takes the grant away. The ranking of people must not fail with it.
    if (leaderboardMissing(error) || (error as {code?: string} | null)?.code === '42501') return [];
    throw error;
  }
}
