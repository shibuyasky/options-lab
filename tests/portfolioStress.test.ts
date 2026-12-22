import test from 'node:test';
import assert from 'node:assert/strict';
import {expiryConcentration,STRESS_SHOCKS,stressPortfolio} from '../src/services/portfolioStress.ts';
import type {StressPosition} from '../src/services/portfolioStress.ts';

const option = {type:'option',expiration:'2027-01-15',dte:30,contracts:1} as const;
const stock:StressPosition = {type:'stock',ticker:'ABC',shares:100,spot:50};
const put:StressPosition = {...option,ticker:'XYZ',kind:'PUT',strike:95,mark:1.5,spot:100};
const second:StressPosition = {...option,ticker:'QRS',kind:'PUT',strike:50,mark:1,spot:52,expiration:'2027-02-19',dte:65,contracts:2};
const call:StressPosition = {...option,ticker:'ABC',kind:'CALL',strike:55,mark:.5,spot:50};
const at = (input:Parameters<typeof stressPortfolio>[0], shock:number) => {
  const found = stressPortfolio(input).scenarios.find(s => Math.abs(s.shockPct-shock) < 1e-9 || Math.abs(s.shockPct-shock*100) < 1e-9);
  assert.ok(found, 'scenario '+shock);
  return found;
};
const near = (actual:number|null, expected:number, label:string) =>
  assert.ok(actual !== null && Math.abs(actual-expected) < .005, `${label}: ${actual}, expected ${expected}`);

test('every ticker falls together and all puts assign at once', () => {
  assert.deepEqual([...STRESS_SHOCKS], [-.05,-.1,-.15,-.2]);
  // Today: 25,000 cash + 5,000 shares - 150 - 200 - 50 owed on the options = 29,600.
  const input = {cash:25_000,positions:[stock,put,second,call]};

  // -10%: XYZ 90 owes 5 x 100 = 500. QRS 46.80 owes 3.20 x 200 = 640. ABC 45: shares 4,500, call worthless.
  // Net 25,000 + 4,500 - 500 - 640 = 28,360. Assignment 95 x 100 + 50 x 200 = 19,500.
  const ten = at(input,-.1);
  near(ten.netEquity,28_360,'net at -10%');
  near(ten.equityChange,-1_240,'change at -10%');
  near(ten.equityChangePct!*(Math.abs(ten.equityChangePct!) < 1 ? 100 : 1),-4.189,'change in % at -10%');
  near(ten.assignmentCash,19_500,'assignment at -10%');
  near(ten.cashAvailable,25_000,'gross cash');
  near(ten.cashAfter,5_500,'cash after -10%');
  assert.deepEqual([ten.status,ten.callsItm], ['surplus',0]);

  // -20%: XYZ 80 owes 1,500. QRS 41.60 owes 8.40 x 200 = 1,680. ABC 40: shares 4,000. Net 25,820.
  const twenty = at(input,-.2);
  near(twenty.netEquity,25_820,'net at -20%');
  near(twenty.equityChange,-3_780,'change at -20%');
  near(twenty.assignmentCash,19_500,'assignment at -20%');

  // -5%: XYZ lands on 95, which is not in the money. QRS 49.40 owes 0.60 x 200 = 120, assignment 10,000.
  const five = at(input,-.05);
  near(five.assignmentCash,10_000,'only QRS assigns at -5%');
  near(five.netEquity,29_630,'net at -5%');               // 25,000 + 4,750 - 120
});

test('not enough cash for every assignment is a deficit', () => {
  const short = {cash:19_000,positions:[put,second]};
  near(at(short,-.2).cashAfter,-500,'19,000 - 19,500');
  assert.equal(at(short,-.2).status,'deficit');
  assert.equal(at({...short,cash:20_000},-.2).status,'surplus');
  assert.equal(at(short,-.05).status,'surplus');           // Only 10,000 is called at -5%.
});

test('a position without a price is reported, not counted as safe', () => {
  const unknown:StressPosition = {...put,ticker:'GONE',spot:null};
  const result = stressPortfolio({cash:25_000,positions:[put,unknown,{type:'stock',ticker:'LOST',shares:100,spot:null}]});
  assert.ok(result.missing.some(m => m.includes('GONE')) && result.missing.some(m => m.includes('LOST')), result.missing.join());
  assert.ok(!result.missing.some(m => m.includes('XYZ')));
  assert.ok(stressPortfolio({cash:0,positions:[{...put,mark:null}]}).missing.length, 'no mark means no change can be known');
  assert.deepEqual(stressPortfolio({cash:25_000,positions:[put]}).missing, []);
  assert.ok(result.assumptions.length);
});

test('hostile numbers never reach the result', () => {
  for (const value of [NaN,Infinity,-Infinity,undefined,'x']) {
    for (const key of ['spot','mark','strike','contracts','dte']) {
      const result = stressPortfolio({cash:1_000,positions:[{...put,[key]:value} as StressPosition]});
      assert.doesNotMatch(JSON.stringify(result.scenarios,(_,v) => typeof v === 'number' && !Number.isFinite(v) ? 'BROKEN' : v), /BROKEN/, key+' '+value);
    }
  }
  for (const s of stressPortfolio({cash:0,positions:[]}).scenarios) assert.ok(s.equityChangePct === null || Number.isFinite(s.equityChangePct));
});

test('expiry concentration groups contracts and put collateral by date', () => {
  const groups = expiryConcentration([stock,second,put,call]);
  assert.deepEqual(groups.map(g => ({...g,tickers:[...g.tickers].sort()})), [
    {expiration:'2027-01-15',dte:30,contracts:2,putCollateral:9_500,tickers:['ABC','XYZ']},
    {expiration:'2027-02-19',dte:65,contracts:2,putCollateral:10_000,tickers:['QRS']},
  ]);
});
