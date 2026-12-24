// Real option chains for the strategy bots. It asks one feed only and has no simulated or Cboe path, so neither can reach a fill.
import {setTimeout as delay} from 'node:timers/promises';
import {funds} from '../config/leaderboardUniverse.ts';
import {calendarDte, DAY_MS, marketDate} from '../market-date.ts';
import {createAlpacaMarketData, usesAlpaca} from './alpacaMarketData.ts';
import type {BotMarket, MarketChain, QuoteSource} from './botTypes.ts';
import {chainDte, lastRegularClose, marketState} from './marketCalendar.ts';
import {contractDetails} from './marketDataEngine.ts';
import {createMarketFeeds, marketDataFeeds} from './marketDataFeeds.ts';
import type {FeedContract, FeedQuote} from './marketDataFeeds.ts';
import {finishedSession, yahooCloses} from './userLeaderboard.ts';

const MAX_AGE_MS = 20 * 60_000, CLOCK_SKEW_MS = 60_000;
// The feed answers null above 120 requests a minute or 40 at once for a host. Staying below both costs time instead of data.
const PER_MINUTE = 110, AT_ONCE = 16;
// The feed remembers a failed request for five seconds.
const RETRY_MS = 6_000;

type Page = {quote: FeedQuote | null; contracts: FeedContract[]};

