import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {capacity,cspSymbol,defaults,rankPuts,efficiencyPick,putHistory} from '../public/csp.js';
const now=Date.parse('2026-12-10T16:00:00Z');
const quote={ticker:'ABC',expiration:'2027-01-09',delta:-0.25,strike:50,bid:2.5,ask:2.6,multiplier:100,quoteAt:new Date(now).toISOString(),spot:55,volume:40,openInterest:60,source:'live'};
const rank=(...changes:Record<string,unknown>[])=>rankPuts(changes.map(change=>({...quote,asOf:quote.quoteAt,retrievedAt:quote.quoteAt,...change})),{...defaults,maxDelta:.30},now);
test('both scanner sides require all three live timestamps within the inclusive two-minute window',()=>{
  for(const side of [{},{kind:'CALL',delta:.25,strike:60}]){
    for(const key of ['quoteAt','asOf','retrievedAt']){
      const edge=rank({...side,[key]:new Date(now-120000).toISOString()})[0];
      assert.equal(edge.freshUntil,now);
      assert.ok(edge.pick);
      for(const bad of [null,'invalid',new Date(now-120001).toISOString(),new Date(now+5001).toISOString()]){
        const row=rank({...side,[key]:bad})[0];
        assert.equal(row.pick,undefined);
        assert.equal(row.freshUntil,null);
      }
    }
  }
});
test('CSP calendar normalization, inclusive targets and raw boundaries',()=>{
  const [r]=rank({});assert.deepEqual([r.dte,r.premium,r.collateral,r.actual,r.monthly,r.premium/r.dte,r.strike-r.bid],[30,250,5000,5,5,250/30,47.5]);
  const [short]=rank({expiration:'2026-12-25'});assert.equal(short.monthly,10);assert.equal(short.status,'In target');assert.equal(short.premium,250);
  assert.equal(rank({bid:2.49999})[0].status,'Below target');
});
test('CSP best and closest matches are deterministic and exclude unverified quotes',()=>{
  const [best]=rank({symbol:'Z'},{symbol:'A'});assert.equal(best.symbol,'A');assert.match(best.pick,/Best/);
  assert.equal(rank({bid:2.4,ask:2.45},{bid:6,ask:6.1})[0].pick,'Closest match');
  for(const change of [{bid:null},{bid:0},{spot:45},{quoteAt:null},{quoteAt:'2026-12-10T14:00:00Z'},{multiplier:null},{ask:1},{source:'simulated'}])assert.equal(rank(change)[0].pick,undefined);
  assert.equal(rank({spot:45})[0].intrinsic,5);
  assert.equal(cspSymbol('Find the best CSP on AAPL for my 5–10% monthly target'),'AAPL');
});
test('inside the target the Wheel Score orders contracts, but never beats the target or a rejection',()=>{
  const rows=(...changes:Record<string,unknown>[])=>rankPuts(changes.map(change=>({...quote,asOf:quote.quoteAt,retrievedAt:quote.quoteAt,...change})),{...defaults,maxDelta:.30},now,undefined,
    (list:any[])=>list.forEach(row=>{row.v2={wheelScore:row.points};}));
  const ranked=rows({symbol:'TIGHT',points:66,ask:2.51},{symbol:'BEST',points:82},{symbol:'MISS',points:99,bid:2.4,ask:2.45},{symbol:'ITM',points:100,spot:45});
  assert.deepEqual(ranked.map((r:{symbol:string})=>r.symbol),['BEST','TIGHT','MISS','ITM']);
  assert.deepEqual(ranked.map((r:{pick?:string})=>Boolean(r.pick)),[true,false,false,false]);
});
test('CSP capacity uses selected USD balances after short puts and respects buying power',()=>{
  const account={balances:[{currency:'USD',cash:'10000',buyingPower:'9000'}],positions:[{kind:'option',currency:'USD',quantity:'-1',strike:60,multiplier:100,putCall:'PUT'}]};
  assert.equal(capacity(account,5000),0);assert.equal(capacity({...account,positions:[]},5000),1);assert.equal(capacity(null,5000),null);
});

test('personal CSP limits include signed delta boundary and 45 DTE, and keep same-day returns finite',()=>{
  assert.ok(rank({delta:-0.30,expiration:'2027-01-24'})[0].pick);
  for(const change of [{delta:-0.30001},{delta:null},{delta:0.25},{deltaSource:'modeled'},{expiration:'2027-01-25'}])assert.equal(rank(change)[0].pick,undefined);
  const [today]=rank({expiration:'2026-12-10'});
  assert.equal(today.actual,5);assert.equal(today.monthly,null);assert.equal(today.pick,undefined);
});
test('selected account history counts losses and separates assigned or open cycles',()=>{
  const base={ticker:'ABC',accountId:'A',currency:'USD',status:'put_closed',netPremium:100,capital:1000,startedAt:'2026-11-20T19:00:00Z',closedAt:'2026-12-01T19:00:00Z'};
  const history=putHistory([base,{...base,netPremium:-150},{...base,status:'called_away'},{...base,accountId:'B'},{...base,currency:'CAD'}],'A').get('ABC');
  assert.deepEqual([history.closed,history.wins,history.losses,history.other,history.net,history.medianDays,history.worst.netPremium],[2,1,1,1,-50,11,-150]);
});
test('efficiency pick prioritizes target distance and skips unaffordable or ineligible contracts',()=>{
  const rows=rank({ticker:'SLOW'},{ticker:'FAST',expiration:'2026-12-25'},{ticker:'HIGH',bid:6,ask:6.1},{ticker:'INVALID',delta:null});
  assert.equal(efficiencyPick(rows,null).ticker,'FAST');
  assert.equal(efficiencyPick(rows,{balances:[{currency:'USD',cash:4999}],positions:[]}),undefined);
});

test('calls use share value for yield and both sides reject invalid quotes and label near misses',()=>{
  const call={kind:'CALL',spot:50,strike:55,bid:2.5,ask:2.55,delta:.25};
  const [row]=rank(call);
  assert.deepEqual([row.actual,row.monthly,row.collateral,row.stress],[5,5,5000,-750]);
  for(const side of [{},call]){
    assert.equal(rank({...side,bid:null})[0].pick,undefined);
    assert.equal(rank({...side,bid:2,ask:1})[0].pick,undefined);
    assert.equal(rank({...side,bid:1,ask:1.05})[0].pick,'Closest match');
  }
});
