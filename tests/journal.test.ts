import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PoolClient} from 'pg';
import {journalEntryRoute, tradeJournal} from '../src/services/journal.ts';
import {ValidationError} from '../src/security.ts';

const id = '5b9566f2-fa12-4d24-aa56-33197a51395d';
const accountId = '4b9566f2-fa12-4d24-aa56-33197a51395d';
const fields = {account_id: 'accountId', ticker: 'ticker', strategy: 'strategy', traded_on: 'tradedOn', tags: 'tags', note: 'note'};

function fixture() {
  const entries = new Map<string, Record<string, unknown>>();
  const events: unknown[] = [];
  const c = {async query(sql: string, [tenant, ...args]: unknown[]) {
    assert.equal(typeof tenant, 'string');
    const key = String(tenant);
    const saved = entries.get(key);
    const row = () => ({rows: saved ? [{...saved}] : []});
    if (sql.startsWith('INSERT INTO audit')) {
      const [event, detail] = args;
      events.push({tenant, event, detail: JSON.parse(String(detail))});
      return {rows: []};
    }
    if (sql.startsWith('INSERT INTO journal')) {
      const columns = sql.match(/\(user_id, ([^)]+)\)/)?.[1].split(', ') as (keyof typeof fields)[];
      const entry = {id, accountId: null, ticker: null, strategy: null, tradedOn: null, tags: [],
        ...Object.fromEntries(columns.map((column, index) => [fields[column], args[index]]))};
      entries.set(key, entry);
      return {rows: [{...entry}]};
    }
    assert.match(sql, /WHERE user_id=\$1/);
    if (args.length && args[0] !== id) return {rows: []};
    if (sql.startsWith('SELECT') || !saved) return row();
    if (sql.startsWith('DELETE')) {
      entries.delete(key);
      return {rows: [{id}]};
    }
    assert.match(sql, /^UPDATE journal SET /);
    for (const [, column, parameter] of sql.matchAll(/(\w+)=\$(\d+)/g)) {
      if (column in fields) saved[fields[column as keyof typeof fields]] = args[Number(parameter) - 2];
    }
    return row();
  }} as unknown as PoolClient;
  return {events, request: (method: string, body = {}, entryId?: string, tenant = 'tenant-a') =>
    tradeJournal(c, tenant, method, entryId, body)};
}

test('structured journal notes support CRUD, partial updates, ownership, and audit events', async () => {
  const {events, request} = fixture();
  const entry = {accountId, ticker: 'ABC', strategy: 'Covered call', tradedOn: '2026-07-09',
    tags: ['Income', 'rolled'], note: 'Collect premium.'};
  assert.deepEqual(await request('POST', {...entry, ticker: ' abc ', tags: ['Income', 'income', ' rolled ']}), {id, ...entry});
  assert.deepEqual(await request('GET'), [{id, ...entry}]);
  assert.deepEqual(await request('GET', {}, id), {id, ...entry});
  assert.equal(await request('GET', {}, id, 'tenant-b'), null);
  assert.equal(await request('PATCH', {note: 'Changed'}, id, 'tenant-b'), null);
  assert.equal(await request('DELETE', {}, id, 'tenant-b'), null);
  const updated = {...entry, note: 'Rolled out.', tags: [], tradedOn: null};
  assert.deepEqual(await request('PATCH', {note: updated.note, tags: [], tradedOn: null}, id), {id, ...updated});
  assert.deepEqual(await request('DELETE', {}, id), {id});
  assert.equal(await request('GET', {}, id), null);
  assert.deepEqual(await request('GET'), []);
  assert.deepEqual(events, ['journal_created', 'journal_updated', 'journal_deleted'].map(event =>
    ({tenant: 'tenant-a', event, detail: {id}})));
});

test('journal allows a standalone note and rejects invalid structured fields', async () => {
  const {request} = fixture();
  assert.deepEqual(journalEntryRoute('journal')?.allow, ['GET', 'POST']);
  assert.deepEqual(journalEntryRoute(`journal/${id}`)?.allow, ['GET', 'PATCH', 'DELETE']);
  assert.deepEqual(await request('POST', {note: 'Standalone'}),
    {id, accountId: null, ticker: null, strategy: null, tradedOn: null, tags: [], note: 'Standalone'});
  for (const fields of [{note: ' '}, {note: 'OK', tradedOn: '2026-02-30'}, {note: 'OK', tags: ['x'.repeat(33)]},
    {note: 'OK', tags: Array(13).fill('tag')}, {note: 'OK', userId: 'another tenant'}]) {
    await assert.rejects(request('POST', fields), ValidationError);
  }
  await assert.rejects(request('PATCH', {}, id), ValidationError);
});
