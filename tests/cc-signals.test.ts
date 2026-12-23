import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {CC_RULES, ccCandidates, ccTrigger, liveLots, paperLots, rankCalls, scanCcSignals, scoreLabel} from '../public/components/ccSignals.js';
import type {CcChain, CcLot} from '../public/components/ccSignals.js';
// @ts-ignore Browser module
import {previewChain} from '../public/components/chainData.js';
// @ts-ignore Browser module
import {ccSettings, dailyTickers, nextToast} from '../public/components/notificationCenter.js';
// @ts-ignore Browser module
import {createPaperLedger} from '../public/paperLedger.js';
import {alertMessage, cronAuthorized, greeksFeed, runCoveredCallWatch, watchConfigured, watchedLots, withDeadline} from '../src/services/ccOpportunityEngine.ts';
import {deliver, deliveryStatus, testDeliveryLimit} from '../src/services/alertDelivery.ts';
import {resolveApiRoute} from '../src/api-input.ts';
import {Throttled} from '../src/rate-limit.ts';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import handler from '../api/[...route].ts';

const now = Date.parse('2026-12-16T16:00:00Z'); // Wednesday, 11:00 ET
const iso = new Date(now).toISOString();
const held = (over: Partial<CcLot> = {}): CcLot => ({ticker: 'NVDA', shares: 200, capacity: 2, basis: 48, ...over});
const call = (strike: number, delta: number, over = {}) => ({kind: 'CALL', strike, delta, bid: 1.8, ask: 1.85, iv: .6, volume: 500, openInterest: 900,
  multiplier: 100, deltaSource: 'reported', quoteAt: iso, ...over});
const chain = (date: string, calls: object[], over = {}): CcChain => ({symbol: 'NVDA', expiration: date, spot: 55, dataSource: 'live', provider: 'Tradier',
  asOf: iso, retrievedAt: iso, marketState: 'open', puts: [], calls: calls.map(c => ({expiration: date, ...c})),
  expirations: [['2026-12-18', 2], ['2027-01-08', 23], ['2027-01-29', 44]].map(([d, dte]) => ({date: String(d), dte: Number(dte)})), ...over});
const strikes = (chains: CcChain[], lot = held(), rules = CC_RULES) => rankCalls(chains, lot, rules, now).contracts.map(c => c.strike);

test('triggers: +2% green day, +0.5% near resistance, +1% with IV Rank 35; red, flat and unknown days never fire', () => {
  assert.ok(ccTrigger({pctChange: 2, price: 55}));
  assert.ok(ccTrigger({pctChange: .5, price: 98, resistance: 100}));
  assert.equal(ccTrigger({pctChange: .5, price: 97.99, resistance: 100}), null);
  assert.equal(ccTrigger({pctChange: 1.99, price: 55}), null);
  assert.match(String(ccTrigger({pctChange: .5, price: 55, resistance: 55.5})), /Near \$55\.50 resistance/);
  assert.equal(ccTrigger({pctChange: .49, price: 55, resistance: 55.5}), null);
  assert.equal(ccTrigger({pctChange: .9, price: 55, resistance: 60}), null, 'resistance 9% away is not near');
  assert.match(String(ccTrigger({pctChange: 1, price: 55, ivRank: 35})), /IV Rank 35/);
  assert.equal(ccTrigger({pctChange: 1, price: 55, ivRank: 34.9}), null);
  assert.equal(ccTrigger({pctChange: 1, price: 55, ivRank: null}, {...CC_RULES, ivRank: 0}), null);
  for (const pctChange of [-3, 0, null, NaN]) assert.equal(ccTrigger({pctChange, price: 55, resistance: 55.1, ivRank: 90}, {...CC_RULES, greenDay: -5}), null);
});

