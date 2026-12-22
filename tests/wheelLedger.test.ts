import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Activity} from 'snaptrade-typescript-sdk';
import {cumulativeWheelPremium,normalizeWheelTransactions,putCycleResults,reconcileWheelCycles,wheelMetrics} from '../src/services/wheelLedger.ts';
import type {WheelEvent} from '../src/services/wheelLedger.ts';
import {readAccountTransactions} from '../src/services/snaptrade.ts';
import type {snaptradeClient} from '../src/services/snaptrade.ts';

const put={kind:'PUT',strike:50,expiration:'2026-09-18',multiplier:100} as const;
const call={kind:'CALL',strike:55,expiration:'2026-10-16',multiplier:100} as const;
const nextCall={...call,strike:57,expiration:'2026-11-20'};

function event(id:string,date:string,action:WheelEvent['action'],contract=put as WheelEvent['contract'],
  netPremium=0,contracts=1):WheelEvent {
  return {id,date:date.length===10?date+'T00:00:00.000Z':date,action,contract,contracts,netPremium,ticker:'ABC',currency:'USD'};
}

test('put and covered call premium reduce the raw assignment cost per share',()=>{
  const [cycle]=reconcileWheelCycles([
    event('put','2026-09-01','open',put,200),
    event('assign','2026-09-18','assign'),
    event('call','2026-09-18','open',call,100),
  ]);
  assert.equal(cycle.status,'call_open');
  assert.equal(cycle.netPremium,300);
  const metrics=wheelMetrics(cycle,Date.parse('2026-10-01T04:00:00Z'));
  assert.equal(metrics.rawCostBasis,50);
  assert.equal(metrics.adjustedCostBasis,47);
  assert.equal(metrics.annualizedYield,300/5000*365/30);
});

test('break-even counts stock P&L on shares already called away (MATH-08)',()=>{
  const low={kind:'CALL',strike:45,expiration:'2026-10-16',multiplier:100} as const;
  const history=[event('put','2026-09-01','open',put,400,2),event('assign','2026-09-18','assign',put,0,2),
    event('call','2026-09-21','open',low,100)];
  // 200 shares at $50 with $500 premium; 100 called away at $45 loses $500 on stock.
  const [called]=reconcileWheelCycles([...history,event('away','2026-10-16','assign',low)]);
  assert.deepEqual([called.shares,called.shareCost,called.realizedStock],[100,5000,-500]);
  assert.equal(wheelMetrics(called).adjustedCostBasis,50,'cash out 10,000 − 500 − 4,500 for 100 shares');
  // A gain on the called-away shares lowers it instead.
  const high={...low,strike:60};
  const [gain]=reconcileWheelCycles([...history.slice(0,2),event('call','2026-09-21','open',high,100),event('away','2026-10-16','assign',high)]);
  assert.equal(gain.realizedStock,1000);
  assert.equal(wheelMetrics(gain).adjustedCostBasis,(5000-500-1000)/100);
  // No partial call-away: unchanged from the simple formula.
  assert.equal(wheelMetrics(reconcileWheelCycles(history)[0]).adjustedCostBasis,(10000-500)/200);
});

test('the premium curve records allocated credits and buybacks on their transaction dates',()=>{
  const [cycle]=reconcileWheelCycles([
    event('put','2026-09-01','open',put,200),
    event('assign','2026-09-18','assign'),
    event('call','2026-09-18','open',call,180,2),
    event('buyback','2026-09-28','close',call,-40,2),
  ],true);
  assert.equal(cycle.netPremium,270);
  assert.deepEqual(cumulativeWheelPremium(cycle.premiumEvents!.map(row=>({...row,currency:'USD'}))), [{
    currency:'USD',points:[{date:'2026-09-01',netPremium:200},{date:'2026-09-18',netPremium:290},
      {date:'2026-09-28',netPremium:270}],
  }]);
});

test('put assignment creates shares, call expiration keeps them and call assignment closes the cycle',()=>{
  const fills=[
    event('put','2026-09-01','open',put,200),
    event('assign','2026-09-18','assign'),
    event('call','2026-09-19','open',call,90),
    event('expire','2026-10-16','expire',call),
    event('new call','2026-10-19','open',nextCall,110),
    event('called away','2026-11-20','assign',nextCall),
  ];
  const state=(count:number)=>reconcileWheelCycles(fills.slice(0,count))[0];
  assert.equal(state(1).status,'put_open');
  assert.equal(state(1).shares,0);
  assert.equal(state(2).status,'shares_held');
  assert.equal(state(2).shares,100);
  assert.equal(state(3).status,'call_open');
  assert.equal(state(4).status,'shares_held');
  assert.equal(state(4).shares,100);
  assert.equal(state(6).status,'called_away');
  assert.equal(state(6).shares,0);
  assert.equal(state(6).shareCost,0);
  assert.equal(state(6).closedAt,'2026-11-20T00:00:00.000Z');
  assert.equal(state(6).netPremium,400);
  assert.equal(wheelMetrics(state(6),Date.parse('2026-12-10')).annualizedYield,400/5000*365/80);
});

