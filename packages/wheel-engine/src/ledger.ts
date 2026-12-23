import {createHash} from 'node:crypto';
import {DAY_MS,marketDate} from './market-date.ts';

export interface BrokerJournalCycle {
  netPremium: number; adjustedCostBasis: number | null;
  remainingContracts?: number; shares?: number; status?: string; entryCredit?: number;
}

export const actions={
  SELL_TO_OPEN:'open', BUY_TO_CLOSE:'close', OPTIONEXPIRATION:'expire',
  OPTIONASSIGNMENT:'assign', BUY_TO_OPEN:'long_open', SELL_TO_CLOSE:'long_close',
  OPTIONEXERCISE:'exercise', BUY:'buy', SELL:'sell',
} as const;

export interface Contract { kind:'PUT'|'CALL'; strike:number; expiration:string; multiplier:number }
export interface WheelEvent {
  id:string; ticker:string; currency:string; date:string; action:typeof actions[keyof typeof actions];
  contract:Contract; contracts:number; netPremium:number; comboId?:string; voided?:boolean;
  /** The market when a sync first saw this fill, later the same day. Not part of any calculation here. */
  fillQuote?:{bid:number;ask:number;at:string};
}
export interface OpenOption extends Contract { contracts:number }
type ClosedStatus='put_expired'|'put_closed'|'called_away';
export type Status='put_open'|'shares_held'|'call_open'|ClosedStatus;
export interface Cycle {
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

export const contractKey=(c:Contract)=>JSON.stringify([c.kind,c.strike,c.expiration,c.multiplier]);
export const groupKey=(ticker:string,currency:string)=>JSON.stringify([ticker,currency]);
// SnapTrade can represent a date-only brokerage record as midnight UTC.
const dateOnlyTime = (time: number) => time % DAY_MS === 0;
export function tradeDate(date: string) {
  const time = Date.parse(date);
  return dateOnlyTime(time) ? new Date(time).toISOString().slice(0, 10) : marketDate(time);
}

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
    const instant=Date.parse(event.date);
    const time=dateOnlyTime(instant)&&(event.action==='close'||event.action==='buy')?Number.MAX_SAFE_INTEGER:instant;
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
  advice.set(event.id,{netPremium:cycle.netPremium,adjustedCostBasis:wheelMetrics(cycle,Date.parse(event.date)).adjustedCostBasis,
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
            id:createHash('sha256').update(event.id).digest('hex'),ticker:event.ticker,currency:event.currency,startedAt:event.date,closedAt:null,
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
    return {...cycle,status,openOptions} satisfies Cycle;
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

export function wheelMetrics(cycle:Pick<Cycle,'shares'|'shareCost'|'netPremium'|'capital'|'startedAt'|'closedAt'>&{realizedStock?:number},now:number) {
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
