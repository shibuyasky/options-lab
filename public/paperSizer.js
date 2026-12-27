/** Dollars an open Paper spread or long option is worth at expiration. The cash reserve is not included. */
export const spreadValue = (p,spot) => p.contracts*100*(p.long ? Math.max(0,(spot-p.low)*(p.kind==='CALL'?1:-1)) :
  Math.max(p.low,Math.min(p.high,spot))-(p.kind==='CALL'?p.low:p.high));

/** Dollars already tied to a ticker: its shares, short put collateral and open spread risk. */
const tickerExposure = (ticker,account) => account.holdings.reduce((sum,h)=>sum+(h.ticker===ticker ? h.shares*h.price : 0),0) +
  account.trades.reduce((sum,t)=>sum+(t.ticker===ticker && t.kind==='PUT' ? t.strike*100*t.contracts : 0),0) +
  (account.spreads ?? []).reduce((sum,p)=>sum+(!p.closed && p.ticker===ticker ? p.loss/100 : 0),0);

export function sizeContracts(row,account) {
  const held = account.holdings.find(h=>h.ticker===row.ticker);
  if (row.kind==='CALL') {
    let count = held?.available ?? 0;
    while (count && !account.coverLots(row.ticker,row.strike,count)) count--;
    return {count,reason:'unlocked lots at or below strike'};
  }
  const exposure = tickerExposure(row.ticker,account);
  const cap = account.net*.2-exposure, buffer = account.power-account.net*.1;
  const count = Math.floor(Math.min(cap,buffer)/(row.strike*100));
  const share = n => n+' = '+(100*(exposure+n*row.strike*100)/account.net).toFixed(1)+'% of net', safe = Number.isSafeInteger(count) ? Math.max(0,count) : 0;
  return {count:safe,reason:(cap<=buffer ? '20% ticker target' : '10% cash buffer')+
    (account.net>0 && row.strike>0 ? ' · '+(safe ? share(safe)+' · ' : '')+share(safe+1) : '')};
}

/** Shares to buy under the same 20% ticker target and 10% cash buffer: whole 100-share lots when one fits, else the odd lot. */
export function sizeShares(ticker,price,account) {
  const held = account.holdings.find(h=>h.ticker===ticker);
  const room = Math.min(account.net*.2-tickerExposure(ticker,account),account.power-account.net*.1);
  const fits = price>0 ? Math.max(0,Math.floor(room/price+1e-9)) : 0, count = Math.floor(fits/100)*100 || fits;
  const free = held ? held.shares-held.lockedShares : 0;
  return {count,calls:Math.floor((free+count)/100)-Math.floor(free/100)};
}

export function stress(account,shock) {
  let cash=account.cash, value=0, assigned=0, called=0;
  for (const h of account.holdings) value+=h.shares*h.price*(1+shock);
  for (const t of account.trades) {
    const spot=(account.market.get(t.ticker)?.spot ?? t.latest?.spot ?? t.spot)*(1+shock);
    const shares=t.contracts*100;
    if (t.kind==='PUT' && spot<t.strike) {
      assigned+=t.contracts;
      cash-=shares*t.strike;
      value+=shares*spot;
    } else if (t.kind==='CALL' && spot>t.strike) {
      called+=t.contracts;
      cash+=shares*t.strike;
      value-=shares*spot;
    }
  }
  for (const p of account.spreads ?? []) {
    if (p.closed) continue;
    const spot=(account.market.get(p.ticker)?.spot ?? p.spot)*(1+shock);
    cash+=spreadValue(p,spot);
  }
  return {net:cash+value,assigned,called,shortfall:Math.max(0,-cash)};
}
