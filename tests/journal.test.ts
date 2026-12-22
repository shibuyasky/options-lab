import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PoolClient} from 'pg';
import {brokerJournalEntry, type BrokerJournalCycle, journalEntryRoute, monthlyYield, proposalJournalEntry, tradeJournal} from '../src/services/journal.ts';
import {seal} from '../src/security.ts';
import {refreshWheelLedger, reconcileWheelCycles, type WheelEvent} from '../src/services/wheelLedger.ts';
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
    if (sql.includes('count(*)')) return {rows: [{total: saved ? 1 : 0, netCents: '0'}]};
    if (sql.includes('ORDER BY (COALESCE(traded_on')) return row();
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
  assert.deepEqual(await request('GET'), {entries: [{id, ...entry}], hasMore: false, nextCursor: null,
    summary: {total: 1, netCents: 0}});
  assert.deepEqual(await request('GET', {}, id), {id, ...entry});
  assert.equal(await request('GET', {}, id, 'tenant-b'), null);
  assert.equal(await request('PATCH', {note: 'Changed'}, id, 'tenant-b'), null);
  assert.equal(await request('DELETE', {}, id, 'tenant-b'), null);
  const updated = {...entry, note: 'Rolled out.', tags: [], tradedOn: null};
  assert.deepEqual(await request('PATCH', {note: updated.note, tags: [], tradedOn: null}, id), {id, ...updated});
  assert.deepEqual(await request('DELETE', {}, id), {id});
  assert.equal(await request('GET', {}, id), null);
  assert.deepEqual((await request('GET')).entries, []);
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
  assert.match(clean.advice.verdict, /delta and IV Rank not checked/);
  assert.doesNotMatch(JSON.stringify([entry.advice, clean.advice]), /5–10%/, 'no retired yield-target copy');
  assert.equal(clean.advice.tone, 'info', 'never "good" while delta is unchecked');
  assert.match(entry.advice.nextStep, /roll up and out/);
  const call = {id: 'tx:1', ticker: 'ABC', currency: 'USD', date: '2026-07-06T15:00:00.000Z', action: 'open',
    contract: {kind: 'CALL' as const, strike: 48, expiration: '2026-08-21', multiplier: 100}, contracts: 1, netPremium: 120};
  const below = brokerJournalEntry('acct', call, {netPremium: 300, adjustedCostBasis: 49}, '2026-07-06');
  assert.equal(below?.advice.tone, 'warn');
  assert.match(below!.advice.warnings[0], /below your adjusted basis \$49\.00/);
  assert.equal(below?.sourceRef, 'broker:acct:tx:1');
  assert.equal(brokerJournalEntry('acct', {...call, action: 'buy'}, null, '2026-07-06'), null, 'share trades are not journaled');
  const expired = brokerJournalEntry('acct', {...call, action: 'expire', contract: {...call.contract, kind: 'PUT'}},
    {netPremium: 120, adjustedCostBasis: null}, '2026-07-06', 120);
  assert.equal(expired?.trade.realizedPnl, 120);
  assert.equal(expired?.tradedOn, '2026-07-06');
  const earlier = brokerJournalEntry('acct', {...call, contract: {...call.contract, kind: 'PUT'}},
    {netPremium: 120, adjustedCostBasis: null}, '2026-07-06');
  assert.equal(earlier?.trade.realizedPnl, null, 'P&L only on the fill that closed the cycle');
  assert.equal(expired?.trade.strategy, 'Cash-secured put');
});

