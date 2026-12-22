import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import type {Activity} from 'snaptrade-typescript-sdk';
import {hash,ValidationError} from '../security.ts';
import {BrokerUnavailable,credentials,lockBrokerSync,logBrokerError,readAccountTransactions,readPortfolio,snaptradeClient,syncBroker} from './snaptrade.ts';
import {DAY_MS,marketDate} from '../market-date.ts';
import {brokerJournalEntry,JOURNALED_ACTIONS,settleProvisional,shareJournalEntry,upsertAutoJournal,type ShareJournalEvent,type BrokerJournalCycle} from './journal.ts';

const tickerPattern=/^[A-Z][A-Z0-9.-]{0,14}$/;
const currencyPattern=/^[A-Z]{3}$/;
const equityKinds=new Set(['stock','etf','adr','preferred_stock','cef']);
const actions={
  SELL_TO_OPEN:'open', BUY_TO_CLOSE:'close', OPTIONEXPIRATION:'expire',
  OPTIONASSIGNMENT:'assign', BUY_TO_OPEN:'long_open', SELL_TO_CLOSE:'long_close',
  OPTIONEXERCISE:'exercise', BUY:'buy', SELL:'sell',
} as const;

interface Contract { kind:'PUT'|'CALL'; strike:number; expiration:string; multiplier:number }
export interface WheelEvent {
  id:string; ticker:string; currency:string; date:string; action:typeof actions[keyof typeof actions];
  contract:Contract; contracts:number; netPremium:number; comboId?:string; voided?:boolean;
}
interface OpenOption extends Contract { contracts:number }
type ClosedStatus='put_expired'|'put_closed'|'called_away';
type Status='put_open'|'shares_held'|'call_open'|ClosedStatus;
interface Cycle {
  id:string; ticker:string; currency:string; startedAt:string; closedAt:string|null;
  status:Status; shares:number; shareCost:number; capital:number; netPremium:number;
  /** Stock gain or loss on shares already called away in this cycle. */
  realizedStock:number;
  rolledContracts:number; openOptions:OpenOption[]; closedBy?:string;
}
interface CyclePremium { date:string; netPremium:number }
type BuildingCycle=Omit<Cycle,'status'|'openOptions'> & {
  closingStatus:ClosedStatus|null; legs:Map<string,OpenOption>; premiumEvents?:CyclePremium[];
};
interface ShortLot { cycle:BuildingCycle|null; contracts:number; creditPerContract:number }

function numeric(value:unknown) {
  if(typeof value!=='number' && (typeof value!=='string'||!value.trim())) return null;
  const number=Number(value);
  return Number.isFinite(number)?number:null;
}

function contract(kind:unknown,strike:unknown,expiration:unknown,multiplier:unknown):Contract|null {
  const price=numeric(strike), size=numeric(multiplier);
  if((kind!=='PUT'&&kind!=='CALL')||price===null||price<=0||size===null||!Number.isSafeInteger(size)||size<=0||
    typeof expiration!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(expiration)||expiration.startsWith('0000-')||
    !Number.isFinite(Date.parse(expiration))||new Date(expiration).toISOString().slice(0,10)!==expiration) return null;
  return {kind,strike:price,expiration,multiplier:size};
}
const contractKey=(c:Contract)=>JSON.stringify([c.kind,c.strike,c.expiration,c.multiplier]);
const groupKey=(ticker:string,currency:string)=>JSON.stringify([ticker,currency]);
// SnapTrade can represent a date-only brokerage record as midnight UTC.
export const tradeDate=(date:string)=>/^\d{4}-\d{2}-\d{2}(?:T00:00:00\.000Z)?$/.test(date)
  ? date.slice(0,10) : marketDate(Date.parse(date));

// Activity permits broker extensions. A transaction id identifies a fill, never a combo.
function comboLink(activity:Activity) {
  const link=activity.combo_id??activity.roll_id??(activity.is_combo===true?activity.order_id:null);
  return typeof link==='string'&&link.trim()?link.trim():undefined;
}

function explicitVoid(activity:Activity) {
  return activity.voided===true||activity.is_void===true||activity.status==='VOIDED'||activity.status==='VOID'||
    activity.type==='VOID'||activity.type==='VOIDED';
}

