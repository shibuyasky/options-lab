import {calendarDays,marketDay,quotesFresh,QUOTE_MAX_AGE_MS,CLOCK_SKEW_MS} from './components/optionMath.js';

export function chainContract(chain, contract, kind) {
  return {...contract, kind, ticker:chain.symbol, spot:chain.spot, source:chain.dataSource,
    provider:chain.provider, asOf:chain.asOf, retrievedAt:chain.retrievedAt};
}

export const defaults = {low:5, high:10, from:0, to:45, minDays:1, maxDelta:0.30, spread:20, oi:10, volume:1};
export const cspSymbol = prompt => {
  if (!/\b(csp[s]?|cash[- ]secured puts?)\b/i.test(prompt ?? '')) return null;
  return (prompt.match(/\b(?:on|for|ticker)\s+\$?([a-z][a-z0-9.-]{0,14})(?=\s|$|[?!,])/i)?.[1] ??
    prompt.match(/\$([a-z][a-z0-9.-]{0,14})/i)?.[1])?.toUpperCase() ?? null;
};

export function cspTarget(prompt) {
  const match = prompt.match(/\b(\d+(?:\.\d+)?)\s*%?\s*(?:[-\u2013\u2014]|to)\s*(\d+(?:\.\d+)?)\s*%/i);
  return match ? {low:Number(match[1]), high:Number(match[2])} : null;
}

export function capacity(account, collateral) {
  const usd = account?.balances?.find(b => b.currency === 'USD');
  const numeric = x => x != null && String(x).trim() !== '' && Number.isFinite(Number(x));
  if (!numeric(usd?.cash) || !Array.isArray(account.positions) || !(collateral > 0)) return null;
  if (account.account?.dataFreshness && (!account.account.dataFreshness.balancesAsOf || !account.account.dataFreshness.positionsAsOf)) return null;
  let cash = Number(usd.cash);
  for (const p of account.positions) {
    if (p.kind !== 'option' || p.currency && p.currency !== 'USD' || p.putCall === 'CALL') continue;
    if (!numeric(p.quantity)) return null;
    if (Number(p.quantity) >= 0) continue;
    if (!(Number(p.strike)>0 && Number(p.multiplier)>0)) return null;
    cash += Number(p.quantity)*Number(p.strike)*Number(p.multiplier);
  }
  return Math.floor(Math.max(0, Math.min(cash, numeric(usd.buyingPower) ? Number(usd.buyingPower) : Infinity))/collateral);
}

