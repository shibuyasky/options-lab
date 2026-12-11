import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import * as client from '../public/components/wheelScore.js';
import * as server from '../src/services/wheelScore.ts';
import {autopilotInput, runAutopilot} from '../src/services/autopilot.ts';
import {marketDataEngine} from '../src/services/marketDataEngine.ts';
import type {BrokerPortfolio} from '../src/services/portfolioAnalytics.ts';

const now = Date.parse('2026-12-10T16:00:00Z');
const liquid = {spreadPct: 3, openInterest: 500, volume: 100};
const score = (absDelta: number, return30dPct: number | null, extra: Partial<typeof liquid> = {}) =>
  server.wheelScore({absDelta, return30dPct, ...liquid, ...extra});
const close = (actual: number | null | undefined, expected: number | null, label = '') =>
  assert.ok(Math.abs((actual ?? NaN) - (expected ?? NaN)) < 1e-6, label + ' ' + actual + ' != ' + expected);
const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z])/).length;

test('30-day return follows (Credit / Collateral) * (30 / DTE) * 100 and keeps the raw contract return', () => {
  assert.equal(server.contractReturnPct(250, 5000), 5);
  assert.equal(server.return30dPct(250, 5000, 30), 5);
  assert.equal(server.return30dPct(250, 5000, 15), 10);
  assert.equal(server.return30dPct(250, 5000, 0), null);
  assert.equal(server.return30dPct(250, 0, 30), null);
  assert.equal(server.spreadPct(1, 1.1)?.toFixed(4), (200 * .1 / 2.1).toFixed(4));
  assert.equal(server.spreadPct(1.2, 1), null);
});

test('safety delta band favors 0.15-0.30 and penalizes anything above 0.30', () => {
  assert.equal(score(.15, 7).score, 100);
  assert.equal(score(.30, 7).score, 100);
  assert.ok(score(.10, 7).score < 100 && score(.10, 7).score >= 90);
  assert.ok(score(.35, 7).score < score(.30, 7).score);
  assert.ok(score(.40, 7).score < score(.35, 7).score);
  assert.deepEqual(score(.35, 7).flags, ['assignment-risk']);
  assert.equal(score(.44, 7).parts.delta, 0);
});

test('capital efficiency rewards 5-10% per 30 days, zeroes at half the floor and tapers rich premium', () => {
  for (const pct of [5, 7.5, 10]) assert.equal(score(.2, pct).parts.efficiency, 45);
  assert.equal(score(.2, 2.5).parts.efficiency, 0);
  assert.equal(score(.2, 15).parts.efficiency, 20);
  assert.equal(score(.2, 40).parts.efficiency, 15);
  assert.ok(score(.2, 2.5).score < server.GOOD_SCORE, 'half the target yield is never Good, even with ideal delta and liquidity');
  assert.ok(score(.2, 4).score >= server.GOOD_SCORE);
  assert.ok(score(.2, 15).flags.includes('rich-yield'));
  assert.ok(score(.2, null).flags.includes('poor-yield'));
});

test('liquidity check penalizes wide spreads and low open interest or volume', () => {
  assert.equal(score(.2, 7).parts.liquidity, 20);
  assert.ok(score(.2, 7, {spreadPct: 15}).score < score(.2, 7).score);
  assert.equal(score(.2, 7, {spreadPct: 30}).parts.liquidity, 10);
  assert.ok(score(.2, 7, {spreadPct: 30}).flags.includes('wide-spread'));
  assert.ok(score(.2, 7, {openInterest: 3, volume: 0}).flags.includes('low-liquidity'));
  assert.equal(score(.2, 7, {openInterest: 3, volume: 0}).parts.liquidity, 10);
  assert.ok(server.wheelScore({absDelta: .2, return30dPct: 7, spreadPct: null, openInterest: null, volume: null}).flags.includes('no-quote'));
});

test('browser and server scores are identical across the input grid', () => {
  for (const absDelta of [0, .05, .14, .15, .22, .30, .31, .36, .5, NaN])
    for (const return30dPct of [null, 0, 1, 2.5, 3, 4.99, 5, 8, 10, 10.5, 14, 30])
      for (const spreadPct of [null, 0, 4, 5, 12, 25, 40])
        for (const [openInterest, volume] of [[null, null], [0, 0], [9, 1], [10, 24], [100, 25]]) {
          const input = {absDelta, return30dPct, spreadPct, openInterest, volume};
          assert.deepEqual(client.wheelScore(input), server.wheelScore(input), JSON.stringify(input));
        }
  assert.equal(client.return30dPct(123, 4567, 23), server.return30dPct(123, 4567, 23));
  assert.equal(client.GOOD_SCORE, server.GOOD_SCORE);
});

