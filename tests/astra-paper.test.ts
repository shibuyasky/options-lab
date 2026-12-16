import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser module
import {createPaperLedger} from '../public/paperLedger.js';
// @ts-ignore Browser module
import {sizeContracts,stress} from '../public/paperSizer.js';
// @ts-ignore Browser module
import {allocate} from '../public/profitAllocator.js';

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
