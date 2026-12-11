import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import * as playbook from '../public/components/coveredCallPlaybook.js';

const call = (over: Record<string, unknown> = {}) => ({
  strike: 110, expiration: '2027-01-15', dte: 30, delta: 0.28, bid: 2.4, ask: 2.6, premium: 240,
  intrinsic: 0, iv: 0.32, score: 80, reasons: [] as string[], ...over,
});

test('effective break-even and FOMO point follow the playbook formulas', () => {
  assert.equal(playbook.effectiveBreakEven(100, 2.4), 97.6);
  assert.equal(playbook.fomoPoint(110, 2.4), 112.4);
  assert.equal(playbook.effectiveBreakEven(0, 2.4), null);
  assert.equal(playbook.effectiveBreakEven(100, NaN), null);
  assert.equal(playbook.fomoPoint(110, -1), null);
  assert.equal(playbook.premiumPerShare({premium: 240}), 2.4);
  assert.equal(playbook.premiumPerShare({premium: null}), null);
});

test('IV badges: under 20% Low/Skip, 20-65% Prime, over 65% Caution', () => {
  assert.equal(playbook.ivBadge(0.1999).key, 'low');
  assert.equal(playbook.ivBadge(0.20).key, 'prime');
  assert.equal(playbook.ivBadge(0.65).key, 'prime');
  assert.equal(playbook.ivBadge(0.6501).key, 'caution');
  assert.equal(playbook.ivBadge(undefined), null);
  assert.equal(playbook.ivBadge(-0.1), null);
});

test('ITM guardrail flags early assignment at DTE <= 2 or extrinsic under $0.15/sh', () => {
  // Spot 105, strike 100: intrinsic 5.00; mid 5.10 leaves 0.10 extrinsic.
  const lowExtrinsic = call({strike: 100, intrinsic: 5, bid: 5.05, ask: 5.15, dte: 20});
  assert.ok(Math.abs(playbook.extrinsicPerShare(lowExtrinsic) - 0.10) < 1e-9);
  assert.equal(playbook.rollGuardrail(lowExtrinsic).key, 'assignment-risk');
  assert.equal(playbook.rollGuardrail(call({strike: 100, intrinsic: 5, bid: 6, ask: 6.4, dte: 2})).key, 'assignment-risk');
  assert.equal(playbook.rollGuardrail(call({strike: 100, intrinsic: 5, bid: 6, ask: 6.4, dte: 3})), null);
  // Time value at or above $0.15 is not below the line (0.25 and 0.1875 are exact in binary).
  assert.equal(playbook.rollGuardrail(call({strike: 100, intrinsic: 5, bid: 5.25, ask: 5.25, dte: 20})), null);
  assert.equal(playbook.extrinsicPerShare(call({intrinsic: 5, bid: 5.125, ask: 5.25})), 0.1875);
  // A missing bid is not evidence of assignment risk.
  assert.equal(playbook.extrinsicPerShare(call({strike: 100, intrinsic: 5, bid: 0, ask: 5.5})), null);
  assert.equal(playbook.rollGuardrail(call({strike: 100, intrinsic: 5, bid: 0, ask: 5.5, dte: 20})), null);
});

test('ITM guardrail advises waiting instead of rolling when DTE > 45', () => {
  assert.equal(playbook.rollGuardrail(call({strike: 100, intrinsic: 5, bid: 7, ask: 7.4, dte: 46})).key, 'wait');
  assert.equal(playbook.rollGuardrail(call({strike: 100, intrinsic: 5, bid: 7, ask: 7.4, dte: 45})), null);
  // Assignment risk outranks the wait rule.
  assert.equal(playbook.rollGuardrail(call({strike: 100, intrinsic: 5, bid: 5.05, ask: 5.1, dte: 60})).key, 'assignment-risk');
});

test('OTM or unknown-moneyness calls never trip a guardrail', () => {
  assert.equal(playbook.rollGuardrail(call()), null);
  assert.equal(playbook.rollGuardrail(call({intrinsic: null, dte: 1})), null);
});

test('ceilings pick the nearest-delta OTM call in 21-45 DTE for 0.45 / 0.28 / 0.16', () => {
  const rows = [
    call({strike: 102, delta: 0.47}), call({strike: 101, delta: 0.52}),
    call({strike: 110, delta: 0.29}), call({strike: 108, delta: 0.33}),
    call({strike: 118, delta: 0.15}), call({strike: 125, delta: 0.05}),
    call({strike: 103, delta: 0.45, dte: 14}), // outside 21-45 DTE
    call({strike: 99, delta: 0.45, intrinsic: 1}), // ITM is not a ceiling
    call({strike: 111, delta: 0.28, bid: 0, premium: 0}), // no bid
  ];
  const [low, medium, high] = playbook.selectCeilings(rows);
  assert.deepEqual([low.key, medium.key, high.key], ['low', 'medium', 'high']);
  assert.equal(low.row.strike, 102);
  assert.equal(medium.row.strike, 110);
  assert.equal(high.row.strike, 118);
});

test('ceilings: no call fills two ceilings, and quote-clean calls beat closer deltas with failed checks', () => {
  const rows = [call({strike: 112, delta: 0.20}), call({strike: 109, delta: 0.28, reasons: ['Quote older than 20 minutes']}), call({strike: 110, delta: 0.31})];
  const [low, medium, high] = playbook.selectCeilings(rows);
  assert.equal(low.row, null);
  assert.equal(medium.row.strike, 110);
  assert.equal(high.row.strike, 112);
  assert.equal(playbook.selectCeilings([]).every((c: {row: unknown}) => c.row === null), true);
});

test('ceilingPlan falls back to spot when no cost basis is given', () => {
  const row = call();
  const withCost = playbook.ceilingPlan(row, {costBasis: 95, spot: 104});
  assert.equal(withCost.basisSource, 'cost');
  assert.ok(Math.abs(withCost.breakEven - 92.6) < 1e-9);
  assert.ok(Math.abs(withCost.fomo - 112.4) < 1e-9);
  assert.equal(withCost.iv.key, 'prime');
  const fallback = playbook.ceilingPlan(row, {costBasis: null, spot: 104});
  assert.equal(fallback.basisSource, 'spot');
  assert.ok(Math.abs(fallback.breakEven - 101.6) < 1e-9);
  assert.equal(playbook.ceilingPlan(row, {}).breakEven, null);
});

test('rollChecks lists assignment risks before wait advice', () => {
  const rows = [call(), call({strike: 90, intrinsic: 15, bid: 16, ask: 16.5, dte: 60}), call({strike: 100, intrinsic: 5, bid: 5.05, ask: 5.1, dte: 10})];
  assert.deepEqual(playbook.rollChecks(rows).map((c: {guardrail: {key: string}}) => c.guardrail.key), ['assignment-risk', 'wait']);
});
