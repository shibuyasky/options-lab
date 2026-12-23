import {epochMs,liveTime,withinDeadline} from './marketDataFeeds.ts';
import {tradierKey} from './marketDataFeeds.ts';
import {publicEnv} from './marketDataEngine.ts';

// Live stock prices by role: connected broker, then Alpaca, Finnhub, Tradier and Yahoo, each used only when configured.
// Chains, earnings, indices and settlement closes keep their existing sources (Yahoo stays the fallback chain).

export type SpotProvider = 'Broker' | 'Alpaca' | 'Finnhub' | 'Tradier' | 'Yahoo';
export interface SpotQuote {symbol: string; price: number; asOf: string; provider: SpotProvider; isRealtime: boolean; previousClose?: number | null}
type Fetch = typeof fetch;
type Source = {name: SpotProvider; ready: boolean; load: (symbols: string[]) => Promise<SpotQuote[]>};

const SPOT_TTL = 8_000, TIMEOUT = 4_000;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const iso = (ms: number) => Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
class Limited extends Error {}

export function createMarketDataRouter({env = process.env, fetcher = fetch as Fetch, now = Date.now} = {}) {
  const cache = new Map<string, {quote: SpotQuote; until: number}>();
  const pending = new Map<string, Promise<SpotQuote | null>>();
  const blocked = new Map<SpotProvider, number>();
  const alpacaKey = env.ALPACA_API_KEY?.trim() || env.ALPACA_MARKET_DATA_KEY?.trim();
  const alpacaSecret = env.ALPACA_API_SECRET?.trim() || env.ALPACA_MARKET_DATA_SECRET?.trim();
  // The free Basic plan streams IEX; paid plans set ALPACA_STOCK_FEED=sip (the existing ALPACA_MARKET_DATA_* keys imply SIP).
  const alpacaFeed = env.ALPACA_STOCK_FEED?.trim() || (env.ALPACA_API_KEY?.trim() ? 'iex' : 'sip');
  const finnhub = env.FINNHUB_API_KEY?.trim(), tradier = tradierKey(env);
  const quote = (symbol: string, price: unknown, ms: number, provider: SpotProvider, previous?: unknown, nbbo: number[] = []): SpotQuote[] => {
    const asOf = iso(ms), at = now();
    return positive(price) && asOf ? [{symbol, price, asOf, provider, isRealtime: [ms,...nbbo].every(t => liveTime(at,t)), previousClose: positive(previous) ? previous : null}] : [];
  };
  async function json<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
    return withinDeadline(TIMEOUT, async signal => {
      const response = await fetcher(url, {headers: {Accept: 'application/json', ...headers}, signal, redirect: 'error'});
      if (response.status === 429) { void response.body?.cancel().catch(() => {}); throw new Limited(); }
      if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error('HTTP ' + response.status); }
      return response.json() as Promise<T>;
    });
  }

  const sources: Source[] = [
    {name: 'Alpaca', ready: Boolean(alpacaKey && alpacaSecret), async load(symbols) {
      type Snap = {latestQuote?: {t?: string}; latestTrade?: {p?: number; t?: string}; prevDailyBar?: {c?: number}};
      const data = await json<Record<string, Snap>>('https://data.alpaca.markets/v2/stocks/snapshots?' + new URLSearchParams({symbols: symbols.join(','), feed: alpacaFeed}),
        {'APCA-API-KEY-ID': alpacaKey!, 'APCA-API-SECRET-KEY': alpacaSecret!});
      return symbols.flatMap(s => quote(s, data?.[s]?.latestTrade?.p, Date.parse(data?.[s]?.latestTrade?.t ?? ''), 'Alpaca', data?.[s]?.prevDailyBar?.c,
        data?.[s]?.latestQuote ? [Date.parse(data[s].latestQuote?.t ?? '')] : []));
    }},
    // Finnhub's free tier allows 60 calls a minute, one symbol per call.
    {name: 'Finnhub', ready: Boolean(finnhub), async load(symbols) {
      const rows = await Promise.all(symbols.map(async s => {
        const q = await json<{c?: number; t?: number; pc?: number}>('https://finnhub.io/api/v1/quote?symbol=' + encodeURIComponent(s), {'X-Finnhub-Token': finnhub!})
          .catch(error => { if (error instanceof Limited) throw error; return null; });
        return quote(s, q?.c, (q?.t ?? NaN) * 1000, 'Finnhub', q?.pc);
      }));
      return rows.flat();
    }},
    {name: 'Tradier', ready: Boolean(tradier), async load(symbols) {
      type Q = {symbol?: string; last?: number; trade_date?: number; bid_date?: number; ask_date?: number; prevclose?: number};
      const data = await json<{quotes?: {quote?: Q | Q[]}}>('https://api.tradier.com/v1/markets/quotes?symbols=' + encodeURIComponent(symbols.join(',')),
        {Authorization: 'Bearer ' + tradier});
      const list = [data?.quotes?.quote ?? []].flat();
      return symbols.flatMap(s => {
        const q = list.find(item => item?.symbol === s);
        const nbbo = q?.bid_date != null || q?.ask_date != null ? [epochMs(q.bid_date ?? NaN), epochMs(q.ask_date ?? NaN)] : [];
        return quote(s, q?.last, epochMs(q?.trade_date ?? NaN), 'Tradier', q?.prevclose, nbbo);
      });
    }},
    {name: 'Yahoo', ready: true, async load(symbols) {
      const rows = await Promise.all(symbols.map(async s => {
        const remote = s.replaceAll('.', '-');
        type Meta = {symbol?: string; regularMarketPrice?: number; regularMarketTime?: number; chartPreviousClose?: number; previousClose?: number};
        const data = await json<{chart?: {result?: {meta?: Meta}[]}}>('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(remote) + '?interval=1d&range=1d',
          {'User-Agent': 'Mozilla/5.0 (compatible; OptionsLab/1.0)'}).catch(() => null);
        const meta = data?.chart?.result?.[0]?.meta;
        return meta?.symbol === remote ? quote(s, meta.regularMarketPrice, (meta.regularMarketTime ?? NaN) * 1000, 'Yahoo', meta.previousClose ?? meta.chartPreviousClose) : [];
      }));
      return rows.flat();
    }},
  ];

  async function fetchMissing(symbols: string[], broker?: (symbols: string[]) => Promise<SpotQuote[]>) {
    const found = new Map<string, SpotQuote>();
    const chain: Source[] = broker ? [{name: 'Broker', ready: true, load: broker}, ...sources] : sources;
    for (const source of chain) {
      const left = symbols.filter(s => !found.has(s));
      if (!left.length) break;
      if (!source.ready || (blocked.get(source.name) ?? 0) > now()) continue;
      try {
        for (const q of await source.load(left)) if (left.includes(q.symbol)) found.set(q.symbol, q);
      } catch (error) {
        // A 429 rests the provider for 30 s; any other failure just falls through to the next one.
        if (error instanceof Limited) blocked.set(source.name, now() + 30_000);
      }
    }
    return found;
  }

  return {
    /** Live spot prices keyed by symbol. Never throws; symbols no provider answers are absent. */
    async getLiveSpotQuotes(tickers: readonly string[], {broker}: {broker?: (symbols: string[]) => Promise<SpotQuote[]>} = {}) {
      const symbols = [...new Set(tickers.map(t => t.trim().toUpperCase()).filter(Boolean))];
      const out = new Map<string, SpotQuote>(), missing: string[] = [];
      for (const s of symbols) {
        const hit = cache.get(s);
        if (hit && hit.until > now()) out.set(s, hit.quote); else if (!pending.has(s)) missing.push(s);
      }
      if (missing.length) {
        const batch = fetchMissing(missing, broker).catch(() => new Map<string, SpotQuote>());
        for (const s of missing) pending.set(s, batch.then(found => found.get(s) ?? null).finally(() => pending.delete(s)));
      }
      // Other callers asking for the same symbols share one upstream request.
      await Promise.all(symbols.filter(s => !out.has(s)).map(async s => {
        const q = await pending.get(s);
        if (!q) return;
        out.set(s, q);
        if (cache.size >= 512) cache.delete(cache.keys().next().value!);
        cache.set(s, {quote: q, until: now() + SPOT_TTL});
      }));
      return out;
    },
    /** Which spot providers are configured, in priority order (no secrets). */
    providers: () => sources.filter(s => s.ready).map(s => s.name),
  };
}

/** Its only caller answers signed-out visitors, so the owner's Tradier token stays out. */
export const marketDataRouter = createMarketDataRouter({env: publicEnv});
