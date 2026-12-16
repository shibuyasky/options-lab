import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blackScholes} from '../src/services/blackScholes.ts';
import {computePortfolioAnalytics, computePortfolioTelemetry, missingUsdUnderlyingTickers, syncedUsd,
  telemetryMarketTickers} from '../src/services/portfolioAnalytics.ts';
import type {BrokerPosition} from '../src/services/portfolioAnalytics.ts';

const now = Date.parse('2026-01-08T21:00:00Z');

test('USD snapshot uses only broker equity and reserves short puts per account',()=>{
  const account={account_id:'a',synced_at:new Date(now),balances:[{currency:'USD',cash:'100',netValue:'6082',buyingPower:'45'}],
    positions:[option('AAA',-1,-100,{strike:25,multiplier:100,putCall:'PUT'})]};
  const second={account_id:'b',synced_at:new Date(now-10000),positions:[],
    balances:[{currency:'USD',cash:'900',netValue:'1100',buyingPower:'150'}]};
  assert.deepEqual(syncedUsd([account,second,{...second,balances:[{currency:'CAD',cash:'50'}]}]),{
    netLiquidity:7182,buyingPower:195,putCollateral:2500,unreservedCash:900,
    syncedAt:new Date(now-10000).toISOString(),balancesAsOf:null,positionsAsOf:null,partial:false,incompleteAccounts:[]});
  const current=new Date(now).toISOString(), old=new Date(now-86400000).toISOString();
  const timed=syncedUsd([{...account,account:{dataFreshness:{balancesAsOf:current,positionsAsOf:old}}},
    {...second,account:{dataFreshness:{balancesAsOf:current,positionsAsOf:current}}}]);
  assert.equal(timed.balancesAsOf,current);
  assert.equal(timed.positionsAsOf,old);
  const pending={...account,balances:[{currency:'USD',cash:'900'}]};
  assert.equal(syncedUsd([pending,second]).netLiquidity,1100);
  assert.equal(computePortfolioTelemetry([pending],now).currencies[0].netLiquidity,null);
  assert.equal(syncedUsd([{...account,positions:[option('AAA',-1,-100,{putCall:'PUT'})]}]).unreservedCash,null);
  assert.equal(syncedUsd([]).putCollateral,null);
});

test('a crypto sub-account without USD balances or as-of times never blanks the equity account totals',()=>{
  const fresh=new Date(now).toISOString();
  const equityAccount={account_id:'rh',synced_at:new Date(now),account:{name:'Robinhood Individual',dataFreshness:{balancesAsOf:fresh,positionsAsOf:fresh}},
    balances:[{currency:'USD',cash:'2000',netValue:'15000',buyingPower:'2000'}],positions:[equity('GEMI',300,8430)]};
  const crypto={account_id:'rhc',synced_at:new Date(now),account:{name:'Robinhood Crypto',dataFreshness:{balancesAsOf:null,positionsAsOf:null}},
    balances:[],positions:[{kind:'crypto',ticker:'BTC',quantity:'0.1',currency:'USD'} as BrokerPosition]};
  const usd=syncedUsd([equityAccount,crypto]);
  assert.deepEqual({net:usd.netLiquidity,power:usd.buyingPower,free:usd.unreservedCash,b:usd.balancesAsOf,p:usd.positionsAsOf},
    {net:15000,power:2000,free:2000,b:fresh,p:fresh});
  for (const balances of [[{currency:'USD',cash:'0',netValue:'5'}],[{currency:'USD',cash:'0'}]])
    assert.deepEqual(syncedUsd([equityAccount,{...crypto,balances}]),usd);
  assert.equal(usd.partial,true);
  assert.deepEqual(usd.incompleteAccounts,[{id:'rhc',name:'Robinhood Crypto'}]);
  assert.equal(syncedUsd([crypto]).netLiquidity,null,'nothing to total without a USD balance');
  assert.equal(syncedUsd([crypto]).partial,false);
});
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

