// Cash, reserves and lot costs stay in integer cents. Lots count shares; a short call locks 100 shares per contract.
// Session-only simulation: nothing here calls an order API.
const cents = amount => Math.round(amount * 100);
const dollars = amount => amount / 100;
const units = t => t.contracts * 100;
const proceeds = t => cents(t.strike) * units(t);
const credit = t => cents(t.bid * units(t));
const price = n => Number.isFinite(n) && n > 0 && Number.isSafeInteger(cents(n)) && Math.abs(n*100-cents(n)) < 1e-7;
export const SPREADS = ['bull-call-spread','bull-put-spread'];
// Per-share cents: signed entry cash (credit positive), width, and the most the position can lose.
export function spreadTerms({strategy,long,short}) {
  if (!SPREADS.includes(strategy) || ![long?.strike,long?.ask,short?.strike,short?.bid].every(price)) return null;
  const call = strategy === 'bull-call-spread';
  const width = call ? cents(short.strike) - cents(long.strike) : cents(short.strike) - cents(long.strike);
  const net = cents(short.bid) - cents(long.ask);
  if (width <= 0 || (call ? !(net < 0 && -net < width) : !(net > 0 && net < width))) return null;
  return {call,width,net,maxLoss:call ? -net : width - net,maxProfit:call ? width + net : net};
}
// What closing costs per share at expiry with the underlying at `spot` (negative: the spread pays out).
export function spreadExpiryCost(t, spot) {
  const {call,width} = spreadTerms(t);
  const k = cents(call ? t.long.strike : t.short.strike), s = cents(spot);
  return call ? -Math.min(width,Math.max(0,s-k)) : Math.min(width,Math.max(0,k-s));
}