test('live lots: calls lock shares in their own account, unreadable shorts lock everything, the highest basis wins', () => {
  const equity = (quantity: number, averageCost: string | null) => ({kind: 'equity', ticker: 'NVDA', currency: 'USD', quantity: String(quantity), averageCost});
  const short = (quantity: string | null) => ({kind: 'option', ticker: 'NVDA', putCall: 'CALL', quantity, multiplier: 100});
  const pick = (...accounts: object[][]) => { const [l] = liveLots(accounts.map(positions => ({positions}))); return [l.shares, l.capacity, l.basis]; };
  assert.deepEqual(pick([equity(250, '48')]), [250, 2, 48]);
  const [partial] = liveLots([{positions: [equity(250, '48'), short('-1')]}]);
  assert.deepEqual([partial.unlockedShares, partial.capacity], [150, 1]);
  assert.deepEqual(ccCandidates(liveLots([{positions: [equity(200, '48'), short('-2')]}]), ['NVDA']), []);
  assert.equal(pick([equity(250, '48'), short('')])[1], 0);
  assert.deepEqual(pick([equity(200, '48'), short('-2')]), [200, 0, null]);
  assert.deepEqual(pick([equity(200, '48'), short(null)]), [200, 0, null]);
  assert.deepEqual(pick([equity(200, '48'), short('0'), short('1')]), [200, 2, 48]);
  assert.deepEqual(pick([equity(100, '48')], [equity(100, '60')]), [200, 2, 60]);
  assert.deepEqual(pick([equity(100, '48')], [short('-1')]), [100, 1, 48], 'another account cannot lock these shares');
  assert.deepEqual(pick([equity(60, '48')], [equity(60, '48')]), [120, 0, null], 'two partial lots cannot cover one call');
  assert.deepEqual(pick([equity(100, null)]), [100, 1, null]);
});

test('candidates: free lots first, locked holdings never return through the watchlist, pinned tickers need shares', () => {
  const lots = [held(), held({ticker: 'AMD', capacity: 0}), held({ticker: 'COIN', shares: 40, capacity: 0})];
  assert.deepEqual(ccCandidates(lots, ['AMD', 'FIGR', 'NVDA', 'COIN']).map(c => [c.ticker, c.watch === true]), [['NVDA', false], ['FIGR', true], ['COIN', true]]);
});

test('contracts rank by return per 30 days, with calls Paper cannot fill last', () => {
  const near = chain('2026-12-30', [call(60, .25, {bid: 1.5, ask: 1.55}), call(58, .29, {bid: 3, ask: 3.1})]);
  const far = chain('2027-01-08', [call(61, .25)]);
  const {contracts} = rankCalls([far, near], held(), CC_RULES, now);
  assert.deepEqual(contracts.map(c => [c.strike, c.monthly.toFixed(2)]), [[60, '5.84'], [61, '4.27'], [58, '11.69']], 'less premium in less time can win; above 10% is last');
});

test('contracts: 10–35 DTE, 0.20–0.30Δ, at or above average cost, at most three, and every Wheel objection still applies', () => {
  const date = '2027-01-08';
  assert.deepEqual(strikes([chain(date, [call(57, .31), call(58, .30), call(59, .27), call(60, .25), call(61, .20), call(62, .19)])]).length, 3);
  assert.ok(!strikes([chain(date, [call(57, .31), call(62, .19)])]).length);
  assert.deepEqual(strikes([chain('2026-12-18', [call(60, .25)]), chain('2027-01-29', [call(60, .25)])]), []);
  const oneCall = [chain(date, [call(60, .25)])];
  assert.deepEqual(strikes(oneCall, held({basis: 60})), [60]);
  assert.deepEqual(strikes(oneCall, held({basis: 60.01})), []);
  const repair = {...CC_RULES, belowBasis: true, repairTicker: 'NVDA', premium: 1};
  assert.deepEqual(strikes(oneCall, held({basis: 60.01}), {...CC_RULES, belowBasis: true}), []);
  assert.equal(rankCalls(oneCall, held({basis: 61}), repair, now).contracts[0].repair, true);
  assert.deepEqual(strikes(oneCall, held({basis: 61.01}), repair), []);
  assert.deepEqual(strikes(oneCall, held({basis: 61}), {...repair, repairTicker: 'FIGR'}), []);
  assert.deepEqual(strikes(oneCall, held({basis: null}), repair), []);
  assert.deepEqual(strikes(oneCall, held({basis: null})), [], 'unknown cost fails closed');
  assert.deepEqual(strikes(oneCall, held({covers: () => false})), []);
  assert.deepEqual(strikes([chain(date, [call(60, .25)], {asOf: new Date(now - 121_000).toISOString()})]), [], 'stale live quote');
  assert.deepEqual(strikes([chain(date, [call(60, .25, {deltaSource: 'modeled'})])]), [], 'modeled delta in a live chain');
  assert.deepEqual(strikes([chain(date, [call(60, .25, {deltaSource: undefined})])]), [], 'delta of unknown origin');
  assert.deepEqual(strikes([chain(date, [call(60, .25, {openInterest: 0})])]), []);
  assert.match(String(rankCalls(oneCall, held(), CC_RULES, now, 82).ivWarning), /outside 30–70/);
});

