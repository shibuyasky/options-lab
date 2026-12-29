import {setTimeout as delay} from 'node:timers/promises';
import {DAY_MS,marketDate} from '../market-date.ts';
import {funds,universe} from '../config/leaderboardUniverse.ts';
import {blackScholes} from './blackScholes.ts';
import {lastRegularClose,marketState} from './marketCalendar.ts';
import {publicEnv,riskFreeRate} from './marketDataEngine.ts';
import {createMarketFeeds,marketDataFeeds,positive} from './marketDataFeeds.ts';
import type {FeedContract} from './marketDataFeeds.ts';
import {closeTime,daysUntil,evaluateContract,strategies,weekEnd,weekStart} from './leaderboardEngine.ts';
import type {Entry,Pulse,Row} from './leaderboardEngine.ts';
import {openWeeks,saveSettled,weekLabel} from './leaderboardStore.ts';
import type {Snapshot,Summary} from './leaderboardStore.ts';

export const KEPT = 50, STORED = 75;
const cents = (x:number) => Math.round(x*100)/100;
const average = (xs:number[]) => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null;
const final = (r:Row) => r.outcome_status==='won_expired_otm' || r.outcome_status==='won_called_away' || r.outcome_status==='assigned_or_loss';
const weekOf = (date:string) => weekStart(Date.parse(date+'T17:00Z'));
type Range = {high:number; low:number}|null;

/** Scores one tracked row at `end`. A contract expiring on or before `end` settles on the real close; a later one is
 * carried over with its mark at `end` and settles when it expires. Null `exit_stock_price` leaves the row pending. */
export function settleRow(r:Row, end:string, exit_stock_price:number|null, exitMark:number|null=null, range:Range=null):Row {
  const entry=r.entry_mark ?? r.mark_price, stock=r.entry_stock_price ?? r.stock_price, put=r.strategy==='csp';
  if(exit_stock_price===null) return {...r,outcome_status:'pending',is_winner:false};
  const marks={exit_stock_price,week_high_price:range?.high ?? null,week_low_price:range?.low ?? null};
  if(r.expiration_date>end) return {...r,...marks,exit_mark:exitMark,decay_pct:exitMark===null ? null : Math.max(-100,Math.min(100,(entry-exitMark)/entry*100)),
    realized_profit_per_contract:null,realized_roc_pct:null,realized_annualized_yield_pct:null,outcome_status:'carried_over',is_winner:false,settled_in_week:null};
  const intrinsic=Math.max(0,put ? r.strike-exit_stock_price : exit_stock_price-r.strike);
  // A covered call is scored as the whole position: premium plus the shares' move, capped at the strike.
  // It wins only if that is positive, so a stock that fell more than the premium is a loss even when the call expires worthless.
  const profit=put ? entry-intrinsic : entry+Math.min(exit_stock_price,r.strike)-stock;
  const outcome_status=put ? (intrinsic===0 ? 'won_expired_otm' : 'assigned_or_loss')
    : profit<=0 ? 'assigned_or_loss' : intrinsic===0 ? 'won_expired_otm' : 'won_called_away';
  const called=!put && intrinsic>0;
  const days=r.entry_at ? daysUntil(r.expiration_date,Date.parse(r.entry_at)) : r.dte;
  const roc=profit/(put ? r.strike : stock)*100;
  return {...r,...marks,exit_mark:intrinsic,
    // Called away, all the time value is gone even though the option ends in the money.
    decay_pct:called ? 100 : Math.max(-100,Math.min(100,(entry-intrinsic)/entry*100)),
    realized_profit_per_contract:profit*100,realized_roc_pct:roc,
    realized_annualized_yield_pct:days>=1 ? roc*365/days : null,
    outcome_status,is_winner:outcome_status!=='assigned_or_loss',settled_in_week:weekOf(r.expiration_date)};
}

