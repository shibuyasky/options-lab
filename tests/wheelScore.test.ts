import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import * as client from '../public/components/wheelScore.js';
// @ts-ignore Browser ES module
import * as clientPlaybook from '../public/components/coveredCallPlaybook.js';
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
  asOf:new Date(now).toISOString(), retrievedAt:new Date(now).toISOString(),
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
  assert.match(why, /per 30 days/);
  assert.doesNotMatch(why + client.explainWorst(worst, 'PUT'), /5–10%|5% floor|target/, 'no yield-target copy under the IV Rank gate');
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

test('called-away covered-call outcome is measured against the original cost basis when given', () => {
  const [call] = client.rateContracts(chain, 'CALL', now);
  const spotBased = client.outcomeScenarios(call, 'CALL', 100)[1];
  assert.equal(spotBased.basis, 'spot');
  assert.match(spotBased.title, /today’s price/);
  // Bought at $90: called away at the strike also realizes the gain from 90, not from today's 100.
  const above = client.outcomeScenarios(call, 'CALL', 100, .2, 90)[1];
  close(above.pnl, call.premium + (call.strike - 90) * 100);
  assert.equal(above.basis, 'cost');
  assert.match(above.title, /cost basis/);
  assert.match(above.detail, /\$90\.00 cost basis/);
  // Underwater basis: the loss versus basis must show, not a gain versus today.
  const under = client.outcomeScenarios(call, 'CALL', 100, .2, call.strike + 20)[1];
  close(under.pnl, call.premium - 20 * 100);
  assert.match(under.detail, /share loss/);
  for (const ignored of [0, -5, NaN, null]) assert.equal(client.outcomeScenarios(call, 'CALL', 100, .2, ignored)[1].basis, 'spot');
  // Flat and adverse scenarios stay mark-to-market from today.
  const flat = client.outcomeScenarios(call, 'CALL', 100);
  const withBasis = client.outcomeScenarios(call, 'CALL', 100, .2, 90);
  close(withBasis[0].pnl, flat[0].pnl);
  close(withBasis[2].pnl, flat[2].pnl);
});

