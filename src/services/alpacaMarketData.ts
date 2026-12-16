import {DAY_MS, marketDate} from '../market-date.ts';
import {withinDeadline, finite, positive, nonnegative, sameRoot} from './marketDataFeeds.ts';
import type {FeedQuote, FeedContract} from './marketDataFeeds.ts';

export const usesAlpaca = (env = process.env) => env.OPTION_CHAIN_PROVIDER?.trim().toLowerCase() === 'alpaca';
export class AlpacaDataError extends Error {
  readonly code:string;
  constructor(message:string, code='market_feed_unavailable') { super(message);this.code=code; }
}
const timestamp=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?value:null;
type Snapshot={latestTrade?:{p?:number;t?:string};latestQuote?:{bp?:number;ap?:number;t?:string};
  dailyBar?:{h?:number;l?:number;v?:number};prevDailyBar?:{c?:number};
  greeks?:{delta?:number;gamma?:number;theta?:number;vega?:number;rho?:number};impliedVolatility?:number};
type Contract={symbol:string;size?:string;root_symbol?:string;underlying_symbol?:string;
  expiration_date:string;type:string;strike_price:string;open_interest?:string};

export function createAlpacaMarketData(env=process.env, fetcher:typeof fetch=fetch, now=Date.now) {
  const cache=new Map<string,{until:number;data:unknown}>();
  const pending=new Map<string,Promise<unknown>>();
  let blockedUntil=0;
  async function get<T>(path:string, params:Record<string,string>, metadata=false, ttl=2000):Promise<T> {
    const key=env.ALPACA_MARKET_DATA_KEY?.trim(), secret=env.ALPACA_MARKET_DATA_SECRET?.trim();
    if(!key||!secret)throw new AlpacaDataError('Configure ALPACA_MARKET_DATA_KEY and ALPACA_MARKET_DATA_SECRET with SIP and OPRA access.','market_feed_unconfigured');
    const url=new URL(path,metadata?'https://paper-api.alpaca.markets':'https://data.alpaca.markets');
    url.search=new URLSearchParams(params).toString();
    const cached=cache.get(url.href);
    if(cached&&cached.until>now())return cached.data as T;
    if(blockedUntil>now())throw new AlpacaDataError('Alpaca rate limit reached. Quotes will retry shortly.','market_feed_rate_limited');
    const existing=pending.get(url.href);if(existing)return existing as Promise<T>;
    const task=withinDeadline(8000,async signal=>{
      const response=await fetcher(url,{method:'GET',redirect:'error',signal,
        headers:{'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':secret,Accept:'application/json'}});
      if(!response.ok){
        if(response.status===429){
          const retry=response.headers.get('Retry-After');
          const seconds=retry&&/^\d+$/.test(retry)?Number(retry):30;
          blockedUntil=now()+Math.max(1000,Math.min(seconds*1000,300000));
        }
        void response.body?.cancel().catch(()=>{});
        console.error('alpaca_market_data_error',{status:response.status,path:url.pathname});
        throw new AlpacaDataError(response.status===403?'Alpaca denied access. Activate Algo Trader Plus and sign the SIP/OPRA market data agreements.':
          response.status===401?'Alpaca rejected the market data credentials.':response.status===429?'Alpaca rate limit reached. Quotes will retry shortly.':
          'Alpaca market data request failed (HTTP '+response.status+').');
      }
      const data=await response.json();
      if(cache.size>=128)cache.delete(cache.keys().next().value!);
      cache.set(url.href,{until:now()+ttl,data});return data;
    }).catch(error=>{if(error instanceof AlpacaDataError)throw error;throw new AlpacaDataError('Alpaca market data is temporarily unavailable.');})
      .finally(()=>pending.delete(url.href));
    pending.set(url.href,task);return task as Promise<T>;
  }
  async function stocks(symbols:string[]) {
    const data=await get<Record<string,Snapshot>>('/v2/stocks/snapshots',{symbols:symbols.join(','),feed:'sip'});
    return symbols.flatMap(symbol=>{
      const s=data?.[symbol], price=positive(s?.latestTrade?.p), asOf=timestamp(s?.latestTrade?.t);
      if(price===null||!asOf)return [];
      const previousClose=positive(s.prevDailyBar?.c);
      return [{symbol,price,asOf,bid:nonnegative(s.latestQuote?.bp),ask:nonnegative(s.latestQuote?.ap),
        quoteAt:timestamp(s.latestQuote?.t),previousClose,
        pctChange:previousClose===null?null:(price/previousClose-1)*100,
        dayHigh:positive(s.dailyBar?.h),dayLow:positive(s.dailyBar?.l),volume:nonnegative(s.dailyBar?.v),
        provider:'Alpaca SIP',dataSource:'live' as const,sparkline:[] as number[]}];
    });
  }
  async function chain(symbol:string, time=now(), expiration?:string, finderCalendar=false) {
    const params:Record<string,string>=expiration ? {expiration_date:expiration} :
      {expiration_date_gte:marketDate(time),expiration_date_lte:marketDate(time+60*DAY_MS)};
    // List a year of dates without downloading a year of OPRA snapshots and volume bars.
    const listing = finderCalendar && !expiration ? {...params,expiration_date_lte:marketDate(time+365*DAY_MS)} : params;
    const stocksPromise=stocks([symbol]);
    const metadataPromise=(async()=>{
      const records:Contract[]=[];let token='';const seen=new Set<string>();
      do{
        const page=await get<{option_contracts:Contract[];next_page_token?:string|null}>('/v2/options/contracts',
          {...listing,underlying_symbols:symbol,limit:'10000',...(token?{page_token:token}:{})},true,60000);
        if(!Array.isArray(page?.option_contracts))throw new AlpacaDataError('Alpaca contract metadata is incomplete.');
        records.push(...page.option_contracts);token=page.next_page_token??'';
        if(token&&(seen.has(token)||seen.size>=10))throw new AlpacaDataError('Alpaca contract pagination is incomplete.');
        seen.add(token);
      }while(token);
      return new Map(records.map(c=>[c.symbol,c]));
    })();
    const snapshotsPromise=(async()=>{
      const snapshots:Record<string,Snapshot>={};let token='';const seen=new Set<string>();
      do{
        const page=await get<{snapshots:Record<string,Snapshot>;next_page_token?:string|null}>(
          '/v1beta1/options/snapshots/'+encodeURIComponent(symbol),{...params,feed:'opra',limit:'1000',...(token?{page_token:token}:{})});
        if(!page?.snapshots||typeof page.snapshots!=='object'||Array.isArray(page.snapshots))throw new AlpacaDataError('Alpaca option snapshots are incomplete.');
        Object.assign(snapshots,page.snapshots);token=page.next_page_token??'';
        if(token&&(seen.has(token)||seen.size>=20))throw new AlpacaDataError('Alpaca option pagination is incomplete.');
        seen.add(token);
      }while(token);
      return snapshots;
    })();
    const [quotes,metadata,snapshots]=await Promise.all([stocksPromise,metadataPromise,snapshotsPromise]);
    if(!quotes[0])throw new AlpacaDataError('Alpaca did not return an underlying trade price.');
    const volumes=new Map<string,number>();
    const symbols=Object.keys(snapshots);
    // Today's aggregate volume supplies the scanner liquidity filter; absence remains unknown.
    const batches=Array.from({length:Math.ceil(symbols.length/100)},(_,i)=>symbols.slice(i*100,(i+1)*100));
    for(let start=0;start<batches.length;start+=4)await Promise.all(batches.slice(start,start+4).map(async batch=>{
      let token='';const seen=new Set<string>();
      do{
        const page=await get<{bars:Record<string,{t:string;v:number}[]>;next_page_token?:string|null}>(
          '/v1beta1/options/bars',{symbols:batch.join(','),timeframe:'1Day',start:marketDate(time),end:new Date(time).toISOString(),limit:'10000',...(token?{page_token:token}:{})},false,15000);
        if(!page?.bars||typeof page.bars!=='object')throw new AlpacaDataError('Alpaca option volume is unavailable.');
        for(const [occ,bars] of Object.entries(page.bars)){
          const bar=Array.isArray(bars)?bars.find(b=>timestamp(b.t)&&marketDate(Date.parse(b.t))===marketDate(time)):null;
          if(bar&&nonnegative(bar.v)!==null)volumes.set(occ,bar.v);
        }
        token=page.next_page_token??'';
        if(token&&(seen.has(token)||seen.size>=10))throw new AlpacaDataError('Alpaca volume pagination is incomplete.');
        seen.add(token);
      }while(token);
    }));
    const contracts:FeedContract[]=Object.entries(snapshots).flatMap(([occ,s])=>{
      const c=metadata.get(occ), q=s?.latestQuote;
      if(!c||c.underlying_symbol!==symbol||!['call','put'].includes(c.type)||!/^\d{4}-\d{2}-\d{2}$/.test(c.expiration_date))return [];
      const strike=Number(c.strike_price);if(!(strike>0&&Number.isFinite(strike)))return [];
      return [{symbol:occ,kind:c.type==='put'?'PUT':'CALL',strike,expiration:c.expiration_date,
        multiplier:sameRoot(c.root_symbol,symbol)&&c.size==='100'?100:null,
        quoteAt:timestamp(q?.t),bid:nonnegative(q?.bp),ask:nonnegative(q?.ap),last:positive(s.latestTrade?.p),
        volume:volumes.get(occ)??null,openInterest:c.open_interest!=null&&/^\d+$/.test(c.open_interest)?Number(c.open_interest):null,
        iv:positive(s.impliedVolatility),delta:finite(s.greeks?.delta),gamma:finite(s.greeks?.gamma),
        theta:finite(s.greeks?.theta),vega:finite(s.greeks?.vega),rho:finite(s.greeks?.rho)}];
    });
    const calendar = [...metadata.values()].filter(c => sameRoot(c.underlying_symbol,symbol) && sameRoot(c.root_symbol,symbol) &&
      c.size==='100' && /^\d{4}-\d{2}-\d{2}$/.test(c.expiration_date)).map(c => c.expiration_date);
    return {quote:quotes[0] as FeedQuote,contracts,calendar};
  }
  async function optionQuotes(symbols:string[]) {
    const data=await get<{quotes:Record<string,{bp?:number;ap?:number;t?:string}>}>(
      '/v1beta1/options/quotes/latest',{symbols:symbols.join(','),feed:'opra'});
    return symbols.flatMap(symbol=>{
      const q=data?.quotes?.[symbol], bid=nonnegative(q?.bp),ask=positive(q?.ap),asOf=timestamp(q?.t);
      return bid===null||ask===null||bid>ask||!asOf?[]:[{symbol,bid,ask,asOf,dataSource:'live' as const,provider:'Alpaca OPRA'}];
    });
  }
  /** Raw SIP stock bars (one page, up to 10,000) for the price chart. */
  async function stockBars(symbol:string, timeframe:string, start:string) {
    const data=await get<{bars?:Record<string,{t:string;o:number;h:number;l:number;c:number;v:number}[]>}>(
      '/v2/stocks/bars',{symbols:symbol,timeframe,start,limit:'10000',feed:'sip',adjustment:'raw',sort:'asc'},false,15000);
    const rows=data?.bars?.[symbol];
    return Array.isArray(rows)?rows:[];
  }
  return {stocks,chain,optionQuotes,stockBars};
}
export const alpacaMarketData=createAlpacaMarketData();
