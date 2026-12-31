import {DAY_MS, marketDate} from '../market-date.ts';
import {funds, universe} from '../config/leaderboardUniverse.ts';
import {contractDetails} from './marketDataEngine.ts';
import {listedFriday,tapeSession} from './marketCalendar.ts';
import type {FeedContract, FeedQuote} from './marketDataFeeds.ts';
import {scoreContract} from './wheelScoreV2.ts';

export type Strategy = 'csp'|'cc';
export type Source = 'Tradier'|'Alpaca'|'Yahoo Delayed'|'Sample Snapshot';
export type Pulse = Record<'sp500'|'sp500Pct'|'nasdaq'|'nasdaqPct'|'vix'|'vixPct', number|null>;
export const strategies: Strategy[] = ['csp','cc'];
export function weekStart(time = Date.now()) {
  const date = new Date(marketDate(time));
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay()+6)%7);
  return date.toISOString().slice(0,10);
}
// The last trading day of a week: Friday, or Thursday when Friday is a market holiday.
export const weekEnd = (week:string) => new Date(listedFriday(Date.parse(week)+4*DAY_MS)).toISOString().slice(0,10);
export const closeTime = (date:string) => tapeSession(Date.parse(date+'T17:00Z')).close;
// Live picks move to the next week as soon as this week's last session closes.
export function activeWeek(time = Date.now()) {
  const week = weekStart(time);
  return time<closeTime(weekEnd(week)) ? week : new Date(Date.parse(week)+7*DAY_MS).toISOString().slice(0,10);
}
export const daysUntil = (date:string, now:number) => (Date.parse(date)-Date.parse(marketDate(now)))/DAY_MS;

export const validDte = (days:number) => Number.isInteger(days) && days>=1 && days<=45;
export const MAX_PICK_DELTA = .45;

