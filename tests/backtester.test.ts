import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runBacktest, simulateBacktest} from '../src/services/backtester.ts';

function bars(closes: number[]) {
  return closes.map((close, index) => ({date: new Date(Date.UTC(2026, 0, 2 + index)).toISOString().slice(0, 10),
    open: close, high: close + 1, low: close - 1, close, volume: 10_000}));
}

test('all three backtests are reproducible and sort input without mutating it', () => {
  const source = bars(Array.from({length: 100}, (_, index) => 100 + 15 * Math.sin(index / 3)));
  const original = structuredClone(source);
  for (const strategy of ['covered-call', 'wheel', 'credit-spread'] as const) {
    const config = {strategy, shortDelta: 0.35, dte: 5};
    const result = runBacktest(source, config);
    assert.deepEqual(result, runBacktest(source, config));
    assert.deepEqual(result, runBacktest([...source].reverse(), config));
    assert.ok(result.trades.length > 0);
    assert.ok(result.metrics.winRate !== null && result.metrics.winRate >= 0 && result.metrics.winRate <= 1);
    assert.ok(result.metrics.maxDrawdown > 0 && result.metrics.maxDrawdown <= 1);
    assert.ok(Number.isFinite(result.metrics.totalReturn));
    assert.ok(Number.isFinite(result.metrics.sharpeRatio));
  }
  assert.deepEqual(source, original);
});

test('wheel moves from a cash-secured put to a covered call and back after the shares are called away', () => {
  const result = runBacktest(bars([100, 75, 75, 95, 95, 95]), {strategy: 'wheel', dte: 1});
  assert.deepEqual(result.trades.map(trade => [trade.kind, trade.outcome]),
    [['PUT', 'assigned'], ['CALL', 'called-away'], ['PUT', 'expired']]);
  assert.equal(result.endingShares, 0);
  assert.equal(result.metrics.winRate, 2 / 3);
});

test('credit spread losses are capped by width minus credit on either side', () => {
  for (const [spreadType, end, kind] of [['bull-put', 50, 'PUT'], ['bear-call', 150, 'CALL']] as const) {
    const result = runBacktest(bars([100, end]), {strategy: 'credit-spread', dte: 1,
      initialCapital: 1_000, spreadWidth: 5, spreadType});
    const [trade] = result.trades;
    assert.equal(trade.kind, kind);
    assert.ok(Math.abs(trade.pnl - (trade.credit - 5) * 100) < 1e-8);
    assert.ok(Math.abs(result.metrics.maxDrawdown - (-trade.pnl / 1000)) < 1e-8);
    assert.equal(result.metrics.totalReturn, result.metrics.endingEquity / 1000 - 1);
  }
});

test('delta and DTE drive strike and settlement and open trades are marked at the final close', () => {
  const prices = bars([100, 102, 104, 103]);
  const base = {strategy: 'covered-call', dte: 2} as const;
  const near = runBacktest(prices, {...base, shortDelta: 0.45});
  const far = runBacktest(prices, {...base, shortDelta: 0.15});
  assert.ok(near.trades[0].shortStrike < far.trades[0].shortStrike);
  assert.equal(near.trades[0].closedOn, prices[2].date);
  const open = runBacktest(prices, {...base, dte: 10});
  assert.equal(open.trades.length, 0);
  assert.equal(open.metrics.winRate, null);
  assert.ok(open.openTrade);
  assert.equal(open.endingShares, 100);
  assert.notEqual(open.metrics.totalReturn, 0);
});

test('insufficient capital leaves the account in cash and malformed OHLCV is rejected', () => {
  const data = bars([100, 102, 101]);
  const result = runBacktest(data, {strategy: 'covered-call', initialCapital: 100, dte: 1});
  assert.equal(result.trades.length, 0);
  assert.equal(result.metrics.totalReturn, 0);
  assert.equal(result.metrics.sharpeRatio, null);
  assert.throws(() => simulateBacktest({strategy: 'wheel', bars: [data[0], data[0]]}), /one bar per date/);
  assert.throws(() => simulateBacktest({strategy: 'wheel', bars: [data[0], , data[1]]}), /Invalid bar 2/);
  assert.throws(() => simulateBacktest({strategy: 'wheel', bars: [data[0], {...data[1], high: 50}]}), /bracket/);
  assert.throws(() => simulateBacktest({strategy: 'wheel', bars: data, dte: 0}), /Days to expiration/);
});
