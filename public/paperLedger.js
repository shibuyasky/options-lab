// Cash, reserves and lot costs stay in integer cents. Lot quantities and locks are counted in individual shares.
const cents = amount => Math.round(amount * 100);
const dollars = amount => amount / 100;
const units = t => t.contracts * 100;
const proceeds = t => cents(t.strike) * units(t);
const credit = t => cents(t.bid * units(t));

import {allocate} from './profitAllocator.js';
import {sessionHours} from './components/sessionHours.js';
import {quotesFresh,calendarDays,expiryDays} from './components/optionMath.js';

// Vertical prices and risk limits use integer cents for the whole position.
export function vertical(draft,now=Date.now()) {
  const {legs,snapshot:chain,symbol}=draft;
  if (!chain || !Number.isFinite(chain.spot) || chain.spot<=0 || !['simulated','live'].includes(chain.dataSource) || chain.symbol!==symbol || !quotesFresh(chain,now) ||
      legs.length!==2 || draft.stock?.shares || calendarDays(chain.expiration,now)<=0) return null;
  const buy=legs.find(l=>l.side==='buy'), sell=legs.find(l=>l.side==='sell');
  if (!buy || !sell || !['CALL','PUT'].includes(buy.kind) || buy.kind!==sell.kind ||
      !(buy.strike>0 && sell.strike>buy.strike) || !Number.isSafeInteger(buy.qty) || buy.qty<1 || buy.qty!==sell.qty) return null;
  const kind=buy.kind, contracts=buy.qty, side=kind==='PUT'?chain.puts:chain.calls;
  for (const leg of legs) {
    const quote=side.find(q=>q.strike===leg.strike && q.kind===kind && q.expiration===chain.expiration);
    if (!quote || leg.expiration!==chain.expiration || (quote.multiplier??100)!==100 || leg.source!==chain.dataSource ||
        quote.bid!==leg.bid || quote.ask!==leg.ask || !(quote.bid>0 && quote.ask>=quote.bid) ||
        !quotesFresh({...chain,asOf:quote.quoteAt,retrievedAt:quote.quoteAt},now)) return null;
  }
  const units=contracts*100, width=(cents(sell.strike)-cents(buy.strike))*units;
  const cost=(cents(buy.ask)-cents(sell.bid))*units, mark=(cents(buy.bid)-cents(sell.ask))*units;
  const reserve=kind==='PUT'?width:0, loss=reserve+cost;
  if (![width,cost,mark,loss].every(Number.isSafeInteger) || loss<=0 || loss>=width || mark>cost) return null;
  const key=[symbol,kind,chain.expiration,buy.strike,sell.strike].join(' / ');
  return {key,ticker:symbol,kind,contracts,source:chain.dataSource,low:buy.strike,high:sell.strike,spot:chain.spot,cost,mark,reserve,loss};
}

