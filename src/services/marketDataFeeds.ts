import {DAY_MS, marketDate, optionDte} from '../market-date.ts';
import {yahooFetch} from './yahooSession.ts';

export const QUOTE_TTL = 15_000;
export const CHAIN_TTL = 60_000;

export async function withinDeadline<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Market data deadline exceeded'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class MarketCache<T> {
  private readonly entries = new Map<string, {value: T | null; until: number}>();
  private readonly pending = new Map<string, Promise<T | null>>();

  constructor(maxEntries: number, now: () => number) {
    this.maxEntries = maxEntries;
    this.now = now;
  }

  private readonly maxEntries: number;
  private readonly now: () => number;

  get(key: string, ttl: number, load: () => Promise<T | null>): Promise<T | null> {
    const entry = this.entries.get(key);
    if (entry && entry.until > this.now()) return Promise.resolve(entry.value);
    const pending = this.pending.get(key);
    if (pending) return pending;
    if (this.pending.size >= this.maxEntries) return Promise.resolve(null);
    const task = Promise.resolve().then(load).catch(() => null).then(value => {
      this.entries.delete(key);
      if (this.entries.size >= this.maxEntries) this.entries.delete(this.entries.keys().next().value!);
      this.entries.set(key, {value, until: this.now() + (value === null ? 5_000 : ttl)});
      return value;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }
}

type GetOptions = {send?: (url: URL, init: RequestInit) => Promise<Response>; timeout?: number; onOutcome?: (outcome: string) => void};
type HostLimit = {active: number; windowStart: number; requests: number; blockedUntil: number; failures: number[]};
// One slow response must not block a whole host: back off only after 3 consecutive timeouts within 10 s.
const FAILURE_BURST = 3, FAILURE_WINDOW_MS = 10_000;

export function marketDataFeeds(fetcher: typeof fetch, now: () => number, timeoutMs: number) {
  const limits = new Map<string, HostLimit>();
  const standard = new MarketCache<unknown>(512, now);
  const chains = new MarketCache<unknown>(24, now);

  async function get<T>(url: URL, ttl: number, headers: Record<string, string> = {}, chain = false, retry = false,
      {send = fetcher, timeout = timeoutMs, onOutcome}: GetOptions = {}): Promise<T | null> {
    const cache = chain ? chains : standard;
    const start = now();
    let cacheHit = true, outcome = 'blocked';
    const result = await cache.get(url.href, ttl, async () => {
      cacheHit = false;
      const current = now();
      const limit = limits.get(url.hostname) ?? {active: 0, windowStart: current, requests: 0, blockedUntil: 0, failures: []};
      limits.set(url.hostname, limit);
      if (current - limit.windowStart >= 60_000) {
        limit.windowStart = current;
        limit.requests = 0;
      }
      if (limit.blockedUntil > current || limit.active >= 40 || limit.requests >= 120) return null;
      limit.active++;
      limit.requests++;
      let timedOut = false;
      try {
        return await withinDeadline(timeout, async signal => {
          signal.addEventListener('abort', () => { timedOut = true; }, {once:true});
          const response = await send(url, {headers: {Accept: 'application/json', ...headers}, signal, redirect: 'error'});
          if (signal.aborted) return null;
          if (!response.ok) {
            limit.failures = [];
            outcome = 'http_' + response.status;
            if (response.status === 429) {
              const retry = response.headers.get('Retry-After');
              const delay = retry === null ? NaN : /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - now();
              const until = now() + (Number.isFinite(delay) ? Math.max(1000, delay) : 30_000);
              limit.blockedUntil = Math.max(limit.blockedUntil, until);
            }
            void response.body?.cancel().catch(() => {});
            return null;
          }
          const body = await response.json();
          if (signal.aborted) return null;
          limit.failures = [];
          outcome = 'ok';
          return body;
        });
      } catch {
        outcome = timedOut ? 'timeout' : 'error';
        if (!timedOut) { limit.failures = []; return null; }
        const at = now();
        limit.failures = [...limit.failures.filter(time => at - time < FAILURE_WINDOW_MS), at];
        if (limit.failures.length >= FAILURE_BURST) {
          limit.blockedUntil = Math.max(limit.blockedUntil, at + 5_000);
          limit.failures = [];
        }
        return null;
      } finally {
        limit.active--;
      }
    }) as T | null;
    if (!cacheHit) onOutcome?.(outcome);
    const provider = url.hostname.match(/(?:^|\.)(tradier|nasdaq|cboe|yahoo)\.com$/)?.[1] ?? 'other';
    console.info(JSON.stringify({event:'market_attempt', provider, elapsedMs:now()-start,
      outcome:cacheHit ? result === null ? 'empty' : 'ok' : outcome, cacheHit, retry}));
    return result;
  }

  return get;
}

export type DataSource = 'live' | 'delayed' | 'simulated';
export const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
export const positive = (value: unknown) => (finite(value) ?? 0) > 0 ? value as number : null;
export const nonnegative = (value: unknown) => (finite(value) ?? -1) >= 0 ? value as number : null;
const array = <T>(value: T | T[] | null | undefined): T[] =>
  value == null ? [] : Array.isArray(value) ? value : [value];

export interface FeedQuote {
  quoteAt?: string | null;
  price: number;
  bid: number | null;
  ask: number | null;
  previousClose?: number | null;
  netChange?: number | null;
  pctChange?: number | null;
  dayHigh?: number | null;
  dayLow?: number | null;
  volume?: number | null;
  asOf: string | null;
  dataSource: 'live' | 'delayed';
  provider: string;
}

type OptionKind = 'CALL' | 'PUT';
export interface FeedContract {
  multiplier?: number | null;
  quoteAt?: string | null;
  /** When the feed last computed its Greeks and IV. Tradier's come from ORATS about once an hour, so this never stands for the quote's age. */
  greeksAt?: string | null;
  symbol: string;
  expiration: string;
  kind: OptionKind;
  strike: number;
  bid: number | null;
  ask: number | null;
  last: number | null;
  volume: number | null;
  openInterest: number | null;
  iv: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  rho: number | null;
}

type FeedGreeks = Partial<Pick<FeedContract, 'delta' | 'gamma' | 'theta' | 'vega' | 'rho'>>;
type ChainFields = {bid?: number; ask?: number; volume?: number; open_interest?: number};
type CboeOption = ChainFields & FeedGreeks & {option?: string; iv?: number; last_trade_price?: number};
type TradierOption = ChainFields & {
  contract_size?: number; root_symbol?: string; bid_date?: number; ask_date?: number;
  symbol?: string; option_type?: string; strike?: number; last?: number; expiration_date?: string;
  greeks?: FeedGreeks & {mid_iv?: number; updated_at?: string};
};
type CboeQuote = {
  current_price?: number; prev_day_close?: number; price_change?: number; price_change_percent?: number;
  bid?: number; ask?: number; high?: number; low?: number; volume?: number; iv30?: number; last_trade_time?: string;
};
type TradierQuote = {
  last?: number; prevclose?: number; change?: number; change_percentage?: number;
  bid?: number; ask?: number; high?: number; low?: number; volume?: number; trade_date?: number; bid_date?: number; ask_date?: number;
};
type NasdaqQuote = {
  primaryData?: {lastSalePrice?: string; netChange?: string; percentageChange?: string; volume?: string;
    bidPrice?: string; askPrice?: string; isRealTime?: boolean; lastTradeTimestamp?: string};
  keyStats?: {dayrange?: {value?: string}};
  notifications?: {eventTypes?: {eventName?: string; message?: string}[]}[];
};
type CboeBar = {datetime?: string; date?: string; price?: {close?: number}; close?: number};

export interface DailyClose {date: string; close: number}

// Live = trade time at most 2 minutes old, allowing 5 s of provider clock skew (the browser uses the same window).
export const liveTime = (now: number, time: number) => now - time >= -5_000 && now - time <= 120_000;

/** Provider timestamps arrive as Unix seconds or milliseconds; values below 1e11 are seconds. */
export const epochMs = (time: number) => !(time > 0) ? NaN : time < 1e11 ? time * 1000 : time;
/** Tradier writes "2025-09-15 13:59:03" without a zone. It is UTC: read as New York time its own example would lie three hours after the quote. */
export const tradierGreeksAt = (value: unknown) => typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? iso(Date.parse(value.replace(' ', 'T') + 'Z')) : null;
/** BRK.B, BRK/B and BRK-B name the same listing. */
export const sameRoot = (root: unknown, symbol: string) =>
  typeof root === 'string' && root.toUpperCase().replace(/[^A-Z0-9]/g, '') === symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');

function iso(time: number) {
  const date = new Date(time);
  return Number.isFinite(date.valueOf()) ? date.toISOString() : null;
}

function easternTimestamp(value: string | undefined) {
  if (typeof value !== 'string' || !value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/.exec(value);
  if (!match) return iso(Date.parse(value));
  const utc = Date.parse(`${match[1]}T${match[2]}Z`);
  return iso(utc + optionDte(match[1], 0) * DAY_MS - Date.parse(`${match[1]}T16:00:00Z`));
}

function exchangeNumber(value: string | undefined) {
  if (typeof value !== 'string' || !value) return null;
  const cleaned = value.replace(/[$,%]/g, '').trim();
  return cleaned ? finite(Number(cleaned)) : null;
}

const exchangeDate = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}\b/i;
function nasdaqTimestamp(value: string | undefined) {
  if (typeof value !== 'string') return null;
  const date = value.match(exchangeDate)?.[0];
  const time = value.match(/(\d{1,2}):(\d{2}) (AM|PM)/i);
  if (!date || !time) return null;
  const day = iso(Date.parse(date + ' UTC'))?.slice(0, 10);
  const hour = Number(time[1]) % 12 + (time[3].toUpperCase() === 'PM' ? 12 : 0);
  return easternTimestamp(`${day}T${String(hour).padStart(2, '0')}:${time[2]}`);
}

function prices(fields: ChainFields, greeks: FeedGreeks | undefined, iv: unknown, last: unknown) {
  return {
    bid: nonnegative(fields.bid), ask: positive(fields.ask), last: positive(last),
    volume: nonnegative(fields.volume), openInterest: nonnegative(fields.open_interest),
    iv: positive(iv), delta: finite(greeks?.delta), gamma: finite(greeks?.gamma),
    theta: finite(greeks?.theta), vega: finite(greeks?.vega), rho: finite(greeks?.rho),
  };
}

/** The Tradier token: OPTION_CHAIN_API_KEY, or TRADIER_ACCESS_TOKEN (Vercel's Tradier setup) or TRADIER_API_TOKEN. */
export function tradierKey(env: NodeJS.ProcessEnv = process.env) {
  return env.OPTION_CHAIN_API_KEY?.trim() || env.TRADIER_ACCESS_TOKEN?.trim() || env.TRADIER_API_TOKEN?.trim() || undefined;
}

type YahooOption = {contractSymbol?: string; strike?: number; bid?: number; ask?: number; lastPrice?: number; volume?: number;
  openInterest?: number; impliedVolatility?: number; contractSize?: string};
type YahooOptions = {optionChain?: {result?: {expirationDates?: number[];
  quote?: {regularMarketPrice?: number; regularMarketTime?: number; regularMarketPreviousClose?: number; earningsTimestampStart?: number; earningsTimestampEnd?: number; bid?: number; ask?: number};
  options?: {expirationDate?: number; calls?: YahooOption[]; puts?: YahooOption[]}[]}[]}};
type YahooChart = {chart?: {result?: {meta?: {symbol?: string; regularMarketPrice?: number}; timestamp?: number[];
  indicators?: {quote?: {close?: (number | null)[]}[]}}[]}};
const YAHOO_TIMEOUT = 6_000;
const IV_TTL = 10 * 60_000;

/**
 * 30-day at-the-money IV: the call and put at the strike nearest the stock, averaged so rates and dividends cancel.
 * shortcut: uses the one expiration nearest 30 days (20 to 45); interpolate two if thin names jump between expirations.
 */
export function atmIv(contracts: readonly FeedContract[], spot: number) {
  const quoted = (kind: OptionKind) => new Map(contracts.filter(c => c.kind === kind && c.iv !== null && (c.bid ?? 0) > 0 && (c.ask ?? 0) >= c.bid!)
    .map(c => [c.strike, c.iv!]));
  const calls = quoted('CALL'), puts = quoted('PUT');
  const [strike] = [...calls.keys()].filter(k => puts.has(k) && Math.abs(k / spot - 1) <= .05)
    .sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot));
  return strike === undefined ? null : (calls.get(strike)! + puts.get(strike)!) / 2;
}