test('Autopilot put scans rank gate passers by Wheel Score v2 and carry both return figures', async () => {
  const asOf = new Date(now).toISOString();
  const account: BrokerPortfolio = {account_id: 'a', account: {dataFreshness: {balancesAsOf: asOf, positionsAsOf: asOf}}, synced_at: asOf,
    balances: [{currency: 'USD', cash: '50000', buyingPower: '50000', netValue: '150000'}], positions: []};
  const row = (strike: number, bid: number, ask: number, delta: number) => ({
    symbol: 'AAPL270108P' + String(strike * 1000).padStart(8, '0'), kind: 'PUT' as const, strike, expiration: '2027-01-08', iv: .3,
    bid, ask, mark: (bid + ask) / 2, openInterest: 150, volume: 75, last: bid, delta, deltaSource: 'reported', gamma: null, theta: null,
    vega: null, rho: null, itm: false, otm: true, pop: null, quoteAt: asOf});
  const engine: typeof marketDataEngine = {...marketDataEngine, async chain(symbol) {
    assert.ok(symbol);
    return {symbol, expiration: '2027-01-08', dataSource: 'live', provider: 'Test', spot: 100, marketState: 'open', asOf, retrievedAt: asOf,
      expirations: [{date: '2027-01-08', dte: 29, type: 'weekly'}], calls: [],
      puts: [row(88, .60, .66, -.13), row(95, 5.10, 5.30, -.27), row(93, 2.30, 2.45, -.25)]};
  }, async overview() {
    // Wheel proposals need a non-simulated IV Rank inside 30–70.
    return {marketState: 'open', dataSource: 'live', retrievedAt: asOf,
      quotes: [{symbol: 'AAPL', price: 100, asOf, bid: 99, ask: 101, provider: 'Test', dataSource: 'live',
        marketState: 'open', previousClose: 100, dayLow: 98, dayHigh: 102, netChange: 0, pctChange: 0,
        volume: 10, analyticsSource: 'delayed', sparklineSource: 'delayed',
        iv30: 30, hv30: 19, ivRank: 50, ivPercentile: null, ivHistoryDays: 0,
        expectedMove: null, earnings: {date: null, status: 'unavailable'}, sparkline: []}]};
  }};
  const result = await runAutopilot(autopilotInput.parse({preset: 'puts', symbols: ['AAPL']}), [account], engine, now);
  const [proposal] = result.proposals;
  assert.equal(proposal.legs[0].strike, 95);
  assert.ok(proposal.wheel!.score >= server.GOOD_SCORE);
  close(proposal.wheel!.contractReturnPct, server.contractReturnPct(510, 9500));
  close(proposal.wheel!.return30dPct, server.return30dPct(510, 9500, proposal.dte));
  assert.equal(proposal.checks.find(check => check.code === 'wheel_quality')?.status, 'pass');
  assert.match(result.message, /pass the strict gate, highest Wheel Score first/);
  // The five factors travel with the card, judged on this account: 9,500 of 150,000 and of 50,000 free cash.
  const {v2} = proposal.wheel!, parts = Object.values(v2.factorBreakdown);
  assert.equal(v2.version, 2);
  assert.equal(parts.length, 5);
  assert.ok(parts.every(part => part.weight > 0 && part.score >= 0 && part.score <= 100));
  assert.equal(v2.wheelScore, Math.round(parts.reduce((sum, part) => sum + part.score * part.weight, 0)));
  assert.deepEqual([v2.factorBreakdown.portfolioFit.score, v2.factorBreakdown.ivEdge.known, v2.disqualified], [100, true, []]);
  const full = await runAutopilot(autopilotInput.parse({preset: 'puts', symbols: ['AAPL']}),
    [{...account, positions: [{kind: 'stock', ticker: 'AAPL', quantity: 400, currency: 'USD', marketValue: 40000}]}], engine, now);
  assert.ok(full.proposals[0].wheel!.v2.factorBreakdown.portfolioFit.score < 100, 'shares already held count');
});

// ---------------------------------------------------------------------------------------------
// Covered Call Ceiling & Roll Playbook
// ---------------------------------------------------------------------------------------------
type Call = server.PlaybookCall & {strike: number};
const cc = (over: Partial<Call> = {}): Call => ({
  strike: 110, expiration: '2027-01-15', dte: 30, delta: 0.28, bid: 2.4, ask: 2.6, premium: 240,
  intrinsic: 0, iv: 0.32, score: 80, reasons: [], ...over,
});

test('playbook formulas: Effective Break-Even = Cost Basis (or Spot) - Premium, FOMO Point = Strike + Premium', () => {
  assert.equal(server.effectiveBreakEven(100, 2.4), 97.6);
  assert.equal(server.fomoPoint(110, 2.4), 112.4);
  assert.equal(server.effectiveBreakEven(0, 2.4), null);
  assert.equal(server.effectiveBreakEven(100, NaN), null);
  assert.equal(server.fomoPoint(110, -1), null);
  assert.equal(server.premiumPerShare({premium: 240}), 2.4);
  assert.equal(server.premiumPerShare({premium: null}), null);
  const withCost = server.ceilingPlan(cc(), {costBasis: 95, spot: 104});
  assert.equal(withCost.basisSource, 'cost');
  close(withCost.breakEven, 95 - 2.4);
  close(withCost.fomo, 110 + 2.4);
  close(withCost.upsidePct, 100 * 6 / 104);
  const fallback = server.ceilingPlan(cc(), {costBasis: null, spot: 104});
  assert.equal(fallback.basisSource, 'spot');
  close(fallback.breakEven, 104 - 2.4);
  assert.equal(server.ceilingPlan(cc(), {}).breakEven, null);
});