/** Normalize brokerage fills and lifecycle events, retaining distinct fills even without a provider ID. */
export function normalizeWheelTransactions(activities:readonly Activity[]):WheelEvent[] {
  const events=new Map<string,WheelEvent>(), occurrences=new Map<string,number>();
  for(const activity of activities) {
    if(!activity) continue;
    const instrument=activity.instrument;
    if(instrument?.kind!=='option'||!Object.hasOwn(actions,activity.type)) continue;
    if(activity.priced_in&&activity.priced_in.kind!=='cash') continue;
    const action=actions[activity.type as keyof typeof actions];
    const ticker=instrument.underlying?.symbol?.trim().toUpperCase();
    const currency=activity.priced_in?.kind==='cash'?activity.priced_in.code:instrument.underlying?.currency;
    const option=contract(instrument.option_type,instrument.strike_price,instrument.expiration_date,instrument.multiplier);
    const units=Math.abs(numeric(activity.units)??0), date=Date.parse(activity.date);
    if(!ticker||!tickerPattern.test(ticker)||typeof currency!=='string'||!currencyPattern.test(currency)||
      !option||!Number.isSafeInteger(units)||units<1||!Number.isSafeInteger(units*option.multiplier)||
      !Number.isFinite(units*option.multiplier*option.strike)||!Number.isFinite(date)) continue;
    // Strikes and cash flows must use the same denomination.
    if(instrument.underlying?.currency && instrument.underlying.currency!==currency) continue;

    const fee=Math.abs(numeric(activity.fee)??0);
    const price=numeric(activity.price);
    const amount=numeric(activity.amount);
    // Normalize negative zero so repeated zero-fee expirations match their JSONB history.
    let netPremium=fee?-fee:0;
    if(action==='open'||action==='sell'||action==='close'||action==='buy') {
      const credit=action==='open'||action==='sell';
      if(price!==null&&price>=0) netPremium+=(credit?1:-1)*price*units*option.multiplier;
      else if(amount!==null&&(credit?amount>=0:amount<=0)) netPremium=amount;
      else continue;
    }
    if(!Number.isFinite(netPremium)) continue;
    const event={ticker,currency,date:new Date(date).toISOString(),action,contract:option,contracts:units,netPremium};
    let id:string;
    if(activity.transaction_id) id='tx:'+activity.transaction_id;
    else {
      const fingerprint=hash(JSON.stringify(event));
      const occurrence=(occurrences.get(fingerprint)??0)+1;
      occurrences.set(fingerprint,occurrence);
      id='fill:'+fingerprint+':'+occurrence;
    }
    const comboId=comboLink(activity);
    events.set(id,{id,...event,...(comboId?{comboId}:{}),...(explicitVoid(activity)?{voided:true}:{})});
  }
  return [...events.values()];
}

/**
 * Share backfill version. Raising it re-runs the share backfill once per account, even for fills already stored.
 * v2: a year of share fills, plus every fill (any age) for tickers still held, so an older buy like GEMI appears.
 */
const SHARE_BACKFILL=2;
const SHARE_BACKFILL_MS=365*DAY_MS;

/** Share BUY/SELL fills (e.g. BUY 300 GEMI). Stored beside option fills for dedup, but never part of Wheel cycle math. */
export function normalizeShareTransactions(activities:readonly Activity[]):ShareJournalEvent[] {
  const events=new Map<string,ShareJournalEvent>(), occurrences=new Map<string,number>();
  for(const activity of activities) {
    const instrument=activity?.instrument;
    if(!instrument||!equityKinds.has(instrument.kind)||(activity.type!=='BUY'&&activity.type!=='SELL')) continue;
    if(activity.priced_in&&activity.priced_in.kind!=='cash') continue;
    const ticker=String((instrument as {symbol?:unknown}).symbol??'').trim().toUpperCase();
    const currency=activity.priced_in?.kind==='cash'?activity.priced_in.code:(instrument as {currency?:string|null}).currency;
    const shares=Math.abs(numeric(activity.units)??0), date=Date.parse(activity.date);
    if(!tickerPattern.test(ticker)||typeof currency!=='string'||!currencyPattern.test(currency)||!(shares>0)||
      !Number.isFinite(shares)||!Number.isFinite(date)) continue;
    const price=numeric(activity.price), amount=numeric(activity.amount);
    const event={ticker,currency,date:new Date(date).toISOString(),action:activity.type==='BUY'?'share_buy' as const:'share_sell' as const,
      shares,price:price!==null&&price>=0?price:null,amount};
    let id:string;
    if(activity.transaction_id) id='tx:'+activity.transaction_id;
    else {
      const fingerprint=hash(JSON.stringify(event));
      const occurrence=(occurrences.get(fingerprint)??0)+1;
      occurrences.set(fingerprint,occurrence);
      id='share:'+fingerprint+':'+occurrence;
    }
    // The backfill marker is added after the fingerprint, so it never changes a fill's id.
    events.set(id,{id,...event,backfill:SHARE_BACKFILL,...(explicitVoid(activity)?{voided:true}:{})});
  }
  return [...events.values()];
}
type LedgerEvent=WheelEvent|ShareJournalEvent;
const optionFill=(event:LedgerEvent):event is WheelEvent=>'contract' in event;

