import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Research script
import {ladder, maxDrawdown, putPrice, strikeAt, versusAverage, weekly} from '../scripts/backtest/regime_gate_study.mjs';

const near = (a: number, b: number, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, a + ' vs ' + b);
/** Weekdays only, from Monday 2024-01-01. */
const dates = Array.from({length: 60}, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10))
  .filter(d => ![0, 6].includes(new Date(d).getUTCDay()));
const flat = (value: number) => dates.map(() => value);

test('a put at 0.25 delta has the textbook price, strike and expiry value', () => {
  near(putPrice(100, 100, .2, 1, .05), 5.573526, 1e-4);
  const strike = strikeAt(.25, 100, .2, 25 / 365, .04), bump = .01;
  near((putPrice(100 + bump, strike, .2, 25 / 365, .04) - putPrice(100 - bump, strike, .2, 25 / 365, .04)) / (2 * bump), -.25, 1e-4);
  assert.equal(putPrice(90, 100, .2, 0, .04), 10);
});

test('the signal at a close never depends on later prices', () => {
  const prices = Array.from({length: 80}, (_, i) => 100 + 5 * Math.sin(i / 6)), changed = prices.map((p, i) => i > 50 ? p * 3 : p);
  assert.deepEqual(versusAverage(changed, 20).slice(0, 51), versusAverage(prices, 20).slice(0, 51));
  assert.deepEqual(versusAverage([1, 2, 3, 2], 3), [false, false, false, true]);
  assert.deepEqual(versusAverage([1, 2, 3, 2], 3, true), [false, false, true, false]);
});

test('puts open on the first session of a week and expire on the Friday 25 days after its Monday', () => {
  const [first] = weekly(dates);
  assert.deepEqual([dates[first.entry], dates[first.expiry]], ['2024-01-08', '2024-02-02']);
});

test('the ladder books premium, loss and interest exactly', () => {
  const weeks = weekly(dates), only = weeks.map((_: unknown, k: number) => k !== 0), {entry, expiry} = weeks[0];
  const market = {dates, spot: flat(100), vol: flat(.2), rate: flat(0)}, grow = (rs: number[]) => rs.reduce((v, r) => v * (1 + r), 1);
  const years = 25 / 365, iv = .2 * (1 + .35 * .25), strike = strikeAt(.25, 100, iv, years, 0), premium = putPrice(100, strike, iv, years, 0) * .975;
  near(grow(ladder(market, weeks, only, .05)), 1 + premium / strike / 4); // Expires worthless: keeps the bid.
  const crash = {...market, spot: dates.map((_, i) => i >= expiry ? 80 : 100)};
  near(grow(ladder(crash, weeks, only, .05)), 1 + (premium - (strike - 80)) / strike / 4);
  assert.ok(entry < expiry);
  const idle = ladder({...market, rate: flat(.05)}, weeks, weeks.map(() => true), .05);
  near(idle[1], .05 / 365);
  near(maxDrawdown([.1, -.2, .05, -.1]), 1 - .8 * 1.05 * .9);
});