const sources = (pctChange: number, over = {}) => ({lots: [held()], watch: [] as string[], clock: () => now,
  quotes: async (t: string[]) => new Map(t.map(s => [s, {price: 55, pctChange, asOf: iso}])), ivRanks: async () => new Map<string, unknown>(), bars: async () => [],
  chain: async (symbol: string, date = '2027-01-08') => chain(date, [call(60, .25)], {symbol}), ...over});
test('all qualifying symbols get OPEN TODAY, WAIT carries capacity, stale and future marks never fire', async () => {
  const lots = Array.from({length: 9}, (_, i) => held({ticker: 'T' + i}));
  const {signals} = await scanCcSignals(sources(2, {lots, watch: ['FIGR']}));
  assert.equal(signals.length, 10);
  assert.ok(signals.every(s => s.verdict === 'OPEN TODAY'));
  for (const move of [-1.2, 0, .4]) {
    const {notes: [row]} = await scanCcSignals(sources(move));
    assert.deepEqual([row.verdict, row.capacity, row.pctChange], ['WAIT', 2, move]);
  }
  for (const skew of [120001, -5001]) assert.equal((await scanCcSignals(sources(2, {clock: () => now + skew}))).signals.length, 0);
});

test('toast batches unsnoozed opportunities once through polls and reloads, resetting on the New York day', t => {
  let clock = now;
  const memory = new Map();
  Object.defineProperty(globalThis, 'ccTestStore', {configurable:true, value:{getItem:memory.get.bind(memory), setItem:memory.set.bind(memory)}});
  t.after(() => { Reflect.deleteProperty(globalThis, 'ccTestStore'); });
  const shown = () => dailyTickers('toast', () => clock, 'ccTestStore');
  const batch = [{ticker:'NVDA'}, {ticker:'FIGR'}];
  assert.equal(nextToast(batch, shown()), batch[0]);
  clock += 5000;
  assert.equal(nextToast(batch, shown()), undefined);
  clock = Date.parse('2026-12-17T04:59:59Z');
  assert.equal(nextToast(batch.slice(1), shown()), undefined);
  clock += 1000;
  assert.equal(nextToast(batch, shown()), batch[0]);
});
test('scan: green day signals, quiet tickers get a reason, and yesterday or a closed market never signals', async () => {
  const {signals: [found]} = await scanCcSignals(sources(2.4));
  assert.deepEqual([found.ticker, found.capacity, found.practice, found.contracts[0].expiration], ['NVDA', 2, false, '2027-01-08']);
  const quiet = async (input: Parameters<typeof scanCcSignals>[0]) => { const r = await scanCcSignals(input); assert.equal(r.signals.length, 0); return r.notes[0].text; };
  assert.match(await quiet(sources(-2.4)), /Red/);
  assert.match(await quiet(sources(1)), /below your triggers/);
  assert.match(await quiet(sources(3, {clock: () => now + 86_400_000})), /No trading yet today/);
  assert.match(await quiet(sources(3, {chain: async () => chain('2027-01-08', [call(60, .25)], {marketState: 'closed'})})), /closed/);
  assert.match(await quiet(sources(3, {chain: async () => { throw Error('down'); }})), /unavailable/);
  assert.match(await quiet(sources(3, {lots: [held({capacity: 0})]})), /already cover/);
  assert.equal((await scanCcSignals(sources(2.4, {ivRanks: async () => { throw Error('down'); }}))).signals.length, 1, 'IV Rank is optional');
});