function committedCapital(cycle:BuildingCycle) {
  let capital=cycle.shareCost;
  for(const leg of cycle.legs.values()) if(leg.kind==='PUT') capital+=leg.strike*leg.multiplier*leg.contracts;
  return capital;
}

// Only explicit same-session linked short legs may release collateral together.
// Split unequal quantities so unmatched fills keep their actual execution time.
function orderDay(history:WheelEvent[],shorts:Map<string,ShortLot[]>,longs:Map<string,number>) {
  const rows=history.map(event=>{
    // Midnight UTC is the broker's date-only sentinel. A buyback with no execution
    // clock cannot safely release existing collateral before a timed opening.
    const dateOnly=/^\d{4}-\d{2}-\d{2}(?:T00:00:00\.000Z)?$/.test(event.date);
    const time=dateOnly&&(event.action==='close'||event.action==='buy')?Number.MAX_SAFE_INTEGER:Date.parse(event.date);
    return {event,time,left:event.contracts};
  })
    .sort((a,b)=>a.time-b.time||a.event.id.localeCompare(b.event.id));
  const batches:{time:number;priority:number;events:WheelEvent[];roll:boolean}[]=[];
  const slice=(event:WheelEvent,contracts:number)=>({...event,contracts,netPremium:event.netPremium*contracts/event.contracts});
  for(const close of rows) {
    const c=close.event;
    if(!c.comboId||(c.action!=='close'&&c.action!=='buy')) continue;
    // Generic broker BUY/SELL can also be long trades. Only pair a carried short.
    if(c.action==='buy'&&!shorts.get(contractKey(c.contract))?.some(lot=>lot.cycle)) continue;
    for(const open of rows) {
      const o=open.event;
      if(!close.left) break;
      if(!open.left||(o.action!=='open'&&o.action!=='sell')||o.comboId!==c.comboId||o.contract.kind!==c.contract.kind||
        (o.action==='sell'&&longs.get(contractKey(o.contract)))||
        o.contract.multiplier!==c.contract.multiplier||contractKey(o.contract)===contractKey(c.contract)) continue;
      const qty=Math.min(close.left,open.left);
      close.left-=qty;
      open.left-=qty;
      batches.push({time:Math.min(close.time,open.time),priority:2,roll:true,events:[slice(c,qty),slice(o,qty)]});
    }
  }
  for(const {event,time,left} of rows) {
    if(!left) continue;
    // Carried assignments/expiries precede new positions on date-only feeds.
    // Otherwise count ambiguous sells before buybacks to avoid understating exposure.
    const carried=shorts.get(contractKey(event.contract))?.some(lot=>lot.cycle);
    const lifecycle=event.action==='assign'||event.action==='expire';
    const priority=carried&&lifecycle?-1:event.action==='long_open'?0:
      (event.action==='open'||event.action==='sell'?1:2)+(event.contract.kind==='CALL'?3:0);
    batches.push({time,priority,roll:false,events:[left===event.contracts?event:slice(event,left)]});
  }
  return batches.sort((a,b)=>a.time-b.time||a.priority-b.priority)
    .flatMap(({events,roll})=>events.map(event=>({event,roll})));
}

function recordPremium(cycle:BuildingCycle,event:WheelEvent,contracts:number) {
  const netPremium=event.netPremium*contracts/event.contracts;
  cycle.netPremium+=netPremium;
  if(netPremium) cycle.premiumEvents?.push({date:tradeDate(event.date),netPremium});
}

function snapshot(advice:Map<string,BrokerJournalCycle>|undefined,event:WheelEvent,cycle:BuildingCycle,credit=0) {
  if(!advice) return;
  const remainingContracts=cycle.legs.get(contractKey(event.contract))?.contracts??0;
  const status=cycle.closingStatus??([...cycle.legs.values()].some(leg=>leg.kind==='CALL')?'call_open':
    cycle.shares?'shares_held':'put_open');
  advice.set(event.id,{netPremium:cycle.netPremium,adjustedCostBasis:wheelMetrics(cycle).adjustedCostBasis,
    remainingContracts,shares:cycle.shares,status,entryCredit:(advice.get(event.id)?.entryCredit??0)+credit});
}

