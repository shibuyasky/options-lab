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