test('partial buybacks and call assignments retain FIFO credit and remaining exposure', () => {
  const put: WheelEvent = {id: 'p', date: '2026-09-01', ticker: 'ABC', currency: 'USD', action: 'open',
    contract: {kind: 'PUT', strike: 50, expiration: '2026-09-18', multiplier: 100}, netPremium: 600, contracts: 3};
  const close: WheelEvent = {...put, id: 'close', date: '2026-09-02', action: 'close', contracts: 1, netPremium: -40};
  const assign: WheelEvent = {...put, id: 'assign', date: '2026-09-18', action: 'assign', contracts: 2, netPremium: 0};
  const call: WheelEvent = {...put, id: 'c', date: '2026-09-21', contracts: 2, netPremium: 300,
    contract: {...put.contract, kind: 'CALL', expiration: '2026-10-16'}};
  const away: WheelEvent = {...call, id: 'away', date: '2026-10-16', contracts: 1, action: 'assign', netPremium: 0};
  const snapshots = new Map<string, BrokerJournalCycle>();
  reconcileWheelCycles([put, close, assign, call, away], false, snapshots);
  const entry = (e: WheelEvent) => brokerJournalEntry('acct', e, snapshots.get(e.id)!, e.date)!;
  assert.equal(snapshots.get('close')!.status, 'put_open');
  assert.equal(snapshots.get('close')!.remainingContracts, 2);
  assert.equal(snapshots.get('close')!.entryCredit, 200);
  assert.match(entry(close).advice.verdict, /Partially closed/);
  assert.match(entry(close).advice.takeaways.join(' '), /2 contracts remain/);
  assert.equal(snapshots.get('away')!.shares, 100);
  assert.equal(snapshots.get('away')!.status, 'call_open');
  assert.equal(snapshots.get('away')!.entryCredit, 150);
  assert.doesNotMatch(entry(away).advice.verdict, /cycle complete/);
  assert.match(entry(away).advice.takeaways.join(' '), /100 shares remain/);
  const partial = {...assign, contracts: 1};
  snapshots.clear();
  reconcileWheelCycles([put, partial], false, snapshots);
  assert.equal(snapshots.get('assign')!.shares, 100);
  assert.equal(snapshots.get('assign')!.remainingContracts, 2);
  assert.match(entry(partial).advice.verdict, /Partially assigned/);
  assert.match(entry(partial).advice.takeaways.join(' '), /\$200\.00.*2 contracts remain/);
});

