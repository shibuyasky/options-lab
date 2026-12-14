import test from 'node:test';
import assert from 'node:assert/strict';
import type {PoolClient} from 'pg';
import {seal} from '../src/security.ts';
import {marketDate} from '../src/market-date.ts';
import {positionChangeEntries, provisionalRef, shareJournalEntry} from '../src/services/journal.ts';
import {normalizeShareTransactions, syncWithJournal} from '../src/services/wheelLedger.ts';
import type {snaptradeClient} from '../src/services/snaptrade.ts';

const KEY = 'ab'.repeat(32), DAY = 86_400_000;
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();

/** In-memory tables for exactly the statements syncBroker and refreshWheelLedger issue. */
function fakeDb(tenant: string) {
  const portfolios = new Map<string, {account: unknown; balances: unknown; positions: unknown; synced_at: Date}>();
  const transactions = new Map<string, unknown>();
  const journal = new Map<string, {note: string; ticker: string; tradedOn: string; trade: Record<string, unknown>; advice: Record<string, unknown>}>();
  const ledger: unknown[] = [];
  const c = {async query(sql: string, values: unknown[] = []) {
    if (sql.startsWith('SELECT user_id,secret')) return {rows: [{user_id: 'ol_x', secret: seal('secret', tenant, 'snaptrade', '1', Buffer.from(KEY, 'hex'))}]};
    if (sql.startsWith('SELECT account_id,positions,synced_at')) return {rows: [...portfolios].map(([account_id, row]) => ({account_id, ...row}))};
    if (sql.startsWith('SELECT account_id,account,balances,positions,synced_at')) return {rows: [...portfolios].map(([account_id, row]) => ({account_id, ...row}))};
    if (sql.startsWith('INSERT INTO broker_portfolios')) {
      const [, id, account, balances, positions] = values as string[];
      portfolios.set(id, {account: JSON.parse(account), balances: JSON.parse(balances), positions: JSON.parse(positions), synced_at: new Date()});
      return {rows: []};
    }
    if (sql.startsWith('SELECT source_id')) return {rows: [...transactions].map(([source_id, event]) => ({source_id, event}))};
    if (sql.startsWith('INSERT INTO wheel_transactions')) {
      for (const event of JSON.parse(String(values[2]))) transactions.set(event.id, event);
      return {rows: []};
    }
    if (sql.startsWith('SELECT event FROM wheel_transactions')) {
      return {rows: [...transactions.values()].filter(event => sql.includes("event ? 'contract'") ? Object.hasOwn(event as object, 'contract') : true).map(event => ({event}))};
    }
    if (sql.startsWith('INSERT INTO wheel_ledger')) { ledger.push(...JSON.parse(String(values[2]))); return {rows: []}; }
    if (sql.startsWith('DELETE FROM journal')) {
      const saved = journal.get(String(values[1]));
      journal.delete(String(values[1]));
      return {rows: saved ? [{note: saved.note}] : []};
    }
    if (sql.startsWith('SELECT 1 FROM journal')) {
      const [, ticker, day, pattern] = values as string[];
      const prefix = String(pattern).slice(0, -1).replace(/\\/g, '');
      return {rows: [...journal].filter(([ref, row]) => ref.startsWith(prefix) && row.ticker === ticker && row.tradedOn === day).map(() => ({}))};
    }
    if (sql.startsWith('INSERT INTO journal')) {
      const ref = String(values[5]), saved = journal.get(ref);
      const row = {ticker: String(values[1]), tradedOn: String(values[3]), trade: JSON.parse(String(values[6])), advice: JSON.parse(String(values[7]))};
      if (saved) Object.assign(saved, row, {note: saved.note || String(values[8] ?? '')});
      else journal.set(ref, {...row, note: String(values[8] ?? '')});
      return {rows: []};
    }
    return {rows: []};
  }} as unknown as PoolClient;
  return {c, portfolios, transactions, journal, ledger};
}

function withKey(t: {after: (fn: () => void) => void}) {
  const previous = process.env.BROKER_ENCRYPTION_KEY;
  process.env.BROKER_ENCRYPTION_KEY = KEY;
  t.after(() => { if (previous === undefined) delete process.env.BROKER_ENCRYPTION_KEY; else process.env.BROKER_ENCRYPTION_KEY = previous; });
}

const shareFill = (id: string, type: 'BUY' | 'SELL', ticker: string, units: string, price: string, date: string) => ({transaction_id: id, type, date,
  units, price, amount: null, fee: '0', priced_in: {kind: 'cash', code: 'USD'}, instrument: {kind: 'stock', symbol: ticker, currency: 'USD'}});

