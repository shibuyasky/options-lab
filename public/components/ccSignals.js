// Covered Call opportunity rules. No DOM: the notification centre and src/services/ccOpportunityEngine.ts share this file,
// so the browser and the background job cannot disagree. Contract checks reuse wheelDecision (docs/obsidian/03-Wheel-Invariants.md).
import {marketDay, CLOCK_SKEW_MS, QUOTE_MAX_AGE_MS} from './optionMath.js';
import {detectSupportResistance} from './chartLevels.js';
import {isLastClose, scanWheelDates, wheelDecision} from './wheelSearch.js';
import {GOOD_SCORE, TARGET_30D} from './wheelScore.js';

export const CC_RULES = Object.freeze({greenDay: 2, nearDay: .5, ivDay: 1, ivRank: 35, nearPct: 2,
  minDte: 10, maxDte: 35, minDelta: .20, maxDelta: .30, belowBasis: false});
export const MAX_WATCH = 10;
const MAX_DATES = 4;
/** The signal still shows its best call when none reaches the Wheel quality score, but says so. */
export const scoreLabel = score => 'Score ' + score + (score < GOOD_SCORE ? ' (below Good, ' + GOOD_SCORE + ')' : '');
const dollars = n => '$' + n.toFixed(2);

/** Every reason to sell a call into today's strength. Null on a red, flat or unknown day. */
export function ccTrigger({pctChange, price, resistance, ivRank}, rules = CC_RULES) {
  if (!(Number.isFinite(pctChange) && pctChange > 0)) return null;
  const reasons = [];
  if (pctChange >= rules.greenDay) reasons.push('Green day');
  if (pctChange >= rules.nearDay && price > 0 && resistance >= price && price >= resistance * (1 - rules.nearPct / 100)) reasons.push('Near ' + dollars(resistance) + ' resistance');
  if (pctChange >= rules.ivDay && Number.isFinite(ivRank) && ivRank >= rules.ivRank) reasons.push('IV Rank ' + Math.round(ivRank));
  return reasons.length ? ['Up ' + pctChange.toFixed(2) + '% today', ...reasons] : null;
}

/** Synced brokerage shares that can still cover a call. Calls only lock shares in their own account. */
export function liveLots(accounts) {
  const lots = new Map();
  for (const {positions} of accounts ?? []) {
    const own = new Map();
    for (const p of positions ?? []) {
      if (p.kind !== 'equity' || p.currency !== 'USD' || !(Number(p.quantity) > 0)) continue;
      const lot = own.get(p.ticker) ?? {shares: 0, cost: 0};
      lot.shares += Number(p.quantity);
      lot.cost += Number(p.quantity) * (Number(p.averageCost) > 0 ? Number(p.averageCost) : NaN);
      own.set(p.ticker, lot);
    }
    for (const [ticker, {shares, cost}] of own) {
      const locked = positions.filter(p => p.kind === 'option' && p.ticker === ticker && p.putCall?.toUpperCase() === 'CALL' &&
        (!String(p.quantity ?? '').trim() || !(Number(p.quantity) >= 0)))
        // An unreadable short quantity locks everything: never offer a call that could be naked.
        .reduce((sum, p) => sum + (Number(p.quantity) < 0 && (p.multiplier ?? 100) > 0 ? -p.quantity * (p.multiplier ?? 100) : Infinity), 0);
      const unlockedShares = Math.max(0, shares - locked);
      const capacity = Math.floor(unlockedShares / 100);
      const basis = cost > 0 ? cost / shares : null;
      const lot = lots.get(ticker);
      // Accounts can differ in cost. The highest unlocked basis is safe for all of them.
      const bases = [...(lot?.capacity ? [lot.basis] : []), ...(capacity ? [basis] : [])];
      lots.set(ticker, {ticker, shares: shares + (lot?.shares ?? 0), capacity: capacity + (lot?.capacity ?? 0),
        unlockedShares: unlockedShares + (lot?.unlockedShares ?? 0),
        basis: bases.length && !bases.includes(null) ? Math.max(...bases) : null});
    }
  }
  return [...lots.values()];
}

