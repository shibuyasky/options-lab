import {contractReturnPct, return30dPct, spreadPct, wheelScore} from './components/wheelScore.js';

const shares = r => (r.contracts ?? 1)*100;
const basis = r => r.kind === 'PUT' ? r.strike : r.spot;
export const committed = r => basis(r)*shares(r);

export function decisionMetrics(r,dte) {
  const term = contractReturnPct(r.bid,basis(r));
  const monthly = return30dPct(r.bid,basis(r),dte);
  const spread = spreadPct(r.bid,r.ask);
  const rating = wheelScore({absDelta:Math.abs(r.delta),return30dPct:monthly,spreadPct:spread,
    volume:r.volume,openInterest:r.openInterest});
  const points = rating.parts.liquidity;
  const confidence = ![spread,r.volume,r.openInterest].every(Number.isFinite) ? 'Unknown' :
    r.volume < 1 || r.openInterest < 10 || spread > 20 ? 'Low' :
    points >= 17 && spread < 10 ? 'High' : points >= 10 ? 'Moderate' : 'Low';
  return {term,monthly,spread,confidence,score:r.score ?? rating.score};
}

export function portfolioImpact(r,account) {
  if (!account?.trades || !account.holdings) return null;
  const {power,trades,holdings} = account;
  const holding = holdings.find(h=>h.ticker === r.ticker);
  const owned = holding?.shares ?? 0;
  const spot = account.market?.get(r.ticker)?.spot ?? r.spot;
  const net = account.net + owned*(spot-(holding?.price ?? spot));
  const same = trades.filter(t=>t.ticker === r.ticker);
  const put = r.kind === 'PUT';
  const reserve = put ? committed(r) : 0;
  const assignment = trades.reduce((sum,t)=>sum+(t.kind === 'PUT' ? committed(t) : 0),reserve);
  // Full assignment: puts add shares; every short call (each backed by owned lots) delivers its shares.
  const assignedShares = same.reduce((n,t)=>n+(t.kind === 'PUT' ? 1 : -1)*shares(t),owned+(put ? 1 : -1)*shares(r));
  const pct = value => net > 0 ? 100*value/net : null;
  const concentration = pct(Math.max(0,assignedShares)*spot);
  const remaining = power-reserve+Math.round(r.bid*100)*(r.contracts ?? 1);
  // Relative to current equity: replace existing short liabilities with intrinsic.
  // Only the proposed trade contributes a new premium.
  function shock(drop) {
    const price = spot*(1-drop);
    const change = (t,mark) => shares(t)*(mark-Math.max(0,t.kind === 'PUT' ? t.strike-price : price-t.strike));
    const pnl = same.reduce((sum,t)=>sum+change(t,t.mark ?? t.bid),change(r,r.bid)-owned*spot*drop);
    return Math.round(pnl*100)/100;
  }
  const warnings = [];
  if (concentration >= 25) warnings.push('High concentration');
  if (put && power < reserve) warnings.push('Insufficient cash');
  else if (put && remaining < net*.1) warnings.push('Tight collateral');
  if (!put && (account.coverLots ? !account.coverLots(r.ticker,r.strike,r.contracts ?? 1) : owned < shares(r))) warnings.push('Shares required');
  return {allocation:pct(put ? reserve : shares(r)*spot),concentration,assignment,remaining,
    down10:shock(.1),down20:shock(.2),warnings};
}
