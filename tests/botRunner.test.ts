import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {strategyBots} from '../src/config/strategyBots.ts';
import {actionKey, botSlot, runStrategyBots} from '../src/services/botRunner.ts';
import type {BotEngine, BotPlanner} from '../src/services/botRunner.ts';
import type {BotAccount, BotMarket, BotOrder, FillRecorder, LegSpec, MarketChain, QuoteMark} from '../src/services/botTypes.ts';
import {AccountError} from '../src/services/userAuthStore.ts';

const OPEN = Date.parse('2027-01-13T15:15:00Z'), EXPIRY = '2027-02-12', MINUTE = 60_000;
const legs: LegSpec[] = [{side: 'SHORT', kind: 'PUT', strikeCents: 9500, expiration: EXPIRY}, {side: 'LONG', kind: 'PUT', strikeCents: 9000, expiration: EXPIRY}];
const open = (ticker: string): BotOrder => ({action: 'open', type: 'bull_put_spread', ticker, contracts: 2, legs, maxRiskCents: 82_000, reason: 'test'});
const contract = (strike: number, bid: number) => ({symbol: 'X' + strike, kind: 'PUT' as const, strike, expiration: EXPIRY, bid, ask: bid + .1, delta: -.2,
  deltaSource: 'estimated_bs' as const, iv: .3, openInterest: 500, volume: 9, quoteAt: null, multiplier: 100});
const market: BotMarket = {expirations: async () => [EXPIRY], closes: async () => [1, 2], earnings: async () => null,
  chain: async (ticker, expiration): Promise<MarketChain> => ({ticker, expiration, spot: 100, spotAsOf: new Date(OPEN).toISOString(), source: 'Yahoo Delayed',
    retrievedAt: new Date(OPEN).toISOString(), calls: [], puts: [contract(90, .4), contract(95, 1.4)]})};
const emptyAccount = (): BotAccount => ({cashCents: 1e7, holdCents: 0, freeCents: 1e7, strategies: [], shorts: [], lots: []});

/** A database that knows the log's unique key, and an engine whose fill exists only when its log row does. */
function world({ready = true, seeded = strategyBots.map(b => b.strategyId) as string[]} = {}) {
  const log = new Map<string, unknown[]>(), fills: {user: string; ticker: string; key: string}[] = [], marks: [string, QuoteMark[]][] = [], writes: string[] = [];
  const accounts = new Map<string, BotAccount>(), events: string[] = [];
  const query = async (sql: string, values: unknown[] = []) => {
    await null;
    if (sql.includes('to_regclass')) return {rows: [{ready}]};
    if (sql.startsWith('SELECT u.bot_strategy_id')) return {rows: seeded.map(id => ({strategy: id, id: 'user-' + id}))};
    if (sql.startsWith('SELECT action_key')) return {rows: [...log.values()].filter(v => v[0] === values[0] && v[1] === values[1]).map(v => ({action_key: v[3]}))};
    assert.match(sql, /^INSERT INTO public\.bot_run_log/);
    const key = [values[0], values[1], values[3]].join('|');
    if (log.has(key)) throw Object.assign(Error('duplicate'), {code: '23505'});
    log.set(key, values);
    writes.push(key);
    return {rows: []};
  };
  const account = (user: string) => { if (!accounts.has(user)) accounts.set(user, emptyAccount()); return accounts.get(user)!; };
  const fill = async (user: string, ticker: string, {record, key}: {record: FillRecorder; key: string}) => {
    await record({query} as unknown as Parameters<FillRecorder>[0]);
    fills.push({user, ticker, key});
    return {eventId: randomUUID(), replayed: false, ticker, netCents: 20_000, feeCents: 260, quoteSource: 'Yahoo Delayed' as const};
  };
  const engine: BotEngine = {
    async executeStrategyOrder(user, order, options) {
      const done = await fill(user, order.action === 'open' ? order.ticker : order.positionId, options);
      if (order.action === 'open') account(user).strategies.push({id: done.eventId, type: order.type, ticker: order.ticker, contracts: order.contracts, openedAt: new Date(OPEN),
        legs: order.legs.map(leg => ({...leg, contracts: order.contracts, entryPriceCents: 100})), netCents: 20_000, feeCents: 260, holdCents: 100_000, maxRiskCents: 80_000});
      return done;
    },
    executeWheelOrder: (user, order, options) => fill(user, order.ticker, options),
    readBotAccount: async user => structuredClone(account(user)),
    async settleBot(user) { events.push('settle ' + user); return {navRows: 1, settled: 0, complete: true}; },
    async markBot(user, held) { marks.push([user, held]); },
  };
  return {db: {query}, engine, log, fills, marks, writes, events, account};
}
const plan = (orders: BotOrder[], exits: BotOrder[] = []): BotPlanner => ({planExits: async () => exits, planEntries: async () => orders});
const two = strategyBots.slice(2, 4);
type World = ReturnType<typeof world>;
const live = (w: World, more: Partial<Parameters<typeof runStrategyBots>[0]> = {}) => {
  const lines: string[] = [];
  return runStrategyBots({dryRun: false, now: () => OPEN, market, closes: async () => null, bots: two, db: w.db, engine: w.engine, planner: plan([open('AAPL'), open('MSFT')]),
    log: line => lines.push(line), ...more}).then(run => ({...run, lines}));
};