export function rankPuts(contracts, limits=defaults, now=Date.now(), horizon=45) {
  const rows = contracts.map(c => {
    const dte = calendarDays(c.expiration, now);
    const standard = c.multiplier === 100;
    const call = c.kind === 'CALL';
    const basis = call ? c.spot : c.strike;
    const collateral = standard && basis > 0 ? basis * 100 : null;
    const priced = Number.isFinite(c.bid) && c.bid >= 0 && c.strike > 0;
    const actual = priced && basis>0 ? 100*c.bid/basis : null;
    const monthly = actual !== null && dte > 0 ? actual*30/dte : null;
    const spread = c.ask > 0 && priced ? 200*(c.ask-c.bid)/(c.ask+c.bid) : null;
    const intrinsic = c.spot > 0 ? Math.max(0,call ? c.spot-c.strike : c.strike-c.spot) : null;
    const age = now-Date.parse(c.quoteAt);
    const reasons = [];
    if (!Number.isFinite(c.delta) || (call ? c.delta < 0 : c.delta > 0) || Math.abs(c.delta) > Math.min(0.30, limits.maxDelta) || c.deltaSource === 'modeled') {
      reasons.push('Reported delta must have the correct sign and absolute value at most ' + limits.maxDelta);
    }
    if (dte > horizon || dte < 0) reasons.push('Outside the 0–' + horizon + ' DTE strategy');
    if (!standard) reasons.push('Standard 100-share deliverable unverified');
    if (!['live','delayed','manual'].includes(c.source)) reasons.push('Modeled quote');
    const freshness = c.source === 'live' ? QUOTE_MAX_AGE_MS : 20*60000;
    let freshUntil = null;
    if (c.source === 'live') {
      if (!quotesFresh({dataSource:'live',asOf:c.asOf,retrievedAt:c.retrievedAt},now)) {
        reasons.push('Quotes older than two minutes or invalid timestamp');
      } else if (age >= -CLOCK_SKEW_MS && age <= freshness) {
        freshUntil = Math.min(Date.parse(c.asOf),Date.parse(c.retrievedAt),Date.parse(c.quoteAt)) + freshness;
      }
    }
    if (!(age >= -CLOCK_SKEW_MS && age <= freshness)) reasons.push(c.source === 'live' ? 'Live quote older than 2 minutes or time unknown' : 'Quote older than 20 minutes or time unknown');
    if (dte === 0) reasons.push('Expires today. No 30-day equivalent.');
    else if (!(dte >= limits.minDays)) reasons.push('Below minimum recommendation DTE');
    if (!(c.bid > 0 && spread !== null && spread >= 0 && spread <= limits.spread)) reasons.push('Missing, crossed or wide quote');
    if (!(c.openInterest >= limits.oi && c.volume >= limits.volume) || c.openInterest == null || c.volume == null) reasons.push('Liquidity below threshold or unknown');
    if (intrinsic === null || intrinsic > 0) reasons.push(intrinsic === null ? 'Spot unknown' : 'ITM premium includes intrinsic value');
    const gap = monthly === null ? Infinity : Math.max(0, limits.low-monthly, monthly-limits.high);
    const status = monthly === null ? 'Insufficient data' : monthly < limits.low ? 'Below target' : monthly > limits.high ? 'Above target' : 'In target';
    const stressSpot=c.spot*0.8;
    const stress=priced && standard && c.spot>0 ? 100*(c.bid+(call ? Math.min(stressSpot,c.strike)-c.spot : -Math.max(0,c.strike-stressSpot))) : null;
    const downside=collateral && stress!==null ? Math.max(0,-stress/collateral) : Infinity;
    const distance=c.spot>0 ? Math.abs(c.strike/c.spot-1) : 0;
    return {...c,freshUntil,stress,downside,distance,dte,actual,monthly,spread,intrinsic,gap,status,reasons,collateral,premium:standard && priced ? c.bid*100 : null};
  }).sort((a,b)=> Number(Boolean(a.reasons.length))-Number(Boolean(b.reasons.length)) || a.gap-b.gap ||
    a.spread-b.spread || a.downside-b.downside || b.distance-a.distance || b.openInterest-a.openInterest || b.volume-a.volume || b.monthly-a.monthly ||
    a.ticker.localeCompare(b.ticker) || a.expiration.localeCompare(b.expiration) || a.strike-b.strike || String(a.symbol).localeCompare(String(b.symbol)));
  const winners = new Set();
  for (const row of rows) {
    if (row.reasons.length || winners.has(row.ticker)) continue;
    winners.add(row.ticker);
    row.pick = row.gap === 0 ? '★ Best target match' : 'Closest match';
  }
  return rows;
}

/** Account-scoped evidence. Assigned shares and open legs require a different P&L calculation. */
export function putHistory(cycles, accountId) {
  const groups = new Map();
  for (const c of cycles) {
    if (!accountId || c.accountId !== accountId || c.currency !== 'USD') continue;
    const group = groups.get(c.ticker) ?? {ticker:c.ticker, total:0, closed:0, wins:0, losses:0, net:0, capital:0, other:0, latest:null, worst:null, heldDays:[]};
    groups.set(c.ticker, group);
    group.total++;
    if (!['put_closed','put_expired'].includes(c.status) || !c.closedAt || !Number.isFinite(c.netPremium) || !(c.capital > 0)) {
      group.other++;
      continue;
    }
    group.closed++;
    group.wins += Number(c.netPremium > 0);
    group.losses += Number(c.netPremium < 0);
    group.net += c.netPremium;
    group.capital += c.capital;
    if (!group.worst || c.netPremium/c.capital < group.worst.netPremium/group.worst.capital) group.worst=c;
    if (Number.isFinite(Date.parse(c.startedAt)) && Number.isFinite(Date.parse(c.closedAt))) {
      const days=calendarDays(marketDay(Date.parse(c.closedAt)),Date.parse(c.startedAt));
      if(days>=0) group.heldDays.push(days);
    }
    if (!group.latest || c.closedAt > group.latest.closedAt) group.latest = c;
  }
  for (const g of groups.values()) {
    const days=g.heldDays.sort((a,b)=>a-b), middle=Math.floor(days.length/2);
    g.medianDays=days.length?(days[middle]+days[Math.floor((days.length-1)/2)])/2:null;
  }
  return groups;
}

// Keep the target band and market-quality gates ahead of normalized premium.
export function efficiencyPick(rows, account) {
  let best;
  for (const r of rows) {
    if (r.reasons.length || capacity(account,r.collateral) === 0) continue;
    if (!best || r.gap < best.gap || (r.gap === best.gap &&
        (r.monthly > best.monthly || (r.monthly === best.monthly && r.collateral < best.collateral)))) best=r;
  }
  return best;
}
