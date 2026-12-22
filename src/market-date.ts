import {sessionHours} from '../public/components/sessionHours.js';

const newYorkDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});
const newYorkHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23',
});

export const DAY_MS = 86_400_000;
export const marketDate = (time: number) => newYorkDate.format(time);

/** Integer New York dates for ranking. An unlisted day cannot be an expiration. */
export function calendarDte(expiration: string, now: number) {
  const day = Date.parse(expiration);
  if (!Number.isFinite(day) || !Number.isFinite(now) || expiration.startsWith('0000-') ||
      new Date(day).toISOString().slice(0, 10) !== expiration || !sessionHours(day)) return NaN;
  return (day - Date.parse(marketDate(now))) / DAY_MS;
}

/** Fixed 16:00 ET reference for wall-clock conversions. Use chainDte for session pricing. */
export function optionDte(expiration: string, now: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiration) || expiration.startsWith('0000-')) return NaN;
  const utcClose = Date.parse(expiration + 'T20:00:00Z');
  if (!Number.isFinite(utcClose) || new Date(utcClose).toISOString().slice(0, 10) !== expiration) return NaN;
  const hourAdjustment = (16 - Number(newYorkHour.format(utcClose))) * 3_600_000;
  return (utcClose + hourAdjustment - now) / DAY_MS;
}
