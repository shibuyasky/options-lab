import {DAY_MS, marketDate, optionDte} from '../market-date.ts';

export type MarketState = 'open' | 'pre' | 'after' | 'closed';

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
});
const dateString = (day: number) => new Date(day).toISOString().slice(0, 10);
const weekday = (day: number) => new Date(day).getUTCDay();
const nthDay = (year: number, month: number, dayOfWeek: number, n: number) => {
  const first = Date.UTC(year, month, 1);
  return first + ((dayOfWeek - weekday(first) + 7) % 7 + (n - 1) * 7) * DAY_MS;
};
const observed = (day: number) => day + (weekday(day) === 6 ? -1 : weekday(day) === 0 ? 1 : 0) * DAY_MS;

function goodFriday(year: number) {
  // Gregorian computus for Easter Sunday.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const date = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(date / 31) - 1, date % 31 + 1) - 2 * DAY_MS;
}

function sessionHours(day: number) {
  if (weekday(day) === 0 || weekday(day) === 6) return null;
  const year = new Date(day).getUTCFullYear();
  const newYear = Date.UTC(year, 0, 1);
  const mayEnd = Date.UTC(year, 4, 31);
  const thanksgiving = nthDay(year, 10, 4, 4);
  const holidays = [
    ...(weekday(newYear) === 6 ? [] : [observed(newYear)]),
    nthDay(year, 0, 1, 3), nthDay(year, 1, 1, 3), goodFriday(year),
    mayEnd - ((weekday(mayEnd) + 6) % 7) * DAY_MS, observed(Date.UTC(year, 5, 19)),
    observed(Date.UTC(year, 6, 4)), nthDay(year, 8, 1, 1), thanksgiving, observed(Date.UTC(year, 11, 25)),
  ];
  if (holidays.includes(day)) return null;
  const early = [Date.UTC(year, 6, 3), thanksgiving + DAY_MS, Date.UTC(year, 11, 24)].includes(day);
  return early ? {close: 13, late: 17} : {close: 16, late: 20};
}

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

export function chainDte(expiration: string, now: number) {
  const dte = optionDte(expiration, now);
  const session = Number.isFinite(dte) ? sessionHours(Date.parse(expiration)) : null;
  return session ? dte - (16 - session.close) / 24 : NaN;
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

function listedFriday(friday: number) {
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
  return [...dates].sort((a, b) => a - b).map(dateString).filter(date => chainDte(date, now) > 0);
}