test('IV quality: <20% Low IV (Skip), 20-65% Healthy IV (Prime), >65% Elevated IV (Caution)', () => {
  assert.equal(server.ivQuality(0.1999)?.label, 'Low IV (Skip)');
  assert.equal(server.ivQuality(0.20)?.label, 'Healthy IV (Prime)');
  assert.equal(server.ivQuality(0.65)?.label, 'Healthy IV (Prime)');
  assert.equal(server.ivQuality(0.6501)?.label, 'Elevated IV (Caution)');
  assert.equal(server.ivQuality(null), null);
  assert.equal(server.ivQuality(-0.1), null);
});

test('intrinsic = max(0, Spot - Strike) and extrinsic = max(0, Mark - Intrinsic)', () => {
  assert.equal(server.callIntrinsic(105, 100), 5);
  assert.equal(server.callIntrinsic(95, 100), 0);
  assert.equal(server.callIntrinsic(null, 100), null);
  assert.equal(server.optionMark(5, 5.5), 5.25);
  assert.equal(server.optionMark(5, null), 5);
  assert.equal(server.optionMark(0, 5.5), null);
  // Spot 105, strike 100, mark 5.125: 0.125 of time value (exact in binary).
  assert.equal(server.extrinsicPerShare({strike: 100, spot: 105, bid: 5, ask: 5.25}), 0.125);
  assert.equal(server.extrinsicPerShare({strike: 100, spot: 105, bid: 4.5, ask: 4.75}), 0);
  assert.equal(server.extrinsicPerShare({strike: 100, spot: 105, bid: 0, ask: 5.5}), null);
});

test('ITM guardrails: HIGH early-assignment risk at DTE <= 2 or extrinsic < $0.15/sh', () => {
  const itm = (over: Partial<Call>) => cc({strike: 100, intrinsic: 5, bid: 6, ask: 6.5, dte: 20, ...over});
  assert.equal(server.rollGuardrail(itm({bid: 5, ask: 5.25}))?.key, 'assignment-risk'); // 0.125 extrinsic
  assert.equal(server.rollGuardrail(itm({dte: 2}))?.key, 'assignment-risk');
  assert.equal(server.rollGuardrail(itm({dte: 0}))?.key, 'assignment-risk');
  assert.equal(server.rollGuardrail(itm({bid: 5.25, ask: 5.25}))?.key, 'roll'); // 0.25 extrinsic
  assert.equal(server.rollGuardrail(itm({bid: 5.125, ask: 5.25}))?.key, 'roll'); // 0.1875 extrinsic
  // Spot and strike are enough when intrinsic is not precomputed.
  assert.equal(server.rollGuardrail({strike: 100, spot: 105, bid: 5, ask: 5.25, dte: 20})?.key, 'assignment-risk');
  // A missing bid is not evidence that time value is gone.
  assert.equal(server.rollGuardrail(itm({bid: 0, ask: 5.5}))?.key, 'roll');
});

