import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {scanWheelDates, wheelDecision, termTarget, closingComparison, withFreshChain} from '../public/components/wheelSearch.js';

const now=Date.parse('2026-12-01T16:00:00Z');
function chain(date:string, bid:number, delta:number) {
  const contract={strike:125,bid,ask:bid+.05,delta,expiration:date,multiplier:100,volume:40,openInterest:250,quoteAt:new Date(now).toISOString()};
  return {symbol:'NVDA',spot:128,provider:'fixture',dataSource:'live',asOf:new Date(now).toISOString(),retrievedAt:new Date(now).toISOString(),expiration:date,puts:[contract],calls:[],
    expirations:[{date:'2026-12-31',dte:30},{date:'2026-12-15',dte:14},{date:'2026-12-08',dte:7},{date:'2027-02-01',dte:62}]};
}
test('shorter eligible put wins over a below-target month and a higher-credit unsafe contract',async()=>{
  const first=chain('2026-12-31',3,-.24);
  const scan=await scanWheelDates(first,async(date:string)=>date==='2026-12-08'?chain(date,5,-.55):chain(date,3.125,-.25),new AbortController().signal);
  assert.equal(scan.chains.length,3);
  const {match}=wheelDecision(scan.chains,'PUT',now);
  assert.equal(match.dte,14);assert.equal(match.premium,312.5);assert.equal(match.actual,2.5);
  assert.equal(match.monthly,2.5*30/14);assert.equal(termTarget(match)[0],12500*.05*14/30);
});
test('an empty front expiration does not block the next date or mix quote sources',async()=>{
  const first={...chain('2026-12-08',0,0),puts:[]};
  const scan=await scanWheelDates(first,async(date:string)=>({...chain(date,3,-.25),
    provider:date==='2026-12-31'?'different':'fixture'}),new AbortController().signal);
  assert.deepEqual(scan.missing,['2026-12-08','2026-12-31']);
  assert.equal(wheelDecision(scan.chains,'PUT',now).match.expiration,'2026-12-15');
});
test('closing comparisons are separate from live picks, reject stale bids and preserve original timestamps',()=>{
  const snapshot={...chain('2026-12-15',3.125,-.25),dataSource:'close',provider:'Robinhood',
    asOf:new Date(now).toISOString(),reviewAt:new Date(now).toISOString()};
  assert.equal(wheelDecision([snapshot],'PUT',now).match,undefined);
  assert.equal(closingComparison([snapshot],'PUT',null).match.premium,312.5);
  assert.equal(snapshot.dataSource,'close');
  snapshot.puts[0].quoteAt=new Date(now-120001).toISOString();
  assert.equal(closingComparison([snapshot],'PUT',null).match,undefined);
});
test('partial calendars and no-target results stay explicit',async()=>{
  const first=chain('2026-12-31',2,-.25);
  const scan=await scanWheelDates(first,async()=>{throw Error('provider unavailable');},new AbortController().signal);
  assert.equal(scan.missing.length,2);
  const {closest,match}=wheelDecision(scan.chains,'PUT',now);
  assert.equal(match,undefined);assert.equal(closest.status,'Below target');
  assert.equal(wheelDecision(scan.chains,'PUT',now+600000).closest,undefined);
});

test('a refreshed chain replaces its expiration only when it comes from the same feed', () => {
  const a={symbol:'NVDA',expiration:'2026-12-18',dataSource:'live',provider:'Robinhood',reviewAt:null,v:1};
  const b={...a,expiration:'2027-01-15'};
  const scan={chains:[a,b],missing:[],total:2};
  assert.equal(withFreshChain(scan,{...a,v:2})?.chains[0].v,2);
  assert.equal(withFreshChain(scan,{...a,provider:'Delayed feed'}),null,'never mix feeds in one ranking');
  assert.equal(withFreshChain(scan,{...a,expiration:'2027-02-19',provider:'Delayed feed'}),null);
  assert.equal(withFreshChain(scan,{...a,expiration:'2027-02-19'}),scan,'other expirations leave the scan alone');
});

test('kept live chains past the two-minute gate are flagged, not ranked as fresh', () => {
  for(const asOf of [null, 'invalid',new Date(now+5001).toISOString()]) {
    assert.equal(wheelDecision([{...chain('2026-12-15',3.125,-.25),asOf}],'PUT',now).match,undefined);
  }
  const old=chain('2026-12-18',1.2,-.25);
  Object.assign(old,{dataSource:'live',retrievedAt:new Date(now-121000).toISOString(),asOf:new Date(now).toISOString()});
  assert.match(JSON.stringify(wheelDecision([old],'PUT',now)),/Quotes older than two minutes/);
  assert.doesNotMatch(JSON.stringify(wheelDecision([chain('2026-12-18',1.2,-.25)],'PUT',now)),/older than two minutes/);
});

