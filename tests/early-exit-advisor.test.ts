import test from 'node:test';
import assert from 'node:assert/strict';
import {earlyExit, exitBadge, type ExitInput} from '../src/services/earlyExitAdvisor.ts';

const csp: ExitInput = {kind:'PUT', strike:100, entry:2, buyback:.9, opened:'2026-12-01', today:'2026-12-03', expiration:'2026-12-31', contracts:1};
const numbers = (o: object) => Object.values(o).filter(v => typeof v === 'number');

test('30-DTE CSP with 55% captured in 2 days is a price shock with exact pace', () => {
  const e = earlyExit(csp)!;
  assert.equal(e.signal, 'PRICE_SHOCK_EXIT');
  assert.equal(e.originalDte, 30);
  assert.equal(e.remainingDte, 28);
  assert.ok(Math.abs(e.profitCapturedPct - 55) < 1e-9);
  assert.ok(Math.abs(e.velocityRatio! - 8.25) < 1e-9);
  assert.ok(Math.abs(e.entryPace30d! - 2) < 1e-9);
  assert.ok(e.remainingPace30d < e.entryPace30d!);
  assert.equal(e.recommendation, 'ROLL_OR_CLOSE');
  assert.match(e.reason, /^Captured 55% of max profit \(\+\$110\) in 2 days \(8\.3× pace\)\. Holding 28 more days only pays 1\.0%\/30d vs\. your 2\.0%\/30d entry pace/);
  assert.equal(exitBadge(e), '⚡ 55% in 2d · Close/Roll');
});

test('covered call with a 35%+ one-day drop and 40% captured is a price shock', () => {
  const cc: ExitInput = {kind:'CALL', strike:110, riskBasis:105, entry:2, buyback:1.2, priorMark:1.9, opened:'2026-12-01', today:'2026-12-02', expiration:'2026-12-31'};
  const e = earlyExit(cc)!;
  assert.equal(e.signal, 'PRICE_SHOCK_EXIT');
  assert.ok(e.oneDayOptionDropPct! >= 35);
  // Outside the 2- and 7-day windows only the one-day drop rule can fire.
  const late = earlyExit({...cc, today:'2026-12-10'})!;
  assert.deepEqual(late.rules, ['one-day drop 37%']);
});

test('60%+ captured well ahead of schedule is an early velocity exit', () => {
  const e = earlyExit({...csp, buyback:.76, today:'2026-12-10', expiration:'2027-01-10'})!;
  assert.equal(e.signal, 'EARLY_VELOCITY_EXIT');
  assert.equal(e.recommendation, 'ROLL_OR_CLOSE');
  assert.equal(earlyExit({...csp, buyback:.5, today:'2026-12-10', expiration:'2027-01-10'})!.recommendation, 'CLOSE');
});

test('normal slow decay does not alert', () => {
  const e = earlyExit({...csp, buyback:1.6, today:'2026-12-11'})!;
  assert.equal(e.signal, null);
  assert.equal(e.reason, '');
});

test('under 4 DTE defers to the expiration alert', () => {
  const e = earlyExit({...csp, buyback:.2, opened:'2026-12-27', today:'2026-12-29'})!;
  assert.equal(e.remainingDte, 2);
  assert.equal(e.signal, null);
});

test('missing, zero or invalid quotes and same-day opens stay finite', () => {
  for (const buyback of [null, 0, -1, NaN, Infinity]) assert.equal(earlyExit({...csp, buyback}), null);
  assert.equal(earlyExit({...csp, entry:0}), null);
  assert.equal(earlyExit({...csp, kind:'CALL', riskBasis:null}), null);
  const same = earlyExit({...csp, buyback:1.2, today:'2026-12-01'})!;
  assert.equal(same.daysHeld, 1);
  assert.equal(same.rawDaysHeld, 0);
  assert.equal(same.signal, 'PRICE_SHOCK_EXIT');
  assert.match(same.reason, / in under a day /);
  assert.equal(exitBadge(same).includes('<1d'), true);
  const unknown = earlyExit({...csp, opened:null})!;
  assert.equal(unknown.velocityRatio, null);
  assert.equal(unknown.signal, null);
  for (const e of [same, unknown]) assert.ok(numbers(e).every(Number.isFinite));
});

