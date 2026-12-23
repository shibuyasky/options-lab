import test from 'node:test';
import assert from 'node:assert/strict';
type Level = {price: number; touches: number; strength: number};
type Point = {time: number; value: number};
type Marker = {time: number; position: string; shape: string; color: string; text: string};
// @ts-ignore Browser module
import {alignTradeMarkers, atr, computeEma, computeSessionVwap, defaultRange, detectSupportResistance, fitsInterval, intervalForRange, measure, toHeikinAshi, tradeSeconds} from '../public/components/chartLevels.js';

type Bar = {time: number; open: number; high: number; low: number; close: number; volume: number | null};
const DAY = 86_400, T0 = Date.parse('2026-11-02T14:30:00Z') / 1000; // 09:30 ET
const bar = (i: number, open: number, high: number, low: number, close: number, volume: number | null = 1000, step = DAY): Bar =>
  ({time: T0 + i * step, open, high, low, close, volume});

test('Heikin Ashi: close is the OHLC mean, open the prior HA midpoint, high/low bound the body', () => {
  const bars = [bar(0, 10, 12, 9, 11), bar(1, 11, 13, 10, 12), bar(2, 12, 12.5, 9.5, 10)];
  const ha = toHeikinAshi(bars);
  assert.equal(ha[0].close, (10 + 12 + 9 + 11) / 4);
  assert.equal(ha[0].open, (10 + 11) / 2);
  for (let i = 1; i < ha.length; i++) {
    const {open, high, low, close} = bars[i];
    assert.equal(ha[i].close, (open + high + low + close) / 4);
    assert.equal(ha[i].open, (ha[i - 1].open + ha[i - 1].close) / 2);
  }
  for (const [i, b] of ha.entries()) {
    assert.equal(b.high, Math.max(bars[i].high, b.open, b.close));
    assert.equal(b.low, Math.min(bars[i].low, b.open, b.close));
    assert.equal(b.time, bars[i].time, 'time and volume carry through');
  }
  assert.deepEqual(toHeikinAshi([]), []);
});

// A ~90–110 range: three swing lows near 90 and three swing highs near 110, settling at 100.
function rangeBars() {
  const closes = [100, 104, 108, 110, 107, 103, 98, 94, 90, 93, 97, 101, 105, 109, 110.3, 106, 102, 97, 93, 90.2,
    94, 99, 104, 108, 109.8, 105, 101, 96, 92, 89.9, 93, 97, 100, 101, 100];
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return bar(i, o, Math.max(c, o) + .3, Math.min(c, o) - .3, c, 1000 + i * 10);
  });
}

test('support and resistance cluster swing pivots and partition around the current price', () => {
  const bars = rangeBars();
  const {supports, resistances} = detectSupportResistance(bars, 100);
  assert.ok(supports.length >= 1 && resistances.length >= 1);
  assert.ok(supports.every((l: Level) => l.price < 100) && resistances.every((l: Level) => l.price > 100), 'support < spot < resistance');
  assert.ok(Math.abs(supports.find((l: Level) => l.touches >= 3)!.price - 89.8) < 1, 'three lows near 90 form one level');
  assert.ok(Math.abs(resistances.find((l: Level) => l.touches >= 3)!.price - 110.3) < 1, 'three highs near 110 form one level');
  for (const side of [supports, resistances]) {
    assert.ok(side.length <= 3);
    for (let i = 1; i < side.length; i++) assert.ok(Math.abs(side[i].price - 100) >= Math.abs(side[i - 1].price - 100), 'nearest first');
  }
  assert.equal(Math.max(...[...supports, ...resistances].map((l: Level) => l.strength)), 100, 'strongest level scores 100');
  const strongest = detectSupportResistance(bars, 100, {max: 1});
  assert.ok(strongest.supports[0].touches >= 3 && strongest.resistances[0].touches >= 3, 'touch count outranks single pivots');
  assert.deepEqual(detectSupportResistance(bars.slice(0, 9), 100), {supports: [], resistances: []}, 'fewer than 10 bars');
  assert.deepEqual(detectSupportResistance(bars, NaN), {supports: [], resistances: []});
  assert.ok(atr(bars) > 0);
});

