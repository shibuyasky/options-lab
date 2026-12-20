import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {ledgerKpis} from '../public/wheelTracker.js';

const now = Date.parse('2026-12-12T15:00:00Z');
const cycle = {currency:'USD', tracked:true, closedAt:null, netPremium:500, positionsMatch:true};
const closed = {...cycle, closedAt:'2026-12-02T15:00:00Z', netPremium:125.25};

test('header separates open cycles from net premiums on tracked USD cycles closed within 30 days', () => {
  const cycles = [cycle, closed, {...closed, netPremium:-25}, {...cycle, tracked:false},
    {...cycle, currency:'CAD'}, {...closed, currency:'CAD'}, {...closed, tracked:false},
    {...closed, closedAt:'2026-11-12T15:00:00Z'}, {...closed, closedAt:'2026-12-14T15:00:00Z'}];
  assert.deepEqual(ledgerKpis({connected:true,cycles},now), {active:1,realized:100.25});
});

test('header leaves unavailable ledger values blank instead of fabricating zero premiums', () => {
  for(const data of [null, {connected:false,cycles:[cycle]}]) {
    assert.deepEqual(ledgerKpis(data,now), {active:null,realized:null});
  }
  assert.deepEqual(ledgerKpis({connected:true,cycles:[]},now), {active:0,realized:0});
  assert.deepEqual(ledgerKpis({connected:true, cycles:[{...closed,netPremium:null}]},now), {active:0,realized:null});
  for (const entry of [{...cycle, currency:'CAD'}, {...cycle, positionsMatch:false}, {...cycle, tracked:false}]) {
    assert.deepEqual(ledgerKpis({connected:true,cycles:[entry]},now), {active:null,realized:null});
  }
});