test('slots follow New York time in winter, summer, on half days and holidays', () => {
  const slot = (time: string) => botSlot(Date.parse(time));
  assert.deepEqual(['14:44', '14:45', '18:29', '18:30', '20:57', '20:58', '21:00'].map(t => slot(`2027-01-13T${t}:00Z`)),
    [null, 'morning', 'morning', 'afternoon', 'afternoon', null, null]);
  assert.deepEqual(['13:44', '13:45', '17:30', '19:57', '20:30'].map(t => slot(`2027-07-14T${t}:00Z`)), [null, 'morning', 'afternoon', 'afternoon', null]);
  assert.deepEqual(['15:15', '17:57', '17:58', '19:30'].map(t => slot(`2026-12-24T${t}:00Z`)), ['morning', 'morning', null, null], 'closes at 13:00');
  assert.equal(slot('2026-12-25T15:15:00Z'), null);
  assert.equal(slot('2027-01-16T15:15:00Z'), null);
});

test('action keys are the ones of the contract', () => {
  assert.deepEqual([open('AAPL'), {action: 'close', positionId: 'p', reason: ''}, {action: 'roll_short', positionId: 'p', next: null, reason: ''},
    {action: 'wheel', reason: '', order: {action: 'STO', ticker: 'F', kind: 'PUT', strike: 10, expiration: EXPIRY, contracts: 1}}].map(o => actionKey(o as BotOrder)),
  ['open:AAPL', 'close:p', 'roll:p', 'wheel:F:PUT']);
});

test('a second run on the same date fills nothing again, and marks what is held', async () => {
  const w = world(), first = await live(w);
  assert.deepEqual(first.bots.map(b => [b.state, b.opened]), [['ok', 2], ['ok', 2]]);
  assert.equal(w.fills[0].key, 'bot:2027-01-13:open:AAPL');
  assert.deepEqual([...w.log.values()].map(v => v[3]).slice(0, 3), ['open:AAPL', 'open:MSFT', 'entries:morning']);
  assert.equal(w.marks[0][1].length, 4);
  assert.deepEqual(w.marks[0][1][0], {ticker: 'AAPL', kind: 'PUT', strikeCents: 9500, expiration: EXPIRY, bid: 1.4, ask: 1.5, spot: 100, at: OPEN});
  const again = await live(w);
  assert.equal(w.fills.length, 4);
  assert.deepEqual(again.bots.map(b => [b.opened, b.already]), [[0, 0], [0, 0]], 'entries of this slot are done, so nothing is planned');
  const afternoon = await live(w, {now: () => OPEN + 4 * 60 * MINUTE});
  assert.equal(w.fills.length, 4);
  assert.deepEqual(afternoon.bots.map(b => b.already), [2, 2], 'the afternoon plans again, but a ticker opens once a day');
});

