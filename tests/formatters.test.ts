import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser JavaScript module.
import {currency,quantity,accountLabel} from '../public/formatters.js';
test('currency, missing basis, fractional shares and account labels',()=>{
 assert.equal(currency(1626.0000000002),'$1,626.00');
 assert.equal(currency(-222.00000000002),'-$222.00');
 assert.equal(currency(null),'?');
 assert.equal(quantity('0.1234567800'),'0.12345678');
 assert.equal(quantity(100),'100');
 assert.equal(accountLabel({name:'Robinhood Individual',number:'****1234'}),'Robinhood Individual (••1234)');
 assert.equal(accountLabel({name:'Robinhood',id:'9f8e7d6c-raw-uid'}),'Robinhood');
});
