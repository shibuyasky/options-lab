import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PoolClient} from 'pg';
import {brokerJournalEntry, journalEntryRoute, monthlyYield, proposalJournalEntry, tradeJournal} from '../src/services/journal.ts';
import {seal} from '../src/security.ts';
import {refreshWheelLedger} from '../src/services/wheelLedger.ts';
import type {snaptradeClient} from '../src/services/snaptrade.ts';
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

test('inline note edits change only the note, and empty notes are allowed only as edits', async () => {
  const {request} = fixture();
  await request('POST', {note: 'Thesis'});
  const sqls: string[] = [];
  let source = 'proposal';
  const c = {async query(sql: string) { sqls.push(sql); return {rows: [{id, source}]}; }} as unknown as PoolClient;
  await tradeJournal(c, 'tenant-a', 'PATCH', id, {note: '  '});
  const update = sqls.find(sql => sql.startsWith('UPDATE journal'))!;
  assert.match(update, /SET note=\$3, updated_at=/);
  assert.doesNotMatch(update.split('WHERE')[0], /advice|trade_snapshot/, 'only the note is written');
  await assert.rejects(request('POST', {note: '   '}), ValidationError);
  source = 'manual';
  await assert.rejects(tradeJournal(c, 'tenant-a', 'PATCH', id, {note: ' '}), ValidationError, 'blank manual note is a 400');
  source = 'broker';
  await assert.rejects(tradeJournal(c, 'tenant-a', 'PATCH', id, {ticker: 'MSFT'}), ValidationError, 'auto rows keep their trade');
});

test('advice is deterministic, honest about missing data, and never scales 0-DTE yield', () => {
  assert.equal(monthlyYield(1, 100, 30), 1);
  assert.equal(monthlyYield(1, 100, 0.5), null);
  const now = Date.parse('2026-07-06T17:00:00Z');
  const entry = proposalJournalEntry({id: 'p1', risk_checks: {checks: [{code: 'earnings', status: 'warning', message: 'Earnings soon.'}]},
    ticket: {ticker: 'ABC', strategy: 'covered-call', expiration: '2026-08-07', strike: 50, contracts: 2, limitPrice: 1.5}}, now);
  assert.equal(entry.trade.credit, 300);
  assert.deepEqual(entry.advice.warnings, ['Earnings soon.']);
  assert.equal(entry.advice.tone, 'warn');
  const clean = proposalJournalEntry({id: 'p2', risk_checks: {checks: []},
    ticket: {ticker: 'ABC', strategy: 'cash-secured-put', expiration: '2026-08-05', strike: 50, contracts: 1, limitPrice: 3}}, now);
  assert.match(clean.advice.verdict, /delta not checked/);
  assert.equal(clean.advice.tone, 'info', 'never "good" while delta is unchecked');
  assert.match(entry.advice.nextStep, /roll up and out/);
  const call = {id: 'tx:1', ticker: 'ABC', currency: 'USD', date: '2026-07-06T15:00:00.000Z', action: 'open',
    contract: {kind: 'CALL' as const, strike: 48, expiration: '2026-08-21', multiplier: 100}, contracts: 1, netPremium: 120};
  const below = brokerJournalEntry('acct', call, {status: 'call_open', closedAt: null, netPremium: 300, adjustedCostBasis: 49}, '2026-07-06');
  assert.equal(below?.advice.tone, 'warn');
  assert.match(below!.advice.warnings[0], /below your adjusted basis \$49\.00/);
  assert.equal(below?.sourceRef, 'broker:acct:tx:1');
  assert.equal(brokerJournalEntry('acct', {...call, action: 'buy'}, null, '2026-07-06'), null, 'share trades are not journaled');
  const expired = brokerJournalEntry('acct', {...call, action: 'expire', contract: {...call.contract, kind: 'PUT'}},
    {status: 'put_expired', closedAt: call.date, netPremium: 120, adjustedCostBasis: null}, '2026-07-06');
  assert.equal(expired?.trade.realizedPnl, 120);
  assert.equal(expired?.tradedOn, '2026-07-06');
  const earlier = brokerJournalEntry('acct', {...call, contract: {...call.contract, kind: 'PUT'}},
    {status: 'put_expired', closedAt: '2026-08-01T00:00:00.000Z', netPremium: 120, adjustedCostBasis: null}, '2026-07-06');
  assert.equal(earlier?.trade.realizedPnl, null, 'P&L only on the fill that closed the cycle');
  assert.equal(expired?.trade.strategy, 'Cash-secured put');
});