test('EMA seeds with the simple average and session VWAP resets each New York day', () => {
  const bars = [10, 11, 12, 13, 14].map((c, i) => bar(i, c, c, c, c));
  const ema = computeEma(bars, 3);
  assert.deepEqual(ema.map((p: Point) => p.time), bars.slice(2).map(b => b.time));
  assert.equal(ema[0].value, 11);
  assert.equal(ema[1].value, 13 * .5 + 11 * .5);
  assert.deepEqual(computeEma(bars, 6), []);
  const minute = 60;
  const intraday = [bar(0, 10, 12, 8, 10, 100, minute), bar(1, 10, 13, 10, 13, 300, minute), bar(2, 13, 13, 13, 13, null, minute),
    {...bar(0, 50, 50, 50, 50, 10), time: T0 + DAY}];
  const vwap = computeSessionVwap(intraday);
  assert.equal(vwap[0].value, 10);
  assert.equal(vwap[1].value, (10 * 100 + 12 * 300) / 400);
  assert.equal(vwap[2].value, vwap[1].value, 'a bar without volume carries the value');
  assert.equal(vwap[3].value, 50, 'next session starts over');
});

test('trade markers snap to the enclosing bar, count out-of-range trades and format ET confirmation times', () => {
  const hour = 3600, bars = Array.from({length: 6}, (_, i) => bar(i, 10, 11, 9, 10, 100, hour));
  const at = (h: number, m = 0) => new Date((T0 + h * hour + m * 60) * 1000).toISOString();
  const trades = [{confirmedAt: at(2, 17), side: 'sell', label: 'Sell PUT', action: 'Sold to open', contract: 'PUT 2026-12-18 $95', price: 1.2, contracts: 2},
    {confirmedAt: at(5, 59), side: 'buy', action: 'Closed', pnl: 80}, {confirmedAt: at(-3), side: 'sell'}, {confirmedAt: at(-1), side: 'sell'},
    {confirmedAt: at(7), side: 'buy'}, {confirmedAt: 'not a date'}];
  const {markers, details, earlier, later} = alignTradeMarkers(trades, bars);
  assert.deepEqual(markers.map((m: Marker) => m.time), [bars[2].time, bars[5].time], 'exact bar times, ascending');
  assert.deepEqual([earlier, later], [2, 1]);
  assert.deepEqual([markers[0].position, markers[0].shape, markers[1].position], ['aboveBar', 'arrowDown', 'belowBar']);
  assert.ok(markers.every((m: Marker) => typeof m.color === 'string' && m.text));
  const fill = details.get(bars[2].time)![0];
  assert.equal(fill.confirmed, 'Nov 2, 2026, 11:47 AM ET');
  assert.deepEqual([fill.price, fill.contracts, fill.pnl], [1.2, 2, null]);
  assert.equal(details.get(bars[5].time)![0].pnl, 80);
  assert.equal(tradeSeconds({tradedOn: '2026-12-11'}), Date.parse('2026-12-11T16:00:00Z') / 1000, 'date-only is midday New York');
  assert.deepEqual(alignTradeMarkers([{tradedOn: '2026-12-11'}], []).earlier, 1);
});