function replayGroup(history:WheelEvent[],includePremiumEvents:boolean,advice?:Map<string,BrokerJournalCycle>) {
  const byDay=new Map<string,WheelEvent[]>();
  for(const event of history) {
    const date=tradeDate(event.date);
    const events=byDay.get(date)??[];
    events.push(event);
    byDay.set(date,events);
  }
  const cycles:BuildingCycle[]=[], shorts=new Map<string,ShortLot[]>(), longs=new Map<string,number>();
  let active:BuildingCycle|null=null;

  for(const [,day] of [...byDay].sort(([a],[b])=>a.localeCompare(b))) {
    if(active?.closedAt) active=null;
    let matched=0;
    for(const {event,roll} of orderDay(day,shorts,longs)) {
      if(!roll||event.action==='close'||event.action==='buy') matched=0;
      const {contract:option}=event, key=contractKey(option);
      const lots=shorts.get(key)??[];
      let remaining=event.contracts;
      if(event.action==='sell'||event.action==='long_close'||event.action==='exercise') {
        const longClosed=Math.min(longs.get(key)??0,remaining);
        if(longClosed) longs.set(key,longs.get(key)!-longClosed);
        remaining-=longClosed;
      }
      if(event.action==='open'||event.action==='sell') {
        if(!remaining) continue;
        if(option.kind==='PUT'&&(!active||active.closedAt)) {
          active={
            id:hash(event.id),ticker:event.ticker,currency:event.currency,startedAt:event.date,closedAt:null,
            closingStatus:null,shares:0,shareCost:0,realizedStock:0,capital:option.strike*option.multiplier*remaining,
            netPremium:0,rolledContracts:0,legs:new Map(),
            ...(includePremiumEvents?{premiumEvents:[]}:{}),
          };
          cycles.push(active);
        }
        const cycle=active?.closedAt?null:active;
        let tracked=cycle?remaining:0;
        if(cycle&&option.kind==='CALL') {
          let reservedShares=0;
          for(const leg of cycle.legs.values()) if(leg.kind==='CALL') reservedShares+=leg.contracts*leg.multiplier;
          tracked=Math.min(tracked,Math.floor((cycle.shares-reservedShares)/option.multiplier));
        }
        if(cycle&&tracked>0) {
          const leg=cycle.legs.get(key)??{...option,contracts:0};
          leg.contracts+=tracked;
          cycle.legs.set(key,leg);
          recordPremium(cycle,event,tracked);
          cycle.capital=Math.max(cycle.capital,committedCapital(cycle));
          lots.push({cycle,contracts:tracked,creditPerContract:event.netPremium/event.contracts});
          if(roll) cycle.rolledContracts+=Math.min(matched,tracked);
          snapshot(advice,event,cycle);
          remaining-=tracked;
        }
        if(remaining) lots.push({cycle:null,contracts:remaining,creditPerContract:0});
        shorts.set(key,lots);
        continue;
      }
      if(event.action==='long_open') {
        longs.set(key,(longs.get(key)??0)+remaining);
        continue;
      }
      if(event.action==='long_close'||event.action==='exercise') continue;

      while(remaining&&lots.length) {
        const lot=lots[0];
        const closed=Math.min(lot.contracts,remaining);
        lot.contracts-=closed;
        remaining-=closed;
        if(!lot.contracts) lots.shift();
        const cycle=lot.cycle;
        if(!cycle) continue;
        if(roll) matched+=closed;
        const leg=cycle.legs.get(key)!;
        leg.contracts-=closed;
        if(!leg.contracts) cycle.legs.delete(key);
        recordPremium(cycle,event,closed);

        if(event.action==='assign') {
          const shares=closed*option.multiplier;
          if(option.kind==='PUT') {
            cycle.shares+=shares;
            cycle.shareCost+=shares*option.strike;
          } else {
            const remainingShares=Math.max(0,cycle.shares-shares), sold=cycle.shares-remainingShares;
            const removedCost=cycle.shares>0?cycle.shareCost*(sold/cycle.shares):0;
            cycle.realizedStock+=sold*option.strike-removedCost;
            cycle.shareCost=cycle.shares>0?cycle.shareCost*(remainingShares/cycle.shares):0;
            cycle.shares=remainingShares;
          }
        }
        if(!roll&&!cycle.legs.size&&!cycle.shares) {
          // A date-only buyback may follow a timed opening on the same session.
          cycle.closedAt=Date.parse(event.date)<Date.parse(cycle.startedAt)?cycle.startedAt:event.date;
          cycle.closedBy=event.id;
          cycle.closingStatus=option.kind==='CALL'?'called_away':event.action==='expire'?'put_expired':'put_closed';
        }
        snapshot(advice,event,cycle,lot.creditPerContract*closed);
      }
      if(event.action==='buy'&&remaining) longs.set(key,(longs.get(key)??0)+remaining);
      if(event.action==='expire'&&remaining) longs.set(key,Math.max(0,(longs.get(key)??0)-remaining));
    }
  }
  return cycles.map(({legs,closingStatus,...cycle})=>{
    const openOptions=[...legs.values()];
    const status=closingStatus??(openOptions.some(leg=>leg.kind==='CALL')?'call_open':cycle.shares?'shares_held':'put_open');
    return {...cycle,status,openOptions};
  });
}

