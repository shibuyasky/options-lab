import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzePortfolio,rankCandidates} from '../src/services/strategyScanner.ts';
const now=Date.UTC(2026,0,1);
test('coverage stays within each account and flags expiring short calls',()=>{
 const result=analyzePortfolio([{account_id:'a',account:{},positions:[
 {kind:'stock',ticker:'ABC',quantity:'250'},
 {kind:'option',ticker:'ABC',quantity:'-1',putCall:'CALL',strike:'100',expiration:'2026-01-08'}
 ]},{account_id:'b',account:{},positions:[{kind:'stock',ticker:'ABC',quantity:'50'}]}],{ABC:101},now);
 assert.equal(result[0].coverage[0].availableContracts,1);
 assert.equal(result[0].coverage[0].coveredShares,100);
 assert.equal(result[1].coverage[0].availableContracts,0);
 assert.equal(result[0].risks[0].nearExpiration,true);
 assert.equal(result[0].risks[0].inTheMoney,true);
 assert.equal(analyzePortfolio([{account_id:'a',account:{},positions:[{kind:'option',ticker:'ABC',quantity:'-1',expiration:'2026-01-08'}]}],{},now)[0].risks[0].inTheMoney,null);
});
test('ranking rejects missing prices, protects cost basis and is deterministic',()=>{
 const c={symbol:'C',kind:'CALL' as const,strike:110,expiration:'2026-01-20',bid:1,ask:1.05,openInterest:100};
 const result=rankCandidates([c],100,'time-efficiency',now,105);
 assert.equal(result.length,1);assert(result[0].annualizedYield>0);
 assert.deepEqual(rankCandidates([c],100,'portfolio-recovery',now,105),rankCandidates([c],100,'capital-protection',now,105));
 assert.deepEqual(rankCandidates([{...c,bid:null}],100,'maximum-income',now,105),[]);
 assert.deepEqual(rankCandidates([c],100,'wheel',now,115),[]);
 assert.deepEqual(rankCandidates([{...c,ask:2}],100,'maximum-income',now,105),[]);
});