test('brokerage sync journals new fills going forward, idempotently, without touching user notes', async t => {
  t.mock.method(console, 'error', () => {});
  const previous = process.env.BROKER_ENCRYPTION_KEY;
  process.env.BROKER_ENCRYPTION_KEY = 'ab'.repeat(32);
  const tenant = 'tenant-a';
  const transactions = new Map<string, unknown>();
  const journal = new Map<string, {note: string; trade: unknown; advice: unknown}>();
  let inserts = 0;
  let ledger: {netPremium: number}[] = [];
  const c = {async query(sql: string, values: unknown[] = []) {
    if (sql.includes('FROM broker_portfolios')) return {rows: [{account_id: 'acct', account: {}, balances: [], positions: []}]};
    if (sql.startsWith('SELECT user_id,secret')) return {rows: [{user_id: 'ol_x',
      secret: seal('secret', tenant, 'snaptrade', '1', Buffer.from('ab'.repeat(32), 'hex'))}]};
    if (sql.startsWith('SELECT source_id')) return {rows: [...transactions].map(([source_id, event]) => ({source_id, event}))};
    if (sql.startsWith('SELECT source_ref FROM journal')) {
      assert.equal(values[0], tenant);
      return {rows: (values[1] as string[]).filter(ref => journal.has(ref)).map(source_ref => ({source_ref}))};
    }
    if (sql.startsWith('INSERT INTO wheel_ledger')) ledger = JSON.parse(String(values[2]));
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
  let activities: unknown[] = [fill('old', 'SELL_TO_OPEN', iso(40 * day)), fill('recent', 'SELL_TO_OPEN', iso(2 * day))];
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
    assert.match(String(journal.get('broker:acct:tx:closed')!.advice), /Partially closed/);
    activities.push(fill('final', 'BUY_TO_CLOSE', iso(day / 48), {units: '1', price: '0.45'}));
    await refreshWheelLedger(c, tenant, sdk);
    assert.match(String(journal.get('broker:acct:tx:final')!.advice), /Position closed/);

    transactions.clear();
    journal.clear();
    inserts = 0;
    const open = fill('tx_1', 'SELL_TO_OPEN', iso(2 * day), {price: '2.10'});
    const expire = fill('tx_2', 'OPTIONEXPIRATION', iso(day));
    activities = [open, expire];
    await refreshWheelLedger(c, tenant, sdk);
    const trade = (id: string) => JSON.parse(String(journal.get('broker:acct:tx:' + id)!.trade));
    journal.get('broker:acct:tx:tx_1')!.note = 'Keep my thesis';
    assert.equal(trade('tx_2').realizedPnl, 210);
    activities = [{...open, price: '1.95', fee: '0.65'}];
    await refreshWheelLedger(c, tenant, sdk);
    await refreshWheelLedger(c, tenant, sdk);
    assert.equal(ledger[0].netPremium, 194.35);
    assert.equal(trade('tx_1').credit, 194.35);
    assert.equal(trade('tx_1').realizedPnl, null);
    assert.equal(trade('tx_2').realizedPnl, 194.35, 'omitted expiry still settles corrected credit');
    assert.equal(inserts, 2);
    activities = [{...open, type: 'VOID'}];
    await refreshWheelLedger(c, tenant, sdk);
    assert.equal(ledger.length, 0);
    assert.equal(trade('tx_1').action, 'Voided');
    assert.equal(trade('tx_2').realizedPnl, null);
    assert.equal(journal.get('broker:acct:tx:tx_1')!.note, 'Keep my thesis');
    assert.equal(inserts, 2);

    activities = [{...open, transaction_id: 'stock', type: 'BUY', units: '100',
      instrument: {kind: 'stock', symbol: 'ABC', currency: 'USD'}}];
    await refreshWheelLedger(c, tenant, sdk);
    assert.equal(trade('stock').shares, 100);
    activities = [{transaction_id: 'stock', status: 'VOIDED'}];
    await refreshWheelLedger(c, tenant, sdk);
    assert.equal(trade('stock').action, 'Voided');
    assert.equal(trade('stock').shares, null);
    assert.equal(inserts, 3);
  } finally {
    if (previous === undefined) delete process.env.BROKER_ENCRYPTION_KEY; else process.env.BROKER_ENCRYPTION_KEY = previous;
  }
});

test('journal listing pages with a keyset cursor, filters by source, and keeps the summary unpaged', async () => {
  const tenant = '11111111-1111-4111-8111-111111111111';
  // Three old manual notes, then a 127-fill broker sync. Ten rows share each timestamp, so the id tie-break matters.
  const rows = Array.from({length: 130}, (_, i) => ({id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    source: i < 3 ? 'manual' : 'broker', cursorAt: `2026-12-${String(1 + Math.floor(i / 10)).padStart(2, '0')}T00:00:00.123456Z`}));
  const summaries: {sql: string; values: unknown[]}[] = [];
  const c = {async query(sql: string, values: unknown[]) {
    assert.equal(values[0], tenant);
    if (sql.includes('count(*)')) {
      summaries.push({sql, values});
      return {rows: [{total: 130, auto: 127, manual: 3, closed: 40, wins: 30, netCents: '-123456'}]};
    }
    // Default sort: trade date (here the created date), created_at DESC, id. Params: $3 date, $4 created_at, $5 id.
    const [, limit, , at, after] = values as [string, number, string?, string?, string?];
    assert.match(sql, /ORDER BY \(COALESCE\(traded_on, \(created_at AT TIME ZONE 'America\/New_York'\)::date\)\) DESC, created_at DESC, id ASC\s+LIMIT \$2/);
    if (at !== undefined) assert.match(sql, /created_at < \$4::timestamptz/);
    const source = /user_id=\$1 AND source <> 'manual'/.test(sql) ? 'auto' : /user_id=\$1 AND source = 'manual'/.test(sql) ? 'manual' : 'all';
    return {rows: rows.filter(row => source === 'all' || (source === 'manual') === (row.source === 'manual'))
      .filter(row => at === undefined || row.cursorAt < at || (row.cursorAt === at && row.id > after!))
      .sort((a, b) => b.cursorAt.localeCompare(a.cursorAt) || a.id.localeCompare(b.id))
      .slice(0, limit).map(row => ({...row, sortKey: row.cursorAt.slice(0, 10)}))};
  }} as unknown as PoolClient;
  const list = (query: Record<string, string>) => tradeJournal(c, tenant, 'GET', undefined, query);
  async function walk(query: Record<string, string>) {
    const sizes: number[] = [], ids: string[] = [];
    for (let cursor: string | null = null; ;) {
      const page = await list(cursor ? {...query, cursor} : query);
      sizes.push(page.entries.length);
      ids.push(...page.entries.map((entry: {id: string; cursorAt?: string; sortKey?: string}) => {
        assert.equal(entry.cursorAt ?? entry.sortKey, undefined, 'cursor columns never reach the client');
        return entry.id;
      }));
      assert.equal(page.nextCursor === null, !page.hasMore);
      if (!page.hasMore) return {sizes, ids};
      cursor = page.nextCursor;
    }
  }
  const all = await walk({});
  assert.deepEqual(all.sizes, [50, 50, 30], 'default page is 50 rows');
  assert.equal(new Set(all.ids).size, 130, 'every row exactly once across pages');
  assert.deepEqual(all.ids.slice(-10), rows.slice(0, 10).map(row => row.id), 'the oldest rows, manual notes included, end the list in id order');
  const manual = await list({source: 'manual'});
  assert.deepEqual(manual.entries.map((entry: {id: string}) => entry.id).sort(), rows.slice(0, 3).map(row => row.id));
  assert.equal(manual.hasMore, false, 'manual notes are on the first page even after a large broker sync');
  assert.deepEqual((await walk({source: 'auto', limit: '100'})).sizes, [100, 27]);
  assert.deepEqual(manual.summary, {total: 130, auto: 127, manual: 3, closed: 40, wins: 30, netCents: -123456});
  assert.equal(summaries.length, 3, 'only first pages compute the summary');
  for (const {sql, values} of summaries) {
    assert.deepEqual(values, [tenant], 'the summary ignores page, cursor and filter');
    assert.match(sql, /FROM journal WHERE user_id=\$1\) mine/);
    assert.doesNotMatch(sql, /LIMIT \$/);
  }
  for (const query of [{limit: '0'}, {limit: '101'}, {limit: '5.5'}, {limit: '050'}, {source: 'robot'}, {source: '__proto__'},
    {cursor: 'garbage'}, {cursor: `2026-12-01T00:00:00.123Z_${rows[0].id}`}, {cursor: `2026-13-01T00:00:00.000000Z_${rows[0].id}`},
    {cursor: `2026-02-30T00:00:00.000000Z_${rows[0].id}`}, {page: '2'}] as Record<string, string>[]) {
    await assert.rejects(list(query), ValidationError, JSON.stringify(query));
  }
});