export const paperLots = account => account.holdings.map(h => ({ticker: h.ticker, shares: h.shares, capacity: h.available, basis: h.basis,
  unlockedShares: h.shares - h.lockedShares, covers: strike => Boolean(account.coverLots(h.ticker, strike, h.available))}));

/** Held tickers with a free 100-share lot, then pinned tickers. A pinned ticker whose shares are all locked stays out. */
export function ccCandidates(lots, watch = []) {
  const round = new Set(lots.filter(l => l.shares >= 100).map(l => l.ticker));
  return [...lots.filter(l => l.shares >= 100 && l.capacity >= 1),
    ...watch.filter(t => !round.has(t)).map(ticker => ({ticker, watch: true, shares: 0, capacity: 0, basis: null}))];
}

// Calls Paper can fill (quality score, no more than 10% per 30 days) come first, then the best return on capital for the time.
const fillable = c => c.score >= GOOD_SCORE && c.monthly <= TARGET_30D.high;
const byEfficiency = (a, b) => fillable(b) - fillable(a) || b.monthly - a.monthly || b.score - a.score;

/** Best 1–3 calls inside the window. Rows with any Wheel quote, liquidity, delta or cost-basis objection are dropped. */
export function rankCalls(chains, lot, rules = CC_RULES, now = Date.now(), ivRank = null) {
  const floor = lot.watch ? null : lot.basis;
  if (!lot.watch && !(floor > 0)) return {contracts: [], gateNote: null, ivWarning: null};
  const premium = rules.belowBasis && rules.repairTicker === lot.ticker ? rules.premium : null;
  const {rows, gateNote, ivWarning} = wheelDecision(chains, 'CALL', now, floor, {ivRank, premium});
  const contracts = rows.filter(r => !r.reasons.length && (r.practice || r.deltaSource === 'reported') && r.dte >= rules.minDte && r.dte <= rules.maxDte &&
    r.delta >= rules.minDelta && r.delta <= rules.maxDelta && (r.repair || !lot.covers || lot.covers(r.strike)))
    .sort((a, b) => byEfficiency(a, b) || a.spread - b.spread || a.dte - b.dte || a.strike - b.strike).slice(0, 3);
  return {contracts, gateNote, ivWarning};
}

const spaced = (items, limit) => items.length <= limit ? items :
  Array.from({length: limit}, (_, i) => items[Math.round(i * (items.length - 1) / Math.max(1, limit - 1))]);

/**
 * quotes(tickers) → Map(ticker → {price, pctChange, asOf}); ivRanks(tickers) → Map; bars(ticker) → daily bars;
 * chain(ticker, expiration?) → chain. Returns the signals plus one plain reason for every ticker left out.
 */