export function createPaperLedger(start = 100000) {
  const journal = [], lots = [], marks = new Map();
  let cash = cents(start), realized = 0;
  const market = new Map();
  function markMarket({symbol,ticker,spot,dataSource,source,asOf,retrievedAt}) {
    const key = symbol ?? ticker;
    if (!key || !(spot > 0 && Number.isFinite(spot)) || ![asOf,retrievedAt].every(t=>Number.isFinite(Date.parse(t)))) return;
    if (Date.parse(market.get(key)?.retrievedAt) > Date.parse(retrievedAt)) return;
    market.set(key,{spot,source:dataSource ?? source,asOf,retrievedAt});
  }
  function snapshot() {
    const open = journal.filter(t => !t.settlement);
    const trades = open.filter(t => t.kind === 'PUT' || t.kind === 'CALL'), spreads = open.filter(t => t.kind === 'SPREAD');
    const positions = new Map();
    let reserved = 0, optionPnl = 0, liability = 0, value = 0, theta = 0;
    for (const lot of lots) {
      const {ticker, remaining, locked, basis} = lot;
      if (!remaining) continue;
      const h = positions.get(ticker) ?? {ticker, shares:0, unlocked:0, locked:0, cost:0, price:market.get(ticker)?.spot ?? dollars(marks.get(ticker).price)};
      h.shares += remaining;
      h.unlocked += remaining - locked;
      h.locked += locked;
      h.cost += basis * remaining;
      if (remaining > locked) h.coverBasis = Math.min(h.coverBasis ?? Infinity, dollars(basis));
      positions.set(ticker,h);
    }
    // `available` stays in covered-call contracts: whole 100-share blocks that no short call holds.
    const holdings = [...positions.values()].map(({cost,...h}) => {
      value += cents(h.price) * h.shares;
      return {...h,available:Math.floor(h.unlocked/100),basis:dollars(cost / h.shares)};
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
    for (const t of spreads) {
      // Cost to close per share: a credit spread owes its credit back, a debit spread is worth its debit (negative cost).
      const close = Number.isFinite(t.markCost) ? t.markCost : t.net;
      liability += close * units(t);
      optionPnl += (t.net - close) * units(t);
      reserved += t.reserve;
      missingBeta.add(t.ticker);
    }
    return {cash:dollars(cash), power:dollars(cash-reserved), reserved:dollars(reserved), value:dollars(value),
      optionPnl:dollars(optionPnl), net:dollars(cash+value-liability), liability:dollars(liability), realized:dollars(realized),
      pnl:dollars(cash+value-liability-cents(start)), delta:0, theta, missingBeta:[...missingBeta],
      holdings, trades, spreads, journal:[...journal], market, markMarket, coverLots};
  }

  function coverLots(ticker, strike, contracts) {
    if (!Number.isSafeInteger(contracts) || contracts < 1 || !(strike > 0 && Number.isFinite(strike))) return null;
    const cover = [];
    let shares = contracts * 100;
    for (const lot of lots) {
      if (lot.ticker !== ticker || lot.basis > cents(strike)) continue;
      const count = Math.min(shares,lot.remaining-lot.locked);
      if (count) cover.push({lot,count});
      shares -= count;
      if (!shares) return cover;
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

  // Validate the entire exchange before writing cash, lots or either journal entry.
  function close(id, ask, date, replacement) {
    const old = journal.find(t => t.id === id && !t.settlement);
    if (!old || !price(ask) || (old.mark != null && old.mark !== ask)) return false;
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
          (r.kind === 'CALL' ? r.strike < old.strike : r.bid >= r.strike) ||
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
    old.settlement = Object.freeze({type:next ? 'Rolled' : 'Closed',date,amount:dollars(debit),pnl:dollars(pnl),rolledTo:next?.id});
    if (next) journal.unshift(next);
    else if (old.kind === 'CALL') for (const {lot,count} of old.cover) lot.locked -= count;
    cash = after;
    realized += pnl;
    return old.settlement;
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
      lots.push({ticker:t.ticker,remaining:units(t),locked:0,basis,entry:cents(t.strike)});
      Object.assign(event,{type:'Assigned',basis:dollars(basis)});
    } else {
      if (t.cover.some(({lot,count}) => lot.locked < count || lot.remaining < count)) return false;
      let stock = amount, premium = credit(t);
      for (const {lot,count} of t.cover) {
        stock -= lot.entry * count;
        premium += (lot.entry - lot.basis) * count;
        lot.remaining -= count;
        lot.locked -= count;
      }
      cash += amount;
      if (!lots.some(lot => lot.ticker === t.ticker && lot.remaining)) marks.delete(t.ticker);
      realized += stock + premium;
      Object.assign(event,{type:'Called away',stock:dollars(stock),premium:dollars(premium),pnl:dollars(stock+premium)});
    }
    t.settlement = Object.freeze(event);
    return t.settlement;
  }
  const fresh = id => id && !journal.some(t => t.id === id);
  const shareCount = n => Number.isSafeInteger(n) && n > 0;
  function setMark(ticker, at, value) {
    const previous = marks.get(ticker);
    if (!previous || at >= previous.at) marks.set(ticker,{at,trade:null,price:value});
  }

  // Buy shares at `price`: a new FIFO lot whose basis and entry are the fill price.
  function buyShares({id,ticker,shares,price:fill,date,source,provider,asOf,confirmedAt}) {
    if (!fresh(id) || !ticker || !shareCount(shares) || !price(fill)) return false;
    const cost = cents(fill) * shares;
    if (!Number.isSafeInteger(cost) || cost > cash - cents(snapshot().reserved)) return false;
    cash -= cost;
    lots.push({ticker,remaining:shares,locked:0,basis:cents(fill),entry:cents(fill)});
    setMark(ticker,Date.parse(asOf) || Date.now(),cents(fill));
    const entry = {id,kind:'STOCK',side:'BUY',ticker,shares,price:fill,opened:date,source,provider,asOf,confirmedAt,
      settlement:Object.freeze({type:'Bought shares',date,shares,amount:dollars(cost)})};
    journal.unshift(entry);
    return entry.settlement;
  }

  // Sell unlocked shares oldest lot first. Shares a short call holds never sell.
  function sellShares({id,ticker,shares,price:fill,date,source,provider,asOf,confirmedAt}) {
    if (!fresh(id) || !shareCount(shares) || !price(fill)) return false;
    const open = lots.filter(lot => lot.ticker === ticker && lot.remaining > lot.locked);
    if (open.reduce((n,lot) => n + lot.remaining - lot.locked,0) < shares) return false;
    let left = shares, pnl = 0;
    for (const lot of open) {
      const count = Math.min(left,lot.remaining-lot.locked);
      pnl += (cents(fill) - lot.basis) * count;
      lot.remaining -= count;
      left -= count;
      if (!left) break;
    }
    const amount = cents(fill) * shares;
    cash += amount;
    realized += pnl;
    if (!lots.some(lot => lot.ticker === ticker && lot.remaining)) marks.delete(ticker);
    else setMark(ticker,Date.parse(asOf) || Date.now(),cents(fill));
    const entry = {id,kind:'STOCK',side:'SELL',ticker,shares,price:fill,opened:date,source,provider,asOf,confirmedAt,
      settlement:Object.freeze({type:'Sold shares',date,shares,amount:dollars(amount),pnl:dollars(pnl)})};
    journal.unshift(entry);
    return entry.settlement;
  }

  // Two legs open together: a bull call pays its debit; a bull put takes its credit and reserves its max loss.
  function openSpread(input) {
    const t = {...input,kind:'SPREAD',contracts:input.contracts ?? 1};
    const terms = spreadTerms(t);
    if (!fresh(t.id) || !t.ticker || !terms || !Number.isSafeInteger(t.contracts) || t.contracts < 1 ||
        !(Date.parse(t.expiration) > 0) || t.settlement) return false;
    const n = units(t), reserve = terms.call ? 0 : terms.maxLoss * n;
    if (cash - cents(snapshot().reserved) + Math.min(0,terms.net) * n - reserve < 0) return false;
    Object.assign(t,{net:terms.net,reserve,maxLoss:dollars(terms.maxLoss * n),maxProfit:dollars(terms.maxProfit * n)});
    cash += terms.net * n;
    journal.unshift(t);
    return t;
  }

  // Close both legs at one net price per share: positive pays to close, negative receives.
  function closeSpread(id, cost, date, type = 'Closed') {
    const t = journal.find(x => x.id === id && x.kind === 'SPREAD' && !x.settlement);
    if (!t || !Number.isSafeInteger(cost) || Math.abs(cost) > spreadTerms(t).width) return false;
    const n = units(t), pnl = (t.net - cost) * n;
    if (cash - cost * n < cents(snapshot().reserved) - t.reserve) return false;
    cash -= cost * n;
    realized += pnl;
    t.settlement = Object.freeze({type,date,amount:dollars(cost * n),pnl:dollars(pnl)});
    return t.settlement;
  }
  const expireSpread = (id, spot, date) => {
    const t = journal.find(x => x.id === id && x.kind === 'SPREAD' && !x.settlement);
    return t && price(spot) ? closeSpread(id,spreadExpiryCost(t,spot),date,'Expired') : false;
  };
  return {record,assign,snapshot,coverLots,close,buyShares,sellShares,openSpread,closeSpread,expireSpread};
}
