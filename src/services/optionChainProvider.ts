import {blackScholes} from './blackScholes.ts';
import {DAY_MS as day, marketDate, calendarDte} from '../market-date.ts';
import {chainDte, listedFriday} from './marketCalendar.ts';
import {createAlpacaMarketData, usesAlpaca} from './alpacaMarketData.ts';
import {epochMs, liveTime, sameRoot, tradierKey} from './marketDataFeeds.ts';

export {chainDte as optionDte};

function inScanWindow(expiration: string, now: number, symbol: string) {
  return calendarDte(expiration, now) <= SCANNER_MAX_DTE && chainDte(expiration, now, symbol) > 0;
}
export const THEORETICAL_CHAIN_LABEL = 'Theoretical / Estimated Chain (No Live Chain API Key)';
export const SCANNER_MAX_DTE = 60;

export interface UnderlyingQuote {
  price: number;
  bid: number | null;
  ask: number | null;
  source: string;
  asOf: string | null;
}

type Greeks = {[K in 'delta' | 'gamma' | 'theta' | 'vega' | 'rho']: number | null};

export interface OptionContract {
  symbol: string;
  kind: 'CALL' | 'PUT';
  strike: number;
  expiration: string;
  contractSize: number | null;
  bid: number | null;
  ask: number | null;
  volume: number | null;
  openInterest: number | null;
  estimatedPrice: number | null;
  impliedVolatility: number | null;
  greeks: Greeks | null;
}

export interface OptionChain {
  available: boolean;
  symbol: string;
  source: 'market' | 'theoretical';
  sourceLabel: string;
  underlying: UnderlyingQuote | null;
  expirations: string[];
  contracts: OptionContract[];
  reason?: string;
  assumptions?: {volatility: number; riskFreeRate: number; dividendYield: number};
}

export interface OptionChainProvider {
  getChain(symbol: string, now: number): Promise<OptionChain>;
}

type ReferenceQuote = (symbol: string) => Promise<UnderlyingQuote | null>;

export class OptionChainUnavailable extends Error {}

const theoreticalAssumptions = {volatility: 0.30, riskFreeRate: 0.04, dividendYield: 0};

class TheoreticalOptionChainProvider implements OptionChainProvider {
  private readonly referenceQuote: ReferenceQuote;

  constructor(referenceQuote: ReferenceQuote) {
    this.referenceQuote = referenceQuote;
  }

  async getChain(symbol: string, now: number): Promise<OptionChain> {
    const underlying = await this.referenceQuote(symbol);
    const metadata = {symbol, source: 'theoretical' as const, sourceLabel: THEORETICAL_CHAIN_LABEL,
      assumptions: theoreticalAssumptions};
    if (!underlying || !Number.isFinite(underlying.price) || underlying.price <= 0) {
      return {...metadata, available: false, underlying: null, expirations: [], contracts: [],
        reason: 'A synced position price or brokerage quote is required to estimate this chain.'};
    }

    const date = new Date(marketDate(now));
    const friday = date.getTime() + ((5 - date.getUTCDay() + 7) % 7) * day;
    const expirations = Array.from({length: 9}, (_, week) =>
      new Date(listedFriday(friday + week * 7 * day)).toISOString().slice(0, 10))
      .filter(date => inScanWindow(date, now, symbol)).slice(0, 8);
    const strikes = [...new Set(Array.from({length: 17}, (_, i) =>
      Math.round(underlying.price * (0.8 + i * 0.025) * 100) / 100))].filter(strike => Number.isFinite(strike) && strike > 0);
    const contracts = expirations.flatMap(expiration => {
      const years = chainDte(expiration, now, symbol) / 365;
      return strikes.flatMap(strike => (['CALL', 'PUT'] as const).map(kind => {
        const {price, ...greeks} = blackScholes(kind, {spot: underlying.price, strike, years, ...theoreticalAssumptions});
        return {symbol: `${symbol} ${expiration} ${kind} ${strike}`, kind, strike, expiration, contractSize: 100,
          estimatedPrice: Math.round(price * 100) / 100, greeks, impliedVolatility: null,
          bid: null, ask: null, volume: null, openInterest: null};
      }));
    });
    return {...metadata, available: true, underlying, expirations, contracts};
  }
}

const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const asArray = <T>(value: T | T[] | null | undefined): T[] =>
  value == null ? [] : Array.isArray(value) ? value : [value];

type TradierOption = {
  symbol?: string; root_symbol?: string; option_type?: string; strike?: number; contract_size?: number;
  bid?: number; ask?: number; volume?: number; open_interest?: number;
  greeks?: Partial<Greeks> & {mid_iv?: number};
};
type TradierQuote = {last?: number; bid?: number; ask?: number; trade_date?: number};

function tradierContracts(options: TradierOption[], expiration: string, symbol: string): OptionContract[] {
  return options.flatMap(option => {
    const kind = option.option_type === 'call' ? 'CALL' : option.option_type === 'put' ? 'PUT' : null;
    const strike = numberOrNull(option.strike);
    if (!option.symbol || !kind || strike === null || strike <= 0) return [];
    const g = option.greeks;
    const greeks = g ? {delta: numberOrNull(g.delta), gamma: numberOrNull(g.gamma), theta: numberOrNull(g.theta),
      vega: numberOrNull(g.vega), rho: numberOrNull(g.rho)} : null;
    return [{symbol: option.symbol, kind, strike, expiration, contractSize: sameRoot(option.root_symbol, symbol) ? numberOrNull(option.contract_size) : null,
      bid: numberOrNull(option.bid), ask: numberOrNull(option.ask), volume: numberOrNull(option.volume),
      openInterest: numberOrNull(option.open_interest), greeks, impliedVolatility: numberOrNull(g?.mid_iv),
      estimatedPrice: null}];
  });
}

