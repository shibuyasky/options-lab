// Cash, reserves and lot costs stay in integer cents. Each lot unit represents 100 shares.
const cents = amount => Math.round(amount * 100);
const dollars = amount => amount / 100;
const units = t => t.contracts * 100;
const proceeds = t => cents(t.strike) * units(t);
const credit = t => cents(t.bid * units(t));

export function createPaperLedger(start = 100000) {
  const journal = [], lots = [], marks = new Map();
  let cash = cents(start), realized = 0;
  function snapshot() {
    const trades = journal.filter(t => !t.settlement);
    const positions = new Map();
    let reserved = 0, liability = 0, value = 0, theta = 0;
    for (const lot of lots) {
      const {ticker, remaining, locked, basis} = lot;
      if (!remaining) continue;
      const h = positions.get(ticker) ?? {ticker, shares:0, available:0, cost:0, price:dollars(marks.get(ticker).price)};
      h.shares += remaining * 100;
      h.available += remaining - locked;
      h.cost += basis * remaining * 100;
      if (remaining > locked) h.coverBasis = Math.max(h.coverBasis ?? 0, dollars(basis));
      positions.set(ticker,h);
    }
    const holdings = [...positions.values()].map(({cost,...h}) => {
      value += cents(h.price) * h.shares;
      return {...h,basis:dollars(cost / h.shares)};
    });
    const missingBeta = new Set(positions.keys());
    for (const trade of trades) {
      liability += credit(trade);
      if (trade.kind === 'PUT') reserved += proceeds(trade);
      if (Number.isFinite(trade.theta)) theta -= trade.theta * units(trade);
      missingBeta.add(trade.ticker);
    }
    return {cash:dollars(cash), power:dollars(cash-reserved), reserved:dollars(reserved), value:dollars(value),
      net:dollars(cash+value-liability), liability:dollars(liability), realized:dollars(realized),
      pnl:dollars(cash+value-liability-cents(start)), delta:0, theta, missingBeta:[...missingBeta],
      holdings, trades, journal:[...journal]};
  }

  function coverLots(ticker, strike, contracts) {
    const cover = [];
    for (const lot of lots) {
      if (lot.ticker !== ticker || lot.basis > cents(strike)) continue;
      const count = Math.min(contracts,lot.remaining-lot.locked);
      if (count) cover.push({lot,count});
      contracts -= count;
      if (!contracts) return cover;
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
    journal.unshift(t);
    return true;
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
      lots.push({ticker:t.ticker,remaining:t.contracts,locked:0,basis,entry:cents(t.strike)});
      Object.assign(event,{type:'Assigned',basis:dollars(basis)});
    } else {
      if (t.cover.some(({lot,count}) => lot.locked < count || lot.remaining < count)) return false;
      let stock = amount, premium = credit(t);
      for (const {lot,count} of t.cover) {
        stock -= lot.entry * count * 100;
        premium += (lot.entry - lot.basis) * count * 100;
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
  return {record,assign,snapshot,coverLots};
}
