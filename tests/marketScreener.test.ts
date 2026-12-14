import {test} from 'node:test';
import assert from 'node:assert/strict';
import {screenStocks} from '../src/services/marketScreener.ts';

const row = (symbol: string, lastsale: string, volume: string, marketCap: string, pctchange = '0%') =>
  ({symbol, name: symbol + '  Inc. Common Stock ', lastsale, volume, marketCap, pctchange});
const rows = [
  row('MEGA', '$400.00', '1000000', '3,000,000,000,000', '-0.5%'),     // $400M traded, largest
  row('SMALL', '$12.00', '5000000', '900000000.00', '9.1%'),             // small cap, $60M traded, biggest move
  row('MID', '$60.00', '2000000', '8000000000', '-3%'),                  // $120M traded
  row('PENNY', '$3.00', '90000000', '2000000000', '40%'),                // under $5
  row('MICRO', '$20.00', '9000000', '250000000', '30%'),                 // under $300M cap
  row('THIN', '$50.00', '100000', '5000000000', '25%'),                  // $5M traded
  row('IAUX.WS', '$9.00', '9000000', '900000000', '50%'),                // warrant
  row('BRK/B', '$480.00', '3000000', '1000000000000', '1%'),             // slash share class
  row('BAD', 'n/a', '1000000', '9000000000'),
  {...row('GOOGM', '$40.00', '9000000', '900000000000', '20%'), name: 'Alphabet Inc. Depositary Shares representing a 1/20th Interest in a Share of Series A Mandatory Convertible Preferred Stock'},
  {...row('ABXL', '$25.00', '9000000', '900000000', '20%'), name: 'Abacus Global Management Inc. 9.875% Fixed Rate Senior Notes'},
  null,
];

test('screen keeps notable small-cap-and-up stocks and ranks by activity, size or move',()=>{
  assert.deepEqual(screenStocks(rows,'active',null).map(s=>s.symbol),['MEGA','MID','SMALL']);
  assert.deepEqual(screenStocks(rows,'largest',null).map(s=>s.symbol),['MEGA','MID','SMALL']);
  assert.deepEqual(screenStocks(rows,'movers',null).map(s=>s.symbol),['SMALL','MID','MEGA']);
  const [small] = screenStocks(rows,'movers',null);
  assert.deepEqual(small,{symbol:'SMALL',name:'SMALL Inc. Common Stock',price:12,marketCap:9e8,dollarVolume:6e7,pctChange:9.1});
});

test('price cap keeps only stocks whose 100-share put fits the cash, and the list is bounded',()=>{
  assert.deepEqual(screenStocks(rows,'active',100).map(s=>s.symbol),['MID','SMALL']);
  assert.deepEqual(screenStocks(rows,'active',10),[]);
  const many = Array.from({length:60},(_,i)=>row('T'+String.fromCharCode(65+i%26)+String.fromCharCode(65+Math.floor(i/26)),'$10.00',String(2e6+i),'1000000000'));
  const top = screenStocks(many,'active',null);
  assert.equal(top.length,40);
  assert.equal(top[0].dollarVolume,10*(2e6+59));
  assert.deepEqual(screenStocks('not rows','active',null),[]);
});
