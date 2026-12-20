import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PoolClient} from 'pg';
import {alertTrigger, checkAlerts, createAlert, MAX_ALERT_RULES} from '../src/services/alerts.ts';

const base = {ticker: 'ABC', expiration: '2026-07-10', enabled: true};

test('expiration alerts include their threshold and expiration day, and ignore expired or paused rules', () => {
  const rule = {...base, kind: 'expiration', daysBefore: 7} as const;
  assert.equal(alertTrigger(rule, '2026-07-02'), null);
  assert.deepEqual(alertTrigger(rule, '2026-07-03'), {daysToExpiration: 7, spot: null});
  assert.deepEqual(alertTrigger(rule, '2026-07-10'), {daysToExpiration: 0, spot: null});
  assert.equal(alertTrigger(rule, '2026-07-11'), null);
  assert.equal(alertTrigger({...rule, enabled: false}, '2026-07-10'), null);
});

test('ITM calls and puts respect strike direction, exact thresholds, and missing quotes', () => {
  const call = {...base, kind: 'itm', optionType: 'CALL', strike: 100, thresholdPercent: 10} as const;
  const put = {...call, optionType: 'PUT'} as const;
  const today = '2026-07-08';
  assert.equal(alertTrigger(call, today, 109.99), null);
  assert.deepEqual(alertTrigger(call, today, 110), {daysToExpiration: 2, spot: 110});
  assert.equal(alertTrigger(put, today, 90.01), null);
  assert.deepEqual(alertTrigger(put, today, 90), {daysToExpiration: 2, spot: 90});
  assert.equal(alertTrigger({...call, thresholdPercent: 0}, today, 100), null);
  assert.equal(alertTrigger({...put, thresholdPercent: 0}, today, 101), null);
  assert.ok(alertTrigger({...put, thresholdPercent: 0}, today, 99.99));
  assert.equal(alertTrigger(call, today), null);
  assert.equal(alertTrigger(call, today, Number.NaN), null);
});

test('checking alerts uses the New York date, records eligible rules once and reports missing quotes', async () => {
  const expiration = {...base, id: 'exp', kind: 'expiration', daysBefore: 0};
  const call = {...base, id: 'call', kind: 'itm', optionType: 'CALL', strike: 100, thresholdPercent: 0};
  const missing = {...call, ticker: 'XYZ', id: 'missing'};
  const recorded = new Set<string>();
  const c = {async query(sql: string, params: [string, string]) {
    assert.equal(params[0], 'tenant');
    if (sql.startsWith('SELECT')) {
      assert.equal(params[1], '2026-07-10');
      assert.match(sql, /NOT EXISTS/);
      return {rows: [expiration, call, missing].filter(rule => !recorded.has(rule.id))};
    }
    assert.match(sql, /ON CONFLICT \(tenant_id, rule_id\) DO NOTHING/);
    const triggers = JSON.parse(params[1]) as {ruleId: string; daysToExpiration: number; spot: number | null}[];
    assert.deepEqual(triggers, [{ruleId: 'exp', daysToExpiration: 0, spot: null},
      {ruleId: 'call', daysToExpiration: 0, spot: 110}]);
    triggers.forEach(trigger => recorded.add(trigger.ruleId));
    return {rowCount: triggers.length};
  }} as unknown as PoolClient;
  const now = Date.parse('2026-07-11T01:00:00Z');
  const first = await checkAlerts(c, 'tenant', async tickers => {
    assert.deepEqual(tickers, ['ABC', 'XYZ']);
    return new Map([['ABC', 110]]);
  }, now);
  const second = await checkAlerts(c, 'tenant', async tickers => {
    assert.deepEqual(tickers, ['XYZ']);
    return new Map([['XYZ', Number.NaN]]);
  }, now);
  assert.deepEqual(first, {triggered: 2, missingQuotes: ['XYZ']});
  assert.deepEqual(second, {triggered: 0, missingQuotes: ['XYZ']});
});

test('a user can keep at most 200 alert rules (SEC-13)', async () => {
  const sql: string[] = [];
  const client = (count: number) => ({query: async (text: string) => {
    sql.push(text);
    return text.startsWith('SELECT count') ? {rows: [{count}]} : {rows: [{id: 'new'}]};
  }}) as unknown as PoolClient;
  const body = {kind: 'expiration', ticker: 'AAPL', expiration: '2027-01-15', daysBefore: 3};
  await assert.rejects(createAlert(client(MAX_ALERT_RULES), 'tenant', body), /at most 200 alerts/);
  assert.ok(!sql.some(text => text.includes('INSERT')), 'nothing inserted at the cap');
  assert.deepEqual(await createAlert(client(MAX_ALERT_RULES - 1), 'tenant', body), {id: 'new'});
});
