// Market-wide CSP funnel, stage 1: notable US stocks from the Nasdaq screener (small cap and up).
// The client then gates on IV Rank 30–70 and deep-scans chains with the Wheel Radar.
export const SCREENER_RANKS = ['active','largest','movers'] as const;
export type ScreenerRank = typeof SCREENER_RANKS[number];
export const SCREENER_LIMIT = 40;
// Floors that keep "notable" meaningful for selling puts: no penny stocks, no micro caps, real daily trading.
const MIN_PRICE = 5, MIN_MARKET_CAP = 300e6, MIN_DOLLAR_VOLUME = 10e6;

const number = (value: unknown) => {
  const parsed = Number(String(value ?? '').replace(/[$,%\s]/g, ''));
  return String(value ?? '').trim() && Number.isFinite(parsed) ? parsed : null;
};

export interface ScreenedStock {symbol: string; name: string; price: number; marketCap: number; dollarVolume: number; pctChange: number | null}

export function screenStocks(rows: unknown, rank: ScreenerRank, maxPrice: number | null, limit = SCREENER_LIMIT): ScreenedStock[] {
  const stocks = (Array.isArray(rows) ? rows : []).flatMap((row): ScreenedStock[] => {
    const symbol = String(row?.symbol ?? '').trim();
    const price = number(row?.lastsale), marketCap = number(row?.marketCap), volume = number(row?.volume);
    // Plain common-stock tickers only: drops warrants (.WS), units, rights and slash share classes.
    if (!/^[A-Z]{1,5}$/.test(symbol) || price === null || marketCap === null || volume === null) return [];
    // Preferreds, notes, warrants, rights and SPAC units trade under plain tickers too, but carry no listed options.
    if (/preferred|\bnotes\b|debentures|\bwarrants?\b|\brights\b|each consisting/i.test(String(row?.name ?? ''))) return [];
    if (price < MIN_PRICE || marketCap < MIN_MARKET_CAP || price * volume < MIN_DOLLAR_VOLUME) return [];
    // A cash-secured put on 100 shares needs about 100 × price in cash.
    if (maxPrice !== null && price > maxPrice) return [];
    return [{symbol, name: String(row?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), price, marketCap,
      dollarVolume: Math.round(price * volume), pctChange: number(row?.pctchange)}];
  });
  const score: Record<ScreenerRank, (s: ScreenedStock) => number> = {
    active: s => s.dollarVolume, largest: s => s.marketCap, movers: s => Math.abs(s.pctChange ?? 0),
  };
  return stocks.sort((a, b) => score[rank](b) - score[rank](a) || a.symbol.localeCompare(b.symbol)).slice(0, limit);
}
