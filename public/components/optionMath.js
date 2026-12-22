import {sessionHours, optionClose} from './sessionHours.js';
const dayMs = 86_400_000;
const nyDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'});
const nyHour = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23'});
const density = z => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);

export const contractSize = 100;
export const QUOTE_MAX_AGE_MS = 120_000;
/** Server-stamped quote times meet the browser clock: allow this much skew, never more. */
export const CLOCK_SKEW_MS = 5_000;
/** True while a chain will still be inside the 2-minute freshness limit `ahead` ms from now. For live quotes it uses the
 * older of retrievedAt and asOf (last trade), because retrievedAt is stamped when served and can hide feed-cache age. */
export function quotesFresh(chain, now, ahead = 0) {
  const stamps = chain?.dataSource === 'live' ? [chain.retrievedAt, chain.asOf] : [chain?.retrievedAt];
  return stamps.every(value => {
    const age = now - Date.parse(value ?? '');
    return age >= -CLOCK_SKEW_MS && age + ahead <= QUOTE_MAX_AGE_MS;
  });
}
export function closeReviewUntil(row, now) {
  if (row.snapshotTimed && row.provider === 'Yahoo' && !row.quoteAt) row = {...row, quoteAt:row.asOf};
  let day = Date.parse(marketDay(now));
  const hour = (date,h) => date + (20+h-Number(nyHour.format(date+20*3600000)))*3600000;
  const current = sessionHours(day);
  if (current && now >= hour(day,9.5) && now < hour(day,current.close)) return 0;
  let next = day;
  if (current && now >= hour(day,current.close)) next += dayMs;
  else day -= dayMs;
  while (!sessionHours(next)) next += dayMs;
  while (!sessionHours(day)) day -= dayMs;
  const close = hour(day,sessionHours(day).close), end = optionClose(row.ticker,close);
  const window = row.provider === 'Robinhood' ? QUOTE_MAX_AGE_MS : 1200000;
  const valid = (stamp,at) => Date.parse(stamp) >= at-window && Date.parse(stamp) <= at+CLOCK_SKEW_MS;
  return now >= end && valid(row.asOf,close) && valid(row.quoteAt,end) &&
    (end === close || (Date.parse(row.quoteAt) <= end && Date.parse(row.quoteAt) >= end-QUOTE_MAX_AGE_MS)) &&
    (!row.closeAt || valid(row.closeAt,close) || valid(row.closeAt,end)) &&
    Date.parse(row.retrievedAt) >= end-window && Date.parse(row.retrievedAt) <= now+CLOCK_SKEW_MS ? hour(next,9.5) : 0;
}
export const rate = .04;
export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const marketDay = now => nyDate.format(now);
export const isoDay = time => new Date(time).toISOString().slice(0, 10);
export const calendarDays = (date, now) => (Date.parse(date) - Date.parse(marketDay(now))) / dayMs;

export function expiryDays(date, now) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const close = Date.parse(date + 'T20:00:00Z');
  if (!Number.isFinite(close) || isoDay(close) !== date) return NaN;
  const day = new Date(close);
  const early = date.endsWith('-07-03') || date.endsWith('-12-24') ||
    (day.getUTCMonth() === 10 && day.getUTCDay() === 5 && day.getUTCDate() >= 23 && day.getUTCDate() <= 29);
  return (close + ((early ? 13 : 16) - Number(nyHour.format(close))) * 3_600_000 - now) / dayMs;
}

export function normalCdf(z) {
  const t = 1 / (1 + .2316419 * Math.abs(z));
  const tail = density(z) * t * (.31938153 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z < 0 ? tail : 1 - tail;
}

/**
 * Estimated chance in percent that a contract expires worthless: N(d2) for a put, N(-d2) for a call.
 * 1 - |delta| overstates it when volatility is high, so it is only the fallback for a quote without IV.
 */
export function probOtm({kind, spot, strike, iv, dte, delta}) {
  if (iv > 0 && spot > 0 && strike > 0 && dte > 0) {
    const years = dte / 365, d2 = (Math.log(spot / strike) + (rate - iv ** 2 / 2) * years) / (iv * Math.sqrt(years));
    return 100 * normalCdf(kind === 'CALL' ? -d2 : d2);
  }
  return Number.isFinite(delta) ? 100 * (1 - Math.abs(delta)) : null;
}
export const PROB_OTM_NOTE = 'Estimated from implied volatility, or 1 − |Δ| when the quote has none. Not a guarantee.';

export function intrinsic(kind, spot, strike) {
  return Math.max(0, (kind === 'CALL' ? 1 : -1) * (spot - strike));
}

// European option values, zero dividends. Theta is daily and vega is per IV point.
export function optionValue(kind, spot, strike, years, iv) {
  const direction = kind === 'CALL' ? 1 : -1;
  if (years <= 0) return {price: intrinsic(kind, spot, strike), delta: direction * Number(direction * (spot - strike) > 0), theta: 0, vega: 0};
  const discounted = strike * Math.exp(-rate * years);
  if (spot <= 0) return {price: kind === 'PUT' ? discounted : 0, delta: kind === 'PUT' ? -1 : 0, theta: 0, vega: 0};
  const rootTime = Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate + iv ** 2 / 2) * years) / (iv * rootTime);
  const d2 = d1 - iv * rootTime;
  const nd1 = normalCdf(direction * d1), nd2 = normalCdf(direction * d2);
  return {
    price: Math.max(0, direction * (spot * nd1 - discounted * nd2)), delta: direction * nd1,
    theta: (-spot * density(d1) * iv / (2 * rootTime) - direction * rate * discounted * nd2) / 365,
    gamma: density(d1) / (spot * iv * rootTime),
    vega: spot * density(d1) * rootTime / 100,
    rho: direction * years * discounted * nd2 / 100,
  };
}