export function reconcileWheelCycles(events:readonly WheelEvent[],includePremiumEvents=false,advice?:Map<string,BrokerJournalCycle>) {
  const groups=new Map<string,WheelEvent[]>();
  for(const event of new Map(events.map(event=>[event.id,event])).values()) {
    if(event.voided) continue;
    const key=groupKey(event.ticker,event.currency);
    const group=groups.get(key)??[];
    group.push(event);
    groups.set(key,group);
  }
  return [...groups.values()].flatMap(history=>replayGroup(history,includePremiumEvents,advice));
}

/** Realized P&L by fill: each closed put-only cycle is booked once, on the fill that closed it. */
export const putCycleResults=(cycles:readonly (Pick<Cycle,'netPremium'|'closedBy'>&{status:string})[])=>new Map(cycles.filter(cycle=>cycle.closedBy&&cycle.status.startsWith('put_'))
  .map(cycle=>[cycle.closedBy,cycle.netPremium]));

export function cumulativeWheelPremium(events:readonly {currency:string;date:string;netPremium:number}[]) {
  const byCurrency=new Map<string,Map<string,number>>();
  for(const {currency,date,netPremium} of events) {
    const dates=byCurrency.get(currency)??new Map<string,number>();
    dates.set(date,(dates.get(date)??0)+netPremium);
    byCurrency.set(currency,dates);
  }
  return [...byCurrency].map(([currency,dates])=>{
    let total=0;
    return {currency,points:[...dates].sort(([a],[b])=>a.localeCompare(b))
      .map(([date,netPremium])=>({date,netPremium:total+=netPremium}))};
  });
}

export function wheelMetrics(cycle:Pick<Cycle,'shares'|'shareCost'|'netPremium'|'capital'|'startedAt'|'closedAt'>&{realizedStock?:number},now=Date.now()) {
  const end=cycle.closedAt?tradeDate(cycle.closedAt):marketDate(now);
  const days=(Date.parse(end)-Date.parse(tradeDate(cycle.startedAt)))/DAY_MS;
  // Under one day, annualizing turns a small gain into hundreds of percent (MATH-14).
  const annualizedYield=cycle.capital>0&&days>=1?cycle.netPremium/cycle.capital*365/days:null;
  return {
    rawCostBasis:cycle.shares>0?cycle.shareCost/cycle.shares:null,
    // Whole-cycle break-even: what the remaining shares must sell for so the cycle, including shares already called away, nets zero.
    adjustedCostBasis:cycle.shares>0?(cycle.shareCost-cycle.netPremium-(cycle.realizedStock??0))/cycle.shares:null,
    annualizedYield:Number.isFinite(annualizedYield)?annualizedYield:null,
  };
}

interface LedgerRow {
  account_id:string; cycle_id:string; ticker:string; currency:string; status:Status;
  started_at:Date; closed_at:Date|null; shares:string; share_cost:string; realized_stock:string; capital:string;
  net_premium:string; rolled_contracts:string; open_options:OpenOption[]; tracked:boolean;
}

type SyncedAccount=Awaited<ReturnType<typeof readPortfolio>>['accounts'][number];

