import {optionClose, sessionHours, weekday, nthDay} from './sessionHours.ts';
export {optionClose} from './sessionHours.ts';
import {DAY_MS, marketDate, optionDte} from './market-date.ts';

export type MarketState = 'open' | 'pre' | 'after' | 'closed';

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
});
const dateString = (day: number) => new Date(day).toISOString().slice(0, 10);

// US core equity and standard extended-hours sessions, in New York time.
export function marketState(now: number): MarketState {
  const session = sessionHours(Date.parse(marketDate(now)));
  if (!session) return 'closed';
  const [hour, minute] = clock.format(now).split(':').map(Number);
  const minutes = hour * 60 + minute;
  if (minutes < 240 || minutes >= session.late * 60) return 'closed';
  if (minutes < 570) return 'pre';
  return minutes < session.close * 60 ? 'open' : 'after';
}

export function chainDte(expiration: string, now: number, symbol = '') {
  const dte = optionDte(expiration, now);
  const session = Number.isFinite(dte) ? sessionHours(Date.parse(expiration)) : null;
  if (!session) return NaN;
  const remaining = Math.round(dte * DAY_MS) - (16 - session.close) * 3_600_000;
  return optionClose(symbol.toUpperCase(), remaining) / DAY_MS;
}

export function tapeSession(now: number) {
  const date = marketDate(now), today = Date.parse(date);
  const regularClose = (day: number, hour: number) => optionDte(dateString(day), 0) * DAY_MS - (16 - hour) * 3_600_000;
  const close = regularClose(today, sessionHours(today)?.close ?? 16);
  const open = regularClose(today, 9.5);
  let previous = today - DAY_MS;
  while (!sessionHours(previous)) previous -= DAY_MS;
  return {open, close, previousClose: regularClose(previous, sessionHours(previous)!.close)};
}

export function lastRegularClose(now: number) {
  const {close, previousClose} = tapeSession(now);
  return sessionHours(Date.parse(marketDate(now))) && now >= close ? close : previousClose;
}

export function listedFriday(friday: number) {
  if (!Number.isFinite(friday) || friday % DAY_MS !== 0) return NaN;
  while (!sessionHours(friday)) friday -= DAY_MS;
  return friday;
}

export function expirationKind(date: string, now: number) {
  const today = Date.parse(marketDate(now));
  const day = Date.parse(date);
  const utcDate = new Date(day);
  if (day === today) return '0DTE' as const;
  if (day - today >= 365 * DAY_MS) return 'LEAPS' as const;
  return day === listedFriday(nthDay(utcDate.getUTCFullYear(), utcDate.getUTCMonth(), 5, 3)) ?
    'monthly' as const : 'weekly' as const;
}

export function simulatedExpirations(symbol: string, now: number) {
  const today = Date.parse(marketDate(now));
  const dates = new Set<number>();
  if (['SPY', 'QQQ', 'IWM'].includes(symbol)) {
    for (let offset = 0; offset < 7; offset++) dates.add(today + offset * DAY_MS);
  }
  const friday = today + ((5 - weekday(today) + 7) % 7) * DAY_MS;
  for (let week = 0; week < 8; week++) dates.add(listedFriday(friday + week * 7 * DAY_MS));
  const year = new Date(today).getUTCFullYear(), month = new Date(today).getUTCMonth();
  for (let m = 0; m <= 12; m++) dates.add(listedFriday(nthDay(year, month + m, 5, 3)));
  for (let y = 1; y <= 3; y++) dates.add(listedFriday(nthDay(year + y, 0, 5, 3)));
  return [...dates].sort((a, b) => a - b).map(dateString).filter(date => chainDte(date, now, symbol) > 0);
}
