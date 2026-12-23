import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser module
import {createPaperLedger} from '../public/paperLedger.js';
// @ts-ignore Browser module
import {attention} from '../public/paperManagement.js';

const day='2026-12-14', now=Date.parse(day+'T16:00:00Z');
const put={id:'P1',ticker:'TEST',kind:'PUT',expiration:'2026-12-18',strike:100,spot:108,
  bid:2,ask:2.1,mark:2.1,markAt:new Date(now).toISOString(),review:true,profit:true};
const next={...put,id:'P2',expiration:'2027-01-08',strike:105,bid:3,ask:3.25};

test('only triggered rules enter attention and stale asks cannot trigger profit',()=>{
  const passive={...put,id:'passive',expiration:'2027-01-22'};
  const profit={...passive,id:'profit',mark:1};
  const stale={...profit,id:'stale',markAt:new Date(now-120000).toISOString()};
  const call={...put,id:'call',kind:'CALL',spot:99,intrinsic:0,latest:{spot:108,bid:8.1},mark:8.3,exDividend:{date:'2026-12-16',amount:1}};
  const list=attention([put,passive,stale,profit,call],now);
  assert.deepEqual(list.map(({t}:any)=>t.id),['call','stale','profit','P1']);
  assert.match(list[0].reason,/R5.*early-assignment/);
  assert.doesNotMatch(list[1].reason,/profit/i);
  assert.match(list[2].reason,/Target \$1.00 · Ask \$1.00/);
  assert.match(list[3].reason,/4 DTE · inside 21-day review window/);
  assert.equal(attention([{...put,held:list[3].reason}],now).length,0);
});

test('put roll books the spread, replaces reserves and links both journal legs exactly once',()=>{
  const ledger=createPaperLedger(11000);
  assert.ok(ledger.record(put));
  const before=JSON.stringify(ledger.snapshot());
  for(const r of [{...next,strike:120},{...next,kind:'CALL'},{...next,id:put.id},{...next,ask:2}]){
    assert.equal(ledger.close(put.id,2.1,day,r),false);
    assert.equal(JSON.stringify(ledger.snapshot()),before);
  }
  assert.ok(ledger.close(put.id,2.1,day,{...next,profit:false,review:false}));
  assert.equal(ledger.close(put.id,2.1,day,next),false);
  const s=ledger.snapshot();
  assert.deepEqual([s.cash,s.reserved,s.power,s.realized,s.optionPnl,s.net],[11290,10500,790,-10,-25,10965]);
  assert.equal(s.journal[1].settlement.rolledTo,next.id);
  assert.equal(s.trades[0].rolledFrom,put.id);
  assert.ok(s.trades[0].review && s.trades[0].profit);
  assert.ok(ledger.close(next.id,3.25,day));
  assert.equal(ledger.snapshot().reserved,0);
  assert.equal(ledger.snapshot().realized,-35);
});

test('covered debit roll keeps the exact lot locked through call-away',()=>{
  const ledger=createPaperLedger();
  ledger.record(put);
  ledger.assign(put.id,day);
  const call={...put,id:'C1',kind:'CALL',strike:110};
  ledger.record(call);
  const replacement={...next,id:'C2',kind:'CALL',strike:115,bid:1,ask:1.15};
  assert.equal(ledger.close(call.id,2.1,day,{...replacement,strike:109}),false);
  assert.ok(ledger.close(call.id,2.1,day,replacement));
  const s=ledger.snapshot();
  assert.equal(s.holdings[0].available,0);
  assert.equal(s.journal[1].cover,s.trades[0].cover);
  assert.deepEqual([s.realized,s.optionPnl,s.cash],[-10,-15,90290]);
  assert.equal(ledger.record({...call,id:'C3'}),false);
  assert.equal(ledger.assign('C2',day).pnl,1800);
  assert.equal(ledger.snapshot().realized,1790);
});

test('a hold suppresses only its exact reason; a later R5, stale quote or expiry resurfaces the trade',()=>{
  const held='4 DTE · inside 21-day review window';
  assert.equal(attention([{...put,held}],now).length,0);
  const stale=attention([{...put,held,markAt:new Date(now-120000).toISOString()}],now);
  assert.equal(stale.length,1);assert.match(stale[0].reason,/^Stale quote/);assert.equal(stale[0].priority,2);
  const r5=attention([{...put,held,kind:'CALL',spot:99,intrinsic:0,latest:{spot:108,bid:8.1},mark:8.3,exDividend:{date:'2026-12-16',amount:1}}],now);
  assert.equal(r5.length,1);assert.match(r5[0].reason,/^R5/);assert.equal(r5[0].priority,1);
  const expiring=attention([{...put,held,expiration:day}],now);
  assert.equal(expiring.length,1);assert.equal(expiring[0].priority,0);
});

