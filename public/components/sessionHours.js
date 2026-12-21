const DAY_MS = 86400000;
// https://www.nasdaqtrader.com/Trader.aspx?id=optionshours (ETF and ETN classes only)
const late = new Set('DBA DBB DBC DBO DIA DRAM EEM EFA EWY EWZ FXI GLD HYG IBIT IEF IVV IWM IWN IWO IYR KBE KRE KWEB LQD MDY MOO OEF QQQ RSP SLV SMH SOXL SOXX SPY SVIX SVXY TIP TLT UNG UUP UVIX UVXY VIXM VIXY VOO VXX VXZ XHB XLB XLC XLE XLF XLI XLK XLP XLRE XLU XLV XLY XME XOP XRT'.split(' '));
export const optionClose = (symbol, close) => late.has(symbol) ? close + 900000 : close;

export const weekday = (day) => new Date(day).getUTCDay();
export const nthDay = (year, month, dayOfWeek, n) => {
  const first = Date.UTC(year, month, 1);
  return first + ((dayOfWeek - weekday(first) + 7) % 7 + (n - 1) * 7) * DAY_MS;
};
const observed = (day) => day + (weekday(day) === 6 ? -1 : weekday(day) === 0 ? 1 : 0) * DAY_MS;

function goodFriday(year) {
  // Gregorian computus for Easter Sunday.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const date = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(date / 31) - 1, date % 31 + 1) - 2 * DAY_MS;
}

export function sessionHours(day) {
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

const nyParts = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});

/** US equity session in New York time, holiday- and half-day-aware: open, pre, after, weekend, holiday or closed (overnight). */
export function marketSession(now = Date.now()) {
  const p = Object.fromEntries(nyParts.formatToParts(now).map(({type, value}) => [type, value]));
  const day = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  const why = 'Outside regular hours (9:30 AM–4:00 PM ET) fewer market makers quote options, so bid/ask spreads can be much wider.';
  if (weekday(day) === 0 || weekday(day) === 6) return {state: 'weekend', label: 'Weekend Closed', title: why};
  const session = sessionHours(day);
  if (!session) return {state: 'holiday', label: 'Holiday Closed', title: 'US market holiday. ' + why};
  if (minutes >= 570 && minutes < session.close * 60) return {state: 'open', label: 'Market Open',
    title: 'Regular session until ' + (session.close === 13 ? '1:00' : '4:00') + ' PM ET. Quotes are tightest now.'};
  if (minutes >= 240 && minutes < 570) return {state: 'pre', label: 'Pre-Market', title: why};
  if (minutes >= session.close * 60 && minutes < session.late * 60) return {state: 'after', label: 'After-Hours', title: why};
  return {state: 'closed', label: 'Market Closed', title: why};
}
