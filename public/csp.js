import {calendarDays,closeReviewUntil,marketDay,quotesFresh,QUOTE_MAX_AGE_MS,CLOCK_SKEW_MS} from './components/optionMath.js';

export function chainContract(chain, contract, kind) {
  return {...contract, kind, ticker:chain.symbol, spot:chain.spot, source:chain.dataSource,
    provider:chain.provider, marketState:chain.marketState, asOf:chain.asOf, retrievedAt:chain.retrievedAt};
}

/** Wheel picks, Radar and Paper: |delta| stays at or under 0.30 (docs/obsidian/03-Wheel-Invariants.md). */
const wheelLimits = {low:5, high:10, from:0, to:45, minDays:1, maxDelta:0.30, spread:20, oi:10, volume:1};
/** Options Scanner and Research start wider, at 0.40, and allow up to MAX_DELTA. */
export const defaults = {...wheelLimits, maxDelta:0.40};
export const MAX_DELTA = 0.80;
/** Relaxing widens liquidity only. The delta cap is the user's risk limit, so it is never raised for them. */
const {maxDelta:_cap, ...wheelDefaults} = defaults;
export const relaxedLimits = {...wheelDefaults, spread:200, oi:0, volume:0};
/** The feed sent no delta: this one is Black-Scholes from the feed's IV. Always labelled, never shown as a broker Greek. */
export const estimatedDelta = c => c.deltaSource === 'estimated_bs' || c.deltaSource === 'modeled';
/** Strategy Builder: research rules with a chosen |delta| cap. Low volume is a note; relaxing widens spread and liquidity, never the cap. */
export const builderLimits = ({maxDelta = 0.40, relaxed = false} = {}) => ({...wheelLimits, maxDelta, volume:0, research:true, ...(relaxed && {spread:200, oi:0})});
export const cspSymbol = prompt => {
  if (!/\b(csp[s]?|cash[- ]secured puts?)\b/i.test(prompt ?? '')) return null;
  return (prompt.match(/\b(?:on|for|ticker)\s+\$?([a-z][a-z0-9.-]{0,14})(?=\s|$|[?!,])/i)?.[1] ??
    prompt.match(/\$([a-z][a-z0-9.-]{0,14})/i)?.[1])?.toUpperCase() ?? null;
};

export function cspTarget(prompt) {
  const match = prompt.match(/\b(\d+(?:\.\d+)?)\s*%?\s*(?:[-\u2013\u2014]|to)\s*(\d+(?:\.\d+)?)\s*%/i);
  return match ? {low:Number(match[1]), high:Number(match[2])} : null;
}

/** USD cash left for new puts after the cash open short puts already reserve. null = unknown. */
export function cspCash(account) {
  const usd = account?.balances?.find(b => b.currency === 'USD');
  const numeric = x => x != null && String(x).trim() !== '' && Number.isFinite(Number(x));
  if (!numeric(usd?.cash) || !Array.isArray(account.positions)) return null;
  if (account.account?.dataFreshness && (!account.account.dataFreshness.balancesAsOf || !account.account.dataFreshness.positionsAsOf)) return null;
  let cash = Number(usd.cash);
  for (const p of account.positions) {
    if (p.kind !== 'option' || p.currency && p.currency !== 'USD' || p.putCall === 'CALL') continue;
    if (!numeric(p.quantity)) return null;
    if (Number(p.quantity) >= 0) continue;
    if (!(Number(p.strike)>0 && Number(p.multiplier)>0)) return null;
    cash += Number(p.quantity)*Number(p.strike)*Number(p.multiplier);
  }
  return Math.max(0, Math.min(cash, numeric(usd.buyingPower) ? Number(usd.buyingPower) : Infinity));
}

export function capacity(account, collateral) {
  const cash = cspCash(account);
  return cash === null || !(collateral > 0) ? null : Math.floor(cash/collateral);
}

/**
 * `limits.research` is the Options Scanner and Strategy Builder mode, for delayed feeds without greeks or a time per option quote. It accepts a
 * delta modeled from the provider's IV, times the quote by its chain, and ranks the last close after hours. All are labelled.
 */