function sdk(holdings: {positions: unknown[]}, history: {activities: unknown[]; fail?: boolean}) {
  return {connections: {listBrokerageAuthorizations: async () => ({data: []})}, accountInformation: {
    listAllUserAccounts: async () => ({data: {results: [{id: 'acct', kind: 'investment', display_name: 'Robinhood'}]}}),
    getAccountBalancesV2: async () => ({data: {cash: [{currency: 'USD', amount: '1000'}], net_value: {currency: 'USD', amount: '9000'},
      data_freshness: {as_of: new Date().toISOString()}}}),
    getAllAccountPositions: async () => ({data: {results: holdings.positions, data_freshness: {as_of: new Date().toISOString()}}}),
    getAccountTransactions: async () => {
      if (history.fail) throw Object.assign(new Error('history down'), {response: {status: 503}});
      return {data: {data: history.activities, pagination: {total: history.activities.length}}};
    },
  }} as unknown as ReturnType<typeof snaptradeClient>;
}

test('share fills are journaled as Bought/Sold shares and never enter Wheel cycles', () => {
  const [buy] = normalizeShareTransactions([shareFill('g1', 'BUY', 'GEMI', '300', '28.10', '2026-12-12T15:30:00Z')] as never);
  assert.deepEqual({...buy, id: buy.id}, {id: 'tx:g1', ticker: 'GEMI', currency: 'USD', date: '2026-12-12T15:30:00.000Z', action: 'share_buy', shares: 300, price: 28.1, amount: null, backfill: 2});
  const entry = shareJournalEntry('acct', buy, '2026-12-12');
  assert.equal(entry.sourceRef, 'broker:acct:tx:g1');
  assert.equal(entry.trade.action, 'Bought shares');
  assert.equal(entry.trade.shares, 300);
  assert.equal(entry.trade.side, 'SHARES');
  assert.match(entry.advice.takeaways[0], /300 shares at \$28\.10, \$8,430\.00 total/);
  assert.match(entry.advice.nextStep, /3 covered calls are possible/);
  // Option rows and non-equity instruments are not share fills.
  assert.deepEqual(normalizeShareTransactions([{...shareFill('o', 'BUY', 'X', '1', '1', '2026-12-12T15:30:00Z'), instrument: {kind: 'option'}},
    {...shareFill('c', 'BUY', 'BTC', '1', '1', '2026-12-12T15:30:00Z'), instrument: {kind: 'crypto', symbol: 'BTC'}}] as never), []);
});

test('POST brokers/sync auto-journals BUY 300 GEMI: provisional today, replaced by the official fill with the note kept', async t => {
  withKey(t);
  t.mock.method(console, 'error', () => {});
  const tenant = 'tenant-a', db = fakeDb(tenant), today = marketDate(Date.now());
  const run = <T>(work: (c: PoolClient) => Promise<T>) => work(db.c);
  const holdings = {positions: [] as unknown[]}, history = {activities: [] as unknown[]};
  // First sync: baseline snapshot, nothing to journal.
  let result = await syncWithJournal(run, tenant, sdk(holdings, history));
  assert.equal(result.journal.imported, true);
  assert.equal(db.journal.size, 0);
  // Same day: 300 GEMI appear in holdings before SnapTrade's daily transaction history has them.
  holdings.positions = [{instrument: {kind: 'stock', symbol: 'GEMI'}, units: '300', price: '28.1', currency: 'USD'}];
  result = await syncWithJournal(run, tenant, sdk(holdings, history));
  const ref = provisionalRef('acct', 'GEMI', today);
  assert.deepEqual([...db.journal.keys()], [ref]);
  assert.match(String(db.journal.get(ref)!.trade.action), /^Bought 300 shares \(synced holdings\)$/);
  assert.match(String(db.journal.get(ref)!.advice.takeaways), /updates next day/);
  db.journal.get(ref)!.note = 'Breakout thesis';
  // A re-sync with unchanged holdings adds nothing.
  await syncWithJournal(run, tenant, sdk(holdings, history));
  assert.equal(db.journal.size, 1);
  // Next sync: the official fill lands. One row remains, keyed by the transaction, with the user's note.
  history.activities = [shareFill('gemi-1', 'BUY', 'GEMI', '300', '28.10', new Date().toISOString())];
  await syncWithJournal(run, tenant, sdk(holdings, history));
  assert.deepEqual([...db.journal.keys()], ['broker:acct:tx:gemi-1'], 'never double-counted');
  assert.equal(db.journal.get('broker:acct:tx:gemi-1')!.note, 'Breakout thesis');
  assert.equal(db.journal.get('broker:acct:tx:gemi-1')!.trade.action, 'Bought shares');
  assert.equal(db.ledger.length, 0, 'shares alone open no Wheel cycle');
  // Official fill already present: a later holdings change for that ticker today adds no provisional duplicate.
  holdings.positions = [{instrument: {kind: 'stock', symbol: 'GEMI'}, units: '400', price: '28.1', currency: 'USD'}];
  await syncWithJournal(run, tenant, sdk(holdings, history));
  assert.deepEqual([...db.journal.keys()], ['broker:acct:tx:gemi-1']);
});

