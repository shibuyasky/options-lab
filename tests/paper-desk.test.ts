import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser module
import {checkPaper,ruleStatus} from '../public/paperDesk.js';

const now=Date.parse('2026-12-12T19:00:00Z');
const time=new Date(now).toISOString();
const put={source:'simulated',provider:'Preview model',deltaSource:'modeled',kind:'PUT',ticker:'TEST',multiplier:100,
  expiration:'2027-01-11',bid:5,ask:5.1,spot:110,strike:100,delta:-.3,openInterest:500,volume:500,
  asOf:time,retrievedAt:time,quoteAt:time};
const call={...put,kind:'CALL',strike:115,bid:11,ask:11.1,delta:.25};
const h={ticker:'TEST',shares:100,basis:114,available:1};
const a={holdings:[h],power:10000,trades:[]};

test('practice checks term, bid yield, provenance, quote freshness and liquidity before filling',()=>{
  assert.equal(checkPaper(put,a,now).monthly,5);
  assert.equal(checkPaper(call,a,now).monthly,10);
  for(const change of [{source:'live'},{deltaSource:'reported'},{quoteAt:null},{bid:4.99},{bid:0},{ask:4},{ask:9},
    {delta:-.301},{delta:.1},{openInterest:9},{volume:0},{expiration:'2026-12-12'},{expiration:'2027-01-27'},
    {multiplier:10},{retrievedAt:'2026-12-12T18:57:00Z'}])assert.equal(checkPaper({...put,...change},a,now),null);
  assert.equal(checkPaper(put,a,now+120000),null);
  assert.equal(checkPaper({...call,bid:11.01},a,now),null);
});

test('paper revalidation prevents duplicate fills, insufficient collateral and below-basis calls',()=>{
  assert.equal(checkPaper(put,{...a,power:9999},now),null);
  assert.equal(checkPaper(put,{...a,trades:[put]},now),null);
  for(const change of [{basis:116},{available:0},{shares:99}])
    assert.equal(checkPaper(call,{...a,holdings:[{...h,...change}]},now),null);
});

test('21-day review and take-profit evaluate independently on the close ask',()=>{
  const t={...put,review:true,profit:true};
  assert.equal(ruleStatus(t,2.51,now),'');
  assert.equal(ruleStatus(t,2.50,now),'Profit target reached');
  assert.equal(ruleStatus(t,null,now+9*86400000),'Review now');
});
