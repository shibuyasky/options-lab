import {MarketCache, withinDeadline} from './marketDataFeeds.ts';
import {alpacaMarketData, usesAlpaca} from './alpacaMarketData.ts';
import {yahooSymbol} from './equityTape.ts';

/** Ranges in span order; each interval allows a contiguous slice of them. */
export const RANGES = ['1d', '5d', '1m', '3m', '6m', 'ytd', '1y', '5y'] as const;
export type ChartRange = typeof RANGES[number];
export const INTERVALS = {
  '1m': {yahoo: '1m', alpaca: '1Min', min: '1d', max: '5d', fallback: '1d', ttl: 15_000},
  '5m': {yahoo: '5m', alpaca: '5Min', min: '1d', max: '1m', fallback: '5d', ttl: 15_000},
  '15m': {yahoo: '15m', alpaca: '15Min', min: '1d', max: '1m', fallback: '5d', ttl: 60_000},
  '30m': {yahoo: '30m', alpaca: '30Min', min: '1d', max: '1m', fallback: '1m', ttl: 60_000},
  '1h': {yahoo: '60m', alpaca: '1Hour', min: '1d', max: '1y', fallback: '1m', ttl: 60_000},
  // Yahoo has no 4-hour bars: 1h bars are grouped into 4-hour session buckets.
  '4h': {yahoo: '60m', alpaca: '4Hour', min: '1d', max: '1y', fallback: '3m', ttl: 60_000},
  '1d': {yahoo: '1d', alpaca: '1Day', min: '1m', max: '5y', fallback: '6m', ttl: 300_000},
  '1wk': {yahoo: '1wk', alpaca: '1Week', min: '1y', max: '5y', fallback: '1y', ttl: 300_000},
  '1mo': {yahoo: '1mo', alpaca: '1Month', min: '5y', max: '5y', fallback: '5y', ttl: 300_000},
} as const satisfies Record<string, {min: ChartRange; max: ChartRange; fallback: ChartRange} & Record<string, unknown>>;
export type ChartInterval = keyof typeof INTERVALS;
const YAHOO_RANGE: Record<ChartRange, string> = {'1d': '1d', '5d': '5d', '1m': '1mo', '3m': '3mo', '6m': '6mo', ytd: 'ytd', '1y': '1y', '5y': '5y'};
const SPAN_DAYS: Record<Exclude<ChartRange, 'ytd'>, number> = {'1d': 4, '5d': 7, '1m': 31, '3m': 92, '6m': 183, '1y': 366, '5y': 1830};

export type Bar = {time: number; open: number | null; high: number | null; low: number | null; close: number; volume: number | null};
export type EquityChart = {symbol: string; interval: ChartInterval; range: ChartRange; dataSource: 'delayed' | 'live';
  provider: string; asOf: string; previousClose: number | null; ohlcAvailable: boolean; bars: Bar[]};

/** Clamps a range into the interval's supported span, so an upstream request never fails on span limits. */
export function effectiveRange(interval: ChartInterval, range?: ChartRange): ChartRange {
  const {min, max, fallback} = INTERVALS[interval];
  if (!range) return fallback;
  const i = RANGES.indexOf(range);
  return i < RANGES.indexOf(min) ? min : i > RANGES.indexOf(max) ? max : range;
}

/** Strict query validation. Null means 400; a known range outside the interval's span is clamped, not rejected. */
export function chartQuery(params: URLSearchParams): {symbol: string; interval: ChartInterval; range: ChartRange} | null {
  const symbol = (params.get('symbol') ?? '').trim().toUpperCase(), interval = params.get('interval') ?? '1d', range = params.get('range');
  if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) || !Object.hasOwn(INTERVALS, interval)) return null;
  if (range !== null && !(RANGES as readonly string[]).includes(range)) return null;
  return {symbol, interval: interval as ChartInterval, range: effectiveRange(interval as ChartInterval, (range ?? undefined) as ChartRange | undefined)};
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
type Row = {time: number; open?: unknown; high?: unknown; low?: unknown; close?: unknown; volume?: unknown};
const consistent = (r: Row) => positive(r.open) && positive(r.high) && positive(r.low) && positive(r.close) &&
  r.high >= Math.max(r.open, r.close, r.low) && r.low <= Math.min(r.open, r.close);
/**
 * Integer epoch seconds, strictly ascending, one bar per time (the later row wins). Rows with a malformed OHLC are
 * dropped; if most rows lack OHLC the series is close-only (open/high/low null). Wicks are never invented.
 */
