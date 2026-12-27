import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser module
import {createPaperLedger} from '../public/paperLedger.js';
// @ts-ignore Browser module
import {sizeContracts,sizeShares,stress} from '../public/paperSizer.js';
// @ts-ignore Browser module
import {allocate,bucketRoom,creditBlock} from '../public/profitAllocator.js';
// @ts-ignore Browser module
import {portfolioImpact} from '../public/portfolioImpact.js';
// @ts-ignore Browser module
import {markSpread} from '../public/paperManagement.js';

test('share locks span FIFO lots and survive partial sales',()=>{
  const l=createPaperLedger();
  assert.equal(sizeContracts({ticker:'XYZ',kind:'PUT',strike:100},l.snapshot()).count,2);
  assert.ok(l.stock('XYZ',40,100));
  assert.ok(l.stock('XYZ',180,110));
  const row={ticker:'XYZ',kind:'CALL',strike:120,bid:2,contracts:2,spot:110,id:'cc'};
  assert.equal(sizeContracts(row,l.snapshot()).count,2);
  assert.ok(l.record(row));
  assert.equal(l.snapshot().holdings[0].lockedShares,200);
  assert.equal(l.stock('XYZ',-21,110),false);
  assert.ok(l.stock('XYZ',-20,110));
  assert.equal(stress(l.snapshot(),.2).called,2);
  assert.ok(l.close('cc',1,'2026-12-10'));
  assert.equal(l.snapshot().holdings[0].available,2);
});

test('allocation redirects unverified or concentrated credit risk to cash',()=>{
  const a={net:100000,power:50000,sweep:30000,value:20000};
  assert.deepEqual(allocate(a,'Balanced Hybrid',50),[13000,9000,6000,2000]);
  assert.equal(allocate(a,'Balanced Hybrid',null)[3],0);
  assert.equal(allocate({...a,value:20001},'Balanced Hybrid',90)[3],0);
});

for(const kind of ['CALL','PUT']) test(kind+' vertical requires realized funds and settles both legs',()=>{
  const at='2026-12-10T16:00:00Z',now=Date.parse(at),expiration='2027-01-15';
  const l=createPaperLedger(), call=kind==='CALL';
  const base={kind,source:'simulated',qty:2,expiration,quoteAt:at};
  const legs=[{...base,side:'buy',strike:100,bid:call?3.9:1.9,ask:call?4:2},
    {...base,side:'sell',strike:105,bid:call?2:4,ask:call?2.1:4.1}];
  const snapshot={symbol:'XYZ',spot:100,expiration,asOf:at,retrievedAt:at,dataSource:'simulated',calls:legs,puts:legs};
  const draft={symbol:'XYZ',legs,snapshot,ivRank:55};
  const fill=()=>l.spread(draft,'Balanced Hybrid',now);
  assert.equal(fill(),false);
  assert.ok(l.stock('XYZ',500,100));
  assert.ok(l.stock('XYZ',-500,120));
  assert.ok(fill());
  assert.equal(l.snapshot().reserved,call?0:1000);
  assert.ok(fill());
  assert.equal(l.snapshot().cash,109960);
  assert.equal(l.snapshot().sweep,9960);
});

test('staged ETF purchases consume closed profit only once',()=>{
  const l=createPaperLedger();
  assert.equal(l.stock('SPY',1,500,500),false);
  assert.ok(l.stock('XYZ',100,50));
  assert.ok(l.stock('XYZ',-100,55));
  assert.equal(l.stock('SPY',1,500,499),false);
  assert.ok(l.stock('SPY',1,500,500));
  assert.equal(l.snapshot().sweep,0);
  assert.equal(l.snapshot().realized,500);
  assert.equal(l.stock('SPY',1,500,500),false);
  assert.throws(()=>allocate(l.snapshot(),[40,30,40,0],55));
});

