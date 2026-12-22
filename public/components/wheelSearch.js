import {optionClose} from './sessionHours.js';
import {rateContracts, GOOD_SCORE, TARGET_30D, IVR_BAND, ivrInBand} from './wheelScore.js';
import {chainIv, expectedMove} from './chainData.js';
import {calendarDays, closeReviewUntil, optionValue} from './optionMath.js';
import {builderLimits} from '../csp.js';
import {scoreRows} from './scoreBreakdown.js';

export const finderHorizon = value => [45,90,180,365].includes(value) ? value : 45;
export const toggleWeek = (current, date) => !date || current === date ? null : date;
export const selectedChains = (chains, week) => week ? chains.filter(c => c.expiration === week) : chains;

/** ATM IV per scanned expiration, nearest first. Inverted = front IV more than 5% above the back:
 * options price an event before the back month. Display only. */
export function termStructure(chains, now = Date.now(), horizon = 45) {
  const points = chains.map(chain => ({expiration: chain.expiration, dte: calendarDays(chain.expiration, now), iv: chainIv(chain)}))
    .filter(p => p.iv > 0 && p.dte > 0 && p.dte <= finderHorizon(horizon)).sort((a, b) => a.dte - b.dte);
  return {points, inverted: points.length >= 2 && points[0].iv > points.at(-1).iv * 1.05};
}

/** Strike distance from spot in 1σ expected moves to expiration (that expiry's ATM IV). Positive = out of the money.
 * Display only: never part of the score or the pick. Null without IV or at 0 DTE. */
export function moveSigma(row, atmIv) {
  const move = expectedMove(row.spot, atmIv, row.dte);
  return move > 0 && row.strike > 0 ? (row.kind === 'CALL' ? row.strike - row.spot : row.spot - row.strike) / move : null;
}

/** True when `chain` can sit in a scan built from `ref` (same symbol, feed and review time). */
export const sameFeed = (chain, ref) => chain.symbol === ref.symbol && chain.dataSource === ref.dataSource &&
  chain.reviewAt === ref.reviewAt && chain.provider === ref.provider;

/** The scan with `fresh` in place of its expiration, or null when `fresh` comes from another feed (rescan). */
export function withFreshChain(scan, fresh) {
  if (scan?.chains?.length && !sameFeed(fresh, scan.chains[0])) return null;
  if (scan?.missing?.includes(fresh.expiration) && (fresh.calls?.length || fresh.puts?.length)) {
    if (!scan.chains.length && scan.feed && !sameFeed(fresh,scan.feed)) return null;
    return {...scan, chains:[...scan.chains,fresh].sort((a,b)=>a.expiration.localeCompare(b.expiration)),
      missing:scan.missing.filter(date=>date!==fresh.expiration)};
  }
  if (!scan?.chains?.some(item => item.expiration === fresh.expiration)) return scan;
  return {...scan, chains: scan.chains.map(item => item.expiration === fresh.expiration ? fresh : item)};
}

export async function scanWheelDates(first, load, signal, horizon = 45, continueOnLimit = false) {
  const dates = [...new Set(first.expirations.filter(e => e.dte >= 0 && e.dte <= finderHorizon(horizon)).map(e => e.date))].sort();
  const chains = [], missing = [];
  let index = 0, limited = false;
  async function worker() {
    while ((!limited || continueOnLimit) && index < dates.length) {
      signal.throwIfAborted();
      const date = dates[index++];
      try {
        const chain = first.expiration === date ? first : await load(date);
        if (!sameFeed(chain, first) || chain.expiration !== date || (!chain.calls?.length && !chain.puts?.length)) throw Error();
        chains.push(chain);
      } catch (error) {
        signal.throwIfAborted();
        if (error.status === 429 || /rate limit/i.test(error.message)) limited = true;
        missing.push(date);
      }
    }
  }
  await Promise.all([worker(), worker()]);
  if (limited) missing.push(...dates.slice(index));
  const {symbol,provider,dataSource,reviewAt} = first;
  return {chains: chains.sort((a,b) => a.expiration.localeCompare(b.expiration)), missing: missing.sort(), total: dates.length,
    limited, feed:{symbol,provider,dataSource,reviewAt}};
}

export const IV_RANK_UNAVAILABLE = 'IV Rank unavailable (regime unverified)';
const MODELED = ['Modeled quote', 'Reported delta'];