function snapshotMatches(cycle:Cycle,account:SyncedAccount|undefined) {
  if(!account || (account.account.dataFreshness && !account.account.dataFreshness.positionsAsOf)) return false;
  const positions=account.positions.filter(p=>p.ticker?.toUpperCase()===cycle.ticker&&p.currency===cycle.currency);
  const shares=positions.filter(p=>equityKinds.has(p.kind)).reduce((total,p)=>total+(numeric(p.quantity)??0),0);
  if(shares<cycle.shares) return false;
  const options=new Map<string,number>();
  for(const position of positions) {
    if(position.kind!=='option') continue;
    const option=contract(position.putCall,position.strike,position.expiration,position.multiplier??100);
    if(!option) continue;
    const key=contractKey(option);
    options.set(key,(options.get(key)??0)-(numeric(position.quantity)??0));
  }
  return cycle.openOptions.every(leg=>(options.get(contractKey(leg))??0)>=leg.contracts);
}

export async function readWheelLedger(c:PoolClient,tenantId:string) {
  const {accounts,connected}=await readPortfolio(c,tenantId);
  const byAccount=new Map(accounts.map(account=>[account.account_id,account]));
  const {rows}=await c.query<LedgerRow>(`SELECT account_id,cycle_id,ticker,currency,status,started_at,closed_at,
    shares,share_cost,realized_stock,capital,net_premium,rolled_contracts,open_options,tracked
    FROM wheel_ledger WHERE tenant_id=$1 AND reconciled ORDER BY started_at DESC,account_id,cycle_id`,[tenantId]);
  const now=Date.now();
  const totals=new Map<string,number>();
  const cycles=rows.map(row=>{
    const cycle:Cycle={
      id:row.cycle_id,ticker:row.ticker,currency:row.currency,status:row.status,
      startedAt:row.started_at.toISOString(),closedAt:row.closed_at?.toISOString()??null,shares:Number(row.shares),
      shareCost:Number(row.share_cost),realizedStock:Number(row.realized_stock??0),capital:Number(row.capital),netPremium:Number(row.net_premium),
      rolledContracts:Number(row.rolled_contracts),openOptions:row.open_options,
    };
    if(row.tracked) totals.set(cycle.currency,(totals.get(cycle.currency)??0)+cycle.netPremium);
    const account=byAccount.get(row.account_id);
    return {...cycle,...wheelMetrics(cycle,now),accountId:row.account_id,account:account?.account??{},
      tracked:row.tracked,positionsMatch:cycle.closedAt?null:snapshotMatches(cycle,account)};
  });
  const tracked=new Map<string,Set<string>>();
  for(const cycle of cycles) {
    if(!cycle.tracked) continue;
    const ids=tracked.get(cycle.accountId)??new Set();
    ids.add(cycle.id);
    tracked.set(cycle.accountId,ids);
  }
  const groups=new Map<string,WheelEvent[]>();
  if(tracked.size) {
    const {rows:transactions}=await c.query<{account_id:string;event:WheelEvent}>(`
      SELECT account_id,event FROM wheel_transactions WHERE tenant_id=$1 AND account_id=ANY($2::text[]) AND event ? 'contract'`,
      [tenantId,[...tracked.keys()]]);
    for(const {account_id,event} of transactions) {
      if(!optionFill(event)) continue;
      const history=groups.get(account_id)??[];
      history.push(event);
      groups.set(account_id,history);
    }
  }
  const premiumHistory=cumulativeWheelPremium([...groups].flatMap(([accountId,history])=>
    reconcileWheelCycles(history,true).filter(cycle=>tracked.get(accountId)?.has(cycle.id))
      .flatMap(cycle=>(cycle.premiumEvents??[]).map(event=>({...event,currency:cycle.currency})))));
  return {connected,cycles,premiumHistory,premiumTotals:[...totals].map(([currency,netPremium])=>({currency,netPremium}))};
}

