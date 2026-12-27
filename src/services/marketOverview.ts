import {usesAlpaca} from './alpacaMarketData.ts';
import {marketDate} from '../market-date.ts';
import {createMarketFeeds,marketDataFeeds} from './marketDataFeeds.ts';
import {expectedMove,type marketDataEngine} from './marketDataEngine.ts';

const cents = (value:number) => Math.round(value * 100) / 100;

// Match the engine's 21 trading returns over 30 calendar days. Never substitute model closes.
function realizedVolatility(closes:readonly {close:number}[]) {
  const period = closes.slice(-22);
  if (period.length < 22) return null;
  const returns = period.slice(1).map(({close}, i) => Math.log(close / period[i].close));
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  return cents(Math.sqrt(variance * 252) * 100);
}

// The weekly study imports marketDataEngine directly. Keep the extra feed confined to the site overview.
export function createMarketOverview(fetcher = fetch, now = Date.now, env = process.env) {
  const feeds = createMarketFeeds({},marketDataFeeds(fetcher,now,1800),fetcher,now);
  return async (engine:typeof marketDataEngine, ...args:Parameters<typeof engine.overview>) => {
    const result = await engine.overview(...args);
    const [requested,,includeClosed] = args;
    if (usesAlpaca(env) || (result.marketState === 'closed' && !includeClosed)) return result;
    const date = marketDate(Date.parse(result.retrievedAt));
    const rows = new Map(result.quotes.map(row => [row.symbol,row]));
    // overview has validated the list. An unseeded ticker can be missing altogether.
    const symbols = requested == null ? [...rows.keys()] : [...new Set(requested.split(',').map(s => s.trim().toUpperCase()))];
    const resolved = await Promise.all(symbols.map(async symbol => {
      const row = rows.get(symbol);
      const missing = !row || row.dataSource === 'simulated';
      if (!missing && row.earnings.status !== 'unavailable') return row;
      const {quote,earningsDate} = await feeds.yahooChain(symbol,null);
      const earnings = row?.earnings.status === 'not-applicable' ? row.earnings :
        earningsDate && earningsDate >= date ? {date:earningsDate,status:'estimated'} : {date:null,status:'unavailable'};
      if (!missing) return {...row,earnings};
      if (!quote) return row;

      // Reuse cached daily bars and IV from the engine. No simulated fields cross into the delayed row.
      const [{closes,volatilities},series] = await Promise.all([engine.portfolioMarketData([symbol]),feeds.intraday(symbol)]);
      const iv = volatilities.get(symbol);
      const previous = quote.previousClose;
      const sparkline = series.length ? Array.from({length:30},(_, i) => series[Math.round(i * (series.length - 1) / 29)]) : [];
      return {symbol,...quote,marketState:result.marketState,earnings,
        netChange:previous ? cents(quote.price - previous) : null,
        pctChange:previous ? cents((quote.price / previous - 1) * 100) : null,
        volume:null,dayHigh:null,dayLow:null,analyticsSource:'delayed',
        ivRank:null,ivPercentile:null,ivHistoryDays:0,iv30:iv == null ? null : cents(iv * 100),
        hv30:realizedVolatility(closes.get(symbol) ?? []),expectedMove:iv == null ? null : expectedMove(quote.price,iv),
        sparkline,sparklineSource:sparkline.length ? 'delayed' : 'unavailable'};
    }));
    const quotes = resolved.filter(row => row !== undefined);
    const dataSource = quotes.some(row => row.dataSource === 'simulated') ? 'simulated' :
      quotes.some(row => row.dataSource === 'delayed') ? 'delayed' : 'live';
    return {...result,quotes,dataSource};
  };
}

export const marketOverview = createMarketOverview();
