import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blackScholes} from '../src/services/blackScholes.ts';
import {computePortfolioAnalytics, missingUsdUnderlyingTickers} from '../src/services/portfolioAnalytics.ts';
import type {BrokerPosition} from '../src/services/portfolioAnalytics.ts';

const now = Date.parse('2026-01-08T21:00:00Z');
const expiration = '2027-01-08';
const equity = (ticker: string, quantity: number, marketValue: number, currency = 'USD'): BrokerPosition =>
  ({kind: 'stock', ticker, quantity, marketValue, currency});
const option = (ticker: string, quantity: number, marketValue: number, fields: Partial<BrokerPosition> = {}): BrokerPosition =>
  ({kind: 'option', ticker, quantity, marketValue, currency: 'USD', strike: 100, expiration, putCall: 'CALL', ...fields});
const closeTo = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} vs ${expected}`);

test('nets signed option Greeks and share delta and uses absolute position values for concentration', () => {
  const metrics = computePortfolioAnalytics([{account_id: 'a', positions: [
    equity('AAA', 150, 15_000), option('aaa', -2, -1_000, {multiplier: 50}),
    option('AAA', 1, 300, {putCall: 'PUT'}), equity('BBB', -10, -1_000), equity('CCC', 10, 50_000, 'CAD'),
  ]}], now);
  const [aaa, bbb] = metrics.holdings.filter(holding => holding.currency === 'USD');
  const usd = metrics.currencies.find(group => group.currency === 'USD')!;
  const inputs = {spot: 100, strike: 100, years: 1, volatility: 0.3, riskFreeRate: 0.04};
  const call = blackScholes('CALL', inputs);
  const put = blackScholes('PUT', inputs);
  closeTo(aaa.greeks.delta, 150 - 100 * call.delta + 100 * put.delta);
  closeTo(usd.greeks.delta, 140 - 100 * call.delta + 100 * put.delta);
  for (const greek of ['gamma', 'theta', 'vega'] as const) closeTo(usd.greeks[greek], 100 * (put[greek] - call[greek]));
  assert.equal(usd.grossMarketValue, 17_300);
  closeTo(aaa.concentrationPct!, 100 * 16_300 / 17_300);
  closeTo(bbb.concentrationPct!, 100 * 1_000 / 17_300);
  assert.equal(metrics.holdings.find(holding => holding.ticker === 'CCC')?.concentrationPct, 100);
  assert.equal(aaa.estimatedOptionPositions, 2);
});

test('coverage and collateral stay within the account and alerts distinguish near strike from ITM', () => {
  const metrics = computePortfolioAnalytics([
    {account_id: 'shares', positions: [equity('AAA', 150, 15_000)], balances: [
      {currency: 'USD', cash: '10000', buyingPower: '10000', netValue: '25000', marginDebit: '0'},
    ]},
    {account_id: 'options', positions: [equity('AAA', 50, 5000), option('AAA', -2, -500, {strike: 102, multiplier: 40}),
      option('AAA', -1, -100, {strike: 99}), option('AAA', -1, -20, {strike: 98, expiration: '2025-12-01'}),
      option('AAA', -1, -100, {strike: 90, putCall: 'PUT'})], balances: [
      {currency: 'USD', cash: '2000', buyingPower: '2500', netValue: '6500', marginDebit: '500'},
    ]},
  ], now);
  assert.deepEqual(metrics.coverage, {longShares: 200, coveredShares: 50, uncoveredShares: 150,
    shortCallShares: 280, uncoveredCallShares: 230, coveredSharesPct: 25, uncoveredSharesPct: 75});
  assert.deepEqual(metrics.assignmentAlerts.map(alert => [alert.accountId, alert.strike, alert.severity]),
    [['options', 99, 'high'], ['options', 102, 'watch']]);
  const {capital} = metrics.currencies[0];
  assert.equal(capital.reservedCash, 2_000);
  assert.equal(capital.shortPutCollateralShortfall, 7_000);
  closeTo(capital.cashUtilizationPct!, 100 * 2_000 / 12_000);
  closeTo(capital.marginUtilizationPct!, 100 * 500 / 31_500);
});

test('option-only and legacy accounts expose missing inputs and can use a broker quote', () => {
  const accounts = [{account_id: 'legacy', positions: [option('AAA', -1, -100), option('BBB', -1, -200)],
    balances: [{currency: 'USD', cash: '500'}]}];
  assert.deepEqual(missingUsdUnderlyingTickers(accounts, now), ['AAA', 'BBB']);
  const metrics = computePortfolioAnalytics(accounts, now, new Map([['AAA', 102]]));
  assert.equal(metrics.holdings.find(holding => holding.ticker === 'BBB')?.unestimatedOptionPositions, 1);
  assert.equal(metrics.assignmentAlerts[0].ticker, 'AAA');
  assert.ok(metrics.currencies[0].greeks.gamma < 0);
  assert.ok(metrics.currencies[0].greeks.theta > 0);
  assert.ok(metrics.currencies[0].greeks.vega < 0);
  assert.equal(metrics.currencies[0].capital.marginUtilizationPct, null);
});