test('independent puts overlap, while explicitly linked rolls release only matched principal',()=>{
  const first=event('first','2026-09-01','open',put,200);
  const second=event('second','2026-09-14T14:00:00Z','open',{...put,strike:45},100);
  const close=event('close','2026-09-14T19:00:00Z','close',put,-250);
  for(const date of [second.date,'2026-09-14T00:00:00.000Z']) {
    const [cycle]=reconcileWheelCycles([first,{...close,date:date===second.date?close.date:date},{...second,date}]);
    assert.equal(cycle.capital,9500);
    assert.equal(cycle.rolledContracts,0);
    assert.deepEqual(cycle.openOptions,[{...second.contract,contracts:1}]);
  }
  for(const reversed of [true,false]) {
    const [cycle]=reconcileWheelCycles([first,{...close,comboId:'r',date:reversed?close.date:second.date},
      {...second,comboId:'r',date:reversed?second.date:close.date}]);
    assert.equal(cycle.capital,5000);
    assert.equal(cycle.netPremium,50);
    assert.equal(cycle.rolledContracts,1);
  }
  const [generic]=reconcileWheelCycles([first,{...second,action:'sell',comboId:'r'},{...close,action:'buy',comboId:'r'}]);
  assert.equal(generic.capital,5000);
  assert.equal(generic.rolledContracts,1);
  const [unknownClose]=reconcileWheelCycles([first,second,{...close,date:'2026-09-14T00:00:00.000Z'}]);
  assert.equal(unknownClose.capital,9500);
  const sequential=reconcileWheelCycles([first,{...close,date:second.date},{...second,date:close.date}]);
  assert.deepEqual(sequential.map(c=>[c.capital,c.rolledContracts]),[[5000,0],[4500,0]]);
  const [partial]=reconcileWheelCycles([{...first,contracts:2},{...second,comboId:'r'},{...close,comboId:'r'}]);
  assert.equal(partial.capital,10000);
  assert.equal(partial.rolledContracts,1);
  assert.deepEqual(partial.openOptions.map(o=>[o.strike,o.contracts]),[[50,1],[45,1]]);
});

test('a put roll keeps one cycle and nets the buyback debit against both sale credits',()=>{
  const replacement={...put,strike:48,expiration:'2026-10-16'};
  const open=event('first','2026-09-01','open',put,200);
  const close={...event('buyback','2026-09-14T18:02:00.000Z','close',put,-250),comboId:'roll'};
  const roll={...event('replacement','2026-09-14T18:01:00.000Z','open',replacement,125),comboId:'roll'};
  const [cycle,...others]=reconcileWheelCycles([roll,close,open,roll]);
  assert.equal(others.length,0);
  assert.equal(cycle.netPremium,75);
  assert.equal(cycle.rolledContracts,1);
  assert.equal(cycle.capital,5000);
  assert.deepEqual(cycle.openOptions,[{...replacement,contracts:1}]);
});

test('a covered call roll releases coverage when its replacement is reported first',()=>{
  const [cycle]=reconcileWheelCycles([
    event('put','2026-09-01','open',put,150),
    event('assigned','2026-09-18','assign'),
    event('call','2026-09-20','open',call,75),
    {...event('replacement','2026-10-12T14:01:00.000Z','open',nextCall,100),comboId:'roll'},
    {...event('buyback','2026-10-12T14:02:00.000Z','close',call,-130),comboId:'roll'},
  ]);
  assert.equal(cycle.status,'call_open');
  assert.equal(cycle.netPremium,195);
  assert.equal(cycle.rolledContracts,1);
  assert.deepEqual(cycle.openOptions,[{...nextCall,contracts:1}]);
  assert.equal(wheelMetrics(cycle).adjustedCostBasis,48.05);
});

test('partial assignments and uncovered calls retain the correct Wheel quantities and premium',()=>{
  const [cycle]=reconcileWheelCycles([
    event('put','2026-09-01','open',put,400,2),
    event('assign','2026-09-18','assign'),
    event('put expiration','2026-09-18','expire'),
    event('calls','2026-09-19','open',call,90,2),
    event('call assignment','2026-10-16','assign',call),
  ]);
  assert.equal(cycle.status,'called_away');
  assert.equal(cycle.shares,0);
  assert.equal(cycle.netPremium,445);
  assert.deepEqual(cycle.openOptions,[]);
});

test('an expired put and a new put form separate cycles, even on the same date',()=>{
  const cycles=reconcileWheelCycles([
    event('put','2026-09-01','open',put,200),
    event('expiry','2026-09-18','expire'),
    event('new put','2026-09-18','open',{...put,expiration:'2026-10-16'},100),
  ]);
  assert.deepEqual(cycles.map(c=>[c.status,c.netPremium,c.rolledContracts]),[
    ['put_expired',200,0],['put_open',100,0],
  ]);
});