test('a crash after a fill is finished by the next run without a double fill', async () => {
  const w = world(), execute = w.engine.executeStrategyOrder;
  let calls = 0;
  const crashing = {...w.engine, executeStrategyOrder: (...args: Parameters<typeof execute>) => {
    if (++calls === 2) throw Object.assign(Error('host db.example.com lost'), {code: 'ECONNRESET'});
    return execute(...args);
  }};
  const run = await live(w, {engine: crashing, bots: [two[0]]});
  assert.equal(run.bots[0].state, 'failed');
  assert.equal(w.log.has('bot_put_spread|2027-01-13|entries:morning'), false);
  assert.ok(run.lines.some(line => line.includes('ECONNRESET')) && !run.lines.join().includes('db.example.com'), 'the public log names no host');
  const next = await live(w, {bots: [two[0]]});
  assert.deepEqual([next.bots[0].already, next.bots[0].opened], [1, 1]);
  assert.deepEqual(w.fills.map(f => f.ticker), ['AAPL', 'MSFT']);
});

test('two runs at the same time fill each order once, and neither fails', async () => {
  const w = world(), runs = await Promise.all([live(w), live(w)]);
  assert.equal(w.fills.length, 4);
  assert.ok(runs.every(run => run.bots.every(b => b.state === 'ok')));
  assert.equal(runs.flatMap(run => run.bots).reduce((sum, b) => sum + b.opened, 0), 4);
});

test('an order the ledger already has from another run is not an error', async () => {
  const w = world(), run = await live(w, {bots: [two[0]], engine: {...w.engine, executeStrategyOrder: async () => { throw new AccountError(409, 'idempotency_conflict', ''); }}});
  assert.deepEqual([run.bots[0].state, run.bots[0].already], ['ok', 2]);
});

test('refused fills are counted and do not stop the bot, and one broken bot does not stop the others', async () => {
  const w = world(), execute = w.engine.executeStrategyOrder;
  const run = await live(w, {engine: {...w.engine, async executeStrategyOrder(user, order, options) {
    if (user === 'user-put_spread') throw new TypeError('broken ledger');
    if (order.action === 'open' && order.ticker === 'AAPL') throw new AccountError(422, 'illiquid', '');
    return execute(user, order, options);
  }}});
  assert.deepEqual(run.bots.map(b => [b.state, b.refused, b.opened]), [['failed', 0, 0], ['ok', 1, 1]]);
  assert.equal((await live(w, {bots: [two[0]], engine: {...w.engine, executeStrategyOrder: async () => { throw new AccountError(503, 'ranked_unavailable', ''); }}})).bots[0].state,
    'failed', 'a server error is not a refusal');
});

test('a bot whose settlement waits for a close does not trade', async () => {
  const w = world(), run = await live(w, {engine: {...w.engine, settleBot: async () => ({navRows: 0, settled: 0, complete: false})}});
  assert.deepEqual(run.bots.map(b => b.state), ['waiting', 'waiting']);
  assert.equal(w.fills.length + w.writes.length, 0);
});

test('on a holiday, before 09:45 and after the close it only settles', async () => {
  for (const time of ['2026-12-25T15:15:00Z', '2027-01-13T14:40:00Z', '2027-01-13T21:30:00Z', '2026-12-24T18:30:00Z']) {
    const w = world(), run = await live(w, {now: () => Date.parse(time)});
    assert.equal(run.slot, null);
    assert.equal(w.fills.length + w.writes.length, 0);
    assert.deepEqual([w.events.length, w.marks.length], [2, 0]);
  }
});

