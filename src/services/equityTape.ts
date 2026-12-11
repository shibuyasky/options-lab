import {MarketCache, withinDeadline} from './marketDataFeeds.ts';
import {alpacaMarketData, usesAlpaca} from './alpacaMarketData.ts';

type Chart={chart:{result?:{meta:{regularMarketPrice:number;regularMarketTime:number;chartPreviousClose:number;regularMarketDayHigh:number;regularMarketDayLow:number;symbol:string},timestamp?:number[],indicators:{quote:{close:(number|null)[]}[]}}[]}};
async function load(symbol:string){
  const response=await withinDeadline(5000,async signal=>{
    const r=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol)+'?interval=1m&range=1d&includePrePost=true',{signal,redirect:'error'});
    return r.ok?await r.json() as Chart:null;
  });
  const value=response?.chart.result?.[0];
  if(!value||value.meta.symbol!==symbol)return null;
  const {meta}=value;
  const bars=(value.timestamp??[]).flatMap((t,i)=>{
    const price=value.indicators.quote[0]?.close[i];
    return typeof price==='number'&&price>0?[{t,price}]:[];
  });
  const last=bars.at(-1);
  const extended=last&&last.t>meta.regularMarketTime;
  const price=extended?last.price:meta.regularMarketPrice, time=extended?last.t:meta.regularMarketTime;
  if(!(price>0&&time>0))return null;
  const previousClose=extended?meta.regularMarketPrice:meta.chartPreviousClose;
  return {symbol,price,previousClose,pctChange:previousClose>0?(price/previousClose-1)*100:null,dayHigh:meta.regularMarketDayHigh,dayLow:meta.regularMarketDayLow,sparkline:bars.map(b=>b.price),dataSource:'delayed',asOf:new Date(time*1000).toISOString(),provider:'Yahoo Finance'};
}
const cache=new MarketCache<NonNullable<Awaited<ReturnType<typeof load>>>>(200,Date.now);
export async function equityTape(symbols:string[]){
  if(usesAlpaca())return {dataSource:'live',quotes:await alpacaMarketData.stocks(symbols)};
  const rows=await Promise.all(symbols.map(s=>cache.get(s,15000,()=>load(s))));
  return {dataSource:'delayed',quotes:rows.filter(r=>r!==null)};
}
