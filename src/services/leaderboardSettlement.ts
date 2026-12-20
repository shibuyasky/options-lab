import {setTimeout as delay} from 'node:timers/promises';
import {DAY_MS,marketDate} from '../market-date.ts';
import {funds,universe} from '../config/leaderboardUniverse.ts';
import {blackScholes} from './blackScholes.ts';
import {lastRegularClose,marketState} from './marketCalendar.ts';
import {riskFreeRate} from './marketDataEngine.ts';
import {createMarketFeeds,marketDataFeeds,positive} from './marketDataFeeds.ts';
import type {FeedContract} from './marketDataFeeds.ts';
import {closeTime,daysUntil,evaluateContract,strategies,weekEnd} from './leaderboardEngine.ts';
import type {Entry,Pulse,Row} from './leaderboardEngine.ts';
import {saveSettled,unsettledWeeks,weekLabel} from './leaderboardStore.ts';
import type {Snapshot,Summary} from './leaderboardStore.ts';

export const KEPT = 50;
const cents = (x:number) => Math.round(x*100)/100;
const average = (xs:number[]) => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null;

/** Scores one opening row. `exitMark` is only read for contracts that outlive the week; null leaves the row pending. */
export function settleRow(r:Row, week_end:string, exit_stock_price:number|null, exitMark:number|null=null):Row {
  const entry=r.entry_mark ?? r.mark_price, stock=r.entry_stock_price ?? r.stock_price, put=r.strategy==='csp';
  const expired=r.expiration_date<=week_end, end=expired ? r.expiration_date : week_end;
  const intrinsic=exit_stock_price===null ? null : Math.max(0,put ? r.strike-exit_stock_price : exit_stock_price-r.strike);
  const exit=expired ? intrinsic : exitMark;
  if(intrinsic===null || exit===null) return {...r,outcome_status:'pending',is_winner:false};
  const decay=Math.max(-100,Math.min(100,(entry-exit)/entry*100));
  const otm=intrinsic===0;
  const outcome_status=expired ? otm ? 'won_expired_otm' : put ? 'assigned_or_loss' : 'won_called_away'
    : otm && decay>=25 ? 'won_theta_decay' : otm && decay>0 ? 'pending' : 'assigned_or_loss';
  const roc=(entry-exit)/(put ? r.strike : stock)*100;
  return {...r,exit_stock_price,exit_mark:exit,decay_pct:decay,realized_profit_per_contract:(entry-exit)*100,realized_roc_pct:roc,
    realized_annualized_yield_pct:roc*365/Math.max(1,r.entry_at ? daysUntil(end,Date.parse(r.entry_at)) : r.dte),
    outcome_status,is_winner:outcome_status==='won_expired_otm' || outcome_status==='won_theta_decay'};
}

/** Totals for every contract with a known exit, winners and losers, before any row is pruned. */
export function summarize(rows:Row[]):Summary {
  const tracked=rows.filter(r=>r.exit_mark!=null), winners=tracked.filter(r=>r.is_winner);
  return {trackedCount:tracked.length,winnersCount:winners.length,
    winRatePct:tracked.length ? winners.length/tracked.length*100 : null,
    pureThetaWins:winners.filter(r=>r.outcome_status==='won_expired_otm').length,
    avgDecayPct:average(winners.map(r=>r.decay_pct!)),
    avgRealizedRocPct:average(tracked.map(r=>r.realized_roc_pct!)),
    topRealizedYieldPct:winners.length ? Math.max(...winners.map(r=>r.realized_roc_pct!)) : null};
}