test('sync still succeeds when transaction history is unavailable', async t => {
  withKey(t);
  t.mock.method(console, 'error', () => {});
  const db = fakeDb('tenant-a');
  const result = await syncWithJournal(work => work(db.c), 'tenant-a', sdk({positions: []}, {activities: [], fail: true}));
  assert.equal(result.connected, true);
  assert.equal(result.journal.imported, false);
  assert.match(String(result.journal.message), /Holdings synced/);
});

test('share backfill: a year of fills, any-age buys of held tickers (GEMI), and a one-time re-run for fills already stored', async t => {
  withKey(t);
  const db = fakeDb('tenant-a');
  db.transactions.set('tx:opt', {id: 'tx:opt', ticker: 'BULL', currency: 'USD', date: iso(60 * DAY), action: 'open',
    contract: {kind: 'PUT', strike: 5, expiration: '2026-11-20', multiplier: 100}, contracts: 1, netPremium: 50});
  // Stored by the earlier 7-day import (no backfill marker): must not count as already backfilled.
  db.transactions.set('tx:gemi', {id: 'tx:gemi', ticker: 'GEMI', currency: 'USD', date: iso(500 * DAY), action: 'share_buy', shares: 300, price: 28.1, amount: null});
  const holdings = {positions: [{instrument: {kind: 'stock', symbol: 'GEMI'}, units: '300', price: '1.15', currency: 'USD'}]};
  const history = {activities: [
    shareFill('gemi', 'BUY', 'GEMI', '300', '28.10', iso(500 * DAY)),   // held: any age
    shareFill('old', 'BUY', 'BULL', '100', '12', iso(40 * DAY)),        // within a year
    shareFill('ancient', 'BUY', 'AAPL', '10', '150', iso(600 * DAY)),   // not held, older than a year
    shareFill('new', 'SELL', 'FWDI', '50', '2.6', iso(2 * DAY))]};
  const result = await syncWithJournal(work => work(db.c), 'tenant-a', sdk(holdings, history));
  assert.equal(result.journal.imported, true);
  assert.deepEqual([...db.journal.keys()].sort(), ['broker:acct:tx:gemi', 'broker:acct:tx:new', 'broker:acct:tx:old']);
  assert.equal(db.journal.get('broker:acct:tx:gemi')!.trade.action, 'Bought shares');
  assert.equal(db.journal.get('broker:acct:tx:gemi')!.trade.shares, 300);
  // Backfill runs once: a row the user deletes afterwards is not recreated by later syncs.
  db.journal.delete('broker:acct:tx:old');
  await syncWithJournal(work => work(db.c), 'tenant-a', sdk(holdings, history));
  assert.deepEqual([...db.journal.keys()].sort(), ['broker:acct:tx:gemi', 'broker:acct:tx:new']);
});

test('holdings deltas cover shares and short options; unchanged and non-equity positions are ignored', () => {
  const put = {kind: 'option', ticker: 'BULL', putCall: 'PUT', strike: '11', expiration: '2027-01-15', quantity: '-2'};
  const entries = positionChangeEntries('acct', [{kind: 'stock', ticker: 'AAPL', quantity: '10'}, {kind: 'crypto', ticker: 'BTC', quantity: '1'}],
    [{kind: 'stock', ticker: 'AAPL', quantity: '10'}, put, {kind: 'crypto', ticker: 'BTC', quantity: '2'}], '2026-12-14');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].trade.action, 'Sold 2 puts $11.00 exp 2027-01-15 (synced holdings)');
  assert.equal(entries[0].sourceRef, 'position:acct:BULL:2026-12-14');
});
