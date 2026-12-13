import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {parseWatchlist, radarRank, radarVerdict, scanRadar} from '../public/components/wheelRadar.js';

const now = Date.parse('2026-12-14T15:00:00Z');
const row = (over = {}) => ({source: 'live', freshUntil: now + 60_000, monthly: 6, score: 80, ...over});
const decision = (match: unknown, rows = [match ?? row()]) => ({rows, match});

test('watchlist: uppercase, de-duplicated, invalid words reported, capped at 20', () => {
  assert.deepEqual(parseWatchlist(' spy, qqq\nSPY  $bad ;amd'), {tickers: ['SPY', 'QQQ', 'AMD'], invalid: ['$BAD'], dropped: 0});
  const many = parseWatchlist(Array.from({length: 23}, (_, i) => 'T' + i).join(' '));
  assert.equal(many.tickers.length, 20);
  assert.equal(many.dropped, 3);
});

test('verdict: a pick only from a live quote inside its 2-minute window', () => {
  assert.equal(radarVerdict(decision(row()), now).status, 'pick');
  assert.deepEqual(radarVerdict({...decision(null, [row()]), gateNote: 'IV Rank 82 outside 30–70'}, now), {status: 'gated', note: 'IV Rank 82 outside 30–70'});
  assert.equal(radarVerdict({...decision(row()), ivWarning: 'IV Rank unavailable (regime unverified)'}, now).note, 'IV Rank unavailable (regime unverified)', 'unknown IV Rank still picks, with a note');
  assert.equal(radarVerdict(decision(null, [row()]), now).status, 'none', 'fresh quotes, nothing in target');
  assert.equal(radarVerdict(decision(row({freshUntil: now})), now).status, 'stale', 'window just closed');
  assert.equal(radarVerdict(decision(row({source: 'delayed'})), now).status, 'stale', 'delayed quotes never rank');
  assert.equal(radarVerdict(decision(row({freshUntil: null})), now).status, 'stale', 'no freshness stamp');
  assert.equal(radarVerdict(decision(null, []), now).status, 'stale', 'no rows at all');
  const agedPick = row({freshUntil: now - 1});
  assert.equal(radarVerdict(decision(agedPick, [agedPick, row()]), now).status, 'stale', 'an aged match is not ranked, never a pick');
});

test('rank: picks by 30-day yield then score, the rest in watchlist order', () => {
  const ranked = radarRank([
    {ticker: 'A', error: true},
    {ticker: 'B', decision: decision(row({monthly: 5.5}))},
    {ticker: 'C', decision: decision(null, [row()])},
    {ticker: 'D', decision: decision(row({monthly: 8}))},
    {ticker: 'E', decision: decision(row({monthly: 8, score: 90}))},
  ], now);
  assert.deepEqual(ranked.map((r: {ticker: string; status: string}) => r.ticker + ':' + r.status), ['E:pick', 'D:pick', 'B:pick', 'A:error', 'C:none']);
});

test('scan: one failing ticker is reported, the others still scan, at most two tickers at once', async () => {
  let active = 0, peak = 0;
  const chainFor = (ticker: string, date: string) => ({symbol: ticker, dataSource: 'live', provider: 'X', expiration: date, calls: [], puts: [{}],
    expirations: [{date: '2026-12-31', dte: 17}]});
  const load = async (ticker: string, date: string | null) => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    if (ticker === 'BAD') throw new Error('feed down');
    return chainFor(ticker, date ?? '2026-12-31');
  };
  const results: {ticker: string; error?: boolean}[] = [];
  await scanRadar(['AAA', 'BAD', 'CCC'], load, new AbortController().signal, (r: {ticker: string; error?: boolean}) => results.push(r));
  assert.deepEqual(results.map(r => r.ticker).sort(), ['AAA', 'BAD', 'CCC']);
  assert.equal(results.find(r => r.ticker === 'BAD')?.error, true);
  assert.ok(peak <= 2, 'concurrency ' + peak);
});

test('rank: a partial scan is never a pick or "none"; errors and rate limits keep watchlist order', () => {
  const ranked = radarRank([
    {ticker: 'P', decision: decision(row({monthly: 9})), missing: 1},
    {ticker: 'L', limited: true},
    {ticker: 'G', decision: decision(row()), missing: 0},
  ], now);
  assert.deepEqual(ranked.map((r: {ticker: string; status: string}) => r.ticker + ':' + r.status), ['G:pick', 'P:partial', 'L:limited']);
});

test('scan: a rate limit stops new tickers and reports the rest as limited', async () => {
  const load = async (ticker: string, date: string | null) => {
    await new Promise(resolve => setTimeout(resolve, 5));
    if (ticker === 'B') throw Object.assign(new Error('Too many requests.'), {status: 429});
    return {symbol: ticker, dataSource: 'live', provider: 'X', expiration: date ?? '2026-12-31', calls: [], puts: [{}], expirations: [{date: '2026-12-31', dte: 17}]};
  };
  const results: {ticker: string; error?: boolean; limited?: boolean}[] = [];
  await scanRadar(['A', 'B', 'C', 'D', 'E'], load, new AbortController().signal, (r: {ticker: string}) => results.push(r));
  const by = Object.fromEntries(results.map(r => [r.ticker, r]));
  assert.equal(by.B.error, true);
  assert.equal(results.length, 5, 'every ticker is reported once');
  assert.ok(['D', 'E'].every(t => by[t].limited), 'tickers after the rate limit are not loaded');
});
