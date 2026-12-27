import {DAY_MS, marketDate} from '../market-date.ts';
import {funds, universe} from '../config/leaderboardUniverse.ts';
import {contractDetails} from './marketDataEngine.ts';
import type {FeedContract, FeedQuote} from './marketDataFeeds.ts';

export type Strategy = 'csp'|'cc';
export type Source = 'Tradier'|'Alpaca'|'Yahoo Delayed'|'Sample Snapshot';
export type Pulse = Record<'sp500'|'sp500Pct'|'nasdaq'|'nasdaqPct'|'vix'|'vixPct', number|null>;
export const strategies: Strategy[] = ['csp','cc'];
export function weekStart(time = Date.now()) {
  const date = new Date(marketDate(time));
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay()+6)%7);
  return date.toISOString().slice(0,10);
}
export const daysUntil = (date:string, now:number) => (Date.parse(date)-Date.parse(marketDate(now)))/DAY_MS;
const fraction = (x:number) => Math.max(0, Math.min(1,x));

// Snapshot research uses the midpoint. Strict Wheel picks and execution still use the quoted bid.
export function evaluateContract(ticker:string, quote:Pick<FeedQuote,'price'|'previousClose'|'pctChange'>,
    c:FeedContract, er:string|null, now:number, source:Source) {
  const {strike,bid,ask,expiration,kind} = c;
  const spot = quote.price, dte = daysUntil(expiration,now);
  if (bid == null || ask == null || ![bid,ask,spot,strike,dte].every(Number.isFinite) ||
      bid <= 0 || ask < bid || spot <= 0 || strike <= 0 || dte < 1 || c.multiplier !== 100) return null;
  const put = kind === 'PUT', strategy:Strategy = put ? 'csp' : 'cc';
  const otm = (put ? spot-strike : strike-spot)/spot*100;
  if (otm < 0) return null;
  const {delta,deltaSource} = contractDetails({...c,iv:c.iv && c.iv>0 && Number.isFinite(c.iv) ? c.iv : null},spot,dte/365);
  if (delta == null || !Number.isFinite(delta) || Math.abs(delta)>1 || (put ? delta>0 : delta<0)) return null;
  const mark = (bid+ask)/2, spread = (ask-bid)/mark*100;
  const roc = mark/(put ? strike : spot)*100, annual = roc*365/Math.max(1,dte);
  const days = er ? daysUntil(er,now) : NaN;
  const days_to_er = Number.isInteger(days) && days>=0 ? days : null;
  const earnings_safe = funds.has(ticker) || (days_to_er !== null && days_to_er>dte);
  const risk = Math.abs(delta);
  const probability = 22*fraction(Math.min(risk/.1,(.45-risk)/.15)) + 13*fraction(Math.min(otm/8,(40-otm)/15));
  const yieldPoints = (16*fraction(annual/15)+9*fraction(roc/1.5))*fraction(60/annual)*fraction(1/(c.iv || 1));
  const liquidity = 8*fraction((c.openInterest??0)/500)+4*fraction((c.volume??0)/100)+8*fraction((25-spread)/20);
  const safety = (earnings_safe ? 12 : days_to_er===null ? 5 : 0) + (dte>=7 && dte<=45 ? 8 : 2);
  const score = Math.round(probability+yieldPoints+liquidity+safety);
  const reason = [risk>.4 ? 'High assignment risk' : otm.toFixed(1)+'% cushion',
    liquidity>=15 ? 'Liquid market' : 'Check liquidity',
    funds.has(ticker) ? 'ETF' : days_to_er===null ? 'Earnings unverified' : earnings_safe ? 'Expires before earnings' : 'Crosses earnings'];
  return {rank_index:0,ticker,company_name:universe[ticker],strategy,strike,expiration_date:expiration,dte,
    mark_price:mark,bid,ask,spread_pct:spread,stock_price:spot,
    day_change_pct:quote.pctChange ?? (quote.previousClose ? (spot/quote.previousClose-1)*100 : null),
    roc_pct:roc,annualized_yield_pct:annual,days_to_er,otm_pct:otm,iv_pct:c.iv==null?null:c.iv*100,delta,
    delta_source:deltaSource==='reported' ? 'broker' as const : 'estimated_bs' as const,
    open_interest:c.openInterest,volume:c.volume,wheel_score:score,earnings_safe,reason_summary:reason.join(' · '),source};
}
export type Entry = NonNullable<ReturnType<typeof evaluateContract>>;
export function rank(entries:Entry[], strategy:Strategy) {
  return entries.filter(row=>row.strategy===strategy)
    .sort((a,b)=>b.wheel_score-a.wheel_score || a.spread_pct-b.spread_pct || a.ticker.localeCompare(b.ticker)
      || a.dte-b.dte || a.strike-b.strike)
    .slice(0,200).map((row,i)=>({...row,rank_index:i+1}));
}

export const sorts = ['rank_index','ticker','stock_price','day_change_pct','strike','expiration_date','dte','mark_price',
  'roc_pct','annualized_yield_pct','otm_pct','delta','iv_pct','open_interest','days_to_er','wheel_score'] as const;

export function queryEntries(entries:Entry[], q:URLSearchParams) {
  const number = (key:string, fallback:number) => {
    const raw = q.get(key)?.trim();
    return raw && Number.isFinite(+raw) ? +raw : fallback;
  };
  const inRange = (x:number, key:string) => x>=number('min'+key,0) && x<=number('max'+key,Infinity);
  const search = q.get('search')?.trim().toLowerCase();
  const sort = sorts.find(key=>key===q.get('sortBy')) ?? 'wheel_score';
  const direction = q.get('sortDir')==='asc' ? 1 : -1;
  const filtered = entries.filter(r=>inRange(r.stock_price,'StockPrice') && inRange(r.strike,'Strike') && inRange(r.dte,'Dte')
    && (r.open_interest??0)>=number('minOi',100) && r.annualized_yield_pct>=number('minAnnualYield',12)
    && Math.abs(r.delta)<=number('maxDelta',.4)
    && (r.days_to_er===null || ((q.get('excludeEarningsInDte')==='false' || r.days_to_er>r.dte)
      && (q.get('excludeEarnings31d')!=='true' || r.days_to_er>31)))
    && (!search || (r.ticker+' '+r.company_name).toLowerCase().includes(search)));
  filtered.sort((a,b)=>{
    const x=a[sort], y=b[sort];
    if (x===y) return a.rank_index-b.rank_index;
    if (x===null || y===null) return x===null ? 1 : -1;
    return (x<y?-1:1)*direction;
  });
  const pageSize=number('pageSize',20)===50 ? 50 : 20;
  const totalPages=Math.max(1,Math.ceil(filtered.length/pageSize));
  const page=Math.max(1,Math.min(totalPages,Math.floor(number('page',1))));
  return {pagination:{page,pageSize,totalItems:filtered.length,totalPages},rows:filtered.slice((page-1)*pageSize,page*pageSize)};
}