// Yahoo lastTradeDate is the last execution, not the timestamp of the quoted market.
// Only the research comparison uses the snapshot clock. Keep the strict inputs intact.
export function researchSnapshot(chain) {
  if (chain.dataSource !== 'delayed' || chain.provider !== 'Yahoo') return chain;
  const timed = rows => (rows ?? []).map(row => ({...row,quoteAt:null,snapshotTimed:true}));
  return {...chain,asOf:chain.asOf ?? chain.fetchedAt,retrievedAt:chain.retrievedAt ?? chain.fetchedAt,
    calls:timed(chain.calls),puts:timed(chain.puts)};
}

/** Black-Scholes delta, signed by side, for contracts the feed sent without one. A reported delta always wins. */
function withEstimates(chain, side, now) {
  const key = side === 'PUT' ? 'puts' : 'calls';
  return {...chain, [key]: (chain[key] ?? []).map(c => {
    if (c.deltaSource === 'modeled') c = {...c, deltaSource:'estimated_bs'};
    const days = calendarDays(c.expiration, now);
    if (Number.isFinite(c.delta) || !(c.iv > 0 && chain.spot > 0 && c.strike > 0 && days > 0)) return c;
    return {...c, delta: optionValue(side, chain.spot, c.strike, days / 365, c.iv).delta, deltaSource: 'estimated_bs'};
  })};
}

/**
 * `builder` ({maxDelta, relaxed}) is the Strategy Builder on real feeds: see builderLimits in csp.js. Radar, Paper and alerts never set it.
 * The pick needs score >= GOOD_SCORE and an IV Rank inside 30–70. A known IV Rank outside the band blocks the pick;
 * an unknown one only warns. 30-day yield feeds the score but does not gate. Simulated (Paper) rows skip the
 * reported-quote checks and keep |Δ| <= 0.30, tagged practice. Calls below the cost basis are excluded, except a
 * repair call: shares under water (spot < basis) and strike at or above basis - net premium per share.
 * `scoring` ({volatility, earnings, exDividend, account}) only feeds the displayed v2 score, never the gate.
 */
export function wheelDecision(chains, side, now = Date.now(), costBasis = null, {ivRank = null, premium = null, horizon = 45, builder = null, scoring = null} = {}) {
  horizon = finderHorizon(horizon);
  const rows = chains.flatMap(chain => {
    const atmIv = chainIv(chain);
    return rateContracts(builder ? withEstimates(researchSnapshot(chain), side, now) : chain, side, now, horizon, builder ? builderLimits(builder) : undefined).map(row => Object.assign(row, {sigma: moveSigma(row, atmIv)}));
  });
  for (const row of rows) {
    if (row.lastClose) row.closeAt ??= row.quoteAt ?? row.asOf;
    if (builder) row.lowVolume = !(row.volume >= 10);
    if (row.source !== 'simulated') continue;
    row.practice = true;
    row.reasons = row.reasons.filter(reason => !MODELED.some(prefix => reason.startsWith(prefix)));
    if (!(Number.isFinite(row.delta) && (side === 'CALL' ? row.delta >= 0 : row.delta <= 0) && Math.abs(row.delta) <= .30)) row.reasons.push('Delta outside |Δ| ≤ 0.30');
    row.score = row.reasons.length ? Math.min(row.rawScore, 44) : row.rawScore;
  }
  const breakEven = Number.isFinite(costBasis) && Number.isFinite(premium) && premium > 0 ? costBasis - premium : null;
  for(const row of rows){
    if(side==='CALL' && Number.isFinite(costBasis) && row.strike<costBasis){
      const underwater = breakEven !== null && row.spot < costBasis;
      if (underwater && row.strike >= breakEven) { row.repair = true; continue; }
      row.reasons.push(underwater ? 'Call strike below your adjusted break-even' : 'Call strike below your entered share cost basis');
      row.score=Math.min(row.score,44);
    }
  }
  const ivWarning = Number.isFinite(ivRank) ? null : IV_RANK_UNAVAILABLE;
  const gateNote = !Number.isFinite(ivRank) || ivrInBand(ivRank) ? null :
    'IV Rank ' + Math.round(ivRank) + ' outside ' + IVR_BAND.low + '–' + IVR_BAND.high;
  scoreRows(rows, {side, now, volatility: {ivRank}, ...scoring});
  return selectMatch(rows, gateNote, ivWarning, horizon);
}

const passes = r => !r.reasons.length && r.score >= GOOD_SCORE;
/** Contracts that clear the strict gate come first, best v2 score first. The rest keep the strict order. */
export const byWheelScore = (a, b) => passes(b) - passes(a) || (passes(a) ? b.v2.wheelScore - a.v2.wheelScore : 0) || b.score - a.score || a.gap - b.gap;

