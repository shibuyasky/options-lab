import {historyBound, ivHistory} from './ivHistory.ts';
import {SCREENER_RANKS,screenStocks,type ScreenerRank} from './marketScreener.ts';
import {DAY_MS, marketDate} from '../market-date.ts';
import {ValidationError} from '../security.ts';
import {blackScholes, normalCdf, riskFreeRate} from './blackScholes.ts';
import {chainDte, expirationKind, marketState, simulatedExpirations, tapeSession} from './marketCalendar.ts';
import type {MarketState} from './marketCalendar.ts';
import {CHAIN_TTL, createMarketFeeds, liveTime, marketDataFeeds, MarketCache, nonnegative, positive, withinDeadline} from './marketDataFeeds.ts';
import {searchSymbols} from './symbolSearch.ts';
import type {DataSource, FeedContract, FeedQuote} from './marketDataFeeds.ts';
import {createAlpacaMarketData, usesAlpaca, AlpacaDataError} from './alpacaMarketData.ts';

const defaults = ['SPY', 'QQQ', 'NVDA', 'AAPL', 'TSLA', 'COIN', 'AMD', 'MSFT', 'META', 'IWM'];
const ticker = /^[A-Z][A-Z0-9.\-]{0,14}$/;
export {riskFreeRate};
const sparklineSize = 30;
const expectedMoveDays = 30;
const cents = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// Calibration points for the synthetic tape. Prices and earnings estimates are illustrative.
const profiles = new Map<string, [price: number, iv: number, dailyVolume: number, etf?: boolean]>([
  ['SPY', [625, .17, 75e6, true]], ['QQQ', [548, .23, 45e6, true]],
  ['NVDA', [158, .49, 190e6]], ['AAPL', [216, .27, 49e6]], ['TSLA', [328, .61, 93e6]],
  ['COIN', [262, .72, 11e6]], ['AMD', [145, .47, 41e6]], ['MSFT', [477, .24, 23e6]],
  ['META', [683, .33, 13e6]], ['IWM', [225, .25, 30e6, true]],
]);

type EarningsBadge = {date: string | null; status: 'estimated' | 'simulated' | 'unavailable' | 'not-applicable'};
type Brokerage = {
  scope: string;
  load: (symbols: string[], signal: AbortSignal) => Promise<{ticker: string; last: number | null; bid: number | null; ask: number | null}[]>;
};
type OverviewQuote = Omit<FeedQuote, 'dataSource'> & {dataSource: DataSource};

export function expectedMove(spot: number, annualizedIv: number, days = expectedMoveDays) {
  const fraction = annualizedIv * Math.sqrt(days / 365);
  return {dollars: cents(spot * fraction), percent: cents(fraction * 100), days};
}

// Strike skew is expressed in log-moneyness. The put wing steepens with downside distance.
export function skewAdjustedIv(spot: number, strike: number, years: number, atmIv: number) {
  const moneyness = Math.log(strike / spot);
  const smile = 1 - 0.65 * moneyness + 1.65 * moneyness ** 2;
  const term = 0.92 + 0.11 * (1 - Math.exp(-years * 8));
  return clamp(atmIv * smile * term, 0.05, 4);
}

function hash(value: string) {
  let result = 2166136261;
  for (const char of value) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
  return result >>> 0;
}

function noise(key: string) {
  return hash(key) / 2 ** 32 * 2 - 1;
}

/** A symbol with no seed profile is only simulated around a real delayed price (anchor); it never gets a hashed price. */
export class MarketPriceUnavailable extends AlpacaDataError {}

