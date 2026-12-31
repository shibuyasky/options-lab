import {setTimeout as delay} from 'node:timers/promises';
import {DAY_MS} from '../market-date.ts';
import {funds,universe} from '../config/leaderboardUniverse.ts';
import {createAlpacaMarketData} from './alpacaMarketData.ts';
import {createMarketFeeds, marketDataFeeds,positive} from './marketDataFeeds.ts';
import type {FeedContract,FeedQuote} from './marketDataFeeds.ts';
import {publicEnv} from './marketDataEngine.ts';
import {activeWeek,daysUntil,evaluateContract,validDte} from './leaderboardEngine.ts';
import type {Entry,Source} from './leaderboardEngine.ts';
import {archiveUrl,pageFrom,readSnapshots,saveSnapshots,snapshots} from './leaderboardStore.ts';
import type {Snapshot} from './leaderboardStore.ts';
import {saveScoreSample,studyDates,studyPool} from './scoreSamples.ts';
import {marketState} from './marketCalendar.ts';

export function sampleSnapshots(now=Date.now()){
  const entries:Entry[]=[];
  const monday=Date.parse(activeWeek(now));
  Object.keys(universe).forEach((ticker,i)=>{
    const price=20+(i*37)%320;
    for(const kind of ['CALL','PUT'] as const) for(let j=0;j<4;j++){
      const strike=Math.round(price*(1+(kind==='PUT'?-1:1)*(j===0 ? .02 : .06+j*.022)));
      const bid=Math.round(price*[.55,1.05,1.85,2.55][j])/100;
      const row=evaluateContract(ticker,{price,pctChange:(i%17-8)*.32},{
        symbol:ticker,kind,strike,bid,ask:bid+.05,volume:32+i*3,openInterest:350+i*23,
        expiration:new Date(monday+[4,11,25,39][j]*DAY_MS).toISOString().slice(0,10),
        multiplier:100,last:null,iv:.39+i%7*.03,delta:null,gamma:null,theta:null,vega:null,rho:null
      },null,now,'Sample Snapshot');
      if(row) entries.push(row);
    }
  });
  return snapshots(entries,{sp500:5920,sp500Pct:.42,nasdaq:19420,nasdaqPct:.72,vix:16.3,vixPct:-2.1},now);
}

async function retry<T>(work:()=>Promise<T|null>,signal:AbortSignal) {
  for(let i=0;i<2&&!signal.aborted;i++){
    const result=await work().catch(()=>null);
    if(result) return result;
    if(!i) await delay(350,{},{signal}).catch(()=>{});
  }
  return null;
}

/** Everyone reads what this finds, so by default it runs without the owner's Tradier token.
 * `entries` receives every contract it scores, not only the ranked ones. `study` receives the study dates of each ticker whose chains for them loaded. */
