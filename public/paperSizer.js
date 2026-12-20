/** Dollars an open Paper spread or long option is worth at expiration. The cash reserve is not included. */
export const spreadValue = (p,spot) => p.contracts*100*(p.long ? Math.max(0,(spot-p.low)*(p.kind==='CALL'?1:-1)) :
  Math.max(p.low,Math.min(p.high,spot))-(p.kind==='CALL'?p.low:p.high));

export function sizeContracts(row,account) {
  const held = account.holdings.find(h=>h.ticker===row.ticker);
  if (row.kind==='CALL') {
    let count = held?.available ?? 0;
    while (count && !account.coverLots(row.ticker,row.strike,count)) count--;
    return {count,reason:'unlocked lots at or below strike'};
  }
  const exposure = (held ? held.shares*held.price : 0) + account.trades.reduce((sum,t)=>
    sum+(t.ticker===row.ticker && t.kind==='PUT' ? t.strike*100*t.contracts : 0),0) +
    (account.spreads ?? []).reduce((sum,p)=>sum+(!p.closed && p.ticker===row.ticker ? p.loss/100 : 0),0);
  const cap = account.net*.2-exposure, buffer = account.power-account.net*.1;
  const count = Math.floor(Math.min(cap,buffer)/(row.strike*100));
  return {count:Number.isSafeInteger(count) ? Math.max(0,count) : 0,reason:cap<=buffer ? '20% ticker target' : '10% cash buffer'};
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