test('telemetry weights signed delta against SPY and rolls balances, Greeks and concentrations up by currency', () => {
  const spy: {date: string; close: number}[] = [];
  const aaa: typeof spy = [];
  let benchmarkPrice = 400;
  let assetPrice = 80;
  for (let i = 0; i < 25; i++) {
    const date = new Date(now - (24 - i) * 86_400_000).toISOString().slice(0, 10);
    const change = (i % 5 - 2) / 100;
    benchmarkPrice *= 1 + change;
    assetPrice *= 1 + 2 * change;
    spy.push({date, close: benchmarkPrice});
    aaa.push({date, close: assetPrice});
  }
  const accounts = [{account_id: 'a', positions: [
    equity('aaa', 100, 10_000),
    option('AAA', -2, -500, {strike: 101, putCall: 'PUT', multiplier: 50, impliedVolatility: .25}),
    option('AAA', -1, -300, {strike: 100}),
    option('AAA', 1, 200, {strike: 105}),
    option('AAA', -1, -100, {strike: 120, putCall: 'CALL', expiration: '2027-01-15'}),
    equity('SPY', 10, 5000), equity('CCC', 10, 3000, 'CAD'),
  ], balances: [
    {currency: 'USD', cash: '5000', netValue: '20000', buyingPower: '5000', optionsBuyingPower: '3500'},
    {currency: 'CAD', cash: '1000', buyingPower: '750'},
  ]}];
  const telemetry = computePortfolioTelemetry(accounts, now, {
    quotes: new Map([['AAA', 100], ['SPY', 500]]),
    closes: new Map([['AAA', aaa], ['SPY', spy]]),
    sectors: new Map([['AAA', 'Technology']]),
    volatilities: new Map([['AAA', .35]]),
  });
  const [cad, usd] = telemetry.currencies;
  assert.equal(usd.netLiquidity, 20_000);
  assert.equal(usd.optionsBuyingPower, 3500);
  assert.equal(usd.buyingPowerSource, 'broker-options-buying-power');
  assert.equal(usd.cashReservePct, 25);
  assert.equal(cad.netLiquidity, 4000);
  assert.equal(cad.cashReservePct, 25);
  assert.equal(cad.optionsBuyingPower, 750);
  assert.equal(cad.buyingPowerSource, 'includes-broker-buying-power');
  const positionGreeks = [
    blackScholes('PUT', {spot: 100, strike: 101, years: 1, riskFreeRate: .04, volatility: .25}),
    blackScholes('CALL', {spot: 100, strike: 100, years: 1, riskFreeRate: .04, volatility: .35}),
    blackScholes('CALL', {spot: 100, strike: 105, years: 1, riskFreeRate: .04, volatility: .35}),
    blackScholes('CALL', {spot: 100, strike: 120, years: 372 / 365, riskFreeRate: .04, volatility: .35}),
  ];
  const net = (key: 'theta' | 'vega' | 'delta') => positionGreeks.reduce((sum, values, i) =>
    sum + values[key] * (i === 2 ? 100 : -100), 0);
  closeTo(usd.dailyThetaDecay, net('theta'));
  closeTo(usd.vegaPerIvPoint, net('vega'));
  closeTo(telemetry.tickerConcentration.find(row => row.ticker === 'AAA')!.beta!, 2);
  closeTo(telemetry.betaWeightedSpyDelta!, 10 + (100 + net('delta')) * 100 * 2 / 500);
  assert.deepEqual(telemetry.missingBetaTickers, []);
  assert.deepEqual(telemetryMarketTickers(accounts), ['SPY', 'AAA']);
  const tech = telemetry.sectorConcentration.find(row => row.sector === 'Technology')!;
  assert.equal(tech.grossMarketValue, 11_100);
  closeTo(tech.concentrationPct!, 100 * 11_100 / 16_100);
  assert.deepEqual(telemetry.expirationHeatmap.map(row => [row.shortCalls, row.shortPuts, row.longContracts, row.assignmentRisk]), [
    [1, 2, 1, {high: 2, watch: 1, low: 0, unknown: 0}],
    [1, 0, 0, {high: 0, watch: 0, low: 1, unknown: 0}],
  ]);
});

test('telemetry exposes missing coverage and avoids including expired options in the heatmap', () => {
  const telemetry = computePortfolioTelemetry([
    {account_id: 'a', balances: [{currency: 'USD', cash: '3000', buyingPower: '3000'}], positions: [
      option('AAA', -2, -400, {putCall: 'PUT'}),
      option('AAA', -1, -100, {expiration: '2026-01-08'}),
    ]},
    {account_id: 'b', positions: [{...equity('BBB', 100, 0), marketValue: null}]},
  ], now);
  assert.equal(telemetry.currencies[0].netLiquidity, null);
  assert.equal(telemetry.currencies[0].optionsBuyingPower, null);
  assert.equal(telemetry.currencies[0].cashReservePct, null);
  assert.equal(telemetry.currencies[0].unestimatedOptionPositions, 2);
  assert.equal(telemetry.betaWeightedSpyDelta, null);
  assert.deepEqual(telemetry.missingBetaTickers, ['AAA', 'BBB']);
  assert.deepEqual(telemetry.expirationHeatmap.map(row => row.assignmentRisk), [{high: 0, watch: 0, low: 0, unknown: 2}]);
  assert.equal(telemetry.sectorConcentration[0].sector, 'Unknown');
});
