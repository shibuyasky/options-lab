import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {createPaperLedger} from '../public/paperLedger.js';
// @ts-ignore Browser ES module
import {dividendGuardrail} from '../public/components/coveredCallPlaybook.js';

const put={id:'P1',ticker:'NVDA',kind:'PUT',strike:153,bid:1.33,spot:158.75,contracts:1};
const call={...put,id:'C1',kind:'CALL',strike:164,bid:1.47};
const day='2026-12-13';
test('put reserve becomes shares at net basis and covered call returns cash exactly once',()=>{
  const book=createPaperLedger();
  function check(cash:number,reserved:number,value:number,net:number,power:number){
    const s=book.snapshot();
    assert.deepEqual([s.cash,s.reserved,s.value,s.net,s.power],[cash,reserved,value,net,power]);
  }
  assert.ok(book.record(put));
  check(100133,15300,0,100000,84833);
  assert.equal(book.assign(put.id,day).basis,151.67);
  assert.equal(book.assign(put.id,day),false);
  check(84833,0,15875,100708,84833);
  assert.equal(book.snapshot().trades.length,0);
  assert.equal(book.snapshot().holdings[0].shares,100);
  assert.equal(book.record({...call,strike:151.66}),false);
  assert.ok(book.record(call));
  assert.equal(book.record({...call,id:'C2'}),false);
  assert.equal(book.snapshot().holdings[0].available,0);
  check(84980,0,15875,100708,84980);
  assert.deepEqual(book.assign(call.id,day),{type:'Called away',date:day,amount:16400,shares:100,stock:1100,premium:280,pnl:1380});
  assert.equal(book.assign(call.id,day),false);
  assert.equal(book.record(put),false);
  check(101380,0,0,101380,101380);
  const s=book.snapshot();
  assert.equal(s.realized,1380);
  assert.equal(s.holdings.length+s.trades.length,0);
  assert.equal(s.journal.length,2);
});
test('multi-contract reservations and mixed lots keep their own basis through out-of-order calls',()=>{
  const b=createPaperLedger();
  for(const contracts of [0,-1,1.2,7])assert.equal(b.record({...put,contracts}),false);
  assert.ok(b.record({...put,contracts:2}));
  assert.ok(b.record({...put,id:'P2',strike:155,bid:1.11}));
  assert.equal(b.snapshot().reserved,46100);
  b.assign('P1',day);
  assert.equal(b.snapshot().reserved,15500);
  assert.ok(b.record({...call,contracts:2}));
  b.assign('P2',day);
  assert.equal(b.snapshot().holdings[0].available,1);
  assert.equal(b.record({...call,id:'C2',strike:153}),false);
  assert.ok(b.record({...call,id:'C2',strike:156}));
  assert.equal(b.assign('C2',day).pnl,358);
  assert.equal(b.snapshot().holdings[0].basis,151.67);
  assert.equal(b.assign('C1',day).pnl,2760);
  assert.equal(b.snapshot().cash,103118);
  assert.equal(b.snapshot().net,103118);
});
test('newest quoted spot marks all lots independent of assignment order',()=>{
  for(const ids of [['P1','P2'],['P2','P1']]){
    const b=createPaperLedger();
    b.record({...put,asOf:'2026-12-13T16:00:00Z'});
    b.record({...put,id:'P2',spot:161.21,asOf:'2026-12-13T16:01:00Z'});
    for(const id of ids)b.assign(id,day);
    assert.equal(b.snapshot().value,32242);
    assert.equal(b.snapshot().net,101908);
  }
});
test('R5 compares ITM midpoint time value against a valid upcoming per-share dividend',()=>{
  const row={kind:'CALL',spot:105,strike:100,bid:5.2,ask:5.4,expiration:'2026-12-31'};
  const div={date:'2026-12-18',amount:.31};
  assert.equal(dividendGuardrail(row,div,day).tone,'bad');
  assert.equal(dividendGuardrail(row,{...div,amount:.30},day),null);
  assert.equal(dividendGuardrail(row,{...div,date:'2027-01-01'},day),null);
  assert.equal(dividendGuardrail(row,{...div,date:day},day),null);
  assert.equal(dividendGuardrail({...row,spot:99},div,day),null);
  assert.equal(dividendGuardrail({...row,kind:'PUT'},div,day),null);
  for(const data of [null,{date:'bad',amount:1},{...div,amount:null}])
    assert.equal(dividendGuardrail(row,data,day).label,'Check ex-dividend date');
  assert.equal(dividendGuardrail({...row,bid:null},div,day).tone,'warn');
});

