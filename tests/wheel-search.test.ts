import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {scanWheelDates, wheelDecision, termTarget} from '../public/components/wheelSearch.js';

const now=Date.parse('2026-12-01T16:00:00Z');
function chain(date:string, bid:number, delta:number) {
  const contract={strike:125,bid,ask:bid+.05,delta,expiration:date,multiplier:100,volume:40,openInterest:250,quoteAt:new Date(now).toISOString()};
  return {symbol:'NVDA',spot:128,provider:'fixture',dataSource:'live',expiration:date,puts:[contract],calls:[],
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
test('partial calendars and no-target results stay explicit',async()=>{
  const first=chain('2026-12-31',2,-.25);
  const scan=await scanWheelDates(first,async()=>{throw Error('provider unavailable');},new AbortController().signal);
  assert.equal(scan.missing.length,2);
  const {closest,match}=wheelDecision(scan.chains,'PUT',now);
  assert.equal(match,undefined);assert.equal(closest.status,'Below target');
  assert.equal(wheelDecision(scan.chains,'PUT',now+600000).closest,undefined);
});