// Runs the real SQL. Opt in with TEST_DATABASE_URL: everything happens in a temp table inside a rolled-back transaction.
test('journal SQL on Postgres: full-history P&L over >100 rows, keyset pages and source filters',
  {skip: process.env.TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run against Postgres'}, async () => {
  const {default: pg} = await import('pg');
  const client = new pg.Client({connectionString: process.env.TEST_DATABASE_URL});
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_temp');
    await client.query(`CREATE TEMP TABLE journal (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
      account_id uuid, note text NOT NULL DEFAULT '', created_at timestamptz DEFAULT now(), ticker text, strategy text,
      traded_on date, tags varchar(32)[] NOT NULL DEFAULT '{}', updated_at timestamptz, source text NOT NULL DEFAULT 'manual',
      source_ref text, trade_snapshot jsonb, advice jsonb) ON COMMIT DROP`);
    const tenant = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
    const tag = 'options-lab:pnl:v1:';
    const manual = [[tag + '2500', 'income'], ['x', tag + '-700', tag + '999'], ['no-pnl']].map(tags =>
      ({user_id: tenant, source: 'manual', source_ref: null, note: 'Old thesis', tags, trade_snapshot: null,
        created_at: '2026-01-01T00:00:00.000001Z'}));
    const pnl = (i: number) => i === 7 ? '7' : i === 11 ? null : i === 15 ? 0 : i === 19 ? 1.005 : i === 23 ? -0.005 :
      i % 4 === 3 ? (i % 8 === 3 ? 12.34 : -5.5) : undefined;
    // Five fills share each microsecond timestamp; a millisecond cursor would skip or repeat rows.
    const broker = Array.from({length: 127}, (_, i) => ({user_id: tenant, source: 'broker', source_ref: 'broker:acct:' + i,
      note: '', tags: [], trade_snapshot: pnl(i) === undefined ? {} : {realizedPnl: pnl(i)},
      created_at: `2026-06-01T00:${String(Math.floor(i / 5 / 60)).padStart(2, '0')}:${String(Math.floor(i / 5) % 60).padStart(2, '0')}.123456Z`}));
    const foreign = {...manual[0], user_id: other, tags: [tag + '100000']};
    const huge = {...broker[0], user_id: '33333333-3333-4333-8333-333333333333', trade_snapshot: {realizedPnl: 1e20}};
    await client.query(`INSERT INTO journal (user_id, source, source_ref, note, tags, trade_snapshot, created_at)
      SELECT user_id, source, source_ref, note, tags, trade_snapshot, created_at FROM jsonb_to_recordset($1::jsonb)
      AS r(user_id uuid, source text, source_ref text, note text, tags varchar(32)[], trade_snapshot jsonb, created_at timestamptz)`,
    [JSON.stringify([...manual, ...broker, foreign, huge])]);
    // The workspace's own rule: first P&L tag, else a numeric realizedPnl on the auto-tracked fill.
    const closed = [...manual, ...broker].map(row => {
      const stored = row.tags.map(value => /^options-lab:pnl:v1:(-?\d{1,12})$/.exec(value)).find(Boolean);
      const realized = (row.trade_snapshot as {realizedPnl?: unknown} | null)?.realizedPnl;
      return stored ? Number(stored[1]) : typeof realized === 'number' ? Math.round(realized * 100) : null;
    }).filter((value): value is number => value !== null);
    const c = client as unknown as PoolClient;
    const list = (query: Record<string, string>) => tradeJournal(c, tenant, 'GET', undefined, query);
    const first = await list({});
    assert.deepEqual(first.summary, {total: 130, auto: 127, manual: 3, closed: closed.length,
      wins: closed.filter(value => value > 0).length, netCents: closed.reduce((sum, value) => sum + value, 0)});
    assert.ok(closed.length > 30 && first.summary.netCents !== 0);
    assert.equal((await tradeJournal(c, huge.user_id, 'GET', undefined, {})).summary.netCents, 1e22, 'no bigint overflow');
    const expected = (await client.query('SELECT id FROM journal WHERE user_id=$1 ORDER BY created_at DESC, id', [tenant])).rows.map(row => row.id);
    const ids: string[] = [];
    for (let page = first; ; page = await list({cursor: page.nextCursor})) {
      ids.push(...page.entries.map((entry: {id: string}) => entry.id));
      if (!page.hasMore) break;
    }
    assert.deepEqual(ids, expected, 'pages visit every row once, in order');
    const notes = await list({source: 'manual'});
    assert.equal(notes.entries.length, 3);
    assert.equal(notes.hasMore, false);
    assert.ok(notes.entries.every((entry: {source: string}) => entry.source === 'manual'));
    const auto = await list({source: 'auto', limit: '100'});
    assert.equal(auto.entries.length, 100);
    assert.equal(auto.hasMore, true);
    assert.equal((await list({source: 'auto', limit: '100', cursor: auto.nextCursor})).entries.length, 27);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});

