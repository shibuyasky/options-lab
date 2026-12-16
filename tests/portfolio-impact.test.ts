import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser ES module
import {decisionMetrics,portfolioImpact} from '../public/portfolioImpact.js';

const put={kind:'PUT',ticker:'XYZ',spot:100,strike:100,bid:1,ask:1.04,volume:80,openInterest:120,delta:-.25};
const account={net:100000,power:50000,holdings:[{ticker:'XYZ',shares:100}],
  trades:[{...put,strike:95,contracts:2,mark:2},{...put,ticker:'ABC',strike:50,contracts:3,mark:5}]};

test('term premium uses put strike or covered stock value, without short-DTE scaling',()=>{
  const q=decisionMetrics({...put,bid:.72,ask:.74},4);
  assert.equal(q.term,.72);
  assert.ok(Math.abs(q.monthly-5.4)<1e-9);
  assert.equal(decisionMetrics({...put,kind:'CALL',strike:110},10).term,1);
  assert.equal(decisionMetrics(put,0).monthly,null);
});

test('liquidity confidence respects volume, OI, spread and missing inputs',()=>{
  assert.equal(decisionMetrics(put,4).confidence,'High');
  for (const change of [{volume:0},{openInterest:5},{ask:1.5}])
    assert.equal(decisionMetrics({...put,...change},4).confidence,'Low');
  assert.equal(decisionMetrics({...put,volume:null},4).confidence,'Unknown');
});

test('assignment concentration includes same-ticker lots while gross funding includes every put',()=>{
  const impact=portfolioImpact(put,account);
  assert.equal(impact.concentration,40);
  assert.equal(impact.assignment,44000);
  assert.equal(impact.allocation,10);
  assert.deepEqual(impact.warnings,['High concentration']);
  const multi=portfolioImpact({...put,contracts:2},{...account,power:21000});
  assert.deepEqual([multi.allocation,multi.concentration,multi.assignment,multi.remaining],[20,50,54000,1200]);
  assert.ok(multi.warnings.includes('Tight collateral'));
});

test('ticker stress replaces existing mark liabilities and includes the new credit exactly once',()=>{
  const impact=portfolioImpact(put,account);
  assert.deepEqual([impact.down10,impact.down20],[-2500,-6500]);
  const empty={...account,trades:[],holdings:[]};
  const otm=portfolioImpact({...put,strike:85},empty);
  assert.deepEqual([otm.down10,otm.down20],[100,-400]);
});

test('covered calls release shares on assignment and never add a second stock loss',()=>{
  const call={...put,kind:'CALL',strike:110};
  const impact=portfolioImpact(call,account);
  assert.deepEqual([impact.concentration,impact.assignment,impact.down10,impact.down20],[20,34000,-1500,-4500]);
  const existing=portfolioImpact(put,{...account,trades:[{...call,mark:2}]});
  assert.equal(existing.down10,-1700);
});

test('missing or nonpositive paper equity never fabricates allocation percentages',()=>{
  assert.equal(portfolioImpact(put,undefined),null);
  const impact=portfolioImpact(put,{...account,net:0,power:0});
  assert.equal(impact.allocation,null);
  assert.equal(impact.concentration,null);
  assert.ok(impact.warnings.includes('Insufficient cash'));
});

test('existing covered calls deliver their shares in the assignment concentration; zero equity stays finite',()=>{
  const call={...put,kind:'CALL',strike:110,mark:2};
  // 100 owned + 100 from the new put − 100 called away by the existing call = 100 shares · $100 on $100k.
  assert.equal(portfolioImpact(put,{...account,trades:[call]}).concentration,10);
  const multi=portfolioImpact({...put,contracts:3},{...account,net:-500,power:0,trades:[{...call,contracts:2}],holdings:[{ticker:'XYZ',shares:200}]});
  assert.deepEqual([multi.allocation,multi.concentration,multi.assignment],[null,null,30000]);
  assert.ok([multi.remaining,multi.down10,multi.down20].every(Number.isFinite));
  assert.deepEqual(multi.warnings,['Insufficient cash']);
});

test('three proposed puts and two covered calls stress owned shares once at zero equity',()=>{
  const call={...put,kind:'CALL',strike:110,mark:2,contracts:2};
  const impact=portfolioImpact({...put,contracts:3},{net:0,power:30000,trades:[call],holdings:[{ticker:'XYZ',shares:200}]});
  assert.deepEqual([impact.concentration,impact.allocation,impact.remaining],[null,null,300]);
  assert.deepEqual([impact.down10,impact.down20],[-4300,-9300]);
});

test('current spot drives both stress and marked net, and wide markets cap liquidity',()=>{
  const historical={...account,net:99000,holdings:[{ticker:'XYZ',shares:100,price:90}]};
  assert.deepEqual(portfolioImpact(put,historical),portfolioImpact(put,account));
  assert.notEqual(decisionMetrics({...put,bid:.95,ask:1.05},4).confidence,'High');
});