class TradierOptionChainProvider implements OptionChainProvider {
  private readonly key: string;
  private readonly sandbox: boolean;
  private readonly fetcher: typeof fetch;

  constructor(key: string, sandbox: boolean, fetcher: typeof fetch) {
    this.key = key;
    this.sandbox = sandbox;
    this.fetcher = fetcher;
  }

  private async get<T>(endpoint: string, params: Record<string, string>): Promise<T> {
    const host = this.sandbox ? 'sandbox.tradier.com' : 'api.tradier.com';
    const url = new URL(`https://${host}/v1/markets/${endpoint}`);
    url.search = new URLSearchParams(params).toString();
    try {
      const response = await this.fetcher(url, {
        headers: {Accept: 'application/json', Authorization: `Bearer ${this.key}`},
        redirect: 'error', signal: AbortSignal.timeout(6000),
      });
      if (response.status === 401) throw new OptionChainUnavailable('Tradier rejected the API token. Check that it matches the ' + (this.sandbox ? 'sandbox' : 'production') + ' environment.');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json() as T;
    } catch (error) {
      if (error instanceof OptionChainUnavailable) throw error;
      throw new OptionChainUnavailable('Tradier market data is unavailable.');
    }
  }

  async getChain(symbol: string, now: number): Promise<OptionChain> {
    const upstreamSymbol = symbol.replace('.', '/');
    const [quoteResponse, expirationResponse] = await Promise.all([
      this.get<{quotes?: {quote?: TradierQuote | TradierQuote[]}}>('quotes',
        {symbols: upstreamSymbol}),
      this.get<{expirations?: {date?: string | string[]}}>('options/expirations', {symbol: upstreamSymbol}),
    ]);
    const [quote] = asArray(quoteResponse?.quotes?.quote);
    const price = numberOrNull(quote?.last);
    const sourceLabel = this.sandbox ? 'Tradier Sandbox Market Data (Delayed)' : 'Tradier Market Data';
    const metadata = {symbol, source: 'market' as const, sourceLabel};
    if (price === null || price <= 0) {
      return {...metadata, available: false, underlying: null, expirations: [], contracts: [],
        reason: 'Tradier did not return an underlying price for this ticker.'};
    }
    const tradeDate = numberOrNull(quote?.trade_date);
    const timestamp = new Date(tradeDate === null ? NaN : epochMs(tradeDate));
    const underlying = {price, bid: numberOrNull(quote?.bid), ask: numberOrNull(quote?.ask), source: sourceLabel,
      asOf: Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null};
    const dates = asArray(expirationResponse?.expirations?.date);
    const expirations = [...new Set(dates)].filter(date => inScanWindow(date, now, symbol)).sort();
    const chains = await Promise.all(expirations.map(async expiration => {
      const chain = await this.get<{options?: {option?: TradierOption | TradierOption[]}}>('options/chains',
        {symbol: upstreamSymbol, expiration, greeks: 'true'});
      return tradierContracts(asArray(chain?.options?.option), expiration, symbol);
    }));
    return {...metadata, available: true, underlying, expirations, contracts: chains.flat()};
  }
}

export function createOptionChainProvider(env = process.env, {
  referenceQuote = async () => null, fetcher = fetch,
}: {referenceQuote?: ReferenceQuote; fetcher?: typeof fetch} = {}): OptionChainProvider {
  if(usesAlpaca(env)){
    const feed=createAlpacaMarketData(env,fetcher);
    return {async getChain(symbol,now){
      const {quote,contracts:rows}=await feed.chain(symbol,now);
      const dates=new Set(rows.map(c=>c.expiration).filter(date=>inScanWindow(date,now,symbol)));
      const contracts=rows.filter(c=>dates.has(c.expiration));
      return {available:contracts.length>0,symbol,source:'market',sourceLabel:'Alpaca OPRA · real-time quotes',
        underlying:{price:quote.price,bid:quote.bid,ask:quote.ask,asOf:quote.asOf,source:'Alpaca SIP'},
        expirations:[...dates].sort(),contracts:contracts.map(c=>({
          symbol:c.symbol,kind:c.kind,strike:c.strike,expiration:c.expiration,contractSize:c.multiplier??null,
          bid:c.quoteAt&&liveTime(now,Date.parse(c.quoteAt))?c.bid:null,
          ask:c.quoteAt&&liveTime(now,Date.parse(c.quoteAt))?c.ask:null,
          volume:c.volume,openInterest:c.openInterest,estimatedPrice:null,impliedVolatility:c.iv,
          greeks:{delta:c.delta,gamma:c.gamma,theta:c.theta,vega:c.vega,rho:c.rho}}))};
    }};
  }
  const key = tradierKey(env);
  if (!key) return new TheoreticalOptionChainProvider(referenceQuote);
  const provider = env.OPTION_CHAIN_PROVIDER?.trim().toLowerCase() || 'tradier';
  if (provider !== 'tradier') throw new OptionChainUnavailable('Unsupported option chain provider.');
  const environment = env.OPTION_CHAIN_ENVIRONMENT?.trim().toLowerCase() || 'production';
  if (environment !== 'production' && environment !== 'sandbox') {
    throw new OptionChainUnavailable('Unsupported option chain environment.');
  }
  return new TradierOptionChainProvider(key, environment === 'sandbox', fetcher);
}
