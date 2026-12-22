import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import handler from '../api/[...route].ts';
import {resolveApiRoute} from '../src/api-input.ts';
import {token} from '../src/security.ts';
import {AccountError,listAccounts,readAccount,readState,register,writeState,signOut} from '../src/services/userAuthStore.ts';
import {paperStats,paperTrades,userInsights} from '../src/services/userPerformanceStats.ts';
// @ts-expect-error plain browser module
import {createPaperLedger} from '../public/paperLedger.js';

Object.assign(process.env, {VERCEL: '', AUTH_DATABASE_URL: '', APP_DATABASE_URL: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: ''});

/** Two wins, two losses, one roll, one assignment, one open put, one losing spread. Built by the real ledger. */
function fixture() {
  const ledger = createPaperLedger(100000);
  const put = (id: string, ticker: string, strike: number, bid: number, day: string) => assert.ok(ledger.record(
    {id, ticker, kind: 'PUT', strike, bid, spot: strike - 1, expiration: '2026-02-20', opened: day, confirmedAt: day + 'T15:00:00.000Z'}));
  put('P-1', 'AAA', 50, 1, '2026-01-02');
  assert.ok(ledger.close('P-1', .4, '2026-01-05')); // +60
  put('P-2', 'BBB', 40, .5, '2026-01-03');
  assert.ok(ledger.close('P-2', .8, '2026-01-06')); // -30
  put('P-3', 'CCC', 30, 1, '2026-01-04');
  assert.ok(ledger.close('P-3', 1.5, '2026-01-07', {id: 'P-4', ticker: 'CCC', kind: 'PUT', strike: 30, bid: 2.01, ask: 2.1, expiration: '2026-03-20'})); // -50
  assert.ok(ledger.close('P-4', 0, '2026-03-21')); // expires: +201, so the chain made +151
  put('P-5', 'DDD', 20, .25, '2026-01-09');
  assert.ok(ledger.assign('P-5', '2026-02-20'));
  put('P-6', 'EEE', 10, .1, '2026-01-10');
  const saved = ledger.save();
  saved.spreads.push({ticker: 'SPY', kind: 'PUT', contracts: 1, cost: -15000, pnl: -25, closed: true,
    expiration: '2026-02-20', confirmedAt: '2026-01-11T15:00:00.000Z', closedAt: '2026-01-12T15:00:00.000Z'});
  saved.realized -= 2500;
  return JSON.parse(JSON.stringify(saved));
}

test('paper stats and trades match hand-computed values', () => {
  assert.deepEqual(paperStats(fixture()), {realizedPnl: 156, returnPct: .16, cash: 98216, openTrades: 1, closedTrades: 5,
    wins: 2, losses: 2, winRatePct: 50});
  const trades = paperTrades(fixture());
  assert.deepEqual(trades.map(t => [t.id, t.status, t.realizedPnl]), [['S-1', 'closed', -25], ['P-6', 'open', null],
    ['P-5', 'assigned', null], ['P-4', 'expired', 201], ['P-3', 'rolled', -50], ['P-2', 'closed', -30], ['P-1', 'closed', 60]]);
  assert.deepEqual([trades[0].kind, trades[0].strike, trades[0].credit], ['SPREAD', null, 150]);
  assert.deepEqual(trades[6], {id: 'P-1', ticker: 'AAA', kind: 'PUT', strike: 50, contracts: 1, openedAt: '2026-01-02T15:00:00.000Z',
    expiration: '2026-02-20', credit: 100, status: 'closed', closedAt: '2026-01-05', realizedPnl: 60});
});

test('a put rolled at a loss, then assigned, still counts as a loss, and so does a losing share sale', () => {
  const ledger = createPaperLedger(100000);
  const day = (d: string) => ({opened: d, confirmedAt: d + 'T15:00:00.000Z'});
  assert.ok(ledger.record({id: 'P-1', ticker: 'AAA', kind: 'PUT', strike: 50, bid: 1, spot: 51, expiration: '2026-02-20', ...day('2026-01-02')}));
  assert.ok(ledger.close('P-1', 6, '2026-01-20', {id: 'P-2', ticker: 'AAA', kind: 'PUT', strike: 45, bid: 4, ask: 4.1, spot: 44, expiration: '2026-03-20'})); // -500
  assert.ok(ledger.assign('P-2', '2026-03-20')); // basis 41
  assert.ok(ledger.record({id: 'C-1', ticker: 'AAA', kind: 'CALL', strike: 45, bid: .5, spot: 44, expiration: '2026-04-17', ...day('2026-03-23')}));
  assert.ok(ledger.assign('C-1', '2026-04-17')); // +450
  const saved = JSON.parse(JSON.stringify(ledger.save())), stats = paperStats(saved)!;
  assert.deepEqual([stats.realizedPnl, stats.wins, stats.losses, stats.winRatePct], [-50, 1, 1, 50]);
  saved.stockFills.push({ticker: 'BBB', quantity: 100, price: 49}, {ticker: 'BBB', quantity: -100, price: 30, pnl: -1900});
  assert.deepEqual([paperStats(saved)!.wins, paperStats(saved)!.losses], [1, 2]);
});

