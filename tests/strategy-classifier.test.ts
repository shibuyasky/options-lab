import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyStrategy, type StrategyInput} from '../src/services/strategyClassifier.ts';

const put: StrategyInput = {mode:'paper', side:'sell_to_open', optionType:'put', strike:125, contracts:1};
const call: StrategyInput = {...put, optionType:'call'};

test('CSP includes gross collateral at the exact threshold and in an unconflicted preview', () => {
  const expected = {action:'SELL TO OPEN', strategy:'Cash-Secured Put (CSP)', badge:'Cash-Secured · $12,500 collateral', tone:'positive'};
  assert.deepEqual(classifyStrategy({...put, availableCash:12500}), expected);
  assert.deepEqual(classifyStrategy({...put, mode:'preview'}), expected);
  assert.deepEqual(classifyStrategy({...put, mode:'preview', availableCash:null}), expected);
  assert.equal(classifyStrategy({...put, mode:'live'}).tone, 'warning');
});
test('margin put shows the missing dollars for the entire order', () => {
  assert.deepEqual(classifyStrategy({...put, contracts:2, availableCash:24999.99}), {
    action:'SELL TO OPEN', strategy:'Uncovered / Margin Put (Insufficient Cash)', badge:'Shortfall: needs $0.01 cash', tone:'negative'
  });
  assert.equal(classifyStrategy({...put, mode:'preview', availableCash:0}).tone, 'negative');
});
test('covered call requires a full unlocked lot', () => {
  assert.deepEqual(classifyStrategy({...call, heldUnlockedShares:100}), {
    action:'SELL TO OPEN', strategy:'Covered Call (CC)', badge:'Covered · 100 shares held', tone:'positive'
  });
});
test('naked call warns even one share short', () => {
  assert.deepEqual(classifyStrategy({...call, contracts:2, heldUnlockedShares:199}), {
    action:'SELL TO OPEN', strategy:'Uncovered / Naked Call (Shares Not Held)', badge:'Requires 200 shares (have 199)', tone:'negative'
  });
});
test('buyback is a debit, not a new cash obligation', () => {
  assert.deepEqual(classifyStrategy({...put, side:'buy_to_close', net:-27}), {
    action:'BUY TO CLOSE', strategy:'Close Short Put', badge:'Net debit · $27', tone:'warning'
  });
});
test('two-leg rolls distinguish net credit and debit', () => {
  assert.deepEqual(classifyStrategy({...call, side:'roll', net:42}), {
    action:'ROLL', strategy:'BTC + STO Covered Call', badge:'Net credit · $42', tone:'positive'
  });
  assert.equal(classifyStrategy({...put, side:'roll', net:-3}).badge, 'Net debit · $3');
});