// Snapshot yields use the midpoint and the v2 score uses the quoted bid. Strict Wheel picks and execution still use the quoted bid.
export function evaluateContract(ticker:string, quote:Pick<FeedQuote,'price'|'previousClose'|'pctChange'|'quoteAt'> & Partial<Pick<FeedQuote,'dataSource'>>,
    c:FeedContract, er:string|null, now:number, source:Source, retrievedAt:string|null=null) {
  const {strike,bid,ask,expiration,kind} = c;
  const spot = quote.price, dte = daysUntil(expiration,now);
  if (bid == null || ask == null || ![bid,ask,spot,strike,dte].every(Number.isFinite) ||
      bid <= 0 || ask < bid || spot <= 0 || strike <= 0 || !validDte(dte) || c.multiplier !== 100) return null;
  const put = kind === 'PUT', strategy:Strategy = put ? 'csp' : 'cc';
  const otm = (put ? spot-strike : strike-spot)/spot*100;
  if (otm < 0) return null;
  const {delta,deltaSource} = contractDetails({...c,iv:c.iv && c.iv>0 && Number.isFinite(c.iv) ? c.iv : null},spot,dte/365);
  if (delta == null || !Number.isFinite(delta) || Math.abs(delta)>1 || (put ? delta>0 : delta<0)) return null;
  const mark = (bid+ask)/2, spread = (ask-bid)/mark*100;
  const roc = mark/(put ? strike : spot)*100, annual = roc*365/dte;
  const days = er ? daysUntil(er,now) : NaN;
  const days_to_er = Number.isInteger(days) && days>=0 ? days : null;
  const earnings_safe = funds.has(ticker) || (days_to_er !== null && days_to_er>dte);
  const iv_pct = c.iv==null?null:c.iv*100;
  // Only fields the row stores, so explainLeaderboardRow can rebuild the same score from the archive. IV context is unknown here.
  const {wheelScore,factorBreakdown} = scoreContract({kind,strike,spot,dte,bid,ask,delta,iv:iv_pct===null?null:iv_pct/100,
    openInterest:c.openInterest,volume:c.volume,today:marketDate(now),earningsDate:days_to_er===null?null:er,
    earningsExempt:earnings_safe && !(days_to_er!==null && days_to_er>dte)});
  const reason = [Math.abs(delta)>.4 ? 'High assignment risk' : otm.toFixed(1)+'% cushion',
    factorBreakdown.liquidity.score>=75 ? 'Liquid market' : 'Check liquidity',
    funds.has(ticker) ? 'ETF' : days_to_er===null ? 'Earnings unverified' : earnings_safe ? 'Expires before earnings' : 'Crosses earnings'];
  const reported = source === 'Tradier' || source === 'Alpaca';
  return {spot_quote_at:quote.quoteAt ?? null,option_quote_at:c.quoteAt ?? null,retrieved_at:retrievedAt,
    realtime_feed:reported && quote.dataSource === 'live',
    gamma:reported && Number.isFinite(c.gamma) ? c.gamma : null,
    theta:reported && Number.isFinite(c.theta) ? c.theta : null,
    greeks_source:reported && (Number.isFinite(c.gamma) || Number.isFinite(c.theta)) ? source : null,
    rank_index:0,ticker,company_name:universe[ticker],strategy,strike,expiration_date:expiration,dte,
    mark_price:mark,bid,ask,spread_pct:spread,stock_price:spot,
    day_change_pct:quote.pctChange ?? (quote.previousClose ? (spot/quote.previousClose-1)*100 : null),
    roc_pct:roc,annualized_yield_pct:annual,days_to_er,otm_pct:otm,iv_pct,delta,
    delta_source:deltaSource==='reported' ? 'broker' as const : 'estimated_bs' as const,
    open_interest:c.openInterest,volume:c.volume,wheel_score:wheelScore,earnings_safe,reason_summary:reason.join(' · '),source};
}
type Evaluated = NonNullable<ReturnType<typeof evaluateContract>>;
// Pre-provenance archives are still readable, but cannot earn a live badge.
type Provenance = Pick<Evaluated,'spot_quote_at'|'option_quote_at'|'retrieved_at'|'gamma'|'theta'|'greeks_source'|'realtime_feed'>;
export type Entry = Omit<Evaluated,keyof Provenance> & Partial<Provenance>;
export type Outcome = {
  entry_mark:number; entry_stock_price:number; entry_at:string;
  exit_mark:number|null; exit_stock_price:number|null; decay_pct:number|null; realized_profit_per_contract:number|null;
  realized_roc_pct:number|null; realized_annualized_yield_pct:number|null;
  outcome_status:'pending'|'won_expired_otm'|'won_theta_decay'|'won_called_away'|'assigned_or_loss'|'carried_over'; is_winner:boolean;
  settled_in_week:string|null; week_high_price:number|null; week_low_price:number|null;
};
// A backfilled entry is a model estimate, so it has no bid, ask or spread.
export type Row = Omit<Entry,'bid'|'ask'|'spread_pct'> & {bid:number|null; ask:number|null; spread_pct:number|null} & Partial<Outcome>;
const SCORE_SLOTS=60, YIELD_SLOTS=40, PER_TICKER=3;
const horizons=[14,30,45];
export const TRACKED=horizons.length*(SCORE_SLOTS+YIELD_SLOTS);

// Public research only. The recorder draws from scored contracts before ranking.
export function eligiblePick(r:Row) {
  const {bid,ask}=r;
  return validDte(r.dte) && Math.abs(r.delta)>=.10 && Math.abs(r.delta)<=MAX_PICK_DELTA &&
    bid!==null && ask!==null && Number.isFinite(ask) && bid>=.05 && ask>bid &&
    // Allow one rounding error at the inclusive 25% spread boundary (e.g. $0.21 / $0.27).
    (ask-bid)<=.25*((ask+bid)/2)+Number.EPSILON*ask &&
    (r.open_interest??0)>=25 && r.wheel_score>=40;
}
const byScore=(a:Entry,b:Entry)=>b.wheel_score-a.wheel_score || a.spread_pct-b.spread_pct ||
  a.ticker.localeCompare(b.ticker) || a.dte-b.dte || a.strike-b.strike;
const byYield=(a:Entry,b:Entry)=>b.roc_pct-a.roc_pct || b.annualized_yield_pct-a.annualized_yield_pct || byScore(a,b);