test('a quote that arrives in the last two minutes no longer fills', async () => {
  const w = world(), execute = w.engine.executeStrategyOrder;
  let time = Date.parse('2027-01-13T20:57:30Z');
  const run = await live(w, {now: () => time, bots: [two[0]], engine: {...w.engine, executeStrategyOrder: (...args: Parameters<typeof execute>) => {
    time += MINUTE; // A slow feed.
    return execute(...args);
  }}});
  assert.equal(w.fills.length, 0);
  assert.deepEqual([run.bots[0].refused, run.bots[0].state], [1, 'postponed']);
});

test('after its time budget a run starts nothing new, and the next one goes on', async () => {
  const w = world(), execute = w.engine.executeStrategyOrder;
  let time = OPEN;
  const slow = {...w.engine, executeStrategyOrder: (...args: Parameters<typeof execute>) => { time += 7 * MINUTE; return execute(...args); }};
  const orders = plan(['AAPL', 'MSFT', 'NVDA'].map(open)), run = await live(w, {now: () => time, engine: slow, planner: orders});
  assert.deepEqual(run.bots.map(b => [b.state, b.opened]), [['postponed', 2], ['postponed', 0]]);
  assert.equal([...w.log.keys()].some(key => key.includes('entries:')), false);
  const next = await live(w, {planner: orders});
  assert.deepEqual(next.bots.map(b => [b.state, b.already, b.opened]), [['ok', 2, 1], ['ok', 0, 3]]);
});

test('a feed that answers nothing leaves the entries for the next run', async () => {
  const w = world(), planner: BotPlanner = {planExits: async () => [], planEntries: async (_bot, _account, feed) => { await feed.chain('AAPL', EXPIRY); return []; }};
  const down = await live(w, {bots: [two[0]], planner, market: {...market, chain: async () => null}});
  assert.equal(down.bots[0].state, 'postponed');
  assert.equal(w.log.size, 0);
  assert.equal((await live(w, {bots: [two[0]], planner})).bots[0].state, 'ok');
  assert.equal(w.log.size, 1);
});

test('a dry run writes nothing, with or without a database, and shows each leg at the side it would fill', async () => {
  const w = world(), refuseWrites: BotEngine = {...w.engine, settleBot: assert.fail, markBot: assert.fail, executeStrategyOrder: assert.fail, executeWheelOrder: assert.fail};
  const lines = (await live(w, {dryRun: true, engine: refuseWrites, bots: [two[0]]})).lines.join('\n');
  assert.equal(w.writes.length, 0);
  assert.match(lines, /credit \$180\.00, max risk \$820\.00, fees \$2\.60, quotes Yahoo Delayed/);
  assert.match(lines, /STO 2 AAPL 2027-02-12 95 PUT @ 1\.40/);
  assert.match(lines, /BTO 2 AAPL 2027-02-12 90 PUT @ 0\.50/);
  const none = await live(w, {dryRun: true, engine: refuseWrites, bots: [two[0]], db: {query: async () => { throw Error('no database'); }}});
  assert.match(none.lines[0], /fresh \$100,000 account/);
  assert.equal(none.bots[0].planned.length, 2);
  await assert.rejects(live(w, {allowClosed: true}), /dry runs only/);
  assert.equal((await live(w, {dryRun: true, allowClosed: true, engine: refuseWrites, now: () => Date.parse('2026-12-25T15:15:00Z')})).bots[0].planned.length, 2);
});

test('without migration 023 or seeded accounts a live run does nothing and says so', async () => {
  for (const w of [world({ready: false}), world({seeded: []})]) {
    assert.deepEqual([(await live(w)).status, w.events.length], ['not_ready', 0]);
  }
  const w = world({seeded: ['put_spread']});
  assert.deepEqual((await live(w)).bots.map(b => b.state), ['ok', 'waiting']);
});

test('the script refuses closed-market quotes and unknown flags in a live run', () => {
  const script = (...args: string[]) => spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/run-strategy-bots.mjs', ...args], {encoding: 'utf8'});
  for (const args of [['--live-paper', '--allow-closed'], ['--live-paper', '--dry-run'], ['--live'], ['--bot=nobody']]) assert.equal(script(...args).status, 1, args.join(' '));
});