// On an account's first import only trades from the last week are journaled, so history does not flood the journal.
const FIRST_IMPORT_JOURNAL_MS=7*DAY_MS;
async function saveAccountCycles(c:PoolClient,tenantId:string,accountId:string,events:LedgerEvent[],now=Date.now(),
  held:ReadonlySet<string>=new Set(),voidIds:ReadonlySet<string>=new Set()) {
  const stored=(await c.query<{source_id:string;event?:LedgerEvent}>(
    'SELECT source_id,event FROM wheel_transactions WHERE tenant_id=$1 AND account_id=$2',[tenantId,accountId])).rows;
  const known=new Map(stored.map(row=>[row.source_id,row.event] as const));
  // Explicit tombstones can omit the instrument and price. A missing history row is never a void.
  const incoming=new Map(events.map(event=>[event.id,event] as const));
  for(const id of voidIds) {
    const prior=known.get(id)??incoming.get(id);
    if(prior) incoming.set(id,{...prior,voided:true});
  }
  events=[...incoming.values()];
  const affected=new Set<string>(), correctedShares=new Set<string>();
  for(const event of events) {
    const previous=known.get(event.id);
    if(!previous||isDeepStrictEqual(previous,event)) continue;
    if(!optionFill(previous)&&!optionFill(event)) {
      correctedShares.add(event.id);
      continue;
    }
    affected.add(groupKey(previous.ticker,previous.currency));
    affected.add(groupKey(event.ticker,event.currency));
  }
  // Rebuild existing auto rows only. Preserve first-import windows, user notes and manual entries.
  const ref=(event:LedgerEvent)=>`broker:${accountId}:${event.id}`;
  const targets=stored.flatMap(({event})=>{
    if(!event) return [];
    const changed=optionFill(event)?affected.has(groupKey(event.ticker,event.currency)):correctedShares.has(event.id);
    return changed?[ref(event)]:[];
  });
  const refresh=new Set(targets.length?(await c.query<{source_ref:string}>(
    "SELECT source_ref FROM journal WHERE user_id=$1 AND source='broker' AND source_ref=ANY($2::text[])",
    [tenantId,targets])).rows.map(row=>row.source_ref):[]);
  // Shares arrived later than options: an account's first share import also journals only the last week.
  // Backfilled already: some share fill was stored under the current backfill version.
  const sharesKnown=stored.some(row=>row.event&&!optionFill(row.event)&&(row.event as ShareJournalEvent).backfill===SHARE_BACKFILL);
  await c.query(`INSERT INTO wheel_transactions (tenant_id,account_id,source_id,event)
    SELECT $1,$2,event->>'id',event FROM jsonb_array_elements($3::jsonb) AS item(event)
    ON CONFLICT (tenant_id,account_id,source_id) DO UPDATE SET event=EXCLUDED.event
    WHERE wheel_transactions.event IS DISTINCT FROM EXCLUDED.event`,[tenantId,accountId,JSON.stringify(events)]);
  const {rows}=await c.query<{event:WheelEvent}>(
    "SELECT event FROM wheel_transactions WHERE tenant_id=$1 AND account_id=$2 AND event ? 'contract'",[tenantId,accountId]);
  const history=rows.map(row=>row.event).filter(optionFill);
  const advice=new Map<string,BrokerJournalCycle>();
  const cycles=reconcileWheelCycles(history,false,advice);
  await c.query(`UPDATE wheel_ledger SET reconciled=false
    WHERE tenant_id=$1 AND account_id=$2 AND reconciled AND NOT (cycle_id=ANY($3::text[]))`,
    [tenantId,accountId,cycles.map(cycle=>cycle.id)]);
  await c.query(`INSERT INTO wheel_ledger
    (tenant_id,account_id,cycle_id,ticker,currency,status,started_at,closed_at,shares,share_cost,realized_stock,capital,net_premium,
      rolled_contracts,open_options)
    SELECT $1,$2,id,ticker,currency,status,"startedAt","closedAt",shares,"shareCost","realizedStock",capital,"netPremium",
      "rolledContracts","openOptions"
    FROM jsonb_to_recordset($3::jsonb) AS cycle(id text,ticker text,currency text,status text,
      "startedAt" timestamptz,"closedAt" timestamptz,shares bigint,"shareCost" numeric,"realizedStock" numeric,capital numeric,
      "netPremium" numeric,"rolledContracts" bigint,"openOptions" jsonb)
    ON CONFLICT (tenant_id,account_id,cycle_id) DO UPDATE SET
      ticker=EXCLUDED.ticker,currency=EXCLUDED.currency,status=EXCLUDED.status,started_at=EXCLUDED.started_at,
      closed_at=EXCLUDED.closed_at,shares=EXCLUDED.shares,share_cost=EXCLUDED.share_cost,realized_stock=EXCLUDED.realized_stock,capital=EXCLUDED.capital,
      net_premium=EXCLUDED.net_premium,rolled_contracts=EXCLUDED.rolled_contracts,open_options=EXCLUDED.open_options,
      reconciled=true,reconciled_at=statement_timestamp()`,[tenantId,accountId,JSON.stringify(cycles)]);
  const recent=(event:LedgerEvent,seen:boolean)=>!known.has(event.id)&&(seen||now-Date.parse(event.date)<=FIRST_IMPORT_JOURNAL_MS);
  // Backfill journals by window, not by "already stored", so fills imported before the wider window are picked up.
  // Re-journaling a fill only refreshes its own row (same source_ref); notes are kept.
  const shareDue=(event:ShareJournalEvent)=>refresh.has(ref(event))||(!event.voided&&(sharesKnown ? !known.has(event.id) :
    held.has(event.ticker)||now-Date.parse(event.date)<=SHARE_BACKFILL_MS));
  for(const event of (events.filter(event=>!optionFill(event)) as ShareJournalEvent[]).filter(shareDue)) {
    const tradedOn=tradeDate(event.date);
    await upsertAutoJournal(c,tenantId,shareJournalEntry(accountId,event,tradedOn),
      refresh.has(ref(event))?'':await settleProvisional(c,tenantId,accountId,event.ticker,tradedOn));
  }
  const seen=stored.some(row=>!row.event||optionFill(row.event));
  const results=putCycleResults(cycles);
  for(const event of history) {
    const updating=refresh.has(ref(event));
    if(!updating&&(event.voided||!recent(event,seen))) continue;
    if(!JOURNALED_ACTIONS.has(event.action)) continue;
    const entry=brokerJournalEntry(accountId,event,advice.get(event.id)??null,tradeDate(event.date),results.get(event.id)??null);
    if(entry) await upsertAutoJournal(c,tenantId,entry,updating?'':await settleProvisional(c,tenantId,accountId,event.ticker,tradeDate(event.date)));
  }
}

