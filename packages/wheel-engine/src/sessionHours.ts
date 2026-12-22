const DAY_MS = 86400000;
// https://www.nasdaqtrader.com/Trader.aspx?id=optionshours (ETF and ETN classes only)
const late = new Set('DBA DBB DBC DBO DIA DRAM EEM EFA EWY EWZ FXI GLD HYG IBIT IEF IVV IWM IWN IWO IYR KBE KRE KWEB LQD MDY MOO OEF QQQ RSP SLV SMH SOXL SOXX SPY SVIX SVXY TIP TLT UNG UUP UVIX UVXY VIXM VIXY VOO VXX VXZ XHB XLB XLC XLE XLF XLI XLK XLP XLRE XLU XLV XLY XME XOP XRT'.split(' '));
export const optionClose = (symbol: string, close: number) => late.has(symbol) ? close + 900000 : close;

export const weekday = (day: number) => new Date(day).getUTCDay();
export const nthDay = (year: number, month: number, dayOfWeek: number, n: number) => {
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

export function sessionHours(day: number) {
  if (!Number.isFinite(day) || day % DAY_MS !== 0) return null;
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