function simulatedTape(symbol: string, now: number, state: MarketState, anchor: number | null = null) {
  const seed = hash(symbol);
  const profile = profiles.get(symbol);
  if (!profile && !(anchor !== null && anchor > 0)) {
    throw new MarketPriceUnavailable(`No market price is available for ${symbol} right now. Try again shortly.`);
  }
  const [profileBase, baseIv, averageVolume, etf] = profile ?? [anchor!, 0.25 + seed % 31 / 100, 1e6 + seed % 15e6, false];
  let base = profileBase;
  const today = marketDate(now);
  const day = Date.parse(today);
  const priceAt = (time: number) => {
    const tick = Math.floor(time / 3000);
    const days = tick * 3000 / DAY_MS;
    const broadMove = 0.045 * Math.sin(days / 18) + 0.0035 * Math.sin(days * 1.9);
    const assetMove = baseIv * (0.19 * Math.sin(days / 9 + seed % 31) +
      0.022 * Math.sin(days * 2.4 + seed % 71) + 0.007 * Math.sin(days * 36 + seed % 19));
    const microMove = baseIv * (0.0007 * Math.sin(tick * 0.48 + seed % 47) +
      0.00025 * noise(`${symbol}:tick:${tick}`));
    return cents(base * Math.exp(broadMove + assetMove + microMove));
  };
  // Rescale so the simulated "now" equals the real delayed price.
  if (!profile) base = anchor! / (priceAt(now) / base);
  const {open, close, previousClose: previousCloseTime} = tapeSession(now);
  const elapsed = clamp(now - open, 0, close - open);
  const start = now < open ? now - 90 * 60_000 : open;
  const price = priceAt(now);
  const series = Array.from({length: sparklineSize}, (_, index) =>
    priceAt(start + (now - start) * index / (sparklineSize - 1)));
  const spread = Math.max(.01, price * (etf ? .00004 : .00015) * (state === 'open' ? 1 : 2.4));
  const previousClose = priceAt(previousCloseTime);
  const ivAt = (time: number) => baseIv * (1 + .22 * Math.sin(time / DAY_MS / 13 + seed % 37) +
    .13 * Math.sin(time / DAY_MS / 3 + seed % 11));
  const iv30 = ivAt(now);
  const ivHistory = Array.from({length: 252}, (_, index) => ivAt(now - (index + 1) * DAY_MS));
  const earnInDays = 7 + (91 - ((Math.floor(day / DAY_MS) + seed % 91) % 91)) % 91;
  const earnings: EarningsBadge = etf ? {date: null, status: 'not-applicable'} :
    {date: new Date(day + earnInDays * DAY_MS).toISOString().slice(0, 10), status: 'simulated'};
  const quote: OverviewQuote = {
    price, previousClose, bid: cents(price - spread / 2),
    ask: Math.max(cents(price + spread / 2), cents(price - spread / 2 + .01)),
    netChange: cents(price - previousClose), pctChange: cents((price / previousClose - 1) * 100),
    dayHigh: Math.max(...series), dayLow: Math.min(...series),
    volume: Math.round(averageVolume * (.9 + .22 * noise(`${symbol}:${today}`)) *
      (.02 + .98 * elapsed / (close - open))),
    asOf: new Date(Math.floor(now / 3000) * 3000).toISOString(), dataSource: 'simulated', provider: 'Simulator',
  };
  return {quote, iv30, ivHistory, earnings, series, priceAt, center: priceAt(open)};
}

function historicalVolatility(closes: number[]) {
  // 21 trading returns approximate 30 calendar days, annualized on 252 trading days.
  const period = closes.slice(-22);
  if (period.length < 22) return null;
  const returns = period.slice(1).map((price, i) => Math.log(price / period[i]));
  const average = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - average) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(variance * 252);
}

function volatilityMetrics(iv30: number | null, hv30: number | null, history: number[],
    range?: readonly [number, number] | null) {
  const [low, high] = range ?? (history.length >= 20 ? [Math.min(...history), Math.max(...history)] : [0, 0]);
  return {
    ivRank: iv30 !== null && high > low ? cents(clamp((iv30 - low) / (high - low) * 100, 0, 100)) : null,
    ivPercentile: iv30 !== null && history.length >= 20 ?
      cents(history.filter(value => value < iv30).length / history.length * 100) : null,
    ivHistoryDays: history.length,
    iv30: iv30 === null ? null : cents(iv30 * 100),
    hv30: hv30 === null ? null : cents(hv30 * 100),
  };
}