test('ITM guardrails: WAIT when DTE > 45, otherwise roll up and out for a credit and never down', () => {
  const itm = (dte: number) => cc({strike: 100, intrinsic: 5, bid: 7, ask: 7.5, dte});
  assert.equal(server.rollGuardrail(itm(46))?.key, 'wait');
  assert.match(server.rollGuardrail(itm(46))!.detail, /net debit/);
  const roll = server.rollGuardrail(itm(45))!;
  assert.equal(roll.key, 'roll');
  assert.match(roll.detail, /up and out to 21–45 DTE for a net credit/);
  assert.match(roll.detail, /Don't roll down in strike for upfront cash/);
  assert.equal(server.rollGuardrail(itm(3))?.key, 'roll');
  // Assignment risk outranks the wait rule.
  assert.equal(server.rollGuardrail(cc({strike: 100, intrinsic: 5, bid: 5, ask: 5.1, dte: 60}))?.key, 'assignment-risk');
  // Out of the money or unknown moneyness: no guardrail.
  assert.equal(server.rollGuardrail(cc()), null);
  assert.equal(server.rollGuardrail(cc({intrinsic: null, spot: null, dte: 1})), null);
  const order = server.rollChecks([cc(), itm(60), itm(30), cc({strike: 100, intrinsic: 5, bid: 5, ask: 5.1, dte: 10})]);
  assert.deepEqual(order.map(c => c.guardrail.key), ['assignment-risk', 'roll', 'wait']);
});

test('standard monthly = third Friday', () => {
  assert.equal(server.isStandardMonthly('2027-01-15'), true);
  assert.equal(server.isStandardMonthly('2026-12-18'), true);
  assert.equal(server.isStandardMonthly('2027-01-08'), false);
  assert.equal(server.isStandardMonthly('2027-01-22'), false);
  assert.equal(server.isStandardMonthly('2027-02-30'), false);
  assert.equal(server.isStandardMonthly(undefined), false);
});

test('ceiling presets: Low 0.45, Medium 0.28, High 0.16 from OTM 21-45 DTE calls with a bid', () => {
  assert.deepEqual(server.CEILINGS.map(c => [c.key, c.targetDelta]), [['low', 0.45], ['medium', 0.28], ['high', 0.16]]);
  const rows = [
    cc({strike: 102, delta: 0.47}), cc({strike: 101, delta: 0.52}),
    cc({strike: 110, delta: 0.29}), cc({strike: 108, delta: 0.33}),
    cc({strike: 118, delta: 0.15}), cc({strike: 125, delta: 0.05}),
    cc({strike: 103, delta: 0.45, dte: 14}), cc({strike: 104, delta: 0.45, dte: 46}),
    cc({strike: 99, delta: 0.45, intrinsic: 1}), cc({strike: 111, delta: 0.28, bid: 0, premium: 0}),
  ];
  const [low, medium, high] = server.selectCeilings(rows);
  assert.equal(low.row?.strike, 102);
  assert.equal(medium.row?.strike, 110);
  assert.equal(high.row?.strike, 118);
  assert.ok(server.selectCeilings([]).every(c => c.row === null));
});

test('ceilings: one call per ceiling, quote-clean calls first, monthly expirations preferred', () => {
  const [low, medium, high] = server.selectCeilings([cc({strike: 112, delta: 0.20}),
    cc({strike: 109, delta: 0.28, reasons: ['Quote older than 20 minutes']}), cc({strike: 110, delta: 0.31})]);
  assert.equal(low.row, null);
  assert.equal(medium.row?.strike, 110);
  assert.equal(high.row?.strike, 112);
  // Weekly with an exact delta loses to a monthly 0.02 away, but not to one 0.05 away.
  const weekly = cc({strike: 111, delta: 0.28, expiration: '2027-01-22', dte: 37});
  assert.equal(server.selectCeilings([weekly, cc({strike: 112, delta: 0.26})])[1].row?.strike, 112);
  assert.equal(server.selectCeilings([weekly, cc({strike: 113, delta: 0.23})])[1].row?.strike, 111);
  assert.equal(server.ceilingPlan(cc()).monthly, true);
});

test('browser and server playbooks are identical', () => {
  for (const name of ['CEILING_DTE', 'CEILING_TOLERANCE', 'MONTHLY_DELTA_ALLOWANCE', 'CEILINGS', 'IV_BANDS', 'ASSIGNMENT_RISK', 'ROLL_WAIT_DTE'] as const)
    assert.deepEqual(clientPlaybook[name], server[name], name);
  for (const iv of [null, -1, 0, .1999, .2, .5, .65, .6501, 2]) assert.deepEqual(clientPlaybook.ivQuality(iv), server.ivQuality(iv));
  const grid: Call[] = [];
  for (const strike of [95, 100, 105])
    for (const spot of [null, 100, 102.5])
      for (const dte of [0, 2, 3, 21, 45, 46])
        for (const [bid, ask] of [[0, 1], [2.4, 2.6], [2.5, null], [3, 3.1]] as [number, number | null][])
          for (const delta of [0.12, 0.16, 0.27, 0.31, 0.45, 0.6])
            for (const expiration of ['2027-01-15', '2027-01-22'])
              grid.push({strike, spot, dte, bid, ask, delta, expiration, premium: bid * 100, iv: 0.3, score: Math.round(strike * delta)});
  for (const row of grid) {
    assert.deepEqual(clientPlaybook.rollGuardrail(row), server.rollGuardrail(row), JSON.stringify(row));
    assert.equal(clientPlaybook.extrinsicPerShare(row), server.extrinsicPerShare(row));
    for (const costBasis of [null, 90]) assert.deepEqual(clientPlaybook.ceilingPlan(row, {costBasis, spot: row.spot}), server.ceilingPlan(row, {costBasis, spot: row.spot}));
  }
  assert.deepEqual(clientPlaybook.selectCeilings(grid), server.selectCeilings(grid));
  assert.deepEqual(clientPlaybook.rollChecks(grid), server.rollChecks(grid));
});
test('roll comparator buys back at the ask, sells later 21-45 DTE calls at the bid and never rolls down', () => {
  const current = cc({strike: 100, expiration: '2026-12-18', dte: 6, bid: 4.8, ask: 5, spot: 104.5});
  const rows = [
    cc({strike: 105, expiration: '2027-01-15', dte: 34, bid: 5.6}),
    cc({strike: 110, expiration: '2027-01-15', dte: 34, bid: 3.1}),
    cc({strike: 95, expiration: '2027-01-15', dte: 34, bid: 10.5}),
    cc({strike: 105, expiration: '2026-12-31', dte: 19, bid: 4}),
    cc({strike: 105, expiration: '2027-02-19', dte: 69, bid: 7}),
    cc({strike: 106, expiration: '2027-01-15', dte: 34, bid: 0}),
    cc({strike: 100, expiration: '2026-12-18', dte: 6, bid: 4.8}),
  ];
  const {candidates, excludedDown, warnings} = server.rollCandidates(current, rows, {spot: 104.5});
  assert.equal(excludedDown, 1);
  assert.deepEqual(candidates.map(c => [c.strike, c.kind]), [[105, 'credit'], [110, 'debit']]);
  const [up] = candidates;
  assert.equal(up.net, 0.6);
  assert.equal(up.netContract, 60);
  assert.equal(up.strikeGain, 5);
  assert.equal(up.fomo, 110.6);
  assert.equal(up.upsidePct, Math.round(100 * 100 * 0.5 / 104.5) / 100);
  close(up.annualizedPct!, Math.round(100 * 100 * 0.6 / 104.5 * 365 / 28) / 100);
  assert.equal(candidates[1].net, -1.9);
  assert.deepEqual(warnings.map(w => w.key), ['down']);
  assert.deepEqual(server.rollCandidates({...current, ask: null}, rows).warnings.map(w => w.key), ['no-quote']);
  const early = server.rollCandidates({...current, dte: 50, expiration: '2026-12-31'}, rows, {spot: 104.5});
  assert.ok(early.warnings.some(w => w.key === 'wait'));
  const allDebit = server.rollCandidates(current, [cc({strike: 110, expiration: '2027-01-15', dte: 34, bid: 1})], {spot: 104.5});
  assert.deepEqual(allDebit.warnings.map(w => w.key), ['debit']);
  assert.notEqual(server.rollCandidates(current, rows).candidates[0].upsidePct, null, 'falls back to the current row spot');
  assert.equal(server.rollCandidates({...current, spot: null}, rows).candidates[0].annualizedPct, null, 'no spot, no yield');
  assert.deepEqual(server.rollSources([current, cc({strike: 120, ask: 1, spot: 104.5}), cc({strike: 107, ask: 1, spot: 104.5})], 104.5).map(r => r.strike), [100, 107]);
});

test('browser and server roll comparators are identical', () => {
  const rows: Call[] = [];
  for (const strike of [95, 100, 105, 110])
    for (const [expiration, dte] of [['2026-12-18', 6], ['2027-01-08', 27], ['2027-01-15', 34], ['2027-02-19', 69]] as [string, number][])
      for (const bid of [0, 1.5, 4.2]) rows.push(cc({strike, expiration, dte, bid, ask: bid + 0.2, spot: 103}));
  for (const current of rows.filter(r => r.dte! <= 34))
    for (const spot of [null, 103]) {
      assert.deepEqual(clientPlaybook.rollCandidates(current, rows, {spot}), server.rollCandidates(current, rows, {spot}));
      assert.deepEqual(clientPlaybook.rollSources(rows, spot), server.rollSources(rows, spot));
    }
  assert.equal(clientPlaybook.NEAR_ITM_PCT, server.NEAR_ITM_PCT);
});

test('earnings catalyst flag: only dates between today and expiration, never from bad input', async () => {
  // @ts-ignore Browser ES module
  const {earningsInWindow, marketToday} = await import('../public/components/wheelScore.js');
  const earnings = {date: '2027-01-20', status: 'estimated'};
  assert.equal(earningsInWindow('2027-01-22', earnings, '2026-12-14').date, '2027-01-20');
  assert.equal(earningsInWindow('2027-01-20', earnings, '2026-12-14').label, 'Earnings in window', 'expiration day counts');
  assert.equal(earningsInWindow('2027-01-15', earnings, '2026-12-14'), null, 'expires before the report');
  assert.equal(earningsInWindow('2027-02-19', earnings, '2027-01-21'), null, 'report already passed');
  for (const bad of [null, {date: null, status: 'unavailable'}, {date: '20-01-2027', status: 'estimated'}])
    assert.equal(earningsInWindow('2027-01-22', bad, '2026-12-14'), null);
  assert.equal(earningsInWindow(undefined, earnings, '2026-12-14'), null);
  assert.equal(marketToday(Date.parse('2026-12-12T03:00:00Z')), '2026-12-11', 'New York calendar, not UTC');
});

test('roll comparator edge cases: 0-DTE current call, missing spot, equal strikes and partial chains', () => {
  const current = cc({strike: 100, expiration: '2026-12-14', dte: 0, bid: 4.4, ask: 4.6, spot: 104});
  const later = [cc({strike: 100, expiration: '2027-01-15', dte: 32, bid: 6.1}), cc({strike: 120, expiration: '2027-01-15', dte: 32, bid: null})];
  const result = server.rollCandidates(current, later, {spot: 104});
  assert.equal(result.candidates.length, 1, 'no bid, no candidate');
  assert.equal(result.candidates[0].strikeGain, 0, 'same strike roll out is allowed');
  assert.equal(result.candidates[0].annualizedPct, Math.round(100 * 100 * 1.5 / 104 * 365 / 32) / 100, '0-DTE: every remaining day is extra');
  assert.deepEqual(server.rollCandidates(current, [], {spot: 104}), {candidates: [], excludedDown: 0, warnings: []});
  assert.deepEqual(server.rollCandidates(null, later).warnings.map(w => w.key), ['no-quote']);
  for (const value of [Number.NaN, -1, 0]) assert.equal(server.rollSources([cc({strike: 100, ask: 1, spot: value})], value).length, 0);
});

test('roll comparator ranks clean quotes first and flags a stale buy-back quote', () => {
  const current = cc({strike: 100, expiration: '2026-12-18', dte: 6, ask: 5, spot: 104, reasons: ['Quote older than 20 minutes']});
  const rows = [cc({strike: 110, expiration: '2027-01-15', dte: 34, bid: 6, reasons: ['Wide bid-ask spread']}), cc({strike: 105, expiration: '2027-01-15', dte: 34, bid: 5.5})];
  const result = server.rollCandidates(current, rows, {spot: 104});
  assert.deepEqual(result.candidates.map(c => [c.strike, c.issues.length]), [[105, 0], [110, 1]]);
  assert.ok(result.warnings.some(w => w.key === 'source-quote'));
  assert.deepEqual(clientPlaybook.rollCandidates(current, rows, {spot: 104}), result);
});
