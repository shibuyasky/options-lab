import assert from 'node:assert/strict';
import {test} from 'node:test';
// @ts-ignore Browser module
import {marketSession} from '../public/components/sessionHours.js';
// @ts-ignore Browser module
import {limitMode, limitOrderText} from '../public/components/tradePlan.js';
// @ts-ignore Browser module
import {readPrefs, savePrefs} from '../public/builderPrefs.js';

test('market session pill is computed in New York time and knows holidays and half days', () => {
  const at = (iso: string) => marketSession(Date.parse(iso)).label;
  assert.equal(at('2026-12-16T14:30:00Z'), 'Market Open', '9:30 ET opens');
  assert.equal(at('2026-12-16T14:29:00Z'), 'Pre-Market');
  assert.equal(at('2026-12-16T20:59:00Z'), 'Market Open');
  assert.equal(at('2026-12-16T21:00:00Z'), 'After-Hours', '4:00 ET closes');
  assert.equal(at('2026-12-17T01:00:00Z'), 'Market Closed', 'after 8 PM ET');
  assert.equal(at('2026-12-16T08:59:00Z'), 'Market Closed', 'before 4 AM ET');
  assert.equal(at('2026-12-19T16:00:00Z'), 'Weekend Closed');
  assert.equal(at('2026-12-25T16:00:00Z'), 'Holiday Closed');
  assert.equal(at('2026-11-27T18:30:00Z'), 'After-Hours', 'day after Thanksgiving closes at 1 PM');
  assert.equal(at('2026-07-06T14:00:00Z'), 'Market Open', 'EDT: 10:00 ET');
  assert.match(marketSession(Date.parse('2026-12-16T22:00:00Z')).title, /spreads can be much wider/);
});

test('copy limit order text', () => {
  assert.equal(limitOrderText({ticker: 'FIGR', expiration: '2026-12-24', strike: 29, kind: 'CALL', limit: 0.45, mode: 'Mid'}),
    'STO 1x FIGR Dec 24 2026 $29.00 Call @ $0.45 Limit (Mid)');
  assert.equal(limitOrderText({sell: false, contracts: 2, ticker: 'SPY', expiration: '2027-01-15', strike: 700.5, kind: 'PUT', limit: 1.2}),
    'BTC 2x SPY Jan 15 2027 $700.50 Put @ $1.20 Limit');
  const quote = {bid: 0.40, ask: 0.50, target: 0.47};
  assert.deepEqual([0.47, 0.45, 0.40, 0.50, 0.43].map(price => limitMode(price, quote)), ['Target', 'Mid', 'Bid', 'Ask', 'Custom']);
});

test('builder preferences persist per account and drop bad values', () => {
  const store = new Map<string, string>();
  const storage = {getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }};
  assert.deepEqual(readPrefs(storage, 'guest'), {});
  savePrefs({ticker: 'FIGR', strategy: 'cc'}, storage, 'guest');
  savePrefs({pricingMode: 'bid', dtePreset: 90}, storage, 'guest');
  assert.deepEqual(readPrefs(storage, 'guest'), {ticker: 'FIGR', strategy: 'cc', pricingMode: 'bid', dtePreset: 90});
  assert.deepEqual(readPrefs(storage, 'ol-builder-prefs.account-2'), {}, 'another account starts clean');
  savePrefs({ticker: '<script>', strategy: 'straddle', dtePreset: -1}, storage, 'guest');
  assert.equal(readPrefs(storage, 'guest').ticker, 'FIGR', 'invalid values are ignored');
  store.set('broken', '{not json');
  assert.deepEqual(readPrefs(storage, 'broken'), {});
});
