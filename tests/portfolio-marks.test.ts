import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser module exercised directly by Node.
import {markHoldings} from '../public/portfolioMarks.js';
test('market marks use real timestamped quotes without mutating broker holdings',()=>{
 const now=Date.now();
 const accounts=[{account:{name:'Broker'},positions:[
  {kind:'equity',ticker:'ABC',quantity:'2',currency:'USD',marketValue:'10'},
  {kind:'option',ticker:'ABC',quantity:'-1',currency:'USD',marketValue:'-100'}]}];
 const q={symbol:'ABC',price:12,asOf:new Date(now).toISOString(),dataSource:'delayed'};
 assert.equal(markHoldings(accounts,[q],now)[0].value,24);
 assert.equal(markHoldings(accounts,[q],now)[1].value,null);
 assert.equal(accounts[0].positions[0].marketValue,'10');
 for(const patch of [{dataSource:'theoretical'},{price:NaN},{asOf:new Date(now-3600000).toISOString()}])
  assert.equal(markHoldings(accounts,[{...q,...patch}],now)[0].value,null);
 assert.equal(markHoldings(accounts,[],now)[0].value,null);
});