export function rank(entries:Entry[], strategy:Strategy) {
  const eligible=entries.filter(r=>r.strategy===strategy && eligiblePick(r));
  const retained=horizons.flatMap((end,index)=>{
    const start=horizons[index-1]??0;
    const bucket=eligible.filter(r=>r.dte>start && r.dte<=end);
    const selected:Entry[]=[], used=new Set<string>(), counts=new Map<string,number>();
    function take(compare:typeof byScore, slots:number) {
      for(const row of bucket.sort(compare)) {
        const key=[row.ticker,row.expiration_date,row.strike].join('|');
        const count=counts.get(row.ticker)??0;
        if(used.has(key) || count>=PER_TICKER) continue;
        used.add(key);
        counts.set(row.ticker,count+1);
        selected.push(row);
        if(--slots===0) break;
      }
    }
    take(byScore,SCORE_SLOTS);
    take(byYield,YIELD_SLOTS);
    return selected;
  });
  return retained.sort(byScore).map((row,i)=>({...row,rank_index:i+1}));
}

export const sorts = ['rank_index','ticker','stock_price','day_change_pct','strike','expiration_date','dte','mark_price',
  'roc_pct','annualized_yield_pct','otm_pct','delta','iv_pct','open_interest','days_to_er','wheel_score'] as const;

export const settledSorts = ['rank_index','ticker','stock_price','exit_stock_price','strike','expiration_date','entry_mark','exit_mark','decay_pct',
  'realized_profit_per_contract','realized_roc_pct','realized_annualized_yield_pct','otm_pct','iv_pct','delta','open_interest',
  'wheel_score','outcome_status'] as const;

export function queryEntries(entries:Row[], q:URLSearchParams, settled=false, now?:number) {
  const number = (key:string, fallback:number) => {
    const raw = q.get(key)?.trim();
    return raw && Number.isFinite(+raw) ? +raw : fallback;
  };
  const inRange = (x:number, key:string) => x>=number('min'+key,0) && x<=number('max'+key,Infinity);
  const expiry = settled ? null : q.get('expiry');
  const search = q.get('search')?.trim().toLowerCase();
  const wanted = q.get('sortBy');
  const sort = settled ? settledSorts.find(key=>key===wanted) ?? 'realized_roc_pct' : sorts.find(key=>key===wanted) ?? 'wheel_score';
  // A finished week is priced at its real close. Forward-looking filters apply there only when asked for.
  const price = (r:Row) => settled ? r.exit_stock_price ?? r.stock_price : r.stock_price;
  // Keep the original dte and earnings distance together for score explanations and event comparisons.
  const dte = (r:Row) => now===undefined ? r.dte : daysUntil(r.expiration_date,now);
  const at = (r:Row) => (sort==='stock_price' ? price(r) : sort==='dte' ? dte(r) : r[sort]) ?? null;
  const annual = (r:Row) => settled ? r.realized_annualized_yield_pct ?? 0 : r.annualized_yield_pct;
  const winnersOnly = settled && q.get('winnersOnly')!=='false';
  const direction = q.get('sortDir')==='asc' ? 1 : -1;
  const hideEarnings=!settled && q.get('excludeEarningsInDte')!=='false';
  let earningsHidden=0;
  const filtered = entries.filter(r=>{
    if(winnersOnly && !r.is_winner || !inRange(price(r),'StockPrice') || !inRange(r.strike,'Strike') || !inRange(dte(r),'Dte') ||
       (r.open_interest??0)<number('minOi',settled?0:25) || annual(r)<number('minAnnualYield',settled?-Infinity:12) ||
       Math.abs(r.delta)>number('maxDelta',settled?1:MAX_PICK_DELTA) ||
       search && !(r.ticker+' '+r.company_name).toLowerCase().includes(search)) return false;
    if(settled) return true;
    if(!eligiblePick(r) || (expiry && r.expiration_date!==expiry)) return false;
    if(r.days_to_er!==null) {
      if(q.get('excludeEarnings31d')==='true' && r.days_to_er<=31) return false;
      if(hideEarnings && r.days_to_er<=r.dte) { earningsHidden++; return false; }
    }
    return true;
  });
  filtered.sort((a,b)=>{
    const x=at(a), y=at(b);
    if (x===y) return a.rank_index-b.rank_index;
    if (x===null || y===null) return x===null ? 1 : -1;
    return (x<y?-1:1)*direction;
  });
  const pageSize=number('pageSize',20)===50 ? 50 : 20;
  const totalPages=Math.max(1,Math.ceil(filtered.length/pageSize));
  const page=Math.max(1,Math.min(totalPages,Math.floor(number('page',1))));
  return {earningsHidden,pagination:{page,pageSize,totalItems:filtered.length,totalPages},rows:filtered.slice((page-1)*pageSize,page*pageSize)};
}