export async function scanMarket({fast=false,fetcher=fetch,env=publicEnv as NodeJS.ProcessEnv,symbols=Object.keys(universe),entries=[] as Entry[],study=new Map<string,string[]>(),retryMs=6000}={}) {
  const time=Date.now(), signal=AbortSignal.timeout(fast?5500:15*60_000);
  const send:typeof fetch=(url,init)=>fetcher(url,{...init,signal:init?.signal?AbortSignal.any([signal,init.signal]):signal});
  const request=marketDataFeeds(send,Date.now,fast?1700:5000);
  // Daily expirations make a fixed ticker batch an unreliable proxy for the feed's 120 requests/minute.
  const windows=new Map<string,{until:number; count:number}>();
  async function get<T>(...args:Parameters<typeof request>):Promise<T|null> {
    const host=args[0].hostname;
    while(!fast && !signal.aborted) {
      const now=Date.now();
      let window=windows.get(host);
      if(!window || now>=window.until) {
        window={until:now+61000,count:0};
        windows.set(host,window);
      }
      if(window.count<115) { window.count++; break; }
      await delay(window.until-now,undefined,{signal});
    }
    signal.throwIfAborted();
    return request<T>(...args);
  }
  const feeds=createMarketFeeds({...env,OPTION_CHAIN_PROVIDER:'tradier'},get,send);
  const alpaca=createAlpacaMarketData(env,send);
  async function index(symbol:string){
    const url=new URL('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol)+'?interval=1d&range=5d');
    type Chart={chart:{result?:{meta:{regularMarketPrice:number},indicators:{quote:{close:(number|null)[]}[]}}[]}};
    const result=(await get<Chart>(url,15000,{'User-Agent':'Mozilla/5.0'}))?.chart?.result?.[0];
    const price=positive(result?.meta?.regularMarketPrice);
    const prev=positive(result?.indicators?.quote?.[0]?.close?.at(-2));
    return price ? {price,pct:prev?(price/prev-1)*100:null} : null;
  }
  const [sp,nd,vx]=await Promise.all(['^GSPC','^IXIC','^VIX'].map(s=>retry(()=>index(s),signal)));
  const pulse={sp500:sp?.price??null,sp500Pct:sp?.pct??null,nasdaq:nd?.price??null,nasdaqPct:nd?.pct??null,
    vix:vx?.price??null,vixPct:vx?.pct??null};
  // Each ticker's last attempt only: a date that loads on a retry or from the next provider is not missing.
  const holes=new Map<string,{listed:number; missing:number}>();
  const dte=(date:string)=>daysUntil(date,time);
  async function allDates(ticker:string, all:string[], load:(date:string)=>Promise<FeedContract[]>) {
    const dates=[...new Set(all)].filter(date=>validDte(daysUntil(date,time))).sort();
    const contracts:FeedContract[]=[], empty=new Set<string>();
    study.delete(ticker);
    // Five symbols at once, four dates per symbol, below the shared host concurrency ceiling.
    // An empty front week does not imply that the provider has no later chains.
    let retryFront=false;
    for(let i=0;i<dates.length;i+=4) {
      if(signal.aborted) break;
      const chains=await Promise.all(dates.slice(i,i+4).map(async date=>{
        const read=async()=>(await load(date).catch(()=>[])).filter(c=>c.expiration===date);
        let matching=await read();
        // The feed remembers a failure for five seconds, and an empty answer for a minute.
        if(!matching.length && !fast && !signal.aborted) {
          await delay(retryMs,undefined,{signal}).catch(()=>{});
          matching=await read();
        }
        if(!matching.length) empty.add(date);
        return matching;
      }));
      contracts.push(...chains.flat());
      if(!i && !contracts.length) retryFront=true;
    }
    // Preserve the second attempt on a front-batch outage after trying the remaining dates.
    if(retryFront && contracts.length && !fast && !signal.aborted) {
      await delay(retryMs,undefined,{signal}).catch(()=>{});
      for(const date of dates.slice(0,4)){
        const recovered=(await load(date).catch(()=>[])).filter(c=>c.expiration===date);
        if(recovered.length){empty.delete(date);contracts.push(...recovered);}
      }
    }
    if(dates.length) holes.set(ticker,{listed:dates.length,missing:empty.size});
    const wanted=studyDates(dates,dte);
    if(!signal.aborted && !wanted.some(date=>empty.has(date))) study.set(ticker,wanted);
    return contracts;
  }

  async function scan(ticker:string){
    const event=funds.has(ticker)?null:(await feeds.nasdaq(ticker,false,time).catch(()=>null))?.earningsDate;
    let er=event && daysUntil(event,time)>=0 ? event : null;
    const rows=(source:Source,quote:FeedQuote|null,contracts:FeedContract[])=>{
      if(!quote) return null;
      const retrievedAt=new Date().toISOString();
      const picks=contracts.flatMap(c=>{
        const r=evaluateContract(ticker,quote,c,er,time,source,retrievedAt);
        return r?[r]:[];
      });
      return picks.length?picks:null;
    };
    if(feeds.tradierConfigured()){
      const picks=await retry(async()=>{
        const quote=await feeds.tradierQuote(ticker,time);
        if(!quote) return null;
        const contracts=await allDates(ticker,await feeds.tradierDates(ticker),d=>feeds.tradierChain(ticker,d));
        return rows('Tradier',quote,contracts);
      },signal);
      if(picks) return picks;
    }
    if(env.ALPACA_MARKET_DATA_KEY && env.ALPACA_MARKET_DATA_SECRET){
      const picks=await retry(async()=>{
        const data=await alpaca.chain(ticker,time);
        const loaded=new Set(data.contracts.map(c=>c.expiration)), wanted=studyDates([...new Set(data.calendar)].filter(date=>validDte(dte(date))),dte);
        if(wanted.every(date=>loaded.has(date))) study.set(ticker,wanted); else study.delete(ticker);
        if(data.quote && loaded.size) holes.delete(ticker);
        return rows('Alpaca',data.quote,data.contracts);
      },signal);
      if(picks) return picks;
    }
    return retry(async()=>{
      const first=await feeds.yahooChain(ticker,null);
      if(!funds.has(ticker)) er ??= first.earningsDate;
      const contracts=await allDates(ticker,first.expirations,async d=>first.contracts.some(c=>c.expiration===d)
        ? first.contracts : (await feeds.yahooChain(ticker,d)).contracts);
      return rows('Yahoo Delayed',first.quote,contracts);
    },signal);
  }
  for(let i=0;i<symbols.length&&!signal.aborted;i+=5){
    const batch=await Promise.all(symbols.slice(i,i+5).map(scan));
    for(const picks of batch) if(picks) entries.push(...picks);
  }
  // Too many holes to rank fairly: publish nothing, and the next scheduled run tries again.
  const [listed,missing]=[...holes.values()].reduce(([a,b],h)=>[a+h.listed,b+h.missing],[0,0]);
  if(!fast && missing>listed*.2) return [];
  return snapshots(entries,pulse,time,missing>0 || signal.aborted || new Set(entries.map(r=>r.ticker)).size<symbols.length);
}

/** Whether a finished scan may replace what is stored for this week. */
export function mayReplace(batch:Pick<Snapshot,'week_start'|'status'|'universe_count'|'refreshed_at'>[], current:Pick<Snapshot,'universe_count'|'refreshed_at'>|undefined, fast:boolean, week:string) {
  // A scan that crossed the week's last close belongs to a finished week.
  if(!batch.length || batch[0].week_start!==week) return false;
  if(!current) return true;
  // Closed-market quotes are wide or empty: keep the last ranking from a session.
  if(marketState(Date.parse(batch[0].refreshed_at))!=='open') return false;
  // A stored pre-open ranking must never block the week's first real one.
  if(marketState(Date.parse(current.refreshed_at))!=='open') return true;
  // A short HTTP scan must not displace a deeper run. A worker run may miss a few tickers, not a fifth of them.
  return !batch[0].status.startsWith('partial') || (!fast && batch[0].universe_count>=current.universe_count*.8);
}

/** Whether a scan is complete enough to be the week's random sample. No lower bar late in the week: the job runs five times every
 * weekday, and a missed week is a planned case, while a sample without the tickers that failed would be biased. */
export const recordsSample=(tickers:number, fast:boolean)=>!fast && tickers>=Object.keys(universe).length*.95;

/** Saves the week's sample from the study dates alone. Undefined when too few tickers have them. */
export async function recordStudy(scored:Entry[], study:Map<string,string[]>, {week_start,refreshed_at}:Pick<Snapshot,'week_start'|'refreshed_at'>,
    fast:boolean, save:(pool:Entry[],week:string,at:number)=>Promise<number|null>=saveScoreSample) {
  const pool=studyPool(scored,study);
  return recordsSample(new Set(pool.map(e=>e.ticker)).size,fast) ? save(pool,week_start,Date.parse(refreshed_at)) : undefined;
}

let refreshing:Promise<ReturnType<typeof snapshots>>|undefined;
export async function refreshLeaderboard(fast=false) {
  const scored:Entry[]=[], study=new Map<string,string[]>();
  refreshing ??= scanMarket({fast,entries:scored,study}).then(async batch=>{
    if(batch.length){
      const existing=await readSnapshots(new URLSearchParams());
      const current=existing.find(s=>s.week_start===activeWeek() && s.status!=='sample');
      if(!mayReplace(batch,current,fast,activeWeek())) return [];
      // Only a full worker run may set the entry marks the week is scored on.
      await saveSnapshots(batch,undefined,undefined,!fast);
      await recordStudy(scored,study,batch[0],fast)
          .then(rows=>rows!==undefined && console.log('[score sample] '+(rows===null ? 'skipped, migration 020 has not run' : rows+' rows recorded')))
          .catch(e=>console.log('::warning::[score sample] not recorded',(e as {code?:string}).code ?? ''));
    }
    return batch;
  }).finally(()=>{refreshing=undefined;});
  return refreshing;
}

// Public reads may warm an empty store but cannot publish to the permanent archive.
// Concurrent requests for the weeks and rows share one bounded scan on a cold instance.
let fallback: {week:string; until:number; batch:Promise<ReturnType<typeof snapshots>>}|undefined;
function temporaryWeek(week:string) {
  if(!fallback || fallback.week!==week || Date.now()>=fallback.until){
    const batch=scanMarket({fast:true}).catch(()=>[]).then(async fresh=>{
      if(!archiveUrl() && fresh.length) await saveSnapshots(fresh,undefined,undefined,false).catch(()=>{});
      return fresh.length===2 ? fresh : [...fresh,...sampleSnapshots().filter(s=>!fresh.some(r=>r.strategy===s.strategy))];
    });
    fallback={week,until:Date.now()+15*60_000,batch};
  }
  return fallback.batch;
}

// SQL returns one bounded set per week and strategy. Sort, filter and paginate it
// separately for each request, sharing even the first concurrent database read.
type ArchiveRead = {until:number; pending:ReturnType<typeof readSnapshots>};
const reads=new Map<string,ArchiveRead>();
function readBoard(q:URLSearchParams,week:string,strategy:string) {
  const selected=q.get('week') || '';
  const key=JSON.stringify([week,strategy,selected]);
  const hit=reads.get(key);
  if(hit && hit.until>Date.now()) return hit.pending;
  reads.delete(key);
  if(reads.size>=32) reads.delete(reads.keys().next().value!);
  const entry:ArchiveRead={until:Date.now()+30_000,pending:readSnapshots(q)};
  reads.set(key,entry);
  entry.pending.then(all=>{
    const snapshot=all.find(s=>s.strategy===strategy && s.week_start===(selected||week));
    if(!snapshot && reads.get(key)===entry) reads.delete(key);
    if(selected && snapshot?.snapshot_mode==='settled') entry.until=Date.now()+300_000;
  },()=>{if(reads.get(key)===entry) reads.delete(key);});
  return entry.pending;
}

export async function leaderboardPage(q:URLSearchParams) {
  const week=activeWeek();
  const strategy=q.get('strategy')==='cc'?'cc':'csp';
  const all=await readBoard(q,week,strategy).catch(error=>{
    // An archive outage must not masquerade as a successful empty past week.
    if(q.get('week') && q.get('week')!==week) throw error;
    return [];
  });
  const current=all.find(s=>s.week_start===week && s.strategy===strategy);
  const staleSample=current?.status==='sample' && Date.now()-Date.parse(current.refreshed_at)>15*60_000;
  if(!current || staleSample){
    const fresh=await temporaryWeek(week);
    return pageFrom([...all.filter(s=>s.week_start!==week),...fresh],q);
  }
  return pageFrom(all,q);
}
