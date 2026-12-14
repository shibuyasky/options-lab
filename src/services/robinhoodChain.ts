import {DAY_MS,marketDate} from '../market-date.ts';
import {ValidationError} from '../security.ts';
import {contractDetails} from './marketDataEngine.ts';
import {chainDte,expirationKind,lastRegularClose,marketState} from './marketCalendar.ts';
import {QuoteConnectionError} from './robinhoodSession.ts';
import type {QuoteTool} from './robinhoodTools.ts';

function numeric(value:unknown) {
  if(typeof value!=='number' && !(typeof value==='string'&&value.trim())) return null;
  return Number.isFinite(Number(value))?Number(value):null;
}
function rows(value:unknown):Record<string,any>[] {
  if(!Array.isArray(value)) throw new QuoteConnectionError('Robinhood returned incomplete quote data.');
  return value.filter(row=>row&&typeof row==='object');
}
export async function robinhoodChain(call:QuoteTool,raw:string|null,requested:string|null,at?:number) {
  const symbol=raw?.trim().toUpperCase()??'';
  if(!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)||(requested&&!/^\d{4}-\d{2}-\d{2}$/.test(requested))) throw new ValidationError('Invalid chain selection.');
  const [stock,listing]=await Promise.all([call('get_equity_quotes',{symbols:[symbol]}),call('get_option_chains',{underlying_symbol:symbol})]);
  const q=rows(stock.results).find(row=>row.quote?.symbol===symbol)?.quote;
  if(!q?.has_traded||q.state!=='active') throw new QuoteConnectionError('No active underlying quote for '+symbol+'.');
  // An extended-hours stock trade must never be paired with regular-session options.
  const now=at??Date.now(),state=marketState(now), review=state!=='open';
  const clock=review?lastRegularClose(now):now;
  const asOf=q.venue_last_trade_time,spot=numeric(q.last_trade_price);
  // Up to 5 s of forward clock skew between Robinhood and this host is tolerated. After the close, the closing cross
  // can stamp a few seconds past 4:00 PM ET, and options trade until 4:15 PM ET (SPY/QQQ/IWM and Cboe late sessions).
  const SKEW=5_000,LATE_OPTIONS=15*60_000;
  const fresh=(time:string,option=false)=>{
    const age=clock-Date.parse(time);
    return age>=-(SKEW+(review&&option?LATE_OPTIONS:0)) && age<=120_000;
  };
  if(!spot || spot<=0 || !Number.isFinite(Date.parse(asOf))) throw new QuoteConnectionError('Missing timestamped underlying price.');
  if(!fresh(asOf)) throw new QuoteConnectionError(review
    ? 'Market closed. No Robinhood stock trade within two minutes of the last close.'
    : 'Robinhood’s last trade is older than two minutes. Retry during market hours.');
  // Robinhood can leave the nested ticker empty. Require the exact parent ticker,
  // one equity deliverable and the matching chain ID and ticker on every instrument.
  const chains=rows(listing.chains).filter(c=>c.symbol===symbol&&c.can_open_position===true&&Number(c.trade_value_multiplier)===100&&
    (!c.cash_component||Number(c.cash_component)===0)&&Array.isArray(c.underlying_instruments)&&c.underlying_instruments.length===1&&
    [symbol,''].includes(c.underlying_instruments[0]?.symbol)&&typeof c.id==='string'&&c.id&&Array.isArray(c.expiration_dates));
  const today=Date.parse(marketDate(now));
  const dates=[...new Set<string>(chains.flatMap(c=>c.expiration_dates))].filter(date=>chainDte(date,now)>0&&(Date.parse(date)-today)/DAY_MS<=365).sort();
  const expiration=requested??dates[0];
  if(!dates.includes(expiration)) throw new QuoteConnectionError('No standard equity expiration in the requested 0–365 day window.');
  const calls:ReturnType<typeof contractDetails>[]=[],puts:typeof calls=[];
  for(const chain of chains.filter(c=>c.expiration_dates.includes(expiration))) {
    let cursor:string|undefined;
    const seen=new Set<string>();
    do {
      // A server-side tradability filter can hide the nearest listed expiry.
      // Validate the returned status on every row before requesting quotes.
      const page=await call('get_option_instruments',{chain_id:chain.id,expiration_dates:expiration,state:'active',...(cursor?{cursor}:{})});
      const instruments=rows(page.instruments??[]).filter(i=>i.chain_id===chain.id&&i.chain_symbol===symbol&&i.expiration_date===expiration&&
        i.state==='active'&&i.tradability==='tradable'&&i.underlying_type==='equity'&&Number(i.trade_value_multiplier)===100&&
        (i.type==='put'||i.type==='call')&&(numeric(i.strike_price)??0)>0&&typeof i.id==='string');
      for(let start=0;start<instruments.length;start+=50) {
        const batch=instruments.slice(start,start+50);
        const data=await call('get_option_quotes',{instrument_ids:batch.map(i=>i.id)});
        const quotes=new Map(rows(data.results??[]).map(r=>[r.quote?.instrument_id,r.quote]));
        for(const i of batch) {
          const quote=quotes.get(i.id);
          if (!quote || !fresh(quote.updated_at,true)) continue;
          const kind=i.type==='put'?'PUT':'CALL',strike=Number(i.strike_price);
          const occ=symbol+expiration.slice(2).replaceAll('-','')+kind[0]+String(Math.round(strike*1000)).padStart(8,'0');
          const row=contractDetails({symbol:occ,expiration,kind,strike,multiplier:100,quoteAt:quote.updated_at,bid:numeric(quote.bid_price),
            ask:numeric(quote.ask_price),last:null,volume:numeric(quote.volume),openInterest:numeric(quote.open_interest),
            iv:numeric(quote.implied_volatility),delta:numeric(quote.delta),gamma:numeric(quote.gamma),theta:numeric(quote.theta),
            vega:numeric(quote.vega),rho:numeric(quote.rho)},spot,chainDte(expiration,now)/365);
          (kind==='PUT'?puts:calls).push(row);
        }
      }
      cursor=page.next;
      if(cursor&&(seen.has(cursor)||seen.size>=24)) throw new QuoteConnectionError('Robinhood instrument pagination is incomplete.');
      if(cursor) seen.add(cursor);
    } while(cursor);
  }
  // Keep the calendar even if the nearest expiration is empty. Later dates may have bids.
  const sorted=(list:typeof calls)=>list.sort((a,b)=>a.strike-b.strike);
  return {symbol,spot,asOf,expiration,provider:'Robinhood',dataSource:review?'close':'live',marketState:state,
    ...(review?{reviewAt:new Date(clock).toISOString()}:{}),
    retrievedAt:new Date(now).toISOString(),expirations:dates.map(date=>({date,type:expirationKind(date,now),dte:(Date.parse(date)-today)/DAY_MS})),
    calls:sorted(calls),puts:sorted(puts)};
}