const quote = (strike: number, bid: number, ask: number, delta: number, extra: Record<string, unknown> = {}) => ({
  symbol: 'ABC' + strike, expiration: '2027-01-09', strike, bid, ask, delta, multiplier: 100,
  quoteAt: new Date(now).toISOString(), openInterest: 400, volume: 60, ...extra,
});
const chain = {symbol: 'ABC', spot: 100, dataSource: 'live', provider: 'Test', expiration: '2027-01-09',
  puts: [quote(95, 5.10, 5.20, -.24), quote(90, .90, 1.50, -.12, {openInterest: 4, volume: 0}), quote(97, 3.5, 3.6, -.33)],
  calls: [quote(105, 2.60, 2.70, .22), quote(110, .40, .80, .08)]};

test('rated contracts reuse the CSP quote checks, cap failures at 44 and pick best and worst with reasons', () => {
  const rows = client.rateContracts(chain, 'PUT', now);
  assert.deepEqual(rows.map((r: {strike: number}) => r.strike), [95, 97, 90]);
  const [top] = rows;
  close(top.monthly, server.return30dPct(top.premium, top.collateral, top.dte));
  close(top.actual, server.contractReturnPct(top.premium, top.collateral));
  for (const row of rows) if (row.reasons.length) assert.ok(row.score <= 44);
  const {best, worst} = client.pickBestWorst(rows);
  assert.equal(best.strike, 95);
  assert.ok(best.score >= client.GOOD_SCORE);
  assert.equal(worst.strike, 90);
  const why = client.explainBest(best, 'PUT');
  assert.equal(sentences(why), 2, why);
  assert.match(why, /per 30 days, inside the 5–10% target/);
  const avoid = client.explainWorst(worst, 'PUT');
  assert.equal(sentences(avoid), 2, avoid);
  assert.match(avoid, /bid-ask spread|open interest/);
  assert.equal(client.pickBestWorst(client.rateContracts({...chain, dataSource: 'simulated'}, 'PUT', now)).best, null);
});

test('outcome preview covers flat, assigned and sharp adverse moves in dollars', () => {
  const [put] = client.rateContracts(chain, 'PUT', now);
  const [flat, assigned, adverse] = client.outcomeScenarios(put, 'PUT', 100);
  close(flat.pnl, 510);
  close(assigned.pnl, 510);
  assert.match(assigned.detail, /\$89\.90 per share/);
  close(adverse.pnl, 510 - (95 - 80) * 100);
  const [call] = client.rateContracts(chain, 'CALL', now);
  const calls = client.outcomeScenarios(call, 'CALL', 100);
  [260, 260 + 500, 260 - 2000].forEach((expected, i) => close(calls[i].pnl, expected, calls[i].key));
});

test('Autopilot put scans rank by Wheel quality and carry both return figures', async () => {
  const asOf = new Date(now).toISOString();
  const account: BrokerPortfolio = {account_id: 'a', account: {dataFreshness: {balancesAsOf: asOf, positionsAsOf: asOf}}, synced_at: asOf,
    balances: [{currency: 'USD', cash: '50000', buyingPower: '50000', netValue: '150000'}], positions: []};
  const row = (strike: number, bid: number, ask: number, delta: number) => ({
    symbol: 'AAPL270108P' + String(strike * 1000).padStart(8, '0'), kind: 'PUT' as const, strike, expiration: '2027-01-08', iv: .3,
    bid, ask, mark: (bid + ask) / 2, openInterest: 150, volume: 75, last: bid, delta, deltaSource: 'reported', gamma: null, theta: null,
    vega: null, rho: null, itm: false, otm: true, pop: null});
  const engine: typeof marketDataEngine = {...marketDataEngine, async chain(symbol) {
    assert.ok(symbol);
    return {symbol, expiration: '2027-01-08', dataSource: 'live', provider: 'Test', spot: 100, marketState: 'open', asOf, retrievedAt: asOf,
      expirations: [{date: '2027-01-08', dte: 29, type: 'weekly'}], calls: [],
      puts: [row(88, .60, .66, -.13), row(95, 5.10, 5.30, -.27), row(93, 2.30, 2.45, -.25)]};
  }};
  const result = await runAutopilot(autopilotInput.parse({preset: 'puts', symbols: ['AAPL']}), [account], engine, now);
  const [proposal] = result.proposals;
  assert.equal(proposal.legs[0].strike, 95);
  assert.ok(proposal.wheel!.score >= server.GOOD_SCORE);
  close(proposal.wheel!.contractReturnPct, server.contractReturnPct(510, 9500));
  close(proposal.wheel!.return30dPct, server.return30dPct(510, 9500, proposal.dte));
  assert.equal(proposal.checks.find(check => check.code === 'wheel_quality')?.status, 'pass');
  assert.match(result.message, /Wheel quality score/);
});