test('two long calls buy at ask and exit at bid, stale legs rejected',()=>{
  const at='2026-12-10T16:00:00Z',now=Date.parse(at),expiration='2027-01-15';
  const l=createPaperLedger();
  const leg={kind:'CALL',side:'buy',qty:2,strike:100,ask:2,bid:1.95,quoteAt:at,expiration,multiplier:100};
  const snapshot={symbol:'XYZ',spot:100,expiration,asOf:at,retrievedAt:at,dataSource:'simulated',calls:[leg]};
  const fill=()=>l.spread({symbol:'XYZ',legs:[leg],snapshot},'Cash Sweep',now);
  assert.ok(fill());
  assert.equal(l.snapshot().cash,99600);
  leg.quoteAt=new Date(now-125000).toISOString();
  assert.equal(fill(),false);
  leg.quoteAt=at;
  assert.ok(fill());
  assert.equal(l.snapshot().cash,99990);
  assert.equal(l.snapshot().realized,-10);
});

test('call profit joins the reinvestable pool only when the shares leave, including earlier rolls',()=>{
  const l=createPaperLedger();
  const put={id:'P1',ticker:'XYZ',kind:'PUT',strike:50,bid:2,spot:40,contracts:1,expiration:'2026-12-18'};
  const call={id:'C1',ticker:'XYZ',kind:'CALL',strike:55,bid:1.5,ask:1.6,spot:40,contracts:1,expiration:'2026-12-18'};
  assert.ok(l.record(put) && l.assign('P1','2026-12-18') && l.record(call));
  assert.ok(l.close('C1',.5,'2026-12-20'));
  assert.equal(l.snapshot().realized,100);
  assert.equal(l.snapshot().sweep,0);
  assert.ok(l.record({...call,id:'C2'}));
  assert.ok(l.close('C2',.5,'2026-12-21',{...call,id:'C3',expiration:'2027-01-15'}));
  assert.equal(l.snapshot().sweep,0);
  assert.ok(l.assign('C3','2027-01-15'));
  // Shares 500, put 200, first call 100, rolled call 100, last call 150.
  assert.equal(l.snapshot().realized,1050);
  assert.equal(l.snapshot().sweep,1050);
});

test('an SPY purchase does not restart the split of the profit pool',()=>{
  const a={net:100000,power:50000,sweep:10000,value:0};
  assert.deepEqual(allocate(a,'Core Compounder',null),[5000,5000,0,0]);
  assert.deepEqual(allocate({...a,sweep:5000,distributed:5000},'Core Compounder',null),[5000,0,0,0]);
  assert.deepEqual(allocate({...a,sweep:7000,distributed:3000},'Balanced Hybrid',60),[4000,0,2000,1000]);
});

test('open spreads count toward ticker stress, the 20% cap and current marks',()=>{
  const spread={ticker:'XYZ',kind:'PUT',low:100,high:105,contracts:2,mark:-44000,loss:60000,expiration:'2026-12-18'};
  const account={net:20000,power:20000,trades:[],holdings:[],spreads:[spread]};
  const row={ticker:'XYZ',kind:'PUT',strike:100,bid:2,spot:100,contracts:1};
  assert.equal(portfolioImpact(row,{...account,spreads:[]}).down20,-1800);
  assert.equal(portfolioImpact(row,account).down20,-2360);
  assert.equal(portfolioImpact(row,{...account,spreads:[{...spread,closed:true}]}).down20,-1800);
  assert.equal(sizeContracts({...row,strike:20},{...account,spreads:[]}).count,2);
  assert.equal(sizeContracts({...row,strike:20},account).count,1);
  const now=Date.parse('2026-12-11T18:00:00Z'), at=new Date(now).toISOString();
  const leg=(strike:number,bid:number,ask:number)=>({strike,kind:'PUT',bid,ask,quoteAt:at});
  const chain={asOf:at,retrievedAt:at,puts:[leg(100,30,30.2),leg(105,34.8,35)],calls:[]};
  const p={...spread};
  markSpread(p,{...chain,asOf:new Date(now-3600000).toISOString()},now);
  assert.equal(p.mark,-44000,'stale rows never move a mark');
  markSpread(p,chain,now);
  assert.equal(p.mark,-100000);
});

