import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {parseWatchlist, radarRank, radarVerdict, scanRadar, readIvRanks} from '../public/components/wheelRadar.js';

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
  const flagged = radarVerdict({...decision(row()), ivWarning: 'IV Rank 82 outside 30–70'}, now);
  assert.deepEqual([flagged.status, flagged.note], ['pick', 'IV Rank 82 outside 30–70'], 'an IV Rank outside the band still picks, with a note');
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

test('429 pauses workers, retries the ticker and continues the queue', async () => {
  const calls:string[]=[];
  let resume=0;
  const load=async (ticker:string) => {
    calls.push(ticker);
    if(ticker==='B' && !resume){
      resume=Date.now()+25;
      throw Object.assign(new Error('Limited'),{status:429,retryAfter:.025});
    }
    if(resume) assert.ok(Date.now()>=resume);
    return {symbol:ticker,dataSource:'live',provider:'X',expiration:'2026-12-31',calls:[],puts:[{}],expirations:[{date:'2026-12-31',dte:17}]};
  };
  const results:{ticker:string;decision?:unknown}[]=[];
  await scanRadar(['A','B','C','D','E'],load,new AbortController().signal,(r:{ticker:string})=>results.push(r));
  assert.deepEqual(calls.sort(),['A','B','B','C','D','E']);
  assert.deepEqual(results.filter(r=>r.decision).map(r=>r.ticker).sort(),['A','B','C','D','E']);
});

test('aborting Radar cancels a 429 wait without loading more chains',async()=>{
  const controller=new AbortController();
  let calls=0;
  const scan=scanRadar(['A','B','C'],async()=>{
    calls++;
    throw Object.assign(new Error('Limited'),{status:429,retryAfter:60});
  },controller.signal,()=>assert.fail('aborted scan reported a result'));
  setTimeout(()=>controller.abort(),10);
  await assert.rejects(scan,{name:'AbortError'});
  assert.equal(calls,2);
});

test('persistent expiration throttle marks only the affected ticker limited',async()=>{
  const dates=['2026-12-15','2026-12-16','2026-12-17','2026-12-18'];
  const seen:string[]=[];
  const limited:string[]=[];
  await scanRadar(['A','B'],async(symbol:string,date:string|null)=>{
    seen.push(symbol+(date??''));
    if(symbol==='A' && date===dates[1]) throw Object.assign(Error(),{status:429,retryAfter:.005});
    return {symbol,dataSource:'live',provider:'X',expiration:date??dates[0],calls:[],puts:[{}],expirations:dates.map(date=>({date,dte:2}))};
  },new AbortController().signal,(result:{ticker:string;limited?:boolean})=>{
    if(result.limited) limited.push(result.ticker);
  });
  assert.deepEqual(limited,['A']);
  assert.ok(seen.includes('A'+dates[3]));
});

test('throttled overview symbols never load chains and retain their ordinal',async()=>{
  const loaded:string[]=[], results:unknown[]=[];
  const cooldown={resumeAt:0};
  let calls=0;
  const ranks=await readIvRanks(['B'],new AbortController().signal,async()=>{
    calls++;
    throw {status:429,retryAfter:calls===1 ? .001 : .1};
  },cooldown);
  assert.equal(calls,2);
  assert.ok(cooldown.resumeAt>Date.now());
  await scanRadar(['A','B'],async (ticker:string)=>{loaded.push(ticker);throw Error('unavailable');},
    new AbortController().signal,(result:unknown)=>results.push(result),ranks,cooldown);
  assert.deepEqual(loaded,['A']);
  assert.deepEqual(radarRank(results,now).map((r:any)=>[r.ticker,r.status]),[['A','error'],['B','limited']]);
});