test('malformed saved state reads as null, never NaN or a throw', () => {
  for (const bad of [null, undefined, 4, 'x', []]) assert.deepEqual([paperStats(bad), paperTrades(bad)], [null, []]);
  const stats = paperStats({cash: '5', realized: 1.5, journal: 'no'})!;
  assert.ok(Object.values(stats).every(value => value === null));
  const junk = {journal: [null, 7, {ticker: '<b>', kind: 'PUT'}, {ticker: 'A', kind: 'PUT', bid: 1e308, contracts: 1e15, strike: NaN,
    settlement: {type: '__x', pnl: 'NaN'}, opened: 'yesterday', cyclePnl: {}}], spreads: [null, {}, {ticker: 'B', closed: true, cost: 'x'}]};
  const trades = paperTrades(junk);
  assert.equal(trades.length, 2);
  assert.deepEqual([trades[0].credit, trades[0].strike, trades[0].openedAt, trades[0].status, trades[0].realizedPnl], [null, null, null, 'closed', null]);
  assert.doesNotMatch(JSON.stringify([trades, paperStats(junk)]), /NaN|Infinity|<b>/);
  for (const type of ['constructor', {toString: 1}]) {
    assert.equal(paperTrades({journal: [{ticker: 'A', kind: 'PUT', settlement: {type}}]})[0].status, 'closed');
  }
  const open = {ticker: 'A', kind: 'PUT'};
  assert.equal(paperTrades({journal: Array(250).fill(open)}).length, 200);
  assert.equal(paperStats({journal: Array(250).fill(open)})!.openTrades, 250);
});

test('insights: contract shape, no hash, 404, and last seen is written at most every 5 minutes', async t => {
  t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-03-01T12:00:00Z')});
  const {secret, user} = await register({displayName: 'Robin', username: 'robin', password: 'wayne-manor-1'});
  const seen = async () => (await listAccounts(new URLSearchParams())).users.find(u => u.id === user.id)!;
  assert.deepEqual([(await seen()).lastSeenAt, (await seen()).leaderboardOptIn], [null, false]);
  await readAccount(secret);
  assert.equal((await seen()).lastSeenAt, '2026-03-01T12:00:00.000Z');
  t.mock.timers.tick(4 * 60_000);
  await readAccount(secret);
  assert.equal((await seen()).lastSeenAt, '2026-03-01T12:00:00.000Z');
  t.mock.timers.tick(61_000);
  await readAccount(secret);
  assert.equal((await seen()).lastSeenAt, '2026-03-01T12:05:01.000Z');

  const oldNames = process.env.OWNER_USERNAMES, oldCode = process.env.OWNER_SIGNUP_CODE;
  const ownerCode = token();
  process.env.OWNER_USERNAMES = 'insightsowner';
  process.env.OWNER_SIGNUP_CODE = ownerCode;
  t.after(() => {
    if (oldNames === undefined) delete process.env.OWNER_USERNAMES; else process.env.OWNER_USERNAMES = oldNames;
    if (oldCode === undefined) delete process.env.OWNER_SIGNUP_CODE; else process.env.OWNER_SIGNUP_CODE = oldCode;
  });
  const owner = await register({displayName:'Insights owner', username:'insightsowner', password:token(), ownerCode});
  await assert.rejects(userInsights(secret,user.id), (error: AccountError) => error.status === 403);
  const empty = await userInsights(owner.secret, user.id);
  assert.deepEqual([empty.paper, empty.trades], [null, []]);
  await writeState(user.id, {paper: fixture(),watchlist:['private']}, 0, secret);
  assert.deepEqual(await readState(user.id,owner.secret),{revision:0});
  await assert.rejects(writeState(user.id,{},1,owner.secret), (error: AccountError) => error.status === 403);
  const full = await userInsights(owner.secret, user.id);
  assert.ok(!JSON.stringify(full).includes('private'));
  assert.deepEqual(Object.keys(full.user), ['id', 'username', 'displayName', 'role', 'status', 'createdAt', 'lastSeenAt', 'leaderboardOptIn']);
  assert.equal(full.paper!.savedAt, '2026-03-01T12:05:01.000Z');
  assert.deepEqual(full.live, {connected: false, lastSyncedAt: null, closedCycles: 0, openCycles: 0, wins: 0, netPremium: 0,
    realizedStock: 0, winRatePct: null});
  assert.doesNotMatch(JSON.stringify([full, await listAccounts(new URLSearchParams())]), /scrypt\$|password|token_hash/i);
  await assert.rejects(userInsights(owner.secret, '00000000-0000-0000-0000-000000000000'),
    (error: AccountError) => error.status === 404 && error.code === 'account_missing');
  await signOut(owner.secret);
  await assert.rejects(userInsights(owner.secret,user.id), (error: AccountError) => error.status === 403);
});

test('the trades route: exact path only, 401 signed out, 403 for a member', async t => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const route = resolveApiRoute(`admin/users/${id}/trades`);
  assert.deepEqual([route?.name, route?.adminUserId, Object.keys(route!.methods)], ['admin/users/:id/trades', id, ['GET']]);
  for (const path of ['admin/users/:id/trades', 'admin/users/1/trades', `admin/users/${id}/trades/x`, `admin/users/${id}/tradesx`,
    `admin/users/${id.toUpperCase()}/trades`]) assert.equal(resolveApiRoute(path), null, path);
  for (const level of ['info', 'warn', 'error'] as const) t.mock.method(console, level, () => {});
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + (server.address() as {port: number}).port + `/api/admin/users/${id}/trades`;
  const member = await register({displayName: 'Selina', username: 'selina', password: 'wayne-manor-1'});
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, {headers: {Cookie: 'ol-user=' + token()}})).status, 401);
  assert.equal((await fetch(url, {headers: {Cookie: 'ol-user=' + member.secret}})).status, 403);
});