function sparkline(series: number[]) {
  if (!series.length) return [];
  return Array.from({length: sparklineSize}, (_, index) =>
    series[Math.round(index * (series.length - 1) / (sparklineSize - 1))]);
}

function tickerList(symbols: string | null) {
  const list = symbols === null ? defaults : [...new Set(symbols.split(',').map(s => s.trim().toUpperCase()))];
  if (list.length > 10 || list.some(symbol => !ticker.test(symbol))) throw new ValidationError('Provide 1 to 10 ticker symbols.');
  return list;
}

function probabilityOfProfit(kind: FeedContract['kind'], spot: number, strike: number, premium: number,
    years: number, volatility: number) {
  // Risk-neutral probability for a long option held to expiration, using a mark-price breakeven.
  const breakeven = kind === 'CALL' ? strike + premium : strike - premium;
  if (breakeven <= 0) return 0;
  const z = (Math.log(spot / breakeven) + (riskFreeRate - volatility ** 2 / 2) * years) / (volatility * Math.sqrt(years));
  return cents(100 * normalCdf(kind === 'CALL' ? z : -z));
}

export function contractDetails(contract: FeedContract, spot: number, years: number) {
  const {kind, strike, bid, ask, iv} = contract;
  const mark = bid !== null && ask !== null && bid <= ask ? Math.round((bid + ask) * 5000) / 10000 : null;
  const model = iv === null ? null : blackScholes(kind, {spot, strike, years, volatility: iv, riskFreeRate});
  const itm = kind === 'CALL' ? spot > strike : spot < strike;
  return {
    ...contract, mark, deltaSource: contract.delta != null ? 'reported' : 'estimated_bs', delta: contract.delta ?? model?.delta ?? null, gamma: contract.gamma ?? model?.gamma ?? null,
    theta: contract.theta ?? model?.theta ?? null, vega: contract.vega ?? model?.vega ?? null,
    rho: contract.rho ?? model?.rho ?? null, pop: mark !== null && iv !== null ?
      probabilityOfProfit(kind, spot, strike, mark, years, iv) : null,
    itm, otm: !itm && spot !== strike,
  };
}

function simulatedContracts(symbol: string, expiration: string, state: MarketState, now: number,
    tape: ReturnType<typeof simulatedTape>): FeedContract[] {
  const spot = tape.quote.price;
  const years = chainDte(expiration, now, symbol) / 365;
  const center = tape.center;
  const increment = center < 60 ? .5 : center < 200 ? 1 : center < 400 ? 2.5 : 5;
  const atmStrike = Math.round(center / increment) * increment;
  const step = Math.max(increment, Math.round(center * Math.max(.002, tape.iv30 * Math.sqrt(years) / 16) / increment) * increment);
  return Array.from({length: 41}, (_, index) => atmStrike + (index - 20) * step)
    .filter(strike => strike > 0)
    .flatMap(strike => (['CALL', 'PUT'] as const).map(kind => {
      const iv = skewAdjustedIv(spot, strike, years, tape.iv30);
      const {price, ...greeks} = blackScholes(kind, {spot, strike, years, volatility: iv, riskFreeRate});
      const distance = Math.abs(Math.log(strike / spot));
      const liquidity = Math.exp(-distance * 12);
      const tradingMultiplier = state === 'open' ? 1 : 1.65;
      const spread = Math.max(.02, (.026 * price + .045 * (1 - liquidity)) * tradingMultiplier);
      const bid = Math.max(0, cents(price - spread / 2));
      const ask = Math.max(cents(bid + .01), cents(price + spread / 2));
      const contractSymbol = `${symbol} ${expiration} ${kind} ${strike}`;
      const session = marketDate(now);
      const activity = noise(`${contractSymbol}:${session}`) + 1;
      return {symbol: contractSymbol, kind, strike, expiration, iv, bid, ask, ...greeks,
        last: cents(bid + (ask - bid) * (.25 + activity / 4)),
        volume: Math.round(activity * liquidity * (tape.quote.volume ?? 0) / 60_000),
        openInterest: Math.round(activity * liquidity * (220 + (profiles.get(symbol)?.[2] ?? 6e6) / 18_000))};
    }));
}