export async function scanCcSignals({lots, watch, quotes, ivRanks, bars, chain, rules = CC_RULES, clock = Date.now, signal = new AbortController().signal}) {
  const candidates = ccCandidates(lots, watch), signals = [], notes = [];
  const skip = (ticker, text, pctChange) => {
    const lot = candidates.find(l => l.ticker === ticker);
    notes.push({ticker, text, watch: Boolean(lot?.watch), capacity: lot?.capacity ?? 0,
      unlockedShares: lot?.unlockedShares, pctChange, verdict: Number.isFinite(pctChange) ? 'WAIT' : null});
  };
  for (const lot of lots) if (lot.shares >= 100 && !lot.capacity) skip(lot.ticker, 'All shares already cover open calls');
  if (!candidates.length) return {signals, notes};
  const tickers = candidates.map(c => c.ticker);
  // Signed-in overviews can carry a real-time stock price even when the public tape is delayed.
  const liveMarks = new Map();
  const [marks, ranks] = await Promise.all([quotes(tickers).catch(() => new Map()), ivRanks(tickers, liveMarks).catch(() => new Map())]);
  signal.throwIfAborted();
  const triggered = [];
  for (const lot of candidates) {
    const tape = marks.get(lot.ticker), realtime = liveMarks.get(lot.ticker);
    const mark = realtime && Number.isFinite(realtime.pctChange) && (tape?.dataSource !== 'live' || Date.parse(realtime.asOf) > Date.parse(tape.asOf)) ? realtime : tape;
    const price = mark?.price, pctChange = mark?.pctChange;
    const ivRank = Number.isFinite(ranks.get(lot.ticker)) ? ranks.get(lot.ticker) : null;
    if (!(price > 0) || !Number.isFinite(pctChange)) { skip(lot.ticker, 'Quote unavailable'); continue; }
    if (!Number.isFinite(Date.parse(mark.asOf)) || marketDay(Date.parse(mark.asOf)) !== marketDay(clock())) { skip(lot.ticker, 'No trading yet today'); continue; }
    const stamp = Date.parse(mark.asOf);
    const deadline = stamp + (mark.dataSource === 'delayed' ? 20 * 60_000 : QUOTE_MAX_AGE_MS);
    if (stamp > clock() + CLOCK_SKEW_MS || deadline <= clock()) { skip(lot.ticker, 'Quote expired or invalid'); continue; }
    if (pctChange <= 0) { skip(lot.ticker, 'Red or flat day', pctChange); continue; }
    if (!lot.watch && !(lot.basis > 0)) { skip(lot.ticker, 'Cost basis missing'); continue; }
    let reasons = ccTrigger({pctChange, price, ivRank}, rules);
    if (!reasons && pctChange >= rules.nearDay) {
      const levels = await bars(lot.ticker).then(b => detectSupportResistance(b, price).resistances, () => []);
      signal.throwIfAborted();
      reasons = ccTrigger({pctChange, price, ivRank, resistance: levels[0]?.price}, rules);
    }
    if (!reasons) { skip(lot.ticker, 'Up ' + pctChange.toFixed(2) + '%, below your triggers', pctChange); continue; }
    triggered.push({lot, price, pctChange, ivRank, reasons, deadline, stamp, delayed: mark.dataSource === 'delayed'});
  }
  // Spread the chain budget across every triggered symbol. Never drop the tail of the portfolio.
  const limit = Math.max(1, Math.min(MAX_DATES, Math.floor(48 / triggered.length) - 1));
  for (const {lot, price, pctChange, ivRank, reasons, deadline, stamp, delayed} of triggered) {
    signal.throwIfAborted();
    const {ticker} = lot;
    try {
      const first = await chain(ticker);
      if (first.symbol !== ticker) throw Error('Wrong symbol');
      if (first.dataSource === 'live' && (delayed || stamp + QUOTE_MAX_AGE_MS <= clock())) { skip(ticker, 'Live stock quote required'); continue; }
      if (isLastClose(first)) { skip(ticker, 'Options market closed'); continue; }
      const expirations = spaced(first.expirations.filter(e => e.dte >= rules.minDte && e.dte <= rules.maxDte), limit);
      const {chains} = await scanWheelDates({...first, expirations}, date => chain(ticker, date), signal);
      const ranked = rankCalls(chains, lot, rules, clock(), ivRank);
      if (!ranked.contracts.length) { skip(ticker, reasons[0] + ', but no call passes the contract checks'); continue; }
      const freshUntil = Math.min(deadline, ...ranked.contracts.map(c => c.freshUntil ?? Date.parse(c.quoteAt) + (c.practice ? QUOTE_MAX_AGE_MS : 20 * 60_000)));
      signals.push({...ranked, ticker, verdict: 'OPEN TODAY', freshUntil, unlockedShares: lot.unlockedShares, watch: lot.watch === true, capacity: lot.capacity, price, pctChange, ivRank, reasons,
        practice: first.dataSource === 'simulated', source: first.dataSource, asOf: ranked.contracts[0].quoteAt});
    } catch {
      signal.throwIfAborted();
      skip(ticker, reasons[0] + ', but option quotes are unavailable');
    }
  }
  // Shares you own come first, then the most efficient contract.
  signals.sort((a, b) => a.watch - b.watch || byEfficiency(a.contracts[0], b.contracts[0]));
  return {signals: signals.filter(s => s.freshUntil > clock()), notes};
}