test('brokerage sync journals new fills going forward, idempotently, without touching user notes', async t => {
  t.mock.method(console, 'error', () => {});
  const previous = process.env.BROKER_ENCRYPTION_KEY;
  process.env.BROKER_ENCRYPTION_KEY = 'ab'.repeat(32);
  const tenant = 'tenant-a';
  const transactions = new Map<string, unknown>();
  const journal = new Map<string, {note: string; trade: unknown; advice: unknown}>();
  let inserts = 0;
  const c = {async query(sql: string, values: unknown[] = []) {
    if (sql.includes('FROM broker_portfolios')) return {rows: [{account_id: 'acct', account: {}, balances: [], positions: []}]};
    if (sql.startsWith('SELECT user_id,secret')) return {rows: [{user_id: 'ol_x',
      secret: seal('secret', tenant, 'snaptrade', '1', Buffer.from('ab'.repeat(32), 'hex'))}]};
    if (sql.startsWith('SELECT source_id')) return {rows: [...transactions.keys()].map(source_id => ({source_id}))};
    if (sql.startsWith('INSERT INTO wheel_transactions')) {
      for (const event of JSON.parse(String(values[2]))) transactions.set(event.id, event);
      return {rows: []};
    }
    if (sql.startsWith('SELECT event FROM wheel_transactions')) return {rows: [...transactions.values()].map(event => ({event}))};
    if (sql.startsWith('INSERT INTO journal')) {
      const ref = String(values[5]);
      const saved = journal.get(ref);
      if (saved) Object.assign(saved, {trade: values[6], advice: values[7]});
      else { inserts++; journal.set(ref, {note: '', trade: values[6], advice: values[7]}); }
      return {rows: []};
    }
    return {rows: []};
  }} as unknown as PoolClient;
  const day = 86_400_000, iso = (ms: number) => new Date(Date.now() - ms).toISOString();
  const expiration = new Date(Date.now() + 30 * day).toISOString().slice(0, 10);
  const fill = (transaction_id: string, type: string, date: string, extra = {}) => ({transaction_id, type, date, units: '-1',
    price: '1.50', amount: null, fee: '0', priced_in: {kind: 'cash', code: 'USD'}, ...extra,
    instrument: {kind: 'option', option_type: 'PUT', strike_price: '50', expiration_date: expiration, multiplier: '100',
      underlying: {symbol: 'ABC', currency: 'USD'}}});
  let activities = [fill('old', 'SELL_TO_OPEN', iso(40 * day)), fill('recent', 'SELL_TO_OPEN', iso(2 * day))];
  const sdk = {accountInformation: {getAccountTransactions: async () =>
    ({data: {data: activities, pagination: {total: activities.length}}})}} as unknown as ReturnType<typeof snaptradeClient>;
  try {
    await refreshWheelLedger(c, tenant, sdk);
    assert.deepEqual([...journal.keys()], ['broker:acct:tx:recent'], 'first import journals only the last week');
    journal.get('broker:acct:tx:recent')!.note = 'My thesis';
    activities = [...activities, fill('closed', 'BUY_TO_CLOSE', iso(day / 24), {units: '1', price: '0.40'})];
    await refreshWheelLedger(c, tenant, sdk);
    await refreshWheelLedger(c, tenant, sdk);
    assert.deepEqual([...journal.keys()], ['broker:acct:tx:recent', 'broker:acct:tx:closed']);
    assert.equal(inserts, 2, 're-syncs never duplicate');
    assert.equal(journal.get('broker:acct:tx:recent')!.note, 'My thesis');
    assert.match(String(journal.get('broker:acct:tx:closed')!.advice), /Position closed/);
  } finally {
    if (previous === undefined) delete process.env.BROKER_ENCRYPTION_KEY; else process.env.BROKER_ENCRYPTION_KEY = previous;
  }
});