export function createMarketDataEngine({env = process.env, fetcher = fetch, now = () => Date.now(), timeoutMs = 1800} = {}) {
  const feeds = createMarketFeeds(env, marketDataFeeds(fetcher, now, timeoutMs), fetcher, now);
  const alpaca = createAlpacaMarketData(env,fetcher,now);
  const brokerage = new MarketCache<(FeedQuote & {symbol: string})[]>(128, now);
  const ivSnapshots = new Map<string, Map<string, number>>();

  function observeIv(symbol: string, date: string, iv: number | null, asOf?: string | null) {
    if (!ivSnapshots.has(symbol) && iv !== null) {
      if (ivSnapshots.size >= 256) ivSnapshots.delete(ivSnapshots.keys().next().value!);
      ivSnapshots.set(symbol, new Map());
    }
    const observations = ivSnapshots.get(symbol);
    if (!observations) return [];
    if (iv !== null) observations.set(date, iv);
    const cutoff = new Date(Date.parse(date) - 365 * DAY_MS).toISOString().slice(0, 10);
    for (const day of observations.keys()) if (day < cutoff) observations.delete(day);
    const bound = historyBound(date, asOf);
    return [...observations.entries()].filter(([day]) => day.replaceAll('-', '') < bound).map(([, value]) => value);
  }

  async function brokerQuotes(context: Brokerage | undefined, symbols: string[]) {
    if (!context) return null;
    const sorted = [...symbols].sort();
    // Limit brokerage polling per tenant even when watchlist symbols change.
    return brokerage.get(context.scope, CHAIN_TTL, async () => {
      const result = await withinDeadline(timeoutMs, signal => context.load(sorted, signal));
      const quotes = result.flatMap((row): (FeedQuote & {symbol: string})[] => {
        const price = positive(row.last);
        const symbol = row.ticker.toUpperCase();
        if (price === null || !sorted.includes(symbol)) return [];
        return [{symbol, price, bid: nonnegative(row.bid), ask: positive(row.ask), asOf: null,
          provider: 'SnapTrade', dataSource: 'delayed'}];
      });
      return quotes.length ? quotes : null;
    });
  }

  async function overview(symbolsParam: string | null = null, context?: Brokerage, includeClosed = false) {
    const symbols = tickerList(symbolsParam);
    if(usesAlpaca(env))return {dataSource:'live' as const,marketState:marketState(now()),retrievedAt:new Date(now()).toISOString(),
      quotes:(await alpaca.stocks(symbols)).map(q=>({...q,marketState:marketState(now()),analyticsSource:'unavailable',
        sparklineSource:'unavailable',ivRank:null,ivPercentile:null,iv30:null,ivHistoryDays:0,expectedMove:null,earnings:{date:null,status:'unavailable'}}))};
    const time = now(), state = marketState(time), date = marketDate(time);
    const fromBrokerage = state === 'closed' ? null : brokerQuotes(context, symbols);
    const inputs = await Promise.all(symbols.map(async symbol => {
      const etf = profiles.get(symbol)?.[3] ?? false;
      const [tradier, cboe, nasdaq, intraday, daily, range, broker] = state === 'closed' && !includeClosed ?
        [null, null, null, [], [], null, null] as const :
        await Promise.all([feeds.tradierQuote(symbol, time), feeds.publicQuote(symbol), feeds.nasdaq(symbol, etf, time),
          feeds.intraday(symbol), feeds.daily(symbol), feeds.ivRange(symbol), fromBrokerage]);
      const asOf = cboe?.ivAsOf;
      const iv = asOf && marketDate(Date.parse(asOf)) === date ? cboe?.iv30 ?? null : null;
      return {symbol,etf,tradier,cboe,nasdaq,intraday,daily,range,broker,iv};
    }));
    const local = inputs.map(({symbol,iv,cboe}) => observeIv(symbol,date,iv,cboe?.ivAsOf));
    const histories = inputs.some(input=>input.cboe?.iv30 != null) ? await ivHistory(env,date,inputs.map(({symbol,iv,cboe})=>({symbol,iv,asOf:cboe?.ivAsOf ?? null}))) : null;
    const primaryOf = ({symbol,tradier,cboe,nasdaq,broker}: typeof inputs[number]) => tradier ?? broker?.find(item => item.symbol === symbol) ??
      (nasdaq?.quote?.dataSource === 'live' ? nasdaq.quote : cboe?.quote ?? nasdaq?.quote);
    // Unlisted in the seed profiles and no feed answered: anchor the simulation to Yahoo's delayed price, or report nothing.
    const anchors = await Promise.all(inputs.map(input => !profiles.has(input.symbol) && !primaryOf(input) ? feeds.yahooSpot(input.symbol) : null));
    const rows = inputs.map(({symbol,etf,tradier,cboe,nasdaq,intraday,daily,range,broker},index) => {
      const snaptrade = broker?.find(item => item.symbol === symbol);
      const publicQuote = nasdaq?.quote?.dataSource === 'live' ? nasdaq.quote : cboe?.quote ?? nasdaq?.quote;
      const primary = tradier ?? snaptrade ?? publicQuote;
      if (!primary) {
        if (!profiles.has(symbol) && !anchors[index]) return null;
        const tape = simulatedTape(symbol, time, state, anchors[index]);
        const closes = Array.from({length: 22}, (_, i) => tape.priceAt(time - (21 - i) * DAY_MS));
        return {symbol, ...tape.quote, marketState: state, analyticsSource: 'simulated' as const, sparklineSource: 'simulated' as const,
          ...volatilityMetrics(tape.iv30, historicalVolatility(closes), tape.ivHistory),
          expectedMove: expectedMove(tape.quote.price, tape.iv30), earnings: tape.earnings, sparkline: tape.series};
      }

      const previousClose = primary.previousClose ?? cboe?.quote?.previousClose ??
        (primary.netChange == null ? null : positive(primary.price - primary.netChange));
      const netChange = previousClose === null ? primary.netChange ?? null : cents(primary.price - previousClose);
      const pctChange = previousClose === null ? primary.pctChange ?? null : cents((primary.price / previousClose - 1) * 100);
      const iv30 = cboe?.iv30 ?? null;
      const history = histories?.[index] ?? local[index];
      const earningsDate = nasdaq?.earningsDate;
      const earnings: EarningsBadge = etf ? {date: null, status: 'not-applicable'} :
        earningsDate && earningsDate >= date ? {date: earningsDate, status: 'estimated'} : {date: null, status: 'unavailable'};
      let chart = sparkline([...intraday]);
      const sparklineSource = chart.length ? 'delayed' as const : 'simulated' as const;
      if (!chart.length) {
        const tape = simulatedTape(symbol, time, state, primary.price);
        chart = tape.series.map(price => cents(primary.price * price / tape.quote.price));
      }
      return {
        symbol, ...primary, previousClose, netChange, pctChange, marketState: state,
        dayHigh: primary.dayHigh ?? publicQuote?.dayHigh ?? null, dayLow: primary.dayLow ?? publicQuote?.dayLow ?? null,
        volume: primary.volume ?? publicQuote?.volume ?? null, analyticsSource: 'delayed' as const,
        ...volatilityMetrics(iv30, historicalVolatility([...daily]), history, range),
        expectedMove: iv30 === null ? null : expectedMove(primary.price, iv30), earnings,
        sparkline: chart, sparklineSource,
      };
    });
    const quotes = rows.filter(row => row !== null);
    const dataSource = quotes.some(quote => quote.dataSource === 'simulated') ? 'simulated' :
      quotes.some(quote => quote.dataSource === 'delayed') ? 'delayed' : 'live';
    return {dataSource, marketState: state, retrievedAt: new Date(time).toISOString(), quotes};
  }

  async function chain(symbolParam: string | null, requested: string | null = null, includeClosed = false) {
    const symbol = symbolParam?.trim().toUpperCase() ?? '';
    const time = now(), state = marketState(time), today = Date.parse(marketDate(time));
    if (!ticker.test(symbol)) throw new ValidationError('Provide a valid ticker symbol.');
    if (requested !== null && !(chainDte(requested, time, symbol) > 0)) {
      throw new ValidationError('Provide a valid future expiration in YYYY-MM-DD format.');
    }
    const available = (dates: string[]) => [...new Set(dates)].filter(date => chainDte(date, time, symbol) > 0).sort();
    const format = (quote: OverviewQuote, expirations: string[], expiration: string, contracts: FeedContract[]) => {
      const years = chainDte(expiration, time, symbol) / 365;
      const ordered = contracts.sort((a, b) => a.strike - b.strike || a.symbol.localeCompare(b.symbol));
      const calls: ReturnType<typeof contractDetails>[] = [], puts: ReturnType<typeof contractDetails>[] = [];
      for (const contract of ordered) {
        const row = contractDetails(contract, quote.price, years);
        (contract.kind === 'CALL' ? calls : puts).push(row);
      }
      return {symbol, expiration, expirations: expirations.map(date => ({
        date, type: expirationKind(date, time), dte: (Date.parse(date) - today) / DAY_MS,
      // A live underlying with no option quote inside the 2-minute live window is a delayed chain.
      })), dataSource: quote.dataSource === 'live' && !contracts.some(contract => contract.quoteAt && liveTime(time, Date.parse(contract.quoteAt)))
        ? 'delayed' as const : quote.dataSource, marketState: state, provider: quote.provider,
        spot: quote.price, asOf: quote.asOf, retrievedAt: new Date(time).toISOString(), calls, puts};
    };

    if(usesAlpaca(env)){
      const {quote,contracts,calendar}=await alpaca.chain(symbol,time,requested??undefined,true);
      const quoted=available(contracts.map(c=>c.expiration));
      const expirations=available([...quoted,...calendar]);
      const expiration=requested??quoted[0]??expirations[0];
      if(!expiration||!expirations.includes(expiration))throw new AlpacaDataError('No listed option contracts were returned for this expiration.');
      return format(quote,expirations,expiration,contracts.filter(c=>c.expiration===expiration));
    }
    let listed: string[] = [], unavailable: {code: string; message: string} | undefined;
    if (state !== 'closed' || includeClosed) {
      const [tradier, dates] = await Promise.all([feeds.tradierQuote(symbol, time), feeds.tradierDates(symbol)]);
      const expirations = available(dates);
      const preferred = requested ?? expirations[0];
      if (tradier && preferred && expirations.includes(preferred)) {
        const contracts = await feeds.tradierChain(symbol, preferred);
        if (contracts.length) return format(tradier, expirations, preferred, contracts);
      }
      // Yahoo answers with its nearest expiration. Ask again when that one has already expired.
      let yahoo = await feeds.yahooChain(symbol, requested);
      const yahooDates = available(yahoo.expirations), yahooDate = requested ?? yahooDates[0];
      const onDate = () => yahoo.contracts.filter(contract => contract.expiration === yahooDate);
      if (yahooDate && yahooDates.includes(yahooDate) && !onDate().length) yahoo = await feeds.yahooChain(symbol, yahooDate);
      if (yahoo.quote && yahooDate && yahooDates.includes(yahooDate) && onDate().length) return format(yahoo.quote, yahooDates, yahooDate, onDate());
      const {quote, contracts} = await feeds.publicChain(symbol);
      const publicDates = available(contracts.map(contract => contract.expiration));
      const expiration = requested ?? publicDates[0];
      if (quote && expiration && publicDates.includes(expiration)) {
        return format(quote, publicDates, expiration, contracts.filter(contract => contract.expiration === expiration));
      }
      listed = [...expirations, ...yahooDates, ...publicDates];
      unavailable = listed.length ? {code: 'expiration_unavailable', message: `No option quotes were returned for ${symbol} on ${requested ?? yahooDate ?? expirations[0]}. Try another expiration.`} :
        yahoo.answered ? {code: 'no_listed_options', message: `${symbol} has no listed options.`} :
        {code: 'market_feed_unavailable', message: `Option quotes for ${symbol} are temporarily unavailable. ${feeds.feedProblems()}. Try again shortly.`};
    }

    const simulatedDates = simulatedExpirations(symbol, time);
    // Keep a selected expiration usable if the listed chain disappears during a provider outage.
    const selected = requested && requested <= simulatedDates.at(-1)! ? [requested] : [];
    const expirations = available([...simulatedDates, ...listed, ...selected]);
    const expiration = requested ?? expirations[0];
    if (!expirations.includes(expiration)) throw new ValidationError('Expiration is unavailable for this symbol.');
    const tape = simulatedTape(symbol, time, state, profiles.has(symbol) ? null : await feeds.yahooSpot(symbol));
    return {...format(tape.quote, expirations, expiration, simulatedContracts(symbol, expiration, state, time, tape)), ...(unavailable && {unavailable})};
  }

  async function portfolioMarketData(tickers: readonly string[]) {
    const cutoff = marketDate(now() - 7 * DAY_MS);
    const quotes = new Map<string, number>();
    const closes = new Map<string, Awaited<ReturnType<typeof feeds.dailyCloses>>>();
    const sectors = new Map<string, string>();
    const volatilities = new Map<string, number>();
    await Promise.all(tickers.map(async ticker => {
      const [tape, history, sector] = await Promise.all([
        feeds.publicQuote(ticker), feeds.dailyCloses(ticker), feeds.companySector(ticker),
      ]);
      const latest = history.at(-1);
      const quote = tape.quote && (!tape.quote.asOf || tape.quote.asOf.slice(0, 10) >= cutoff) ? tape.quote : null;
      const spot = quote?.price ?? (latest && latest.date >= cutoff ? latest.close : null);
      if (spot !== null) quotes.set(ticker, spot);
      if (tape.iv30 !== null && (quote || tape.ivAsOf && tape.ivAsOf.slice(0, 10) >= cutoff)) volatilities.set(ticker, tape.iv30);
      if (history.length) closes.set(ticker, history);
      if (sector) sectors.set(ticker, sector);
    }));
    return {quotes, closes, sectors, volatilities};
  }

  /** Resolves a ticker, company name or typo to listed symbols. */
  const symbols = (query: string | null, typeahead = false) => searchSymbols(query, feeds, {typeahead});

  async function screener(rankParam: string | null, maxPriceParam: string | null) {
    const rank = (rankParam ?? 'active') as ScreenerRank;
    const maxPrice = maxPriceParam === null ? null : Number(maxPriceParam);
    if (!SCREENER_RANKS.includes(rank) || (maxPrice !== null && !(Number.isFinite(maxPrice) && maxPrice > 0))) throw new ValidationError('Choose a screener ranking and a positive price cap.');
    const rows = await feeds.screener();
    if (!rows) return {available: false, rank, universe: 0, stocks: [], reason: 'The stock screener is unavailable. Try again shortly.'};
    return {available: true, rank, universe: rows.length, stocks: screenStocks(rows, rank, maxPrice), retrievedAt: new Date(now()).toISOString()};
  }

  return {overview, chain, portfolioMarketData, symbols, screener, tradierLive: feeds.tradierLive};
}

export const marketDataEngine = createMarketDataEngine();
/** For visitors and members: free delayed feeds only. The owner's Tradier token is licensed to the owner, so it never answers for anyone else. */
export const publicEnv = {...process.env, OPTION_CHAIN_API_KEY: '', TRADIER_ACCESS_TOKEN: '', TRADIER_API_TOKEN: ''};
export const publicMarketEngine = createMarketDataEngine({env: publicEnv});