/** `wait` is an argument so tests need no real time. */
export function createBotMarket({env = process.env, fetcher = fetch, now = Date.now, allowClosed = false, wait = (ms: number): Promise<unknown> => delay(ms)}:
    {env?: NodeJS.ProcessEnv; fetcher?: typeof fetch; now?: () => number; allowClosed?: boolean; wait?: (ms: number) => Promise<unknown>} = {}): BotMarket {
  const windows = new Map<string, {until: number; count: number}>(), queue: (() => void)[] = [];
  let active = 0;
  async function throttled<T>(host: string, work: () => Promise<T>): Promise<T> {
    if (active < AT_ONCE) active++;
    else await new Promise<void>(resolve => queue.push(resolve));
    try {
      for (;;) {
        const time = now();
        let window = windows.get(host);
        if (!window || time >= window.until) windows.set(host, window = {until: time + 61_000, count: 0});
        if (window.count < PER_MINUTE) { window.count++; break; }
        await wait(window.until - time);
      }
      return await work();
    } finally {
      const next = queue.shift();
      if (next) next(); else active--;
    }
  }
  const request = marketDataFeeds(fetcher, now, 8_000);
  // A lifetime of zero switches the feed's own cache off: this run's cache below decides what may be used again.
  const get: typeof request = (url, _ttl, ...rest) => throttled(url.hostname, () => request(url, 0, ...rest));
  const feeds = createMarketFeeds({...env, OPTION_CHAIN_PROVIDER: 'tradier'}, get, fetcher, now);
  // shortcut: Alpaca keeps its answers for two seconds, contract lists for a minute, and is not throttled here; add a counter if it answers 429.
  const alpaca = createAlpacaMarketData(env, fetcher, now);
  const history = yahooCloses(fetcher);
  const source: QuoteSource = usesAlpaca(env) ? 'Alpaca' : feeds.tradierConfigured() ? 'Tradier' :
    env.ALPACA_MARKET_DATA_KEY?.trim() && env.ALPACA_MARKET_DATA_SECRET?.trim() ? 'Alpaca' : 'Yahoo Delayed';

  const cache = new Map<string, Promise<unknown>>();
  /** One answer for each key and run, also for a failure, so six bots do not wait for the same dead ticker. */
  function once<T>(key: string, load: () => Promise<T>, fresh = false): Promise<T> {
    if (fresh || !cache.has(key)) cache.set(key, load());
    return cache.get(key) as Promise<T>;
  }
  async function twice<T>(load: () => Promise<T | null>): Promise<T | null> {
    const first = await load().catch(() => null);
    if (first !== null) return first;
    await wait(RETRY_MS);
    return load().catch(() => null);
  }
  /** Yahoo's dates, earnings day and nearest chain come in one answer. */
  const yahoo = (ticker: string) => once('yahoo ' + ticker, () => twice(async () => {
    const page = await feeds.yahooChain(ticker, null);
    return page.answered ? page : null;
  }));

  async function read(ticker: string, expiration: string): Promise<Page | null> {
    const page: Page = source === 'Alpaca' ? await alpaca.chain(ticker, now(), expiration) : source === 'Yahoo Delayed' ? await feeds.yahooChain(ticker, expiration) :
      await Promise.all([feeds.tradierQuote(ticker, now()), feeds.tradierChain(ticker, expiration)]).then(([quote, contracts]) => ({quote, contracts}));
    return page.quote && page.contracts.length ? page : null;
  }
  function chainOf(ticker: string, expiration: string, {quote, contracts}: Page): MarketChain | null {
    // Contracts of an adjusted or foreign root can share a strike with the standard one and stand for something else.
    const listed = contracts.filter(c => c.expiration === expiration && c.multiplier === 100).sort((a, b) => a.strike - b.strike);
    if (!quote || !listed.length) return null;
    const time = now(), at = Date.parse(quote.asOf ?? ''), oldest = (marketState(time) === 'open' && !allowClosed ? time : lastRegularClose(time)) - MAX_AGE_MS;
    // Between sessions the last quotes of the finished one still value what is held.
    if (!(at >= oldest && at <= time + CLOCK_SKEW_MS)) return null;
    const years = chainDte(expiration, time, ticker) / 365;
    const side = (kind: 'CALL' | 'PUT') => listed.filter(c => c.kind === kind).map(c => {
      const {delta, deltaSource} = contractDetails(c, quote.price, years);
      return {symbol: c.symbol, kind, strike: c.strike, expiration, bid: c.bid, ask: c.ask, delta, deltaSource: deltaSource as 'reported' | 'estimated_bs',
        iv: c.iv, openInterest: c.openInterest, volume: c.volume, quoteAt: c.quoteAt ?? null, multiplier: 100};
    });
    return {ticker, expiration, spot: quote.price, spotAsOf: quote.asOf, source, retrievedAt: new Date(time).toISOString(), calls: side('CALL'), puts: side('PUT')};
  }

  return {
    expirations: ticker => once('dates ' + ticker, async () => {
      const dates = source === 'Yahoo Delayed' ? (await yahoo(ticker))?.expirations : await twice(async () => {
        const found = source === 'Tradier' ? await feeds.tradierDates(ticker) : (await alpaca.chain(ticker, now(), undefined, true)).calendar;
        return found.length ? found : null;
      });
      return [...new Set(dates)].filter(date => calendarDte(date, now()) >= 1).sort();
    }),
    async chain(ticker, expiration, {fresh = false} = {}) {
      // Only fills ask for a fresh chain, and nothing fills between sessions.
      if (!(calendarDte(expiration, now()) >= 1) || (fresh && !allowClosed && marketState(now()) !== 'open')) return null;
      return once([ticker, expiration].join(' '), async () => {
        const page = await twice(() => read(ticker, expiration));
        return page && chainOf(ticker, expiration, page);
      }, fresh);
    },
    closes: ticker => once('closes ' + ticker, async () => {
      const time = now(), {date} = finishedSession(time);
      const page = await twice(() => throttled('query1.finance.yahoo.com', () => history(ticker, marketDate(time - 370 * DAY_MS), marketDate(time))));
      // While the market is open the feed's last bar is the current price, not a close.
      return Object.entries(page?.closes ?? {}).filter(([day]) => day <= date).sort(([a], [b]) => a < b ? -1 : 1).map(([, close]) => close);
    }),
    earnings: ticker => once('earnings ' + ticker, async () => {
      if (funds.has(ticker)) return null;
      const date = (await feeds.nasdaq(ticker, false, now()).catch(() => null))?.earningsDate ??
        (source === 'Yahoo Delayed' ? (await yahoo(ticker))?.earningsDate : null);
      return date && date >= marketDate(now()) ? date : null;
    }),
  };
}