export type TradierSecurity = {symbol?: string; exchange?: string; type?: string; description?: string};

export function createMarketFeeds(env: NodeJS.ProcessEnv, get: ReturnType<typeof marketDataFeeds>, fetcher: typeof fetch = fetch, now = Date.now) {
  const yahooSend = yahooFetch(fetcher, now);
  let tradierOutcome = 'unused', yahooOutcome = 'unused';
  const volatility = new MarketCache<{iv30: number; asOf: string | null}>(256, now);
  const key = tradierKey(env);
  const configured = (env.OPTION_CHAIN_PROVIDER?.trim().toLowerCase() || 'tradier') === 'tradier';
  const environment = env.OPTION_CHAIN_ENVIRONMENT?.trim().toLowerCase() || 'production';
  const sandbox = environment === 'sandbox';

  function tradier<T>(endpoint: string, params: Record<string, string>, ttl: number, chain = false) {
    if (!key || !configured || (!sandbox && environment !== 'production')) return Promise.resolve(null);
    const host = sandbox ? 'sandbox.tradier.com' : 'api.tradier.com';
    const url = new URL(`https://${host}/v1/markets/${endpoint}`);
    url.search = new URLSearchParams(params).toString();
    return get<T>(url, ttl, {Authorization: `Bearer ${key}`}, chain, false, {onOutcome: outcome => { tradierOutcome = outcome; }});
  }

  const cboe = <T>(endpoint: string, symbol: string, ttl: number, chain = false) => get<{data?: T}>(
    new URL(`https://cdn.cboe.com/api/global/delayed_quotes/${endpoint}/${encodeURIComponent(symbol)}.json`), ttl, {}, chain,
  );
  const cboeQuote = (quote: CboeQuote | undefined): FeedQuote | null => {
    const price = positive(quote?.current_price);
    if (!quote || price === null) return null;
    return {price, bid: positive(quote.bid), ask: positive(quote.ask), previousClose: positive(quote.prev_day_close),
      netChange: finite(quote.price_change), pctChange: finite(quote.price_change_percent), dayHigh: positive(quote.high),
      dayLow: positive(quote.low), volume: nonnegative(quote.volume), asOf: easternTimestamp(quote.last_trade_time),
      dataSource: 'delayed', provider: 'Cboe'};
  };

  const yahooChart = async (symbol: string, query: string, ttl: number) => {
    const remote = symbol.replaceAll('.', '-');
    const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(remote)}`);
    url.search = query;
    const data = await get<YahooChart>(url, ttl, {'User-Agent': 'Mozilla/5.0 (compatible; OptionsLab/1.0)'});
    const result = data?.chart?.result?.[0];
    return result?.meta?.symbol === remote ? result : null;
  };

  // Cboe's public feed has answered 403 since December 2026, so Yahoo fills in whatever it leaves empty.
  async function dailyCloses(symbol: string): Promise<DailyClose[]> {
    const result = await cboe<CboeBar[]>('charts/historical', symbol, 60 * 60_000);
    if (!array(result?.data).length) {
      const chart = await yahooChart(symbol, 'interval=1d&range=1y', 60 * 60_000);
      const closes = array(chart?.indicators?.quote)[0]?.close;
      return array(chart?.timestamp).flatMap((seconds, i) => {
        const time = iso(seconds * 1000), close = positive(closes?.[i]);
        return time && close !== null ? [{date: marketDate(seconds * 1000), close}] : [];
      });
    }
    return array(result?.data).flatMap(bar => {
      const date = (bar?.datetime ?? bar?.date)?.slice(0, 10);
      const close = positive(bar?.price?.close ?? bar?.close);
      return date && /^\d{4}-\d{2}-\d{2}$/.test(date) && close !== null ? [{date, close}] : [];
    }).sort((a, b) => a.date.localeCompare(b.date));
  }

  // null means the request failed (auth, rate limit, timeout); [] means Tradier found nothing.
  const securities = (data: {securities?: {security?: TradierSecurity | TradierSecurity[]} | null} | null) =>
    data === null ? null : array(data?.securities?.security ?? undefined);

  /** Delayed chain for one expiration (the nearest when none is given). Yahoo sends no greeks and no time per option quote: both stay null. */
  async function yahooChain(symbol: string, expiration: string | null) {
    const url = new URL(`https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol.replaceAll('.', '-'))}`);
    if (expiration) url.searchParams.set('date', String(Date.parse(expiration) / 1000));
    const data = await get<YahooOptions>(url, CHAIN_TTL, {}, true, false,
      {send: yahooSend, timeout: YAHOO_TIMEOUT, onOutcome: outcome => { yahooOutcome = outcome; }});
    const result = data?.optionChain?.result?.[0];
    const isoDate = (seconds: number | undefined) => iso((seconds ?? NaN) * 1000)?.slice(0, 10) ?? '';
    const price = positive(result?.quote?.regularMarketPrice);
    const quote: FeedQuote | null = price === null ? null : {price, bid: positive(result?.quote?.bid), ask: positive(result?.quote?.ask),
      previousClose: positive(result?.quote?.regularMarketPreviousClose), asOf: iso((result?.quote?.regularMarketTime ?? NaN) * 1000),
      dataSource: 'delayed', provider: 'Yahoo'};
    const contracts = array(result?.options).flatMap(group => (['CALL', 'PUT'] as const).flatMap(kind =>
      array(kind === 'CALL' ? group?.calls : group?.puts).flatMap((option): FeedContract[] => {
        const strike = positive(option?.strike);
        if (typeof option?.contractSymbol !== 'string' || strike === null) return [];
        // Yahoo reports a near-zero IV when a contract has no usable quote.
        const iv = (positive(option.impliedVolatility) ?? 0) > .01 ? option.impliedVolatility : null;
        const root = option.contractSymbol.slice(0, -15);
        return [{symbol: option.contractSymbol, expiration: isoDate(group.expirationDate), kind, strike, quoteAt: null,
          multiplier: option.contractSize === 'REGULAR' && sameRoot(root, symbol) ? 100 : null,
          ...prices({bid: option.bid, ask: option.ask, volume: option.volume, open_interest: option.openInterest}, undefined, iv, option.lastPrice)}];
      })));
    // Only use a single dated event. Do not pick an arbitrary day from an earnings window.
    const start=positive(result?.quote?.earningsTimestampStart);
    const earningsDate=start && start===result?.quote?.earningsTimestampEnd && iso(start*1000) ? marketDate(start*1000) : null;
    return {answered: Boolean(result), quote, earningsDate, expirations: array(result?.expirationDates).map(isoDate).filter(Boolean), contracts};
  }
  const yahooIv30 = (symbol: string) => volatility.get(symbol, IV_TTL, async () => {
    const days = (date: string) => (Date.parse(date) - now()) / 86_400_000;
    const nearest = await yahooChain(symbol, null);
    const [expiration] = nearest.expirations.filter(date => days(date) >= 20 && days(date) <= 45)
      .sort((a, b) => Math.abs(days(a) - 30) - Math.abs(days(b) - 30));
    const spot = nearest.quote?.price;
    if (!expiration || !spot) return null;
    const iv30 = atmIv((await yahooChain(symbol, expiration)).contracts, spot);
    return iv30 === null ? null : {iv30, asOf: nearest.quote!.asOf ?? null};
  });

  return {
    yahooChain,
    tradierConfigured: () => Boolean(key && configured && (sandbox || environment === 'production')),
    /** A production key that Tradier accepts right now. The market clock is its cheapest signed call. */
    tradierLive: async () => !sandbox && await tradier('clock', {}, 5 * 60_000) !== null,
    /** Company-name and symbol search, ordered by Tradier by average volume. */
    async tradierSearch(query: string) {
      return securities(await tradier<{securities?: {security?: TradierSecurity | TradierSecurity[]} | null}>(
        'search', {q: query, indexes: 'false'}, 24 * 60 * 60_000));
    },
    /** Symbol and partial-symbol lookup for stocks and ETFs. */
    async tradierLookup(query: string) {
      return securities(await tradier<{securities?: {security?: TradierSecurity | TradierSecurity[]} | null}>(
        'lookup', {q: query, types: 'stock,etf'}, 24 * 60 * 60_000));
    },
    async tradierQuote(symbol: string, now: number): Promise<FeedQuote | null> {
      const data = await tradier<{quotes?: {quote?: TradierQuote | TradierQuote[]}}>(
        'quotes', {symbols: symbol.replace('.', '/')}, QUOTE_TTL,
      );
      const [quote] = array(data?.quotes?.quote);
      const price = positive(quote?.last);
      if (!quote || price === null) return null;
      const tradeDate = positive(quote.trade_date);
      const bidTime = positive(quote.bid_date), askTime = positive(quote.ask_date);
      const quoteAt = bidTime && askTime && Math.max(epochMs(bidTime),epochMs(askTime)) <= now + 5000
        ? iso(Math.min(epochMs(bidTime),epochMs(askTime))) : null;
      const time = tradeDate === null ? NaN : epochMs(tradeDate);
      return {price, bid: positive(quote.bid), ask: positive(quote.ask), previousClose: positive(quote.prevclose),
        netChange: finite(quote.change), pctChange: finite(quote.change_percentage), dayHigh: positive(quote.high),
        dayLow: positive(quote.low), volume: nonnegative(quote.volume), asOf: iso(time), quoteAt,
        dataSource: !sandbox && liveTime(now, time) ? 'live' : 'delayed', provider: 'Tradier'};
    },
    async tradierDates(symbol: string) {
      const result = await tradier<{expirations?: {date?: string | string[]}}>(
        'options/expirations', {symbol: symbol.replace('.', '/'), includeAllRoots: 'true'}, CHAIN_TTL,
      );
      return array(result?.expirations?.date);
    },
    async tradierChain(symbol: string, expiration: string): Promise<FeedContract[]> {
      const result = await tradier<{options?: {option?: TradierOption | TradierOption[]}}>(
        'options/chains', {symbol: symbol.replace('.', '/'), expiration, greeks: 'true'}, CHAIN_TTL, true,
      );
      return array(result?.options?.option).flatMap(option => {
        const kind = option?.option_type === 'call' ? 'CALL' : option?.option_type === 'put' ? 'PUT' : null;
        const strike = positive(option?.strike);
        if (typeof option?.symbol !== 'string' || !kind || strike === null ||
            (option.expiration_date && option.expiration_date !== expiration)) return [];
        const bidTime = positive(option.bid_date), askTime = positive(option.ask_date);
        const quoteAt = bidTime && askTime ? iso(Math.min(epochMs(bidTime), epochMs(askTime))) : null;
        return [{symbol: option.symbol, expiration, kind, strike, quoteAt, greeksAt: tradierGreeksAt(option.greeks?.updated_at),
          multiplier: sameRoot(option.root_symbol, symbol) ? positive(option.contract_size) : null,
          ...prices(option, option.greeks, option.greeks?.mid_iv, option.last)}];
      });
    },
    // Every listed small-cap-and-up US stock in one ~1 MB response; the list barely moves intraday.
    async screener() {
      const url = new URL('https://api.nasdaq.com/api/screener/stocks');
      url.search = new URLSearchParams({tableonly: 'false', download: 'true', marketcap: 'mega|large|mid|small'}).toString();
      const result = await get<{data?: {rows?: unknown}}>(url, 10 * 60_000);
      return Array.isArray(result?.data?.rows) ? result.data.rows : null;
    },
    async publicQuote(symbol: string) {
      const {data} = await cboe<CboeQuote>('quotes', symbol, QUOTE_TTL) ?? {};
      const iv = positive(data?.iv30);
      const quote = cboeQuote(data), estimate = iv === null ? await yahooIv30(symbol) : null;
      return {quote, iv30: iv === null ? estimate?.iv30 ?? null : iv / 100, ivAsOf: iv === null ? estimate?.asOf ?? null : quote?.asOf ?? null};
    },
    /** Last delayed price from Yahoo, only to anchor a fallback simulation to the real level. */
    async yahooSpot(symbol: string) {
      return positive((await yahooChart(symbol, 'interval=1d&range=1d', QUOTE_TTL))?.meta?.regularMarketPrice);
    },
    /** Why the last option requests failed, in words a user can act on. */
    feedProblems() {
      const explain = (name: string, outcome: string) => outcome === 'http_401' || outcome === 'http_403' ? name + ' rejected the request (' + outcome.slice(5) + ')' :
        outcome === 'http_429' ? name + ' is rate limiting requests' : outcome === 'timeout' ? name + ' timed out' : outcome === 'ok' ? '' : name + ' did not answer';
      const tradierNote = !key ? 'Tradier is not configured' : explain('Tradier', tradierOutcome);
      return [tradierNote + (/\(40[13]\)/.test(tradierNote) ? ': check that the token matches the ' + environment + ' environment' : ''),
        explain('Yahoo', yahooOutcome)].filter(Boolean).join('. ');
    },
    async nasdaq(symbol: string, etf: boolean, now: number) {
      const info = (assetClass: string) => {
        const url = new URL(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/info`);
        url.searchParams.set('assetclass', assetClass);
        return get<{data?: NasdaqQuote}>(url, QUOTE_TTL, {}, false, !etf && assetClass === 'etf');
      };
      let result = await info(etf ? 'etf' : 'stocks');
      // ETFs outside the seed list (TLT, VOO, GLD…) come back empty as "stocks": ask again as an ETF.
      if (!etf && !result?.data?.primaryData) result = await info('etf') ?? result;
      const data = result?.data;
      const primary = data?.primaryData;
      const price = positive(exchangeNumber(primary?.lastSalePrice));
      const range = data?.keyStats?.dayrange?.value;
      const [low, high] = (typeof range === 'string' ? range : '').split(/\s*[-–]\s*/).map(exchangeNumber);
      const asOf = nasdaqTimestamp(primary?.lastTradeTimestamp);
      const quote: FeedQuote | null = price === null ? null : {
        price, netChange: exchangeNumber(primary?.netChange), pctChange: exchangeNumber(primary?.percentageChange),
        dayLow: positive(low), dayHigh: positive(high), volume: nonnegative(exchangeNumber(primary?.volume)),
        bid: positive(exchangeNumber(primary?.bidPrice)), ask: positive(exchangeNumber(primary?.askPrice)),
        asOf, dataSource: primary?.isRealTime && asOf && liveTime(now, Date.parse(asOf)) ? 'live' : 'delayed',
        provider: 'Nasdaq',
      };
      const event = array(data?.notifications).flatMap(item => array(item?.eventTypes))
        .find(item => item?.eventName === 'Earnings Date');
      const date = typeof event?.message === 'string' ? event.message.match(exchangeDate)?.[0] : null;
      return {quote, earningsDate: date ? iso(Date.parse(date + ' UTC'))?.slice(0, 10) ?? null : null};
    },
    async intraday(symbol: string) {
      const result = await cboe<CboeBar[]>('charts/intraday', symbol, QUOTE_TTL);
      if (!array(result?.data).length) {
        const chart = await yahooChart(symbol, 'interval=5m&range=1d', CHAIN_TTL);
        return array(array(chart?.indicators?.quote)[0]?.close).flatMap(close => positive(close) ?? []);
      }
      return array(result?.data).filter(bar => bar && typeof bar.datetime === 'string')
        .sort((a, b) => a.datetime!.localeCompare(b.datetime!))
        .flatMap(bar => positive(bar.price?.close) ?? []);
    },
    dailyCloses,
    async daily(symbol: string) {
      return (await dailyCloses(symbol)).map(bar => bar.close);
    },
    async companySector(symbol: string) {
      const result = await get<{data?: {Sector?: {value?: string}}}>(
        new URL(`https://api.nasdaq.com/api/company/${encodeURIComponent(symbol)}/company-profile`),
        24 * 60 * 60_000, {Accept: 'application/json', 'User-Agent': 'Mozilla/5.0'},
      );
      const sector = result?.data?.Sector?.value;
      return typeof sector === 'string' && sector.trim() ? sector.trim() : null;
    },
    async ivRange(symbol: string) {
      const result = await cboe<{iv30_annual_low?: number; iv30_annual_high?: number}>('historical_data', symbol, 60 * 60_000);
      const low = positive(result?.data?.iv30_annual_low), high = positive(result?.data?.iv30_annual_high);
      return low !== null && high !== null && high > low ? [low / 100, high / 100] as const : null;
    },
    async publicChain(symbol: string) {
      const result = await cboe<CboeQuote & {options?: CboeOption[]}>('options', symbol, CHAIN_TTL, true);
      const quote = cboeQuote(result?.data);
      const contracts = array(result?.data?.options).flatMap(option => {
        if (typeof option?.option !== 'string') return [];
        const match = /(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(option.option);
        if (!match) return [];
        const [, year, month, day, side, strikeCode] = match;
        const strike = Number(strikeCode) / 1000;
        if (!strike) return [];
        const kind: OptionKind = side === 'C' ? 'CALL' : 'PUT';
        return [{symbol: option.option, expiration: `20${year}-${month}-${day}`, kind, strike,
          ...prices(option, option, option.iv, option.last_trade_price)}];
      });
      return {quote, contracts};
    },
  };
}