test('SnapTrade normalization charges fees once and retains identical fills without IDs',()=>{
  const data={
    transaction_id:null,type:'SELL_TO_OPEN',date:'2026-09-01',units:'-2',amount:'28',price:'1.50',fee:'2',
    instrument:{kind:'option',option_type:'PUT',strike_price:'50',expiration_date:'2026-09-18',
      multiplier:'10',underlying:{symbol:'ABC',currency:'USD'}},
    priced_in:{kind:'cash',code:'USD'},
  } as Activity;
  const close={...data,transaction_id:'close',type:'BUY_TO_CLOSE',units:'1',price:null,amount:'-13'};
  const [linked,unlinked]=normalizeWheelTransactions([{...data,combo_id:'r1'},{...close,order_id:'ordinary'}]);
  assert.equal(linked.comboId,'r1');
  assert.equal(unlinked.comboId,undefined);
  const trades=normalizeWheelTransactions([data,data,close,close]);
  assert.equal(trades.length,3);
  assert.deepEqual(trades.map(trade=>trade.netPremium),[28,28,-13]);
  assert.equal(reconcileWheelCycles(trades)[0].netPremium,43);
});

test('SnapTrade transaction import follows pagination for the entire account',async()=>{
  const offsets:number[]=[];
  const sdk={accountInformation:{getAccountTransactions:async({offset,accountId}:{offset:number;accountId:string})=>{
    assert.equal(accountId,'account');
    offsets.push(offset);
    return {data:{data:[{transaction_id:String(offset)}],pagination:{total:2}}};
  }}} as unknown as ReturnType<typeof snaptradeClient>;
  const result=await readAccountTransactions(sdk,{userId:'user',userSecret:'secret'},'account');
  assert.deepEqual(offsets,[0,1]);
  assert.deepEqual(result.map(row=>row.transaction_id),['0','1']);
});

test('a replacement and buyback across UTC midnight still form one New York roll',()=>{
  const [cycle,...extra]=reconcileWheelCycles([
    event('open','2026-09-01','open',put,200),
    {...event('replacement','2026-09-14T23:59:00Z','open',{...put,strike:48},100),comboId:'roll'},
    {...event('close','2026-09-15T00:01:00Z','close',put,-25),comboId:'roll'},
  ]);
  assert.deepEqual(extra,[]);
  assert.equal(cycle.rolledContracts,1);
  assert.equal(cycle.capital,5000);
  assert.equal(cycle.netPremium,275);
  assert.equal(wheelMetrics({...cycle,capital:0}).annualizedYield,null);
});

test('transaction pagination rejects an offset that repeats a prior page',async()=>{
  const sdk={accountInformation:{getAccountTransactions:async()=>({
    data:{data:[{}],pagination:{offset:0,total:2}},
  })}} as unknown as ReturnType<typeof snaptradeClient>;
  await assert.rejects(readAccountTransactions(sdk,{userId:'user',userSecret:'secret'},'account'),/incomplete/);
});

test('each closed put cycle books its profit once, on the fill that closed it',()=>{
  const total=(events:WheelEvent[])=>[...putCycleResults(reconcileWheelCycles(events))];
  const other={...put,strike:48};
  // Two puts in one cycle expire together: the last expiration carries the whole result.
  const pair=total([event('a','2026-09-01','open',put,200),event('b','2026-09-02','open',other,150),
    event('ax','2026-09-18','expire'),event('bx','2026-09-18','expire',other)]);
  assert.equal(pair.length,1);
  assert.equal(pair[0][1],350);
  // Two buybacks on one date.
  const split=total([event('a','2026-09-01','open',put,400,2),event('c1','2026-09-10','close',put,-100),event('c2','2026-09-10','close',put,-100)]);
  assert.deepEqual(split.map(([,pnl])=>pnl),[200]);
  // A new put on the expiration date must not hide the finished cycle.
  assert.deepEqual(total([event('a','2026-09-01','open',put,200),event('ax','2026-09-18','expire'),
    event('n','2026-09-18','open',{...put,expiration:'2026-10-16'},90)]),[['ax',200]]);
  // A timed roll keeps the cycle open, so the buyback books nothing.
  const next={...put,expiration:'2026-10-16'};
  assert.deepEqual(total([event('a','2026-09-01','open',put,200),{...event('c','2026-09-10T15:00:00.000Z','close',put,-300),comboId:'roll'},
    {...event('r','2026-09-10T15:00:01.000Z','open',next,350),comboId:'roll'},event('rx','2026-10-16','expire',next)]),[['rx',250]]);
});

test('a cycle opened and closed the same day has no annualized yield (MATH-14)',()=>{
  const day={shares:0,shareCost:0,netPremium:50,capital:5000,startedAt:'2026-12-16T15:00:00Z',closedAt:'2026-12-16T19:00:00Z'};
  assert.equal(wheelMetrics(day).annualizedYield,null);
  assert.equal(wheelMetrics({...day,closedAt:'2026-12-17T19:00:00Z'}).annualizedYield,50/5000*365);
});