test('multi-lot covered call roll keeps both lots locked once, then a close releases them exactly once',()=>{
  const ledger=createPaperLedger();
  assert.ok(ledger.record(put));
  assert.ok(ledger.record({...put,id:'P1b',strike:104}));
  assert.ok(ledger.assign(put.id,day));assert.ok(ledger.assign('P1b',day));
  assert.deepEqual(ledger.snapshot().holdings.map(({shares,available}:any)=>[shares,available]),[[200,2]]);
  const call={...put,id:'C1',kind:'CALL',strike:110,contracts:2};
  assert.ok(ledger.record(call));
  assert.equal(ledger.snapshot().trades[0].cover.length,2);
  const extra={...call,id:'CX',contracts:1};
  assert.equal(ledger.record(extra),false);
  const before=JSON.stringify(ledger.snapshot());
  const roll={...call,id:'C2',expiration:'2027-01-08',strike:115,bid:1,ask:1.15};
  for(const bad of [{...roll,strike:109},{...roll,contracts:1},{...roll,expiration:call.expiration}]){
    assert.equal(ledger.close(call.id,2.1,day,bad),false);
    assert.equal(JSON.stringify(ledger.snapshot()),before);
  }
  assert.ok(ledger.close(call.id,2.1,day,roll));
  let s=ledger.snapshot();
  assert.equal(s.holdings[0].available,0);
  assert.equal(s.trades[0].cover,s.journal[1].cover);
  assert.equal(ledger.record(extra),false);
  assert.equal(ledger.close(call.id,2.1,day),false);
  assert.equal(ledger.close('C2',1.15,day).type,'Closed');
  s=ledger.snapshot();
  assert.deepEqual([s.holdings[0].shares,s.holdings[0].available,s.trades.length],[200,2,0]);
  assert.equal(ledger.close('C2',1.15,day),false);
  assert.equal(ledger.snapshot().holdings[0].available,2);
  // Credits 400 + 200 − roll debit 420 − close debit 230 = −50 realized on the calls.
  assert.equal(s.realized,-50);
  assert.ok(ledger.record({...call,id:'C3'}));
});

test('rejected roll cannot disturb FIFO locks and closing releases the original lots in order',()=>{
  const ledger=createPaperLedger();
  for(const strike of [101,100,99]){
    const id='P'+strike;
    assert.ok(ledger.record({...put,strike,id}));
    assert.ok(ledger.assign(id,day));
  }
  const call={...put,kind:'CALL',strike:110,id:'C1',contracts:2};
  assert.ok(ledger.record(call));
  const roll={...call,id:'C2',expiration:next.expiration};
  const before=JSON.stringify(ledger.snapshot());
  assert.equal(ledger.close('C1',2.1,day,{...roll,ask:1e12}),false);
  assert.equal(JSON.stringify(ledger.snapshot()),before);
  assert.ok(ledger.close('C1',2.1,day,roll));
  assert.deepEqual(ledger.snapshot().trades[0].cover.map(({lot}:any)=>lot.entry),[10100,10000]);
  assert.ok(ledger.close('C2',2.1,day));
  assert.ok(ledger.record({...call,id:'C3',contracts:1}));
  assert.equal(ledger.snapshot().trades[0].cover[0].lot.entry,10100);
  assert.equal(ledger.snapshot().holdings[0].available,2);
});

test('a held review resurfaces at expiry even alongside a new stale alert',()=>{
  const held=attention([put],now)[0].reason;
  const alerts=attention([{...put,held,markAt:''},{...put,held,id:'due',expiration:day,markAt:''}],now);
  assert.deepEqual(alerts.map(({priority}:any)=>priority),[0,2]);
  assert.match(alerts[0].reason,/Expires today.*Stale quote/);
});

test('marking shares updates net without resetting the assigned lot cost',()=>{
  const ledger=createPaperLedger();
  ledger.record(put);
  ledger.assign(put.id,day);
  const before=ledger.snapshot();
  before.markMarket({symbol:'TEST',spot:120,asOf:put.markAt,retrievedAt:put.markAt,dataSource:'simulated'});
  assert.equal(ledger.snapshot().net,before.net+1200);
  assert.equal(ledger.snapshot().holdings[0].basis,98);
  assert.ok(before.coverLots('TEST',100,1));
  assert.equal(before.coverLots('TEST',100,2),null);
});

test('a price-shock exit replaces the plain 50% alert and Snooze Today hides it',()=>{
  const shock={...put,id:'shock',opened:'2026-12-12',expiration:'2027-01-11',mark:.9};
  const list=attention([shock],now);
  assert.equal(list.length,1);
  assert.equal(list[0].exit.signal,'PRICE_SHOCK_EXIT');
  assert.match(list[0].reason,/^Price Shock · Close or Roll · Remaining /);
  assert.doesNotMatch(list[0].reason,/50% profit target/);
  assert.equal(attention([{...shock,exitSnooze:day}],now).length,0);
});

test('attention flags a strike within 2% and three days or fewer to expiration, and nothing just outside either',()=>{
  const far={...put,expiration:'2027-02-19',review:false,profit:false};
  const reasons=(change:object)=>attention([{...far,...change}],now).map(({reason}:any)=>reason);
  // Cushion is (spot - strike) / spot for a put and (strike - spot) / spot for a call.
  assert.deepEqual(reasons({spot:102}),['Within 2% of strike']);
  assert.deepEqual(reasons({spot:102.1}),[]);
  assert.deepEqual(reasons({spot:100}),['ITM / ATM']);
  assert.deepEqual(reasons({kind:'CALL',spot:98.1}),['Within 2% of strike']);
  assert.deepEqual(reasons({kind:'CALL',spot:98}),[]);
  assert.deepEqual(reasons({expiration:'2026-12-17'}),['3 DTE · expiration risk']);
  assert.deepEqual(reasons({expiration:'2026-12-18'}),[]);
  assert.deepEqual(reasons({expiration:day}),['Expires today']);
});