/** `score(rows)` may set `row.v2`. The target comes first, then that score orders the rows; it never makes one eligible. */
export function rankPuts(contracts, limits=wheelLimits, now=Date.now(), horizon=45, score) {
  const research = limits.research === true;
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
    const quoteAt = c.quoteAt ?? (research && (c.source === 'delayed' || c.snapshotTimed) ? c.asOf : null);
    const closeUntil = research && ['delayed','close'].includes(c.source) ?
      closeReviewUntil({...c, quoteAt},now) : 0;
    const lastClose = closeUntil > 0;
    const age = now-Date.parse(quoteAt);
    const reasons = [], failed = [];
    let filters = 0;
    // Filters the user can relax, as opposed to contracts that cannot be priced or ranked at all.
    const filtered = (reason, ...keys) => { filters++; reasons.push(reason); failed.push(...keys); };
    const signed = Number.isFinite(c.delta) && (call ? c.delta >= 0 : c.delta <= 0) && (!estimatedDelta(c) || research && c.iv > 0);
    const deltaRule = 'Reported delta must have the correct sign and absolute value at most ' + limits.maxDelta;
    if (!signed) reasons.push(research ? 'No usable delta or implied volatility' : deltaRule);
    else if (Math.abs(c.delta) > Math.min(MAX_DELTA, limits.maxDelta)) filtered(research ? '|Δ| above ' + limits.maxDelta.toFixed(2) : deltaRule,'maxDelta');
    if (call && research && c.basis > 0 && c.strike < c.basis) reasons.push('Strike below your average cost');
    if (dte > horizon || dte < 0) reasons.push('Outside the 0–' + horizon + ' DTE strategy');
    if (!standard) reasons.push('Standard 100-share deliverable unverified');
    if (!['live','delayed','manual'].includes(c.source) && !lastClose) reasons.push('Modeled quote');
    const freshness = c.source === 'live' ? QUOTE_MAX_AGE_MS : 20*60000;
    let freshUntil = lastClose ? closeUntil : null;
    if (research && !lastClose && c.source === 'delayed') {
      const stamps = [quoteAt, c.asOf, c.retrievedAt].map(Date.parse);
      if (stamps.every(t => now-t >= -CLOCK_SKEW_MS && now-t <= freshness)) freshUntil = Math.min(...stamps) + freshness;
      else if (age >= -CLOCK_SKEW_MS && age <= freshness) reasons.push('Delayed snapshot older than 20 minutes or invalid timestamp');
    }
    if (c.source === 'live') {
      if (!quotesFresh({dataSource:'live',asOf:c.asOf,retrievedAt:c.retrievedAt},now)) {
        reasons.push('Quotes older than two minutes or invalid timestamp');
      } else if (age >= -CLOCK_SKEW_MS && age <= freshness) {
        freshUntil = Math.min(Date.parse(c.asOf),Date.parse(c.retrievedAt),Date.parse(c.quoteAt)) + freshness;
      }
    }
    if (!lastClose && !(age >= -CLOCK_SKEW_MS && age <= freshness)) reasons.push(c.source === 'live' ? 'Live quote older than 2 minutes or time unknown' : 'Quote older than 20 minutes or time unknown');
    if (dte === 0) reasons.push('Expires today. No 30-day equivalent.');
    else if (!(dte >= limits.minDays)) filtered('Below minimum recommendation DTE','minDays');
    if (!(c.bid > 0 && spread !== null && spread >= 0)) reasons.push('Missing, crossed or wide quote');
    else if (spread > limits.spread) filtered('Missing, crossed or wide quote','spread');
    // Delayed feeds leave volume and open interest blank when there is none; only a limit of 0 accepts that.
    const thin = (value, least) => value == null ? !(research && least === 0) : !(value >= least);
    const illiquid = [thin(c.openInterest,limits.oi) && 'oi', thin(c.volume,limits.volume) && 'volume'].filter(Boolean);
    if (illiquid.length) filtered('Liquidity below threshold or unknown',...illiquid);
    if (intrinsic === null || intrinsic > 0) reasons.push(intrinsic === null ? 'Spot unknown' : 'ITM premium includes intrinsic value');
    const gap = monthly === null ? Infinity : Math.max(0, limits.low-monthly, monthly-limits.high);
    const status = monthly === null ? 'Insufficient data' : monthly < limits.low ? 'Below target' : monthly > limits.high ? 'Above target' : 'In target';
    const stressSpot=c.spot*0.8;
    const stress=priced && standard && c.spot>0 ? 100*(c.bid+(call ? Math.min(stressSpot,c.strike)-c.spot : -Math.max(0,c.strike-stressSpot))) : null;
    const downside=collateral && stress!==null ? Math.max(0,-stress/collateral) : Infinity;
    const distance=c.spot>0 ? Math.abs(c.strike/c.spot-1) : 0;
    return {...c,bidMonthly:monthly,targetLow:limits.low,targetHigh:limits.high,freshUntil,lastClose,failed,relaxable:filters>0 && filters===reasons.length,stress,downside,distance,dte,actual,monthly,spread,intrinsic,gap,status,reasons,collateral,premium:standard && priced ? c.bid*100 : null};
  });
  score?.(rows);
  rows.sort((a,b)=> Number(Boolean(a.reasons.length))-Number(Boolean(b.reasons.length)) || a.gap-b.gap ||
    (b.v2?.wheelScore ?? 0)-(a.v2?.wheelScore ?? 0) ||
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

const filterLabels = {maxDelta:v=>'Delta ≤ '+v.toFixed(2), oi:v=>'OI ≥ '+v, volume:v=>'Volume ≥ '+v, spread:v=>'Spread ≤ '+v+'%', minDays:v=>'DTE ≥ '+v};
/** Why a ticker with contracts shows no match: its filters (relax can help), or quotes that cannot be ranked. null when something matched. */
export function scanDiagnosis(ticker, rows, limits) {
  const own = rows.filter(r => r.ticker === ticker);
  if (!own.length || own.some(r => !r.reasons.length)) return null;
  const found = 'Found ' + own.length + ' contract' + (own.length === 1 ? '' : 's') + ' for ' + ticker + ', but ';
  const near = own.filter(r => r.relaxable);
  if (near.length) {
    const keys = Object.keys(filterLabels).filter(key => near.some(r => r.failed.includes(key)));
    const relax = near.some(r => !r.failed.includes('maxDelta'));
    return {relax, text:found+'0 matched your filters ('+keys.map(key => filterLabels[key](limits[key])).join(', ')+(relax ? "). Click 'Relax Filters' to view them." : '). Raise Max absolute delta to view them.')};
  }
  const counts = new Map();
  for (const r of own) for (const reason of r.reasons) counts.set(reason,(counts.get(reason) ?? 0)+1);
  return {relax:false, text:found+'none can be ranked: '+[...counts].sort((a,b) => b[1]-a[1]).slice(0,3).map(([reason,count]) => reason+' ('+count+')').join(', ')+'.'};
}

const easternTime = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'});
/** Which feed won and how old its quote is: "Delayed · Yahoo · 12:25 PM ET · 2m old". */
export function quoteBadge(row, now=Date.now()) {
  const mode = row.source === 'manual' ? 'Manual' : row.lastClose ? 'Last close' : row.provider === 'Robinhood' ? 'Local' :
    row.source === 'live' ? 'Live' : row.source === 'delayed' ? 'Delayed' : 'Modeled';
  const at = Date.parse(row.quoteAt ?? row.asOf), minutes = Math.max(0,Math.round((now-at)/60000));
  return {tone:['Live','Local'].includes(mode) ? 'positive' : 'warning', at:Number.isFinite(at) ? at : null,
    feed:row.source === 'manual' ? 'Manual snapshot' : row.provider+' '+mode.toLowerCase(), time:Number.isFinite(at) ? easternTime.format(at)+' ET' : 'time unknown',
    text:[mode, row.provider, ...(Number.isFinite(at) ? [easternTime.format(at)+' ET', ...(row.lastClose ? [] : [(minutes < 120 ? minutes+'m' : Math.round(minutes/60)+'h')+' old'])] : ['time unknown'])].join(' · '),
    title:row.quoteAt || row.source === 'manual' ? 'Time of this option quote.' : row.provider+' does not time each option quote. This is the time of its stock quote; option quotes can lag it by about 15 minutes.'};
}

/** Account-scoped evidence. Assigned shares and open legs require a different P&L calculation. */
export function putHistory(cycles, accountId) {
  const groups = new Map();
  for (const c of cycles) {
    if (!accountId || (accountId !== 'all' && c.accountId !== accountId) || c.currency !== 'USD') continue;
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