test('journal sort: six whitelisted modes with deterministic ORDER BY; unknown sorts and malformed cursors are 400s', async () => {
  const tenant = '11111111-1111-4111-8111-111111111111';
  const sqls: string[] = [];
  const row = {id: '00000000-0000-4000-8000-000000000001', cursorAt: '2026-12-01T00:00:00.123456Z'};
  const c = {async query(sql: string) {
    sqls.push(sql);
    if (sql.includes('count(*)')) return {rows: [{total: 2, netCents: '0'}]};
    // Two rows for limit 1: the sort key of the last row sent is NULL (an open trade / a note without ticker).
    return {rows: [{...row, sortKey: null}, {...row, id: '00000000-0000-4000-8000-000000000002', sortKey: null}]};
  }} as unknown as PoolClient;
  const list = (query: Record<string, string>) => tradeJournal(c, tenant, 'GET', undefined, query);
  const orders = {
    date_desc: /ORDER BY \(COALESCE\(traded_on, \(created_at AT TIME ZONE 'America\/New_York'\)::date\)\) DESC, created_at DESC, id ASC/,
    date_asc: /ORDER BY \(COALESCE\(traded_on, \(created_at AT TIME ZONE 'America\/New_York'\)::date\)\) ASC, created_at ASC, id ASC/,
    pnl_desc: /ORDER BY \(COALESCE\([\s\S]+END\)\) DESC NULLS LAST, created_at DESC, id ASC/,
    pnl_asc: /ORDER BY \(COALESCE\([\s\S]+END\)\) ASC NULLS LAST, created_at DESC, id ASC/,
    ticker_asc: /ORDER BY \(UPPER\(ticker\)\) ASC NULLS LAST, created_at DESC, id ASC/,
    strategy_asc: /ORDER BY \(LOWER\(strategy\)\) ASC NULLS LAST, created_at DESC, id ASC/,
  };
  for (const [sort, order] of Object.entries(orders)) {
    sqls.length = 0;
    const page = await list({sort, limit: '1'});
    assert.match(sqls[0], order, sort);
    assert.deepEqual(Object.keys(page.entries[0]).sort(), ['id'], 'sort and cursor columns stay on the server');
    const decoded = JSON.parse(Buffer.from(page.nextCursor, 'base64url').toString());
    assert.deepEqual(decoded, {s: sort, k: [null, row.cursorAt, row.id]});
    if (sort.startsWith('date')) continue; // A date key is never NULL, so a NULL date cursor is rejected below.
    sqls.length = 0;
    await list({sort, limit: '1', cursor: page.nextCursor});
    // After a NULL key only NULL-key rows remain, ordered by created_at then id.
    assert.match(sqls[0], /\) IS NULL AND \(created_at < \$3::timestamptz\)\) OR \([\s\S]+\) IS NULL AND created_at = \$3::timestamptz AND \(id > \$4::uuid\)\)\)/, sort);
    assert.doesNotMatch(sqls[0].split('ORDER BY')[0], /[<>] \$\d+::(numeric|text)/, 'nothing compares against a NULL key');
    assert.equal(sqls.length, 1, 'Load more skips the summary');
  }
  const cursor = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const k = [row.cursorAt, row.id];
  for (const query of [{sort: 'price_desc'}, {sort: '__proto__'}, {sort: 'DATE_DESC'},
    {cursor: 'garbage!'}, {cursor: 'Z2FyYmFnZQ'}, {cursor: `${row.cursorAt}_${row.id}`},
    {cursor: cursor({s: 'date_asc', k: ['2026-12-01', ...k]})},                // cursor from another sort
    {cursor: cursor({s: 'date_desc', k: [null, ...k]})},                       // date key is never null
    {cursor: cursor({s: 'date_desc', k: ['2026-02-30', ...k]})},
    {cursor: cursor({s: 'date_desc', k: ['2026-12-01', '2026-12-01T00:00:00.123Z', row.id]})},
    {cursor: cursor({s: 'date_desc', k: ['2026-12-01', row.cursorAt, 'not-a-uuid']})},
    {cursor: cursor({s: 'date_desc', k: ['2026-12-01', ...k], x: 1})},
    {cursor: cursor({s: 'date_desc', k: ['2026-12-01', ...k, 'extra']})},
    {sort: 'pnl_desc', cursor: cursor({s: 'pnl_desc', k: ['12.5', ...k]})},    // cents are integers
    {sort: 'pnl_desc', cursor: cursor({s: 'pnl_desc', k: [12, ...k]})},
    {sort: 'ticker_asc', cursor: cursor({s: 'ticker_asc', k: ['A\0', ...k]})}] as Record<string, string>[]) {
    await assert.rejects(list(query), ValidationError, JSON.stringify(query));
  }
});