export function settled(s:Omit<Snapshot,'rows'|'total_contracts'>, rows:Row[], settlement_source:NonNullable<Snapshot['settlement_source']>, now:number):Snapshot {
  const kept=rows.filter(r=>r.is_winner).sort((a,b)=>b.realized_roc_pct!-a.realized_roc_pct! || b.wheel_score-a.wheel_score
    || a.ticker.localeCompare(b.ticker) || a.strike-b.strike).slice(0,KEPT).map((r,i)=>({...r,rank_index:i+1}));
  return {...s,week_end:weekEnd(s.week_start),snapshot_mode:'settled',settlement_source,settled_at:new Date(now).toISOString(),
    summary_stats_json:summarize(rows),total_contracts:kept.length,rows:kept};
}

export type Bar={date:string; open:number; close:number};
type Chart={chart?:{result?:{timestamp?:number[]; indicators?:{quote?:{open?:(number|null)[]; close?:(number|null)[]}[]};
  events?:{splits?:Record<string,{date:number}>}}[]}};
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
      const quote=result.indicators?.quote?.[0];
      return (result.timestamp??[]).flatMap((t,j)=>{
        const open=positive(quote?.open?.[j]), close=positive(quote?.close?.[j]), date=marketDate(t*1000);
        return open && close && date<=to ? [{date,open,close}] : [];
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
/** Index levels at the week's last close, with the change since the previous week's last close. */
function weekPulse(bars:Map<string,Bar[]>, week:string):Pulse {
  const [sp,nd,vx]=indices.map(symbol=>{
    const list=bars.get(symbol)??[], last=list.find(b=>b.date===weekEnd(week))?.close ?? null, before=list.filter(b=>b.date<week).at(-1)?.close;
    return {last,pct:last!==null && before ? (last/before-1)*100 : null};
  });
  return {sp500:sp.last,sp500Pct:sp.pct,nasdaq:nd.last,nasdaqPct:nd.pct,vix:vx.last,vixPct:vx.pct};
}

const closingMark=(r:Row, spot:number, week_end:string)=>r.iv_pct ? cents(blackScholes(r.strategy==='csp'?'PUT':'CALL',
  {spot,strike:r.strike,years:(Date.parse(r.expiration_date)-Date.parse(week_end))/DAY_MS/365,volatility:r.iv_pct/100,riskFreeRate}).price) : null;

/** Closes every finished week that has tracked entries. Option quotes are read only between that week's last close and the
 * next open (`quotes`); otherwise multi-week contracts are marked with Black–Scholes at the real close and labelled so. */
export async function settleFinishedWeeks({now=Date.now(),quotes=true,fetcher=fetch,env=process.env,file}:
    {now?:number; quotes?:boolean; fetcher?:typeof fetch; env?:NodeJS.ProcessEnv; file?:string}={}) {
  const weeks=await unsettledWeeks(now,file), done:Snapshot[]=[];
  for(const week of new Set(weeks.map(s=>s.week_start))){
    const batch=weeks.filter(s=>s.week_start===week), end=weekEnd(week);
    const rows=batch.flatMap(s=>s.rows), tickers=[...new Set(rows.map(r=>r.ticker))];
    const bars=await weekBars(tickers,new Date(Date.parse(week)-7*DAY_MS).toISOString().slice(0,10),end,{fetcher,splitFrom:week});
    const close=(ticker:string,date:string)=>bars.get(ticker)?.find(b=>b.date===date)?.close ?? null;
    const missing=tickers.filter(t=>close(t,end)===null);
    if(missing.length>tickers.length*.1) throw Error('Official closes are missing for '+missing.length+' of '+tickers.length+' tickers');

    const chains=new Map<string,FeedContract[]>();
    if(quotes && marketState(now)!=='open' && lastRegularClose(now)===closeTime(end)){
      const feeds=createMarketFeeds({...env,OPTION_CHAIN_PROVIDER:'tradier'},marketDataFeeds(fetcher,Date.now,5000),fetcher);
      const wanted=[...new Set(rows.filter(r=>r.expiration_date>end).map(r=>r.ticker+' '+r.expiration_date))];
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
    const pulse=weekPulse(bars,week);
    for(const s of batch){
      const scored=s.rows.map(r=>{
        const expired=r.expiration_date<=end, spot=close(r.ticker,expired ? r.expiration_date : end);
        if(expired || spot===null) return settleRow(r,end,spot);
        const c=chains.get(r.ticker+' '+r.expiration_date)?.find(c=>c.kind===(r.strategy==='csp'?'PUT':'CALL') && c.strike===r.strike && c.expiration===r.expiration_date);
        const quoted=c?.bid && c.ask && c.ask>=c.bid ? (c.bid+c.ask)/2 : null;
        return {...settleRow(r,end,spot,quoted ?? closingMark(r,spot,end)),
          reason_summary:quoted!==null ? 'Exit mark from the closing option quote' : 'Exit mark estimated with Black–Scholes at the real close'};
      });
      const {rows:_,total_contracts:__,...head}=s;
      const result=settled({...head,market_context_json:pulse},scored,'live_tracked',now);
      if(result.summary_stats_json!.trackedCount) done.push(...await saveSettled([result],false,file));
    }
  }
  return done.map(({week_start,strategy,total_contracts,summary_stats_json})=>({week_start,strategy,total_contracts,...summary_stats_json}));
}

export const DECEMBER = ['2026-11-30','2026-12-07','2026-12-14'];
const strikeStep=(ticker:string,price:number)=>price<25 ? .5 : funds.has(ticker) || price<200 ? 1 : price<500 ? 2.5 : 5;
/** One finished week from real daily bars. Entry premiums are Black–Scholes at Monday's open with 20-day realized volatility;
 * every contract is then settled on the real close of the last session. */
export function backfillWeek(week:string, bars:Map<string,Bar[]>, now=Date.now()):Snapshot[] {
  const end=weekEnd(week), opening:Row[]=[];
  for(const ticker of Object.keys(universe)){
    const list=bars.get(ticker)??[], past=list.filter(b=>b.date<week).slice(-21), monday=list.find(b=>b.date===week), last=list.find(b=>b.date===end);
    if(past.length<21 || !monday || !last) continue;
    const moves=past.slice(1).map((b,i)=>Math.log(b.close/past[i].close)), mean=average(moves)!;
    const volatility=Math.sqrt(moves.reduce((sum,x)=>sum+(x-mean)**2,0)/19*252);
    const price=monday.open, step=strikeStep(ticker,price), entry_at=closeTime(week)-6.5*3600000, dte=daysUntil(end,entry_at);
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
          iv:volatility,delta:null,gamma:null,theta:null,vega:null,rho:null,last:null,volume:null,openInterest:null},null,entry_at,'Yahoo Delayed');
        // Under 0.1% on collateral for the week is not a trade worth listing, win or lose.
        if(!r || r.roc_pct<.1) continue;
        // No quote existed: drop the eight liquidity points a zero spread would earn.
        opening.push({...r,bid:null,ask:null,spread_pct:null,wheel_score:r.wheel_score-8,entry_mark:mark,entry_stock_price:price,
          entry_at:new Date(entry_at).toISOString(),reason_summary:'Entry estimated with Black–Scholes at the Monday open · real closing price'});
      }
    }
  }
  const close=new Map([...bars].map(([ticker,list])=>[ticker,list.find(b=>b.date===end)?.close ?? null]));
  const rows=opening.map(r=>settleRow(r,end,close.get(r.ticker)??null));
  return strategies.flatMap(strategy=>{
    const mine=rows.filter(r=>r.strategy===strategy);
    return mine.length ? [settled({week_start:week,week_label:weekLabel(week),strategy,refreshed_at:new Date(closeTime(end)).toISOString(),
      market_context_json:weekPulse(bars,week),universe_count:new Set(mine.map(r=>r.ticker)).size,data_source:'Yahoo Delayed' as Entry['source'],
      status:'ready'},mine,'december_ohlc_backfill',now)] : [];
  });
}