test('direct shares feed multi-contract covered calls, sell only unlocked lots and reconcile to the cent', () => {
  const book = createPaperLedger();
  const buy = {ticker:'AMD', price:55.37, date:day, asOf:'2026-12-13T15:00:00Z'};
  assert.equal(book.buyShares({...buy, id:'S1', shares:0}), false);
  assert.equal(book.buyShares({...buy, id:'S1', shares:2000}), false); // $110,740 > $100,000 cash
  assert.deepEqual(book.buyShares({...buy, id:'S1', shares:250}), {type:'Bought shares', date:day, shares:250, amount:13842.5});
  let s = book.snapshot();
  assert.deepEqual([s.cash, s.value, s.net, s.holdings[0].available, s.holdings[0].unlocked], [86157.5, 13842.5, 100000, 2, 250]);
  // Two contracts lock 200 shares; only 50 stay sellable.
  assert.ok(book.record({id:'C1', ticker:'AMD', kind:'CALL', strike:60, bid:.85, spot:55.37, contracts:2, expiration:'2027-01-15'}));
  s = book.snapshot();
  assert.deepEqual([s.cash, s.holdings[0].available, s.holdings[0].locked], [86327.5, 0, 200]);
  assert.equal(book.sellShares({id:'S2', ticker:'AMD', shares:51, price:57, date:day}), false);
  assert.deepEqual(book.sellShares({id:'S2', ticker:'AMD', shares:50, price:57, date:day}),
    {type:'Sold shares', date:day, shares:50, amount:2850, pnl:81.5});
  // Calling away the rest delivers exactly the locked 200 shares at strike.
  assert.equal(book.assign('C1', day).pnl, 1096); // 200 × ($60 − $55.37) + $170 premium
  // Bull call spread from the proceeds, closed for a gain.
  assert.ok(book.openSpread({id:'V1', ticker:'SPY', strategy:'bull-call-spread', expiration:'2027-01-15', contracts:1,
    long:{strike:600, ask:12.4}, short:{strike:620, bid:4.15}}));
  assert.ok(book.closeSpread('V1', -1000, day));
  s = book.snapshot();
  const realized = 81.5 + 1096 + 175;
  assert.equal(s.realized, realized);
  assert.equal(s.cash, Math.round((100000 + realized) * 100) / 100);
  assert.deepEqual([s.holdings.length, s.trades.length, s.spreads.length, s.reserved], [0, 0, 0, 0]);
  assert.deepEqual(s.journal.map((t: {id: string}) => t.id), ['V1', 'S2', 'C1', 'S1']);
});

test('a bull put credit spread reserves its max loss and settles at expiry intrinsic', () => {
  const book = createPaperLedger();
  const t = book.openSpread({id:'B1', ticker:'QQQ', strategy:'bull-put-spread', expiration:'2027-01-15', contracts:3,
    short:{strike:500, bid:4.2}, long:{strike:495, ask:2.9}});
  assert.deepEqual([t.maxLoss, t.maxProfit], [1110, 390]); // ($5 − $1.30) × 300
  let s = book.snapshot();
  assert.deepEqual([s.cash, s.reserved, s.power, s.net], [100390, 1110, 99280, 100000]);
  assert.deepEqual(book.expireSpread('B1', 497, day), {type:'Expired', date:day, amount:900, pnl:-510});
  s = book.snapshot();
  assert.deepEqual([s.cash, s.reserved, s.realized], [99490, 0, -510]);
});