// Real SQL for every mode: walks pages of 2 and compares with the ORDER BY written out here.
test('journal sort on Postgres: all six modes page without skips or repeats across ties and NULL boundaries',
  {skip: process.env.TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run against Postgres'}, async () => {
  const {default: pg} = await import('pg');
  const client = new pg.Client({connectionString: process.env.TEST_DATABASE_URL});
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_temp');
    await client.query(`CREATE TEMP TABLE journal (id uuid PRIMARY KEY, user_id uuid NOT NULL,
      account_id uuid, note text NOT NULL DEFAULT '', created_at timestamptz, ticker text, strategy text,
      traded_on date, tags varchar(32)[] NOT NULL DEFAULT '{}', updated_at timestamptz, source text NOT NULL DEFAULT 'manual',
      source_ref text, trade_snapshot jsonb, advice jsonb) ON COMMIT DROP`);
    const tenant = '11111111-1111-4111-8111-111111111111';
    const tag = 'options-lab:pnl:v1:';
    // 23 rows: shared timestamps, shared keys, NULL tickers/strategies/P&L, a 03:30Z created_at that is the prior NY day,
    // and a traded_on that overrides the created date.
    const rows = Array.from({length: 23}, (_, i) => ({
      id: `00000000-0000-4000-8000-${String((i * 7) % 23).padStart(12, '0')}`, user_id: tenant,
      created_at: `2026-12-${String(1 + (i % 4)).padStart(2, '0')}T${i % 5 === 0 ? '03:30' : '15:00'}:00.000001Z`,
      ticker: [null, 'aapl', 'AAPL', 'gemi', null, 'brk.b'][i % 6], strategy: [null, 'Wheel', 'wheel', 'Collar'][i % 4],
      traded_on: i % 7 === 0 ? '2026-11-15' : null, source: i % 3 ? 'broker' : 'manual', source_ref: i % 3 ? 'broker:x:' + i : null,
      tags: i % 5 === 1 ? [tag + (i % 2 ? '2500' : '-700')] : [],
      trade_snapshot: i % 4 === 2 ? {realizedPnl: [12.34, 25, -7][i % 3]} : null}));
    rows.push({...rows[0], id: '00000000-0000-4000-8000-999999999999', user_id: '22222222-2222-4222-8222-222222222222'});
    await client.query(`INSERT INTO journal (id, user_id, created_at, ticker, strategy, traded_on, source, source_ref, tags, trade_snapshot)
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(id uuid, user_id uuid, created_at timestamptz, ticker text, strategy text,
        traded_on date, source text, source_ref text, tags varchar(32)[], trade_snapshot jsonb)`, [JSON.stringify(rows)]);
    const pnl = `COALESCE((SELECT substring(t FROM '-?[0-9]+$')::numeric FROM unnest(tags) t LIMIT 1),
      floor((trade_snapshot->>'realizedPnl')::float8 * 100 + 0.5)::numeric)`;
    const day = `COALESCE(traded_on, (created_at AT TIME ZONE 'America/New_York')::date)`;
    const reference: Record<string, string> = {
      date_desc: `${day} DESC, created_at DESC, id`, date_asc: `${day} ASC, created_at ASC, id`,
      pnl_desc: `${pnl} DESC NULLS LAST, created_at DESC, id`, pnl_asc: `${pnl} ASC NULLS LAST, created_at DESC, id`,
      ticker_asc: `UPPER(ticker) NULLS LAST, created_at DESC, id`, strategy_asc: `LOWER(strategy) NULLS LAST, created_at DESC, id`};
    const c = client as unknown as PoolClient;
    for (const [sort, order] of Object.entries(reference)) for (const source of ['all', 'auto', 'manual']) {
      const filter = source === 'all' ? '' : source === 'auto' ? ` AND source <> 'manual'` : ` AND source = 'manual'`;
      const expected = (await client.query(`SELECT id FROM journal WHERE user_id=$1${filter} ORDER BY ${order}`, [tenant])).rows.map(r => r.id);
      const ids: string[] = [];
      for (let cursor: string | undefined; ;) {
        const page = await tradeJournal(c, tenant, 'GET', undefined, {sort, source, limit: '2', ...(cursor ? {cursor} : {})});
        ids.push(...page.entries.map((entry: {id: string}) => entry.id));
        if (!page.hasMore) break;
        cursor = page.nextCursor;
      }
      assert.deepEqual(ids, expected, `${sort} / ${source}`);
    }
    const first = await tradeJournal(c, tenant, 'GET', undefined, {sort: 'pnl_desc'});
    assert.equal(first.summary.total, 23, 'the summary covers the full history whatever the sort');
    assert.equal(first.entries.at(-1).trade_snapshot ?? null, null, 'open trades without P&L sort last');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});