export function summarize(rows:Row[]):Summary {
  const settled=rows.filter(final), winners=settled.filter(r=>r.is_winner);
  const carried=rows.filter(r=>r.outcome_status==='carried_over').length;
  return {trackedCount:settled.length+carried,settledCount:settled.length,carriedOverCount:carried,winnersCount:winners.length,
    expiredOtmWins:winners.filter(r=>r.outcome_status==='won_expired_otm').length,
    calledAwayWins:winners.filter(r=>r.outcome_status==='won_called_away').length,lossesCount:settled.length-winners.length,
    winRatePct:settled.length ? winners.length/settled.length*100 : null,
    avgDecayPct:average(winners.map(r=>r.decay_pct!)),avgRealizedRocPct:average(settled.map(r=>r.realized_roc_pct!)),
    topRealizedYieldPct:winners.length ? Math.max(...winners.map(r=>r.realized_roc_pct!)) : null};
}

const byRoc=(a:Row,b:Row)=>b.realized_roc_pct!-a.realized_roc_pct! || b.wheel_score-a.wheel_score || a.ticker.localeCompare(b.ticker) || a.strike-b.strike;
/** Every tracked row stays while any is carried over. Then the best 50 winners and the largest losses are kept, 75 rows at most. */
export function settled(s:Omit<Snapshot,'rows'|'total_contracts'>, rows:Row[], settlement_source:NonNullable<Snapshot['settlement_source']>, now:number):Snapshot {
  const scored=rows.filter(r=>r.outcome_status!=='pending');
  const winners=scored.filter(r=>r.is_winner).sort(byRoc), losses=scored.filter(r=>r.outcome_status==='assigned_or_loss').sort(byRoc).reverse();
  const open=scored.filter(r=>r.outcome_status==='carried_over').sort((a,b)=>b.wheel_score-a.wheel_score || a.ticker.localeCompare(b.ticker));
  const kept=open.length ? [...winners,...open,...losses] : [...winners.slice(0,KEPT),...losses].slice(0,STORED);
  return {...s,week_end:weekEnd(s.week_start),snapshot_mode:'settled',settlement_source,settled_at:s.settled_at ?? new Date(now).toISOString(),
    summary_stats_json:summarize(scored),total_contracts:kept.length,rows:kept.map((r,i)=>({...r,rank_index:i+1}))};
}

export type Bar={date:string; open:number; high:number; low:number; close:number};
type Chart={chart?:{result?:{timestamp?:number[]; indicators?:{quote?:{open?:(number|null)[]; high?:(number|null)[]; low?:(number|null)[];
  close?:(number|null)[]}[]}; events?:{splits?:Record<string,{date:number}>}}[]}};