test('interval and range rules, and the measure ruler', () => {
  assert.equal(defaultRange('1m'), '1d');
  assert.equal(defaultRange('4h'), '3m');
  assert.equal(defaultRange('1d'), '6m');
  assert.ok(fitsInterval('5m', '1m') && !fitsInterval('5m', '3m') && !fitsInterval('1d', '5d') && fitsInterval('1mo', '5y'));
  assert.equal(intervalForRange('1y', '5m'), '1d', '5-minute bars cannot span a year');
  assert.equal(intervalForRange('5d', '1h'), '1h', 'an interval that fits is kept');
  assert.equal(intervalForRange('5y', '1h'), '1wk');
  const m = measure({price: 100, time: 0, logical: 3}, {price: 104.5, time: 2 * DAY + 3 * 3600, logical: 9});
  assert.deepEqual([m.change, m.pct, m.bars, m.elapsed], [4.5, 4.5, 6, '2d 3h']);
  assert.equal(measure({price: 10, time: 0, logical: 0}, {price: 9, time: 1800, logical: 30}).elapsed, '30m');
});

test('S&R prefers levels within 18% of the visible price window and falls back when none exist', () => {
  // A far-off swing low at ~$40 early on, then swings around $100.
  const bars: Bar[] = Array.from({length: 120}, (_, i) => {
    const mid = i < 20 ? 40 + 6 * Math.sin(i / 2) : 100 + 6 * Math.sin(i / 3);
    return {time: T0 + i * DAY, open: mid, high: mid + 1, low: mid - 1, close: mid + .2, volume: 1000};
  });
  const all = detectSupportResistance(bars, 101);
  assert.ok(all.supports.some((l: Level) => l.price < 60));
  const near = detectSupportResistance(bars, 101, {near: {low: 93, high: 108}});
  assert.ok(near.supports.length > 0 && near.supports.every((l: Level) => l.price >= 93 * .82));
  // Nothing within the window on a side: keep what there is instead of inventing levels.
  assert.deepEqual(detectSupportResistance(bars, 101, {near: {low: 300, high: 320}}).supports, all.supports);
});

test('Live broker fills become chart markers that never claim a time of day', async () => {
  // @ts-ignore Browser module
  const {fillMarkers, liveFills} = await import('../public/liveFills.js');
  const day = new Date(T0 * 1000).toISOString().slice(0, 10);
  const fill = (trade: object, source = 'broker') => ({source, tradedOn: day, trade: {ticker: 'AMD', side: 'PUT', strike: 95, expiration: '2026-12-18', contracts: 2, price: 1.2, realizedPnl: null, ...trade}});
  const entries = [fill({action: 'Sold to open'}), fill({action: 'Bought to close', price: .4, realizedPnl: 160}), fill({action: 'Bought shares', side: 'SHARES', shares: 200, contracts: null}),
    fill({action: 'Voided'}), fill({action: 'Holdings change'}), fill({action: 'constructor'}), fill({action: 'Sold to open', ticker: 'KO'}), fill({action: 'Sold to open'}, 'proposal'), {source: 'manual', tradedOn: day, trade: null}];
  const marks = fillMarkers(entries, 'AMD');
  assert.deepEqual(marks.map((m: {side: string; label: string; contract: string; breakeven: number | null; pnl: number | null}) => [m.side, m.label, m.contract, m.breakeven, m.pnl]),
    [['sell', 'Sell PUT', 'PUT 2026-12-18 $95.00', 93.8, null], ['buy', 'Close', 'PUT 2026-12-18 $95.00', null, 160], ['buy', 'Buy shares', '200 shares', null, null]]);
  const {details} = alignTradeMarkers(marks, [bar(0, 10, 11, 9, 10, 100, 86_400)]);
  assert.match([...details.values()][0][0].confirmed, /^[A-Z][a-z]{2} \d+, \d{4} · time not recorded$/);

  let redraws = 0, fail = false;
  const live = liveFills(async () => { if (fail) throw Error('offline'); return {data: {entries}}; }, () => redraws++);
  await live.load();
  fail = true;
  await live.load();
  assert.deepEqual([live.markers('AMD').length, redraws], [3, 1], 'a failed reload keeps the markers');
  live.clear();
  assert.equal(live.markers('AMD').length, 0, 'signing out removes them');
});