test('practice: a pinned ticker without shares is marked for the watchlist and as modeled', async () => {
  const modeled = async (symbol: string, date?: string) => previewChain(symbol, date, 40, now);
  const {signals: [found]} = await scanCcSignals(sources(2.4, {lots: [], watch: ['FIGR'], chain: modeled}));
  assert.deepEqual([found.ticker, found.watch, found.capacity, found.practice], ['FIGR', true, 0, true]);
  assert.ok(found.contracts.length >= 1 && found.contracts.every(c => c.delta >= .2 && c.delta <= .3 && c.dte >= 10 && c.dte <= 35));
});

test('a live chain requires a fresh real-time mark, even when the fallback tape is delayed', async () => {
  const quotes = async () => new Map([['NVDA',{price:55,pctChange:2,asOf:iso,dataSource:'delayed'}]]);
  assert.equal((await scanCcSignals(sources(2,{quotes}))).signals.length, 0);
  const ivRanks = async (_: string[], marks: Map<string, unknown>) => {
    marks.set('NVDA',{price:55,pctChange:3,asOf:iso,dataSource:'live'});
    return new Map();
  };
  assert.equal((await scanCcSignals(sources(2,{quotes,ivRanks}))).signals[0].pctChange, 3);
});

test('settings reject out-of-range values and malformed tickers', () => {
  const settings = ccSettings({greenDay: -4, ivRank: 50, watch: ['FIGR', 'FIGR', '<b>', 7], browser: 'yes'});
  assert.deepEqual([settings.greenDay, settings.ivRank, settings.watch, settings.browser, settings.belowBasis], [2, 50, ['FIGR'], false, false]);
  assert.deepEqual(ccSettings(null).watch, []);
});