type Get=ReturnType<typeof marketDataFeeds>;
/** Yahoo daily bars between two ET dates. Returns [] on failure, or when a split inside `splitFrom`..`to` breaks strikes. */
async function dailyBars(get:Get, symbol:string, from:string, to:string, splitFrom:string):Promise<Bar[]> {
  const url=new URL('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol));
  url.search=new URLSearchParams({interval:'1d',events:'split',period1:String(Date.parse(from)/1000),
    period2:String(Date.parse(to)/1000+2*86400)}).toString();
  for(let i=0;i<3;i++){
    const result=(await get<Chart>(url,15000,{'User-Agent':'Mozilla/5.0'}))?.chart?.result?.[0];
    if(result){
      if(Object.values(result.events?.splits??{}).some(s=>marketDate(s.date*1000)>=splitFrom && marketDate(s.date*1000)<=to)) return [];
      const q=result.indicators?.quote?.[0];
      return (result.timestamp??[]).flatMap((t,j)=>{
        const open=positive(q?.open?.[j]), close=positive(q?.close?.[j]), date=marketDate(t*1000);
        return open && close && date<=to ? [{date,open,close,high:positive(q?.high?.[j]) ?? Math.max(open,close),low:positive(q?.low?.[j]) ?? Math.min(open,close)}] : [];
      });
    }
    if(i<2) await delay(5200); // The feed caches a failed request for five seconds.
  }
  return [];
}
const indices=['^GSPC','^IXIC','^VIX'];
export async function weekBars(symbols:string[], from:string, to:string, {fetcher=fetch,splitFrom=from}={}) {
  const get=marketDataFeeds(fetcher,Date.now,8000), bars=new Map<string,Bar[]>(), all=[...indices,...symbols];
  for(let i=0;i<all.length;i+=8) await Promise.all(all.slice(i,i+8).map(async s=>bars.set(s,await dailyBars(get,s,from,to,splitFrom))));
  return bars;
}
/** The highest high and lowest low from `from` through `to`, so a chart can show how close the stock came to the strike. */
function range(list:Bar[]|undefined, from:string, to:string):Range {
  const days=(list??[]).filter(b=>b.date>=from && b.date<=to);
  return days.length ? {high:Math.max(...days.map(b=>b.high)),low:Math.min(...days.map(b=>b.low))} : null;
}
function weekPulse(bars:Map<string,Bar[]>, week:string):Pulse {
  const [sp,nd,vx]=indices.map(symbol=>{
    const list=bars.get(symbol)??[], last=list.find(b=>b.date===weekEnd(week))?.close ?? null, before=list.filter(b=>b.date<week).at(-1)?.close;
    return {last,pct:last!==null && before ? (last/before-1)*100 : null};
  });
  return {sp500:sp.last,sp500Pct:sp.pct,nasdaq:nd.last,nasdaqPct:nd.pct,vix:vx.last,vixPct:vx.pct};
}

const closingMark=(r:Row, spot:number, week_end:string)=>r.iv_pct ? cents(blackScholes(r.strategy==='csp'?'PUT':'CALL',
  {spot,strike:r.strike,years:(Date.parse(r.expiration_date)-Date.parse(week_end))/DAY_MS/365,volatility:r.iv_pct/100,riskFreeRate}).price) : null;

// Free feeds lag 15 minutes, the closing auction prints after the bell, and ETF options trade until 16:15 ET (13:15 on an early close).
const SETTLE_WAIT=20*60_000;
/** Closes finished weeks and settles carried-over contracts whose expiration has closed. Option quotes are read only between a
 * week's last close and the next open (`quotes`); otherwise a carried contract is marked with Black–Scholes at the real close.
 * The marks are public, so by default they never come from the owner's Tradier token. */
export async function settleFinishedWeeks({now=Date.now(),quotes=true,fetcher=fetch,env=publicEnv,file}:
    {now?:number; quotes?:boolean; fetcher?:typeof fetch; env?:NodeJS.ProcessEnv; file?:string}={}) {
  const due=now-SETTLE_WAIT, weeks=await openWeeks(due,file), done:Snapshot[]=[];
  const expired=(r:Row)=>closeTime(r.expiration_date)<=due;
  for(const week of new Set(weeks.map(s=>s.week_start))){
    const batch=weeks.filter(s=>s.week_start===week), end=weekEnd(week), first=batch.some(s=>s.snapshot_mode!=='settled');
    const work=batch.flatMap(s=>s.rows).filter(r=>!final(r) && (first || expired(r)));
    if(!work.length) continue;
    const tickers=[...new Set(work.map(r=>r.ticker))];
    const last=work.reduce((d,r)=>expired(r) && r.expiration_date>d ? r.expiration_date : d,end);
    const bars=await weekBars(tickers,new Date(Date.parse(week)-7*DAY_MS).toISOString().slice(0,10),last,{fetcher,splitFrom:week});
    const close=(ticker:string,date:string)=>bars.get(ticker)?.find(b=>b.date===date)?.close ?? null;
    if(first){
      const missing=tickers.filter(t=>close(t,end)===null);
      if(missing.length>tickers.length*.1) throw Error('Official closes are missing for '+missing.length+' of '+tickers.length+' tickers');
    }
    const chains=new Map<string,FeedContract[]>();
    if(first && quotes && marketState(now)!=='open' && lastRegularClose(now)===closeTime(end)){
      const feeds=createMarketFeeds({...env,OPTION_CHAIN_PROVIDER:'tradier'},marketDataFeeds(fetcher,Date.now,5000),fetcher);
      const wanted=[...new Set(work.filter(r=>r.expiration_date>end).map(r=>r.ticker+' '+r.expiration_date))];
      // The shared feed allows 120 requests a minute per host.
      for(let i=0;i<wanted.length;i+=5){
        if(i && i%100===0) await delay(61000);
        await Promise.all(wanted.slice(i,i+5).map(async key=>{
          const [ticker,date]=key.split(' ');
          const listed=feeds.tradierConfigured() ? await feeds.tradierChain(ticker,date).catch(()=>[]) : [];
          chains.set(key,listed.length ? listed : (await feeds.yahooChain(ticker,date).catch(()=>null))?.contracts ?? []);
        }));
      }
    }
    for(const s of batch){
      let changed=first;
      const scored=s.rows.map(r=>{
        if(final(r) || !(first || expired(r))) return r;
        const from=r.entry_at ? marketDate(Date.parse(r.entry_at)) : week;
        if(expired(r)){
          const spot=close(r.ticker,r.expiration_date);
          // A missing close keeps a carried contract open for the next run. On the first close it is dropped.
          if(spot===null) return first ? settleRow(r,end,null) : r;
          changed=true;
          return settleRow(r,r.expiration_date,spot,null,range(bars.get(r.ticker),from,r.expiration_date));
        }
        const spot=close(r.ticker,end);
        if(spot===null) return settleRow(r,end,null);
        const c=chains.get(r.ticker+' '+r.expiration_date)?.find(c=>c.kind===(r.strategy==='csp'?'PUT':'CALL') && c.strike===r.strike && c.expiration===r.expiration_date);
        const quoted=c?.bid && c.ask && c.ask>=c.bid ? (c.bid+c.ask)/2 : null;
        return {...settleRow(r,end,spot,quoted ?? closingMark(r,spot,end),range(bars.get(r.ticker),from,end)),
          reason_summary:quoted!==null ? 'Week-end mark from the closing option quote' : 'Week-end mark estimated with Black–Scholes at the real close'};
      });
      if(!changed) continue;
      const {rows:_,total_contracts:__,...head}=s;
      const result=settled(first ? {...head,market_context_json:weekPulse(bars,week)} : head,scored,'live_tracked',now);
      if(result.summary_stats_json!.trackedCount) done.push(...await saveSettled([result],false,file));
    }
  }
  return done.map(({week_start,strategy,total_contracts,summary_stats_json})=>({week_start,strategy,total_contracts,...summary_stats_json}));
}

export const DECEMBER = ['2026-11-30','2026-12-07','2026-12-14'];
export type Earnings = Map<string,{date:string; time:string}[]>;
const strikeStep=(ticker:string,price:number)=>price<25 ? .5 : funds.has(ticker) || price<200 ? 1 : price<500 ? 2.5 : 5;
/** An earnings release between Monday's open and Friday's close moves the stock while the contract is open. */
const earningsInside=(events:Earnings, ticker:string, week:string, end:string)=>(events.get(ticker)??[]).find(e=>e.date>=week && e.date<=end
  && !(e.date===week && e.time==='time-pre-market') && !(e.date===end && e.time==='time-after-hours'))?.date ?? null;
/** One finished week from real daily bars. Entry premiums are Black–Scholes at Monday's open with 20-day realized volatility,
 * raised for an earnings release inside the week; every contract is then settled on the real close of the last session. */
export function backfillWeek(week:string, bars:Map<string,Bar[]>, now=Date.now(), earnings:Earnings=new Map()):Snapshot[] {
  const end=weekEnd(week), opening:Row[]=[];
  for(const ticker of Object.keys(universe)){
    const list=bars.get(ticker)??[], past=list.filter(b=>b.date<week).slice(-21), monday=list.find(b=>b.date===week), last=list.find(b=>b.date===end);
    if(past.length<21 || !monday || !last) continue;
    const moves=past.slice(1).map((b,i)=>Math.log(b.close/past[i].close)), mean=average(moves)!;
    const hv=Math.sqrt(moves.reduce((sum,x)=>sum+(x-mean)**2,0)/19*252);
    const price=monday.open, step=strikeStep(ticker,price), entry_at=closeTime(week)-6.5*3600000, dte=daysUntil(end,entry_at);
    const er=funds.has(ticker) ? null : earningsInside(earnings,ticker,week,end);
    // shortcut: an earnings day is taken as a 3-standard-deviation daily move added to the week's variance. A rule of thumb,
    // not fitted to past releases; replace it with each ticker's own past earnings moves if they are ever stored.
    const event=er ? 3*hv/Math.sqrt(252) : 0, volatility=Math.sqrt(hv**2+event**2/(dte/365));
    for(const kind of ['PUT','CALL'] as const){
      const ladder=Array.from({length:Math.floor(price*.5/step)},(_,i)=>(Math.round(price/step)+(kind==='PUT'?-1:1)*(i+1))*step)
        .filter(strike=>strike>0 && (kind==='PUT' ? strike<price : strike>price))
        .map(strike=>({strike,...blackScholes(kind,{spot:price,strike,years:dte/365,volatility,riskFreeRate})}))
        .filter(x=>Math.abs(x.delta)>=.1 && Math.abs(x.delta)<=.35);
      // One listed strike near each standard delta, so a fine strike grid does not give one ticker more weight.
      const strikes=new Set(ladder.length ? [.1,.15,.2,.25,.3,.35].map(d=>ladder.reduce((a,b)=>Math.abs(Math.abs(b.delta)-d)<Math.abs(Math.abs(a.delta)-d)?b:a)) : []);
      for(const {strike,price:premium} of strikes){
        const mark=cents(premium);
        if(mark<.05) continue;
        const r=evaluateContract(ticker,{price,previousClose:past[20].close},{symbol:ticker,kind,strike,bid:mark,ask:mark,expiration:end,multiplier:100,
          iv:volatility,delta:null,gamma:null,theta:null,vega:null,rho:null,last:null,volume:null,openInterest:null},er,entry_at,'Yahoo Delayed');
        // Under 0.1% on collateral for the week is not a trade worth listing, win or lose.
        if(!r || r.roc_pct<.1) continue;
        // No quote existed: drop the nine score points a zero spread would earn.
        opening.push({...r,bid:null,ask:null,spread_pct:null,wheel_score:r.wheel_score-9,entry_mark:mark,entry_stock_price:price,
          entry_at:new Date(entry_at).toISOString(),reason_summary:'Entry estimated with Black–Scholes at the Monday open · real closing price'+
            (er ? ' · earnings '+er+': volatility raised for the release' : '')});
      }
    }
  }
  const rows=opening.map(r=>settleRow(r,end,bars.get(r.ticker)?.find(b=>b.date===end)?.close ?? null,null,range(bars.get(r.ticker),week,end)));
  return strategies.flatMap(strategy=>{
    const mine=rows.filter(r=>r.strategy===strategy);
    return mine.length ? [settled({week_start:week,week_label:weekLabel(week),strategy,refreshed_at:new Date(closeTime(end)).toISOString(),
      market_context_json:weekPulse(bars,week),universe_count:new Set(mine.map(r=>r.ticker)).size,data_source:'Yahoo Delayed' as Entry['source'],
      status:'ready'},mine,'december_ohlc_backfill',now)] : [];
  });
}

/** Nasdaq's earnings calendar for each weekday from `from` to `to`. Throws if any day cannot be read, so a backfill never
 * silently skips the earnings adjustment. */
export async function earningsCalendar(from:string, to:string, fetcher:typeof fetch=fetch):Promise<Earnings> {
  const events:Earnings=new Map();
  for(let day=Date.parse(from);day<=Date.parse(to);day+=DAY_MS){
    if(new Date(day).getUTCDay()%6===0) continue;
    const date=new Date(day).toISOString().slice(0,10);
    let rows:{symbol?:string; time?:string}[]|null=null;
    for(let i=0;i<3 && !rows;i++){
      rows=await fetcher('https://api.nasdaq.com/api/calendar/earnings?date='+date,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(15000)})
        .then(r=>r.ok ? r.json() : null).then(j=>j?.data ? j.data.rows ?? [] : null).catch(()=>null);
      if(!rows) await delay(2000);
    }
    if(!rows) throw Error('Earnings calendar unavailable for '+date+'. Nothing was written.');
    for(const {symbol,time} of rows) if(symbol && universe[symbol]) events.set(symbol,[...events.get(symbol)??[],{date,time:time??''}]);
  }
  return events;
}