test('an open spread shrinks the room for the next one, and the ledger agrees',()=>{
  const at='2026-12-10T16:00:00Z',now=Date.parse(at),expiration='2027-01-15';
  const l=createPaperLedger();
  assert.ok(l.stock('XYZ',500,100) && l.stock('XYZ',-500,120)); // $10,000 of closed profit
  const draft=(low:number,qty:number)=>{
    const base={kind:'CALL',source:'simulated',qty,expiration,quoteAt:at};
    const legs=[{...base,side:'buy',strike:low,bid:3.9,ask:4},{...base,side:'sell',strike:low+5,bid:2,ask:2.1}];
    return {symbol:'XYZ',legs,snapshot:{symbol:'XYZ',spot:100,expiration,asOf:at,retrievedAt:at,dataSource:'simulated',calls:legs,puts:[]},ivRank:55};
  };
  const room=()=>bucketRoom(l.snapshot(),'Balanced Hybrid',55,2).room; // 20% of $10,000; one spread costs $200
  assert.equal(room(),200000);
  assert.ok(l.spread(draft(100,7),'Balanced Hybrid',now));
  assert.equal(room(),60000);
  assert.equal(l.spread(draft(110,4),'Balanced Hybrid',now),false);
  assert.ok(l.spread(draft(110,3),'Balanced Hybrid',now));
  assert.deepEqual(bucketRoom(l.snapshot(),'Balanced Hybrid',55,2),{room:0,reason:'in this bucket'});
});

test('bucket room names its limit and bull puts say why they are blocked',()=>{
  const a={net:100000,power:50000,sweep:300,value:0};
  assert.deepEqual(bucketRoom(a,[0,0,100,0],null,2),{room:30000,reason:'in this bucket'});
  const debit={kind:'PUT',loss:10000};
  assert.deepEqual(bucketRoom({...a,spreads:[debit]},[0,0,100,0],null,2),{room:20000,reason:'realized profit'});
  assert.deepEqual(bucketRoom({...a,spreads:[{...debit,long:true},{...debit,closed:true}]},[0,0,100,0],null,2).room,30000);
  // All open bull puts together stay within 2% of net.
  assert.equal(bucketRoom({...a,sweep:9000,spreads:[{kind:'PUT',loss:150000}]},[0,0,0,100],60,3).room,50000);
  assert.equal(creditBlock(a,null),'IV Rank unknown');
  assert.equal(creditBlock(a,49),'IV Rank 49 is under 50');
  assert.equal(creditBlock({...a,value:20001},60),'Shares are over 20% of net');
  assert.equal(creditBlock(a,50),'');
});

test('suggested shares fill whole lots inside the ticker target and cash buffer',()=>{
  const a={net:100000,power:100000,trades:[],holdings:[],spreads:[]};
  assert.deepEqual(sizeShares('XYZ',55,a),{count:300,calls:3}); // 363 fit
  assert.deepEqual(sizeShares('XYZ',250,a),{count:80,calls:0});
  assert.deepEqual(sizeShares('XYZ',55,{...a,power:10000}),{count:0,calls:0});
  const held={ticker:'XYZ',shares:50,lockedShares:0,price:55};
  assert.deepEqual(sizeShares('XYZ',55,{...a,holdings:[held]}),{count:300,calls:3});
  assert.equal(sizeShares('XYZ',55,{...a,trades:[{ticker:'XYZ',kind:'PUT',strike:200,contracts:1}]}).count,0);
  assert.equal(sizeContracts({ticker:'XYZ',kind:'PUT',strike:118},a).reason,'20% ticker target · 1 = 11.8% of net · 2 = 23.6% of net');
});
