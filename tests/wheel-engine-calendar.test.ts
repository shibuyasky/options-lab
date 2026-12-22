import test from 'node:test';
import assert from 'node:assert/strict';
import * as browser from '../public/components/sessionHours.js';
import * as engine from '../packages/wheel-engine/src/sessionHours.ts';

test('browser and npm session calendars agree for 2026 through 2028', () => {
  for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2029, 0, 1); day += 86400000) {
    assert.deepEqual(engine.sessionHours(day), browser.sessionHours(day), new Date(day).toISOString());
  }
  for (const symbol of ['SPY', 'QQQ', 'IWM', 'AAPL', 'NVDA', 'GLD', 'VOO', '']) {
    assert.equal(engine.optionClose(symbol, 0), browser.optionClose(symbol, 0));
  }
});