export async function refreshWheelLedger(c:PoolClient,tenantId:string,client?:ReturnType<typeof snaptradeClient>) {
  // Serialize against position sync as well as concurrent ledger refreshes.
  await lockBrokerSync(c,tenantId);
  const {accounts}=await readPortfolio(c,tenantId);
  if(!accounts.length) return null;
  client??=snaptradeClient();
  const auth=await credentials(c,tenantId,false,client);
  if(!auth) return null;
  for(const {account_id,positions} of accounts) {
    let activities:Activity[];
    try { activities=await readAccountTransactions(client,auth,account_id); }
    catch { throw new BrokerUnavailable('Could not import SnapTrade transaction history'); }
    // Tickers still held as shares: their buys are journaled whatever their age.
    const held=new Set((positions??[]).filter(p=>p.kind!=='option'&&Number(p.quantity)>0).map(p=>String(p.ticker??'').toUpperCase()));
    const voidIds=new Set(activities.flatMap(a=>a?.transaction_id&&explicitVoid(a)?['tx:'+a.transaction_id]:[]));
    await saveAccountCycles(c,tenantId,account_id,[...normalizeWheelTransactions(activities),...normalizeShareTransactions(activities)],Date.now(),held,voidIds);
  }
  return readWheelLedger(c,tenantId);
}

/**
 * POST brokers/sync: holdings first, then a best-effort fill import so the Trade Journal fills itself.
 * Each step runs in its own transaction (`run`), so a transaction-history outage never undoes the holdings sync.
 */
export async function syncWithJournal(run:<T>(work:(c:PoolClient)=>Promise<T>)=>Promise<T>,tenantId:string,client=snaptradeClient()) {
  const portfolio=await run(c=>syncBroker(c,tenantId,client));
  try {
    await run(c=>refreshWheelLedger(c,tenantId,client));
    return {...portfolio,journal:{imported:true}};
  } catch(error) {
    logBrokerError('sync.journal',error);
    return {...portfolio,journal:{imported:false,
      message:'Holdings synced. Broker transaction history is unavailable right now; the journal catches up on the next sync.'}};
  }
}

export async function updateWheelTracking(c:PoolClient,tenantId:string,body:Record<string,unknown>) {
  const {accountId,cycleId,tracked}=body;
  if(typeof accountId!=='string'||!accountId.trim()||accountId.length>200||
     typeof cycleId!=='string'||!/^[a-f0-9]{64}$/.test(cycleId)||typeof tracked!=='boolean') {
    throw new ValidationError('Provide an accountId, cycleId, and tracked boolean.');
  }
  const result=await c.query(`UPDATE wheel_ledger SET tracked=$4
    WHERE tenant_id=$1 AND account_id=$2 AND cycle_id=$3 AND reconciled`,[tenantId,accountId,cycleId,tracked]);
  return result.rowCount?readWheelLedger(c,tenantId):null;
}