test('expected-move distance: OTM puts and calls in σ, ITM negative, null without IV or at 0 DTE, never in the score', async () => {
  // @ts-ignore Browser ES module
  const {moveSigma} = await import('../public/components/wheelSearch.js');
  const move = 100 * .4 * Math.sqrt(30 / 365); // spot × IV × √(DTE/365)
  assert.ok(Math.abs(moveSigma({kind: 'PUT', spot: 100, strike: 95, dte: 30}, .4) - 5 / move) < 1e-12);
  assert.ok(Math.abs(moveSigma({kind: 'CALL', spot: 100, strike: 110, dte: 30}, .4) - 10 / move) < 1e-12);
  assert.ok(moveSigma({kind: 'PUT', spot: 100, strike: 105, dte: 30}, .4) < 0, 'ITM put');
  for (const [dte, iv] of [[0, .4], [30, null], [30, 0]]) assert.equal(moveSigma({kind: 'PUT', spot: 100, strike: 95, dte}, iv), null);
  const withIv = (iv: number) => ({...chain('2026-12-15', 3.125, -.25), calls: [{strike: 128, bid: 1, ask: 1.1, delta: .5, iv,
    expiration: '2026-12-15', multiplier: 100, volume: 40, openInterest: 250, quoteAt: new Date(now).toISOString()}]});
  const [low, high] = [.2, .9].map(iv => wheelDecision([withIv(iv)], 'PUT', now).match);
  assert.ok(low.sigma > high.sigma, 'higher IV puts the same strike fewer moves away');
  assert.equal(low.score, high.score, 'display only: the score ignores the expected move');
  assert.equal(low.pick, high.pick);
});

test('term structure: ATM IV per expiry within 1–45 DTE, nearest first, inversion only when the front is >5% above the back', async () => {
  // @ts-ignore Browser ES module
  const {termStructure} = await import('../public/components/wheelSearch.js');
  const atm = (date: string, iv: number) => ({...chain(date, 3, -.25), calls: [{strike: 128, iv}], puts: [{strike: 128, iv}]});
  const normal = termStructure([atm('2026-12-31', .40), atm('2026-12-15', .36), atm('2026-12-01', .9), atm('2027-02-01', .3)], now);
  assert.deepEqual(normal.points.map((p: {expiration: string}) => p.expiration), ['2026-12-15', '2026-12-31'], '0 DTE and >45 DTE are left out');
  assert.equal(normal.inverted, false);
  assert.equal(termStructure([atm('2026-12-15', .42), atm('2026-12-31', .40)], now).inverted, false, 'within 5% is not inverted');
  assert.equal(termStructure([atm('2026-12-15', .50), atm('2026-12-31', .40)], now).inverted, true);
  assert.deepEqual(termStructure([atm('2026-12-15', .5)], now), {points: [{expiration: '2026-12-15', dte: 14, iv: .5}], inverted: false}, 'one point is never inverted');
  assert.deepEqual(termStructure([{...chain('2026-12-15', 3, -.25), calls: undefined}], now).points, [], 'no IV, no point');
});

test('IV context text: source label, rich or thin premium, short history, nothing without data', async () => {
  // @ts-ignore Browser ES module
  const {ivContext, termText} = await import('../public/components/wheelTerminal.js');
  const vol = {analyticsSource: 'delayed', ivRank: 62.4, ivPercentile: 70, iv30: 38.2, hv30: 31, ivHistoryDays: 180};
  assert.equal(ivContext(vol), 'Delayed IV · Rank 62 · Percentile 70 · IV30 38.2% vs HV30 31.0% · IV above realized · from 180 days of history');
  assert.match(ivContext({...vol, analyticsSource: 'simulated', hv30: 45, ivHistoryDays: 252}), /^Simulated IV .* IV at or below realized$/);
  assert.equal(ivContext({...vol, ivRank: null, hv30: null, ivHistoryDays: 300}), 'Delayed IV · Rank — · Percentile 70 · IV30 38.2%');
  for (const bad of [null, undefined, {...vol, analyticsSource: 'unavailable'}, {...vol, iv30: null}]) assert.equal(ivContext(bad), null);
  assert.equal(termText({points: [{expiration: '2026-12-15', iv: .5}], inverted: false}), null);
  assert.equal(termText({points: [{expiration: '2026-12-15', iv: .5}, {expiration: '2027-01-02', iv: .4}], inverted: true}),
    'Term structure (ATM IV): 12/15 50.0% → 1/2 40.0% · Inverted: the front month prices an event');
});