function environment(t: {after: (fn: () => void) => void}, values: Record<string, string>) {
  const names = ['CRON_SECRET', 'ALERT_CC_TICKERS', 'RESEND_API_KEY', 'ALERT_EMAIL_TO', 'ALERT_NTFY_TOPIC', 'ALERT_WEBHOOK_URL', 'APP_DATABASE_URL',
    'UPSTASH_REDIS_REST_URL', 'OPTION_CHAIN_PROVIDER', 'OPTION_CHAIN_API_KEY', 'TRADIER_ACCESS_TOKEN', 'TRADIER_API_TOKEN'];
  const saved = names.map(name => [name, process.env[name]] as const);
  for (const name of names) delete process.env[name];
  Object.assign(process.env, values);
  t.after(() => { for (const [name, value] of saved) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
}

test('cron authorization fails closed', t => {
  environment(t, {});
  assert.equal(cronAuthorized('Bearer '), false);
  assert.equal(cronAuthorized('Bearer undefined'), false);
  process.env.CRON_SECRET = 'short';
  assert.equal(cronAuthorized('Bearer short'), false);
  process.env.CRON_SECRET = 'a-long-enough-secret';
  for (const header of [undefined, '', 'a-long-enough-secret', 'Bearer a-long-enough-secreT', 'bearer a-long-enough-secret']) assert.equal(cronAuthorized(header), false);
  assert.equal(cronAuthorized('Bearer a-long-enough-secret'), true);
});

test('background watch: parses tickers, waits for the session, and does nothing without tickers', async t => {
  environment(t, {});
  t.mock.method(globalThis, 'fetch', async () => { throw Error('no network expected'); });
  assert.deepEqual(await runCoveredCallWatch(now), {status: 'no_tickers'});
  process.env.ALERT_CC_TICKERS = 'figr, NVDA:250:48.10, BAD TICKER, AMD:x:1';
  assert.deepEqual(watchedLots(), {watch: ['FIGR'], lots: [{ticker: 'NVDA', shares: 250, capacity: 2, basis: 48.1}]});
  for (const closed of ['2026-12-16T14:29:00Z', '2026-12-16T21:00:00Z', '2026-12-19T16:00:00Z', '2026-12-25T16:00:00Z'])
    assert.deepEqual(await runCoveredCallWatch(Date.parse(closed)), {status: 'market_closed'});
});

test('background watch reports a missing Greeks feed instead of a quiet ok (SEC-03)', t => {
  environment(t, {CRON_SECRET: 'a-long-enough-secret', ALERT_CC_TICKERS: 'FIGR'});
  assert.deepEqual(watchConfigured(), {cronSecret: true, tickers: true, greeksFeed: false});
  assert.equal(greeksFeed(), false, 'Yahoo alone sends no delta');
  process.env.TRADIER_API_TOKEN = 'token';
  assert.equal(watchConfigured().greeksFeed, true);
  delete process.env.TRADIER_API_TOKEN;
  process.env.OPTION_CHAIN_PROVIDER = 'alpaca';
  assert.equal(greeksFeed(), true);
});

test('a session with no qualifying contract and no Greeks feed is not reported as ok', async t => {
  environment(t, {ALERT_CC_TICKERS: 'FIGR'});
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', {status: 503}));
  assert.equal((await runCoveredCallWatch(Date.parse('2026-12-16T16:00:00Z'))).status, 'no_greeks_feed');
  process.env.TRADIER_API_TOKEN = 'token';
  assert.equal((await runCoveredCallWatch(Date.parse('2026-12-16T16:00:00Z'))).status, 'ok');
});

const secrets = {RESEND_API_KEY: 're_secret', ALERT_EMAIL_TO: 'owner@example.com', ALERT_NTFY_TOPIC: 'private-topic', ALERT_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/hook-secret'};
test('delivery: one alert per day, ticker and channel; a failure can retry; nothing secret is returned or logged', async t => {
  environment(t, {...secrets});
  const logs: string[] = [], sent: {url: string; body: Record<string, unknown>}[] = [];
  t.mock.method(console, 'warn', (line: string) => { logs.push(line); });
  let broken = true;
  t.mock.method(globalThis, 'fetch', async (url: string, init: {body: string}) => {
    if (broken && url.includes('discord')) throw Error('failed ' + url);
    sent.push({url, body: JSON.parse(init.body)});
    return new Response('{}');
  });
  const message = {title: 'Open covered call today: NVDA', lines: ['<b>Up 2%</b>']}, daily = {day: '2026-12-16', ticker: 'NVDA'};
  assert.deepEqual(deliveryStatus(), {email: true, push: true, webhook: true});
  assert.deepEqual(await deliver(message, daily), {email: 'sent', push: 'sent', webhook: 'failed'});
  broken = false;
  assert.deepEqual(await deliver(message, daily), {email: 'duplicate', push: 'duplicate', webhook: 'sent'});
  assert.deepEqual(await deliver(message, {...daily, day: '2026-12-17'}), {email: 'sent', push: 'sent', webhook: 'sent'});
  assert.doesNotMatch(String(sent[0].body.html), /<b>/);
  assert.equal(sent.find(s => s.url === 'https://ntfy.sh/')?.body.topic, 'private-topic');
  for (const secret of Object.values(secrets)) assert.ok(!(logs.join() + JSON.stringify(deliveryStatus())).includes(secret));
  process.env.ALERT_WEBHOOK_URL = 'http://plain.example';
  process.env.ALERT_EMAIL_TO = 'a@x.com, b@x.com';
  process.env.ALERT_NTFY_TOPIC = '../x';
  assert.deepEqual(deliveryStatus(), {email: false, push: false, webhook: false});
});

test('delivery: the database log stops duplicates from another server instance and releases failed claims', async t => {
  environment(t, {ALERT_NTFY_TOPIC: 'topic', APP_DATABASE_URL: 'postgresql://runtime@localhost/example'});
  const statements: string[] = [];
  let rowCount = 0;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(pg.Pool.prototype, 'query', async (sql: string) => {
    if (rowCount < 0) throw Error('DB offline');
    statements.push(sql.split(' ')[0]);
    return {rowCount};
  });
  const sends = t.mock.method(globalThis, 'fetch', async () => new Response('', {status: 500}));
  assert.equal((await deliver({title: 't', lines: []}, {day: '2026-12-16', ticker: 'AMD'})).push, 'duplicate');
  rowCount = 1;
  assert.equal((await deliver({title: 't', lines: []}, {day: '2026-12-16', ticker: 'COIN'})).push, 'failed');
  assert.equal((await deliver({title: 't', lines: []}, {day: '2026-12-16', ticker: 'AMD'})).push, 'failed');
  assert.deepEqual(statements, ['INSERT', 'INSERT', 'DELETE', 'INSERT', 'DELETE']);
  rowCount = -1;
  assert.equal((await deliver({title: 't', lines: []}, {day: '2026-12-16', ticker: 'ZZZ'})).push, 'failed');
  assert.equal(sends.mock.callCount(), 2);
});

test('test notifications share one small budget', async t => {
  environment(t, {});
  for (let i = 0; i < 3; i++) await testDeliveryLimit('all');
  await assert.rejects(testDeliveryLimit('all'), (error: unknown) => error instanceof Throttled && error.scope === 'alert-test');
});

test('alert text labels the watchlist, keeps share counts private and never claims an order', async () => {
  const {signals: [found]} = await scanCcSignals(sources(2.4, {watch: ['FIGR'], lots: []}));
  const text = JSON.stringify(alertMessage(found));
  assert.match(text, /needs 100 sh/);
  assert.match(text, /No order was placed/);
  const {signals: [own]} = await scanCcSignals(sources(2.4));
  assert.doesNotMatch(JSON.stringify(alertMessage(own)), /unlocked|200|basis/);
  assert.deepEqual([scoreLabel(64), scoreLabel(65)], ['Score 64 (below Good, 65)', 'Score 65']);
});

test('paper lots follow the ledger: buying 200 shares unlocks two contracts', () => {
  const ledger = createPaperLedger();
  assert.ok(ledger.stock('NVDA', 200, 50));
  const [lot] = paperLots(ledger.snapshot());
  assert.deepEqual([lot.shares, lot.capacity, lot.basis, lot.covers?.(50), lot.covers?.(49)], [200, 2, 50, true, false]);
});

test('routes and schedule: methods are fixed and Vercel Hobby gets exactly one weekday cron', () => {
  assert.deepEqual(['alerts/status', 'alerts/test', 'cron/covered-call-watch'].map(p => Object.keys(resolveApiRoute(p)!.methods)), [['GET'], ['POST'], ['GET']]);
  assert.deepEqual(JSON.parse(readFileSync('vercel.json', 'utf8')).crons, [{path: '/api/cron/covered-call-watch', schedule: '0 15 * * 1-5'}]);
});

test('API: the cron route is 401 without the exact secret, and the alert routes need a session', async t => {
  environment(t, {...secrets});
  for (const level of ['info', 'warn', 'error'] as const) t.mock.method(console, level, () => {});
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const get = (path: string, authorization?: string) =>
    fetch(`http://127.0.0.1:${(server.address() as {port: number}).port}/api/${path}`, {headers: authorization ? {authorization} : {}});
  assert.equal((await get('cron/covered-call-watch')).status, 401);
  assert.equal((await get('cron/covered-call-watch', 'Bearer undefined')).status, 401);
  process.env.CRON_SECRET = 'a-long-enough-secret';
  assert.equal((await get('cron/covered-call-watch', 'Bearer wrong')).status, 401);
  const accepted = await get('cron/covered-call-watch', 'Bearer a-long-enough-secret');
  const {leaderboard, ...watch} = await accepted.json();
  assert.deepEqual([accepted.status, watch], [200, {status: 'no_tickers'}]);
  // 6.4 adds the user leaderboard job to the same answer. No database here, so it reports that and never fails the watch.
  assert.equal(leaderboard.status, 'unavailable');
  assert.ok(Object.entries(leaderboard).every(([key, value]) => key === 'status' || value === 0), 'counts only');
  const status = await get('alerts/status');
  assert.equal(status.status, 401);
  assert.equal((await get('alerts/test')).status, 405);
});

test('the watch stops fetching chains after 200 s so delivery fits the 300 s limit (SEC-07)', async t => {
  let clock = 1_000_000, calls = 0;
  t.mock.method(Date, 'now', () => clock);
  const chain = withDeadline(async (ticker: string) => { calls++; return ticker; }, clock + 200_000);
  assert.equal(await chain('AAA'), 'AAA');
  clock += 200_000;
  assert.equal(await chain('BBB'), 'BBB', 'still inside the budget');
  clock += 1;
  await assert.rejects(chain('CCC'), /Out of time/);
  assert.equal(calls, 2, 'no upstream call after the deadline');
});

test('settings with reversed ranges fall back to the defaults for that pair only', () => {
  const {minDelta, maxDelta, minDte, maxDte} = CC_RULES;
  const delta = ccSettings({minDelta: .3, maxDelta: .2, ivRank: 50});
  assert.deepEqual([delta.minDelta, delta.maxDelta, delta.ivRank], [minDelta, maxDelta, 50]);
  const dte = ccSettings({minDte: 30, maxDte: 12, ivRank: 50});
  assert.deepEqual([dte.minDte, dte.maxDte, dte.ivRank], [minDte, maxDte, 50]);
  const equal = ccSettings({minDelta: .25, maxDelta: .25, minDte: 21, maxDte: 21});
  assert.deepEqual([equal.minDelta, equal.maxDelta, equal.minDte, equal.maxDte], [.25, .25, 21, 21]);
});

function storage(t: {after: (fn: () => void) => void}, value: object) {
  Object.defineProperty(globalThis, 'ccTestStore', {configurable: true, value});
  t.after(() => { Reflect.deleteProperty(globalThis, 'ccTestStore'); });
}
test('dailyTickers starts empty when the stored JSON is malformed', t => {
  storage(t, {getItem: () => '{broken', setItem() {}});
  assert.equal(dailyTickers('x', () => now, 'ccTestStore').size, 0);
});
test('dailyTickers keeps an in-page list when storage cannot be read or written', t => {
  const refuse = () => { throw new Error('storage blocked'); };
  storage(t, {getItem: refuse, setItem: refuse});
  const list = dailyTickers('x', () => now, 'ccTestStore');
  list.add('NVDA');
  assert.equal(list.has('NVDA'), true);
});
test('dailyTickers holds a ticker once, clears, and rolls over at New York midnight', t => {
  const memory = new Map<string, string>();
  let clock = Date.parse('2026-12-17T04:59:59Z'); // 23:59:59 ET on the 16th
  storage(t, {getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); }});
  const list = dailyTickers('x', () => clock, 'ccTestStore');
  list.add('NVDA'); list.add('NVDA');
  assert.equal(list.size, 1);
  list.clear();
  assert.equal(list.has('NVDA'), false);
  list.add('NVDA');
  clock += 1000;
  assert.equal(list.has('NVDA'), false);
});