export function normalizeBars(rows: Row[]) {
  const byTime = new Map<number, Row>();
  for (const r of rows) if (Number.isFinite(r.time) && positive(r.close)) byTime.set(Math.floor(r.time), {...r, time: Math.floor(r.time)});
  const closes = [...byTime.values()].sort((a, b) => a.time - b.time);
  const full = closes.filter(consistent);
  const ohlcAvailable = full.length > 0 && full.length >= .8 * closes.length;
  const volume = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
  const bars: Bar[] = (ohlcAvailable ? full : closes).map(r => ({time: r.time, open: ohlcAvailable ? r.open as number : null,
    high: ohlcAvailable ? r.high as number : null, low: ohlcAvailable ? r.low as number : null, close: r.close as number, volume: volume(r.volume)}));
  return {bars, ohlcAvailable};
}

const etDay = (seconds: number) => new Date(seconds * 1000).toLocaleDateString('en-CA', {timeZone: 'America/New_York'});
/** Groups hourly bars into 4-hour buckets per New York session day (09:30–13:30, 13:30–close). */
export function toFourHour(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  let day = '', index = 0, key = '';
  for (const b of bars) {
    const d = etDay(b.time);
    index = d === day ? index + 1 : 0;
    day = d;
    const k = d + ':' + Math.floor(index / 4), last = out.at(-1);
    if (k !== key || !last) { out.push({...b}); key = k; continue; }
    last.close = b.close;
    if (last.high !== null && b.high !== null) last.high = Math.max(last.high, b.high);
    if (last.low !== null && b.low !== null) last.low = Math.min(last.low, b.low);
    last.volume = last.volume === null || b.volume === null ? last.volume ?? b.volume : last.volume + b.volume;
  }
  return out;
}

type Yahoo = {chart: {result?: {meta: {symbol: string; chartPreviousClose?: number; previousClose?: number; regularMarketTime?: number},
  timestamp?: number[], indicators: {quote: {open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[];
  close?: (number | null)[]; volume?: (number | null)[]}[]}}[]}};
const headers = {'User-Agent': 'Mozilla/5.0 (compatible; OptionsLab/1.0)', Accept: 'application/json'};

export async function loadYahooChart(symbol: string, interval: ChartInterval, range: ChartRange, fetcher: typeof fetch = fetch): Promise<EquityChart | null> {
  const remote = yahooSymbol(symbol);
  const query = new URLSearchParams({range: YAHOO_RANGE[range], interval: INTERVALS[interval].yahoo, includePrePost: 'false'});
  const data = await withinDeadline(5000, async signal => {
    const r = await fetcher('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(remote) + '?' + query, {signal, redirect: 'error', headers});
    return r.ok ? await r.json() as Yahoo : null;
  });
  const value = data?.chart.result?.[0];
  // Match Yahoo's own spelling, then answer with the caller's symbol.
  if (!value || value.meta.symbol !== remote) return null;
  const q = value.indicators.quote[0] ?? {};
  const normalized = normalizeBars((value.timestamp ?? []).map((time, i) =>
    ({time, open: q.open?.[i], high: q.high?.[i], low: q.low?.[i], close: q.close?.[i], volume: q.volume?.[i]})));
  const bars = interval === '4h' ? toFourHour(normalized.bars) : normalized.bars;
  if (!bars.length) return null;
  const previousClose = value.meta.chartPreviousClose ?? value.meta.previousClose;
  return {symbol, interval, range, dataSource: 'delayed', provider: 'Yahoo Finance',
    asOf: new Date(Math.max(bars.at(-1)!.time, value.meta.regularMarketTime ?? 0) * 1000).toISOString(),
    previousClose: positive(previousClose) ? previousClose : null, ohlcAvailable: normalized.ohlcAvailable, bars};
}

async function loadAlpacaChart(symbol: string, interval: ChartInterval, range: ChartRange): Promise<EquityChart | null> {
  const now = Date.now();
  const start = range === 'ytd' ? Date.UTC(new Date(now).getUTCFullYear(), 0, 1) : now - SPAN_DAYS[range] * 86_400_000;
  const rows = await alpacaMarketData.stockBars(symbol, INTERVALS[interval].alpaca, new Date(start).toISOString());
  const parsed = rows.map(b => ({time: Date.parse(b.t) / 1000, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v}));
  const last = parsed.at(-1);
  // A 1d range keeps the newest New York session only.
  const {bars, ohlcAvailable} = normalizeBars(range === '1d' && last ? parsed.filter(b => etDay(b.time) === etDay(last.time)) : parsed);
  if (!bars.length) return null;
  return {symbol, interval, range, dataSource: 'live', provider: 'Alpaca SIP',
    asOf: new Date(bars.at(-1)!.time * 1000).toISOString(), previousClose: null, ohlcAvailable, bars};
}

const cache = new MarketCache<EquityChart>(300, Date.now);
export function equityChart(symbol: string, interval: ChartInterval, range: ChartRange) {
  if (usesAlpaca()) return loadAlpacaChart(symbol, interval, range);
  return cache.get([symbol, interval, range].join(':'), INTERVALS[interval].ttl, () => loadYahooChart(symbol, interval, range));
}
