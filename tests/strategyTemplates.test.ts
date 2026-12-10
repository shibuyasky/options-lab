import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PoolClient} from 'pg';
import {strategyTemplatePath, strategyTemplates, validateStrategyTemplate} from '../src/services/strategyTemplates.ts';
import {ValidationError} from '../src/security.ts';

const userId = '11111111-1111-1111-1111-111111111111';
const id = '22222222-2222-2222-2222-222222222222';
const rules = {
  name: 'Yield template', minDte: 7, maxDte: 30, targetDelta: .25, targetOtmPct: null,
  minAnnualizedYieldPct: 10, maxAssignmentRiskPct: 30, tickerAllowlist: ['SPY'], tickerDenylist: ['IWM'],
};
const existing = {...rules, id, coreKey: null};

function database(...results: {rows?: unknown[]; rowCount?: number}[]) {
  const calls: {sql: string; params: unknown[]}[] = [];
  const client = {
    async query(sql: string, params: unknown[]) {
      calls.push({sql, params});
      return results.shift() ?? assert.fail('Unexpected database query');
    },
  } as unknown as PoolClient;
  return {client, calls};
}

test('template validation trims names and normalizes tickers, and permits either target', () => {
  assert.deepEqual(validateStrategyTemplate({...rules, name: ' Yield template ', tickerAllowlist: [' spy ', 'SPY'],
    tickerDenylist: ['iwm']}), rules);
  const otmOnly = validateStrategyTemplate({...rules, targetDelta: null, targetOtmPct: 5});
  assert.equal(otmOnly.targetDelta, null);
  assert.equal(otmOnly.targetOtmPct, 5);
  const {tickerAllowlist, tickerDenylist} = validateStrategyTemplate({
    name: 'Example', minDte: 0, maxDte: 0, targetDelta: 0, minAnnualizedYieldPct: 0, maxAssignmentRiskPct: 0,
  });
  assert.deepEqual(tickerAllowlist, []);
  assert.deepEqual(tickerDenylist, []);
});

test('template validation rejects invalid DTE, percentages, lists, or write-protected fields', () => {
  for (const invalid of [
    {name: ' '}, {name: 'Bad\0name'}, {minDte: -1}, {maxDte: 6}, {maxDte: 30.5}, {maxDte: 2147483648},
    {targetDelta: 1.01}, {targetDelta: null}, {targetOtmPct: 101}, {minAnnualizedYieldPct: -1},
    {minAnnualizedYieldPct: Infinity}, {maxAssignmentRiskPct: 101}, {maxAssignmentRiskPct: '30'},
    {tickerAllowlist: ['iwm']}, {tickerAllowlist: ['SP Y']}, {tickerDenylist: 'IWM'},
    {tickerDenylist: Array(101).fill('IWM')}, {userId}, {coreKey: 'time-efficiency'},
  ]) {
    assert.throws(() => validateStrategyTemplate({...rules, ...invalid}), ValidationError, JSON.stringify(invalid));
  }
  assert.throws(() => validateStrategyTemplate({minDte: 35}, existing), /Maximum DTE/);
  assert.throws(() => validateStrategyTemplate({}, existing), /at least one field/);
});

test('CRUD create validates before inserting and records the authenticated owner', async () => {
  const db = database({rows: [existing]}, {});
  await assert.rejects(strategyTemplates(db.client, userId, 'POST', null, {...rules, minDte: 31}), ValidationError);
  assert.equal(db.calls.length, 0);
  assert.equal(await strategyTemplates(db.client, userId, 'POST', null, rules), existing);
  assert.match(db.calls[0].sql, /INSERT INTO public\.strategy_templates/);
  assert.deepEqual(db.calls[0].params, [userId, ...Object.values(rules)]);
  assert.deepEqual(db.calls[1].params, [userId, 'strategy_template_created', JSON.stringify({id})]);
});

test('CRUD reads use the tenant or shared templates and validate the requested ID', async () => {
  const db = database({rows: [existing]}, {rows: [existing]}, {rows: []});
  assert.deepEqual(await strategyTemplates(db.client, userId, 'GET', null, {}), [existing]);
  assert.equal(await strategyTemplates(db.client, userId, 'GET', id, {}), existing);
  assert.equal(await strategyTemplates(db.client, userId, 'GET', id, {}), null);
  await assert.rejects(strategyTemplates(db.client, userId, 'GET', 'invalid', {}), ValidationError);
  assert.equal(db.calls.length, 3);
  assert.match(db.calls[0].sql, /user_id IS NULL OR user_id = \$1/);
  assert.deepEqual(db.calls[0].params, [userId]);
  assert.match(db.calls[1].sql, /id = \$1 AND \(user_id IS NULL OR user_id = \$2\)/);
  assert.deepEqual(db.calls[1].params, [id, userId]);
});

test('CRUD updates merge against the locked owned record and validate the resulting rule set', async () => {
  const updated = {...existing, targetDelta: null, targetOtmPct: 6};
  const db = database({rows: [existing]}, {rows: [existing]}, {rows: [updated]}, {}, {rows: []});
  await assert.rejects(strategyTemplates(db.client, userId, 'PATCH', id, {targetDelta: null}), ValidationError);
  assert.equal(await strategyTemplates(db.client, userId, 'PATCH', id, {targetDelta: null, targetOtmPct: 6}), updated);
  assert.equal(await strategyTemplates(db.client, userId, 'PATCH', id, {targetOtmPct: 6}), null);
  assert.equal(db.calls.length, 5);
  assert.match(db.calls[1].sql, /WHERE id = \$1 AND user_id = \$2 FOR UPDATE/);
  assert.deepEqual(db.calls[2].params, [id, userId, rules.name, 7, 30, null, 6, 10, 30, ['SPY'], ['IWM']]);
  assert.deepEqual(db.calls[3].params, [userId, 'strategy_template_updated', JSON.stringify({id})]);
});

test('CRUD delete scopes the write to the owner and audits successful deletes', async () => {
  const db = database({rowCount: 0}, {rowCount: 1}, {});
  await assert.rejects(strategyTemplates(db.client, userId, 'DELETE', id, {userId}), ValidationError);
  assert.equal(await strategyTemplates(db.client, userId, 'DELETE', id, {}), null);
  assert.deepEqual(await strategyTemplates(db.client, userId, 'DELETE', id, {}), {id});
  assert.match(db.calls[1].sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(db.calls[1].params, [id, userId]);
  assert.deepEqual(db.calls[2].params, [userId, 'strategy_template_deleted', JSON.stringify({id})]);
});

test('template endpoints leave the prior draft and payoff routes available', () => {
  assert.deepEqual(strategyTemplatePath('strategies'), {id: null, allow: ['GET', 'POST']});
  assert.deepEqual(strategyTemplatePath('strategies/' + id), {id, allow: ['GET', 'PATCH', 'DELETE']});
  for (const action of ['list', 'create', 'version', 'payoff', 'unknown/path']) {
    assert.equal(strategyTemplatePath('strategies/' + action), null);
  }
});