function selectMatch(rows, gateNote, ivWarning, horizon) {
  const eligible = rows.filter(r => !r.reasons.length && r.dte > 0 && r.dte <= horizon);
  eligible.sort((a,b) => byWheelScore(a,b) || a.spread-b.spread || a.expiration.localeCompare(b.expiration) || a.strike-b.strike);
  const match = gateNote ? undefined : eligible.find(r => r.score >= GOOD_SCORE);
  const closest = match ? null : eligible[0];
  return {rows, match, closest, gateNote, ivWarning};
}

// Use the closing clock only for an explicitly historical comparison. The normal
// decision path rejects the close source. Never pass this result to a ticket.
/** A real-feed chain fetched while the market is closed: scored at its last-close quotes, never simulated. */
export const isLastClose = chain => chain?.dataSource === 'close' || (chain?.marketState === 'closed' && ['live', 'delayed'].includes(chain?.dataSource));

/**
 * Last-close review, scored on its own clock. Robinhood close snapshots carry reviewAt (quotes within 2 minutes of it);
 * other feeds use their latest quote time, keeping quotes from the 20 minutes before it, from one provider.
 * In the Strategy Builder a delayed feed without option times (Yahoo) is timed by its chain.
 */
export function closingComparison(chains, side, costBasis, gate = {}) {
  if (gate.builder) chains = chains.map(researchSnapshot);
  const robinhood = chains[0]?.dataSource === 'close';
  const provider = chains[0]?.provider;
  const times = c => [c.asOf, ...c.calls.map(q => q.quoteAt), ...c.puts.map(q => q.quoteAt)].map(t => Date.parse(t)).filter(Number.isFinite);
  const clock = robinhood ? Date.parse(chains[0].reviewAt) : Math.max(...chains.filter(isLastClose).flatMap(times));
  if (!Number.isFinite(clock)) return {rows: [], match: undefined, closest: undefined, gateNote: null, ivWarning: null, reviewAt: null};
  const reviewAt = robinhood ? chains[0].reviewAt : new Date(clock).toISOString();
  const window = robinhood ? 120000 : 20 * 60000;
  const end = robinhood ? optionClose(chains[0].symbol,clock) : clock;
  const valid = (t,at=clock) => at - Date.parse(t) >= (at === clock ? -5000 : 0) && at - Date.parse(t) <= window;
  const timed = (c, quotes) => quotes.map(q => gate.builder && c.dataSource === 'delayed' && !q.quoteAt ? {...q, snapshotTimed: true} : q)
    .filter(q => valid(q.snapshotTimed ? c.asOf : q.quoteAt, end));
  const snapshots = chains.filter(c => (robinhood ? c.provider === 'Robinhood' && c.dataSource === 'close' && c.reviewAt === reviewAt :
    isLastClose(c) && c.provider === provider) && valid(c.asOf)).map(c => ({
      ...c, dataSource:'manual', calls:timed(c,c.calls), puts:timed(c,c.puts),
    }));
  const decision = wheelDecision(snapshots,side,end,costBasis,gate);
  for (const row of decision.rows) {
    Object.assign(row, {source: 'historical close', lastClose: true, closeAt: reviewAt});
    if (gate.now != null) row.freshUntil = closeReviewUntil(row, gate.now);
  }
  if (gate.now != null) {
    const rows = decision.rows.filter(row => row.freshUntil > gate.now);
    return {...selectMatch(rows,decision.gateNote,decision.ivWarning,finderHorizon(gate.horizon)),reviewAt};
  }
  return {...decision, reviewAt};
}

// Never pass research limits to the playbook, fill checks or trade plans.
export function builderComparison(chains, side, now, costBasis, gate, builder) {
  const decide = options => isLastClose(chains[0]) ? closingComparison(chains,side,costBasis,{...options, now})
    : wheelDecision(chains,side,now,costBasis,options);
  const strict = decide(gate);
  const rated = builder ? decide({...gate, builder}) : strict;
  const key = r => JSON.stringify([r.provider,r.expiration,r.strike,r.symbol]);
  const picks = new Set(strict.rows.filter(r => !strict.gateNote && !r.reasons.length && r.score >= GOOD_SCORE).map(key));
  for (const row of rated.rows) {
    row.gateNote = rated.gateNote;
    row.researchOnly = Boolean(builder && !picks.has(key(row)));
    if (row.researchOnly || row.gateNote || row.reasons.length || row.score < GOOD_SCORE || row.lastClose) row.reviewOnly = true;
  }
  if (strict.match && builder) {
    const pick = rated.rows.find(r => key(r) === key(strict.match) && !r.reasons.length);
    if (pick) rated.match = pick;
  }
  return {...rated, strictRows: strict.rows};
}

export function termTarget(row) {
  return [TARGET_30D.low, TARGET_30D.high].map(rate => row.collateral * rate / 100 * row.dte / 30);
}