test('every threshold fires at the line and not just under it', () => {
  // 35-day contract opened Dec 1; `held` moves today, `dte` moves expiration with it.
  const at = (entry: number, buyback: number, held: number, originalDte = 35, priorMark?: number) => {
    const day = (n: number) => new Date(Date.parse('2026-12-01') + n * 86400000).toISOString().slice(0, 10);
    return earlyExit({kind: 'PUT', strike: 100, entry, buyback, priorMark, opened: day(0), today: day(held), expiration: day(originalDte)})!.rules;
  };
  const fast = '35% in 2 days', week = '50% in 7 days';
  assert.deepEqual(at(1.4, .91, 2), [fast], 'exactly 35% on penny quotes');
  assert.deepEqual(at(1.4, .92, 2), []);
  assert.deepEqual(at(1.4, .91, 3), []);
  assert.deepEqual(at(2, 1.3, 2, 14), [fast]);
  assert.deepEqual(at(2, 1.3, 2, 13), []);
  assert.deepEqual(at(2, 1, 7), [week]);
  assert.deepEqual(at(2, 1.01, 7), []);
  assert.deepEqual(at(2, 1, 8), []);
  assert.deepEqual(at(2, 1, 7, 13), []);
  // One-day drop of 35% with 40% captured, at any contract age.
  assert.deepEqual(at(4.05, 2.43, 20, 35, 4.05), ['one-day drop 40%'], 'exactly 40% captured');
  assert.deepEqual(at(2, 1.2, 20, 35, 1.2 / .65), ['one-day drop 35%']);
  assert.deepEqual(at(2, 1.2, 20, 35, 1.84), []);
  assert.deepEqual(at(2, 1.22, 20, 35, 2), []);
  // 60% captured, 1.75x pace, remaining yield at most 55% of entry pace.
  assert.deepEqual(at(3.35, 1.34, 8), ['60%+ at 2.6× pace'], 'exactly 60% captured');
  assert.deepEqual(at(3.35, 1.35, 8), []);
  assert.deepEqual(at(2, .6, 14), ['60%+ at 1.8× pace'], 'exactly 1.75x');
  assert.deepEqual(at(2, .6, 15), [], 'velocity under 1.75x');
  assert.deepEqual(at(2, .8, 12, 44), ['60%+ at 2.2× pace'], 'remaining yield exactly 55%');
  assert.deepEqual(at(2, .8, 13, 44), [], 'remaining yield above 55%');
  // 4 DTE is the last day that alerts.
  assert.deepEqual(at(2, .2, 31, 35, 1), ['one-day drop 80%']);
  assert.deepEqual(at(2, .2, 32, 35, 1), []);
});

test('a Paper short remembers the last ask of the session before, and only that one makes a one-day drop', async () => {
  // @ts-ignore Browser module
  const {markTrade, paperExit, priorMark} = await import('../public/paperManagement.js');
  const at = (day: string, time = '16:00') => Date.parse(day + 'T' + time + ':00Z');
  const trade = () => ({kind:'PUT', strike:100, bid:2, contracts:1, opened:'2026-12-01', expiration:'2027-01-15'}) as Record<string, any>;
  const mark = (t: object, ask: number, day: string, time?: string) => { const iso = new Date(at(day, time)).toISOString(); markTrade(t, {ask, bid:ask - .05, quoteAt:iso}, {spot:105, asOf:iso, retrievedAt:iso}); };

  // Friday 1.70, then 1.80 later that day; Monday 1.10: down 39% in a session, 45% captured on day 13 of 45.
  const t = trade();
  mark(t, 1.7, '2026-12-11'); mark(t, 1.8, '2026-12-11', '20:30');
  assert.equal(priorMark(t, at('2026-12-11', '20:31')), null, 'the same day is no comparison');
  mark(t, 1.1, '2026-12-14');
  assert.equal(priorMark(t, at('2026-12-14')), 1.8, 'over the weekend, Friday is the session before');
  const e = paperExit(t, at('2026-12-14'));
  assert.deepEqual([e.signal, e.rules], ['PRICE_SHOCK_EXIT', ['one-day drop 39%']]);
  // It survives the save and a second quote the same day.
  const saved = JSON.parse(JSON.stringify(t));
  mark(saved, 1.05, '2026-12-14', '18:00');
  assert.equal(priorMark(saved, at('2026-12-14', '18:00')), 1.8);
  // Tuesday's comparison is Monday. Without a quote on Monday there is none.
  mark(saved, 1, '2026-12-15');
  assert.equal(priorMark(saved, at('2026-12-15')), 1.05);
  const gap = trade();
  mark(gap, 1.8, '2026-12-11'); mark(gap, 1.1, '2026-12-15');
  assert.deepEqual([priorMark(gap, at('2026-12-15')), paperExit(gap, at('2026-12-15')).signal], [null, null]);
  // An old mark that is not from today never fires.
  assert.equal(priorMark(saved, at('2026-12-16')), null);
});