/** `saved` is a value from save(). A damaged one throws, so it is never opened or overwritten as if it were valid. */
export function createPaperLedger(start = 100000, saved) {
  const {spreads, stockFills, journal, lots} = saved ? structuredClone(saved) : {spreads:[], stockFills:[], journal:[], lots:[]};
  let {cash, realized, closed, distributed} = saved ?? {cash:cents(start), realized:0, closed:0, distributed:0};
  const marks = new Map(saved?.marks.map(([ticker,{trade,...mark}]) => [ticker,{...mark,trade:journal[trade]}]));
  const market = new Map(saved?.market);
  for (const t of journal) if (t.cover) t.cover = t.cover.map(({lot,count}) => ({lot:lots[lot],count}));
  if (saved && (saved.v !== 1 || ![cash,realized,closed,distributed].every(Number.isSafeInteger) ||
      journal.some(t => t.cover?.some(c => !c.lot)) || lots.some(l => ![l.remaining,l.locked,l.basis].every(Number.isSafeInteger)))) throw Error('Saved Paper trades are damaged.');
  /** Plain JSON. Share lots and trades are shared between entries, so they are written as positions in their lists. */
  function save() {
    return {v:1, cash, realized, closed, distributed, spreads, stockFills, lots, market:[...market],
      marks:[...marks].map(([ticker,mark]) => [ticker,{...mark,trade:journal.indexOf(mark.trade)}]),
      journal:journal.map(t => t.cover ? {...t,cover:t.cover.map(({lot,count}) => ({lot:lots.indexOf(lot),count}))} : t)};
  }
  function markMarket({symbol,ticker,spot,dataSource,source,asOf,retrievedAt}) {
    const key = symbol ?? ticker;
    if (!key || !(spot > 0 && Number.isFinite(spot)) || ![asOf,retrievedAt].every(t=>Number.isFinite(Date.parse(t)))) return;
    const previous = market.get(key);
    if (Date.parse(previous?.asOf) > Date.parse(asOf)) return;
    if (Date.parse(previous?.asOf) === Date.parse(asOf) && source !== 'settlement' &&
        Date.parse(previous.retrievedAt) > Date.parse(retrievedAt)) return;
    market.set(key,{spot,source:dataSource ?? source,asOf,retrievedAt});
  }
  function snapshot() {
    const trades = journal.filter(t => !t.settlement);
    const positions = new Map();
    let reserved = 0, optionPnl = 0, liability = 0, value = 0, theta = 0;
    for (const lot of lots) {
      const {ticker, remaining, locked, basis, entry, carry} = lot;
      if (!remaining) continue;
      const h = positions.get(ticker) ?? {ticker, shares:0, lockedShares:0, available:0, cost:0, paid:0, premium:0, price:market.get(ticker)?.spot ?? dollars(marks.get(ticker).price)};
      h.shares += remaining;
      h.lockedShares += locked;
      h.available += remaining - locked;
      h.cost += basis * remaining;
      h.paid += entry * remaining;
      h.premium += (entry - basis) * remaining + carry;
      positions.set(ticker,h);
    }
    const holdings = [...positions.values()].map(({cost,paid,premium,...h}) => {
      value += cents(h.price) * h.shares;
      return {...h,coverBasis:eligibleStrikeFloor(h.ticker,1),available:Math.floor(h.available/100),basis:dollars(cost / h.shares),
        entry:dollars(paid / h.shares), collected:dollars(premium)}; // purchase price per share, and this cycle's premium
    });
    const missingBeta = new Set(positions.keys());
    for (const trade of trades) {
      const debit = Number.isFinite(trade.mark) ? cents(trade.mark) * units(trade) : credit(trade);
      liability += debit;
      optionPnl += credit(trade) - debit;
      if (trade.kind === 'PUT') reserved += proceeds(trade);
      if (Number.isFinite(trade.theta)) theta -= trade.theta * units(trade);
      missingBeta.add(trade.ticker);
    }
    for (const position of spreads) {
      if (position.closed) continue;
      reserved += position.reserve;
      liability -= position.mark;
      optionPnl += position.mark-position.cost;
    }
    return {stockFills:[...stockFills],spreads:[...spreads],cash:dollars(cash), power:dollars(cash-reserved), reserved:dollars(reserved), value:dollars(value),
      optionPnl:dollars(optionPnl), net:dollars(cash+value-liability), liability:dollars(liability), realized:dollars(realized), distributed:dollars(distributed), sweep:dollars(Math.max(0,Math.min(realized,closed)-distributed)),
      pnl:dollars(cash+value-liability-cents(start)), delta:0, theta, missingBeta:[...missingBeta],
      holdings, trades, journal:[...journal], market, markMarket, coverLots, eligibleStrikeFloor};
  }

  // Find the cheapest qualifying strike without changing FIFO settlement order.
  function eligibleStrikeFloor(ticker, contracts) {
    if (!Number.isSafeInteger(contracts) || contracts < 1) return null;
    let needed = contracts * 100;
    const free = lots.filter(l => l.ticker === ticker && l.remaining > l.locked);
    for (const lot of free.sort((a,b) => a.basis - b.basis)) {
      needed -= lot.remaining - lot.locked;
      if (needed <= 0) return dollars(lot.basis);
    }
    return null;
  }

  function coverLots(ticker, strike, contracts) {
    if (!Number.isSafeInteger(contracts) || contracts < 1 || !(strike > 0 && Number.isFinite(strike))) return null;
    const cover = [];
    let needed = contracts*100;
    for (const lot of lots) {
      if (lot.ticker !== ticker || lot.basis > cents(strike)) continue;
      const count = Math.min(needed,lot.remaining-lot.locked);
      if (count) cover.push({lot,count});
      needed -= count;
      if (!needed) return cover;
    }
    return null;
  }

  function record(input) {
    const t = {...input,contracts:input.contracts ?? 1};
    if (!t.id || !t.ticker || t.settlement || journal.some(x => x.id === t.id) ||
        !Number.isSafeInteger(t.contracts) || t.contracts < 1 || (t.multiplier ?? 100) !== 100 ||
        ![t.strike,t.bid].every(n => Number.isFinite(n) && n > 0) ||
        !Number.isSafeInteger(proceeds(t)) || !Number.isSafeInteger(credit(t)) ||
        Math.abs(cents(t.strike) - t.strike*100) > 1e-7 || Math.abs(cents(t.bid) - t.bid*100) > 1e-7) return false;
    if (t.kind === 'PUT') {
      if (t.bid >= t.strike || cents(snapshot().power) < proceeds(t)) return false;
    } else if (t.kind === 'CALL') {
      // Reserve specific shares now, so a later assignment cannot change their cost.
      t.cover = coverLots(t.ticker,t.strike,t.contracts);
      if (!t.cover) return false;
      for (const {lot,count} of t.cover) lot.locked += count;
    } else return false;
    cash += credit(t);
    markMarket({...t,symbol:t.ticker});
    journal.unshift(t);
    return true;
  }

  /** Some contracts of an open trade as their own entry. Shares reserved last go first, so the rest keeps the lots a smaller sale would hold. */
  function split(t, contracts) {
    const part = {...t,id:t.id+'.'+(journal.filter(x => x.partOf === t.id).length+1),partOf:t.id,contracts};
    if (t.cyclePnl) part.cyclePnl = Math.round(t.cyclePnl*contracts/t.contracts);
    if (t.cover) {
      let needed = units(part);
      part.cover = [];
      for (const {lot,count} of [...t.cover].reverse()) {
        const taken = Math.min(needed,count);
        if (taken) part.cover.unshift({lot,count:taken});
        needed -= taken;
      }
    }
    return part;
  }

  // Validate the entire exchange before writing cash, lots or either journal entry. `contracts` buys back only part of the trade.
  function close(id, ask, date, replacement, contracts) {
    const held = journal.find(t => t.id === id && !t.settlement);
    if (!held || (contracts != null && (!Number.isSafeInteger(contracts) || contracts < 1 || contracts > held.contracts))) return false;
    const partial = contracts != null && contracts < held.contracts;
    if (partial && replacement) return false;
    const old = partial ? split(held,contracts) : held;
    const price = n => Number.isFinite(n) && n > 0 && Number.isSafeInteger(cents(n)) && Math.abs(n*100-cents(n)) < 1e-7;
    // An expired contract has no quote. It leaves at zero, and only settle() decides that it ended worthless.
    const lapsed = ask === 0 && !replacement && !partial && date > old.expiration;
    if (!lapsed && (!price(ask) || (old.mark != null && old.mark !== ask))) return false;
    const debit = cents(ask)*units(old);
    if (!Number.isSafeInteger(debit)) return false;
    if (old.kind === 'CALL' && old.cover.some(({lot,count}) => lot.locked < count || lot.remaining < lot.locked)) return false;
    let next;
    if (replacement) {
      const r = replacement;
      if (!r.id || r.ticker !== old.ticker || r.kind !== old.kind || r.settlement ||
          (r.contracts ?? old.contracts) !== old.contracts || (r.multiplier ?? 100) !== 100 ||
          !price(r.strike) || !price(r.bid) || !price(r.ask) || r.ask < r.bid ||
          !(Date.parse(r.expiration) > Date.parse(old.expiration)) ||
          (r.kind === 'CALL' ? !validCallRoll(old,r.strike) : r.bid >= r.strike) ||
          journal.some(t => t.id === r.id || (!t.settlement && t.ticker === r.ticker && t.kind === r.kind &&
            t.strike === r.strike && t.expiration === r.expiration))) return false;
      next = {...r,contracts:old.contracts,opened:date,mark:r.ask,markAt:r.quoteAt,
        review:old.review,profit:old.profit,rolledFrom:id};
      if (![credit(next),proceeds(next),cents(next.ask)*units(next)].every(Number.isSafeInteger)) return false;
      if (old.kind === 'CALL') next.cover = old.cover;
    }
    const after = cash - debit + (next ? credit(next) : 0);
    const reserved = cents(snapshot().reserved) - (old.kind === 'PUT' ? proceeds(old) : 0)
      + (next?.kind === 'PUT' ? proceeds(next) : 0);
    if (!Number.isSafeInteger(after) || !Number.isSafeInteger(reserved) || after < reserved) return false;
    const pnl = credit(old)-debit;
    if (!Number.isSafeInteger(realized+pnl)) return false;
    old.settlement = Object.freeze({type:next ? 'Rolled' : lapsed ? 'Expired' : 'Closed',date,amount:dollars(debit),pnl:dollars(pnl),rolledTo:next?.id});
    if (partial) {
      held.contracts -= contracts;
      if (held.cyclePnl) held.cyclePnl -= old.cyclePnl;
      if (held.cover) held.cover = held.cover.map(({lot,count}) => ({lot,count:count-(old.cover.find(c => c.lot === lot)?.count ?? 0)})).filter(c => c.count);
      journal.splice(journal.indexOf(held)+1,0,old);
    }
    if (next) journal.unshift(next);
    else if (old.kind === 'CALL') for (const {lot,count} of old.cover) lot.locked -= count;
    cash = after;
    realized += pnl;
    if (next) next.cyclePnl = (old.cyclePnl ?? 0)+pnl;
    else if (old.kind === 'CALL') {
      // The cycle is still open: call profit counts as closed only when the covered shares leave.
      let left = (old.cyclePnl ?? 0)+pnl, shares = units(old);
      for (const {lot,count} of old.cover) {
        const part = Math.round(left*count/shares);
        lot.carry += part;
        left -= part;
        shares -= count;
      }
    } else closed += (old.cyclePnl ?? 0)+pnl;
    return old.settlement;
  }

  /** Settles an expired short contract from the stock's closing price on expiration day. */
  function settle(id, price, date) {
    const t = journal.find(entry => entry.id === id && !entry.settlement);
    if (!t || !(price > 0 && Number.isFinite(price)) || date <= t.expiration) return false;
    if (t.kind === 'CALL') return price > t.strike ? assign(id,date) : close(id,0,date);
    if (price >= t.strike) return close(id,0,date);
    // The input is an equity close, even when options trade another 15 minutes.
    const day = Date.parse(t.expiration);
    const session = sessionHours(day);
    if (!session) return false;
    const closeAt = new Date(Math.round(expiryDays(t.expiration,0) * 86_400_000)).toISOString();
    const event = assign(id,date);
    if (event) markMarket({ticker:t.ticker,spot:price,source:'settlement',asOf:closeAt,retrievedAt:closeAt});
    return event;
  }
  /** Same for a long option or vertical spread, which settles at its intrinsic value. */
  function settleSpread(p, price, date) {
    if (!spreads.includes(p) || p.closed || !(price > 0 && Number.isFinite(price)) || date <= p.expiration) return false;
    const worth = strike => Math.max(0, p.kind === 'CALL' ? cents(price)-cents(strike) : cents(strike)-cents(price));
    endSpread(p, (worth(p.low) - (p.long ? 0 : worth(p.high)))*100*p.contracts, Date.now());
    return true;
  }
  function endSpread(p, mark, now) {
    const pnl = mark-p.cost;
    Object.assign(p,{closed:true,closedAt:new Date(now).toISOString(),mark,pnl:dollars(pnl)});
    cash += mark;
    realized += pnl;
    closed += pnl;
  }

  function assign(id, date) {
    const t = journal.find(entry => entry.id === id && !entry.settlement);
    if (!t) return false;
    const amount = proceeds(t);
    const event = {date,shares:units(t),amount:dollars(amount)};
    if (t.kind === 'PUT') {
      if (cash < amount || !Number.isFinite(t.spot) || t.spot <= 0) return false;
      const basis = cents(t.strike) - cents(t.bid);
      cash -= amount;
      const previous = marks.get(t.ticker);
      const at = Date.parse(t.asOf) || 0;
      if (!previous || at > previous.at || (at === previous.at && journal.indexOf(t) < journal.indexOf(previous.trade))) {
        marks.set(t.ticker,{at,trade:t,price:cents(t.spot)});
      }
      lots.push({ticker:t.ticker,remaining:units(t),locked:0,carry:t.cyclePnl ?? 0,basis,entry:cents(t.strike)});
      Object.assign(event,{type:'Assigned',basis:dollars(basis)});
    } else {
      if (t.cover.some(({lot,count}) => lot.locked < count || lot.remaining < count)) return false;
      let stock = amount, premium = credit(t);
      for (const {lot,count} of t.cover) {
        stock -= lot.entry * count;
        premium += (lot.entry - lot.basis) * count;
        releaseCarry(lot,count);
        lot.remaining -= count;
        lot.locked -= count;
      }
      cash += amount;
      if (!lots.some(lot => lot.ticker === t.ticker && lot.remaining)) marks.delete(t.ticker);
      realized += stock + premium;
      closed += stock + premium + (t.cyclePnl ?? 0);
      Object.assign(event,{type:'Called away',stock:dollars(stock),premium:dollars(premium),pnl:dollars(stock+premium)});
    }
    t.settlement = Object.freeze(event);
    return t.settlement;
  }
  function releaseCarry(lot,count) {
    const carry = Math.round(lot.carry*count/lot.remaining);
    lot.carry -= carry;
    closed += carry;
  }

  function stock(ticker,quantity,price,budget) {
    const before=realized, unit = cents(price), amount = unit*quantity;
    if (typeof ticker !== 'string' || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker) ||
        !Number.isSafeInteger(quantity) || !quantity || !Number.isFinite(price) || unit<=0 ||
        !Number.isSafeInteger(amount) || !Number.isSafeInteger(cash-amount)) return false;
    if (quantity>0) {
      if (amount>cents(snapshot().power)) return false;
      if (budget!=null) {
        const committed=spreads.filter(p=>!p.closed&&!p.long).reduce((n,p)=>n+p.loss,0);
        if (ticker!=='SPY'||!Number.isFinite(budget)||amount>cents(budget)||amount+committed>cents(snapshot().sweep)) return false;
        distributed+=amount;
      }
      lots.push({ticker,remaining:quantity,locked:0,entry:unit,basis:unit,carry:0});
    } else {
      const free = lots.filter(l=>l.ticker===ticker && l.remaining>l.locked);
      let needed = -quantity;
      if (free.reduce((sum,l)=>sum+l.remaining-l.locked,0)<needed) return false;
      for (const lot of free) {
        const count = Math.min(needed,lot.remaining-lot.locked);
        const gain = (unit-lot.basis)*count;
        realized += gain;
        closed += gain;
        releaseCarry(lot,count);
        lot.remaining -= count;
        needed -= count;
        if (!needed) break;
      }
    }
    cash -= amount;
    const time = new Date().toISOString();
    stockFills.unshift({ticker,quantity,pnl:quantity<0?dollars(realized-before):null,price:dollars(unit),confirmedAt:time});
    markMarket({ticker,spot:dollars(unit),asOf:time,retrievedAt:time,source:'simulated'});
    return true;
  }
  function spread(draft,preset,now=Date.now()) {
    let quote=vertical(draft,now);
    const {legs,snapshot:chain,symbol}=draft;
    if (legs.length===1 && chain && symbol===chain.symbol && quotesFresh(chain,now) &&
        ['live','simulated'].includes(chain.dataSource) && calendarDays(chain.expiration,now)>0) {
      const {kind,strike,qty:contracts,side}=legs[0];
      const row=(kind==='CALL'?chain.calls:chain.puts)?.find(r=>r.kind===kind && r.strike===strike && r.expiration===chain.expiration);
      if (!row || row.multiplier!==100 || side!=='buy' || !(row.ask>0 && row.bid>=0 && row.bid<=row.ask) ||
          !Number.isSafeInteger(contracts) || contracts<1 || !quotesFresh({...chain,asOf:row.quoteAt,retrievedAt:row.quoteAt},now)) return false;
      const cost=cents(row.ask)*contracts*100;
      if (!Number.isSafeInteger(cost) || cost<=0) return false;
      quote={key:[symbol,kind,chain.expiration,strike].join(' / '),ticker:symbol,long:true,low:strike,
        kind,contracts,source:chain.dataSource,spot:chain.spot,cost,mark:cents(row.bid)*contracts*100,reserve:0,loss:cost};
    }
    if (!quote) return false;
    const current=spreads.find(p=>!p.closed && p.key===quote.key);
    if (current) {
      if (current.source!==quote.source || current.contracts!==quote.contracts ||
          cash+quote.mark<cents(snapshot().reserved)-current.reserve) return false;
      endSpread(current,quote.mark,now);
      return true;
    }
    const account=snapshot();
    if (quote.loss>cents(account.power)) return false;
    if (!quote.long) {
    const budget=allocate(account,preset,draft.ivRank)[quote.kind==='CALL'?2:3];
    const committed=spreads.filter(p=>!p.closed && !p.long && p.kind===quote.kind).reduce((sum,p)=>sum+p.loss,0);
    const total=spreads.filter(p=>!p.closed && !p.long).reduce((sum,p)=>sum+p.loss,0);
    if (quote.loss+total>cents(account.sweep) || quote.loss+committed>cents(budget)) return false;
    }
    quote.expiration=chain.expiration;
    quote.confirmedAt=new Date(now).toISOString();
    cash-=quote.cost;
    spreads.push(quote);
    return true;
  }
  return {record,assign,snapshot,coverLots,eligibleStrikeFloor,close,stock,spread,settle,settleSpread,save};
}

export function validCallRoll(trade, strike) {
  return strike >= trade.strike && trade.cover.every(({lot}) => cents(strike) >= lot.entry);
}
