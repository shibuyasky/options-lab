import {DAY_MS, marketDate} from '../market-date.ts';
import {chainDte, marketState} from './marketCalendar.ts';
import {liveTime} from './marketDataFeeds.ts';
import {daysUntil, evaluateContract, eligiblePick, MAX_PICK_DELTA, validDte} from './leaderboardEngine.ts';
import type {Row} from './leaderboardEngine.ts';
import type {Snapshot} from './leaderboardStore.ts';
import {estimateMark} from './liveOptionEstimator.ts';
import type {SpotQuote} from './marketDataRouter.ts';
import type {FeedContract} from './marketDataFeeds.ts';

// Live ticks for This Week's picks. Read-only: it returns display updates and never writes a snapshot,
// so estimated marks can never reach entry_mark, exit_mark or settlement.

export const LIVE_ROW_LIMIT = 25;
export const contractKey = (r: Pick<Row, 'ticker' | 'strategy' | 'strike' | 'expiration_date'>) => [r.ticker, r.strategy, r.strike, r.expiration_date].join('|');
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function repriceRows(snapshot: Pick<Snapshot, 'refreshed_at'>, marketContext: unknown, rows: readonly Row[], spots: Map<string, SpotQuote>, now: number, maxDelta=MAX_PICK_DELTA) {
  const session = marketState(now), anchorAt = Date.parse(snapshot.refreshed_at);
  const sessionDate = marketDate(now);
  const fresh = (stamp: string | null | undefined) => liveTime(now, Date.parse(stamp ?? ''));
  const ageMinutes = Math.round((now - anchorAt) / 60_000);
  const base = {syncedAt: new Date(now).toISOString(), marketSession: session, marketContext,
    chainCapturedAt: snapshot.refreshed_at, isStale: session === 'open' && ageMinutes > 20};
  // Off-hours the last close stands; polling pauses on the page.
  if (session !== 'open') return {...base, pricingMode: 'delayed' as const, spotProvider: null, chainProvider: null, updatesByContractKey: {}};
  const updates: Record<string, Record<string, unknown>> = {};
  const providers = new Set<string>(), chains = new Set<string>();
  let estimated = false;
  for (const r of rows.slice(0, LIVE_ROW_LIMIT)) {
    const spot = spots.get(r.ticker), kind = r.strategy === 'csp' ? 'PUT' as const : 'CALL' as const;
    if (!spot?.isRealtime || !fresh(spot.asOf) || !finite(r.bid) || !finite(r.ask)) continue;
    if (!Number.isFinite(anchorAt) || marketDate(anchorAt) !== sessionDate || anchorAt > now + 5000) continue;
    const calendarDte = daysUntil(r.expiration_date, now);
    const captured = Date.parse(r.option_quote_at ?? r.retrieved_at ?? snapshot.refreshed_at);
    if (!Number.isFinite(captured) || captured > now + 5000 || !validDte(calendarDte)) continue;
    const yearsNow = chainDte(r.expiration_date, now, r.ticker) / 365;
    const yearsAtAnchor = chainDte(r.expiration_date, captured, r.ticker) / 365;
    if (!(yearsNow > 0) || !(yearsAtAnchor > 0)) continue;
    const timestamps = [r.spot_quote_at,r.option_quote_at,r.retrieved_at];
    const isRealtime = r.realtime_feed === true && (r.source === 'Tradier' || r.source === 'Alpaca') &&
      timestamps.every(fresh);
    if (timestamps.some(stamp => stamp && (!Number.isFinite(Date.parse(stamp)) ||
        marketDate(Date.parse(stamp)) !== sessionDate || Date.parse(stamp) > now + 5000))) continue;
    const reported = r.greeks_source === r.source && (r.source === 'Tradier' || r.source === 'Alpaca');
    const iv = finite(r.iv_pct) && r.iv_pct > 0 ? r.iv_pct / 100 : null;
    const est = estimateMark({kind, strike: r.strike, bid: r.bid, ask: r.ask, iv,
      delta: r.delta_source === 'broker' ? r.delta : null, gamma: reported ? r.gamma : null, theta: reported ? r.theta : null},
      {isRealtime, anchorSpotPrice: r.stock_price, yearsAtAnchor, yearsNow,
        anchorSessionDate: marketDate(captured), sessionDate, calendarDte}, spot.price);
    if (!est) continue;
    providers.add(spot.provider);
    chains.add(r.source);
    estimated ||= est.isEstimated;
    // Today's change needs today's previous close from the feed; the snapshot's may be days old.
    const previousClose = finite(spot.previousClose) ? spot.previousClose : null;
    const er = r.days_to_er == null ? null : new Date(Date.parse(marketDate(anchorAt)) + r.days_to_er * DAY_MS).toISOString().slice(0,10);
    const contract = {symbol: '', kind, strike: r.strike, expiration: r.expiration_date, bid: est.bid, ask: est.ask, multiplier: 100, quoteAt: null,
      last: null, iv, delta: est.delta, gamma: null, theta: null, vega: null, rho: null, volume: r.volume, openInterest: r.open_interest} as FeedContract;
    const next = evaluateContract(r.ticker, {price: spot.price, previousClose, pctChange: null}, contract, er, now, r.source);
    updates[contractKey(r)] = {
      stock_price: spot.price, mark_price: est.mark, bid: est.bid, ask: est.ask, delta: est.delta,
      ...(next && eligiblePick(next) && Math.abs(next.delta)<=maxDelta ? {spread_pct: next.spread_pct, roc_pct: next.roc_pct, annualized_yield_pct: next.annualized_yield_pct, otm_pct: next.otm_pct,
        day_change_pct: previousClose === null ? null : next.day_change_pct, wheel_score: next.wheel_score, dte: next.dte,
        reason_summary: next.reason_summary, days_to_er: next.days_to_er} : {
        wheel_score:null, roc_pct:null, annualized_yield_pct:null, spread_pct:null, reason_summary:null,
        days_to_er:r.days_to_er, dte:calendarDte,
        day_change_pct:previousClose && previousClose > 0 ? (spot.price/previousClose - 1)*100 : null, otm_pct: (kind === 'PUT' ? spot.price - r.strike : r.strike - spot.price) / spot.price * 100}),
      pricingSource: est.pricingSource, isEstimated: est.isEstimated, spotProvider: spot.provider, spotAsOf: spot.asOf};
  }
  const incomplete = Object.keys(updates).length < Math.min(rows.length,LIVE_ROW_LIMIT);
  return {...base, pricingMode: estimated ? 'live_estimated' as const : !incomplete && Object.keys(updates).length ? 'live' as const : 'delayed' as const,
    spotProvider: [...providers].join(' + ') || null, chainProvider: [...chains].join(' + ') || null, updatesByContractKey: updates};
}
