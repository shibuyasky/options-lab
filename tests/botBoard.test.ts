import test from 'node:test';
import assert from 'node:assert/strict';
import {botBoard, botRow} from '../src/services/botBoard.ts';

const now = Date.parse('2027-02-10T20:00:00Z');
const bot = {strategy_id: 'pmcc', strategy_label: 'PMCC Diagonals', pseudonym: 'Diagonal Bot', equity_cents: '10450000', open_positions: 3,
  quote_source: 'Yahoo Delayed', marked_at: new Date(now), opened_at: new Date('2026-12-28T15:00:00Z'),
  days: [{date: '2027-01-08', nav: 11_000_000}, {date: '2027-01-11', nav: 10_000_000}, {date: '2027-02-09', nav: 9_900_000}],
  cycles: [{win: true}, {win: true}, {win: false}]};

test('a bot row: returns, drawdown and win rate from recorded values', () => {
  assert.deepEqual(botRow(bot, now), {strategyId: 'pmcc', strategyLabel: 'PMCC Diagonals', name: 'Diagonal Bot', equity: 104_500,
    // 30 days before February 10 is January 11, worth $100,000. The peak of $110,000 fell to $99,000.
    totalReturnPct: 4.5, return30dPct: 4.5, days: 44, maxDrawdownPct: 10, winRatePct: 66.7, closedTrades: 3, openPositions: 3,
    quoteSource: 'Yahoo Delayed', delayed: true, asOf: new Date(now).toISOString()});
});

test('a bot that has not traded yet shows its starting cash and no win rate', () => {
  const row = botRow({...bot, equity_cents: null, open_positions: null, quote_source: null, marked_at: null, opened_at: new Date(now), days: [], cycles: []}, now);
  assert.deepEqual([row.equity, row.totalReturnPct, row.return30dPct, row.days, row.winRatePct, row.delayed, row.asOf], [100_000, 0, 0, 0, null, false, null]);
});

test('no database reads as no bots', async () => {
  const before = process.env.APP_DATABASE_URL;
  delete process.env.APP_DATABASE_URL;
  try { assert.deepEqual(await botBoard(), []); } finally { if (before !== undefined) process.env.APP_DATABASE_URL = before; }
});
