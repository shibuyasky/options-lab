import {calendarDay, ValidationError} from '../security.ts';
import {blackScholes} from './blackScholes.ts';
import {DAY_MS as dayMs} from '../market-date.ts';

export const BACKTEST_MAX_BARS = 5000;
const contractSize = 100;
const sessionsPerYear = 252;
const volatilityLookback = 20;
const fallbackVolatility = 0.25;

export interface PriceBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BacktestConfig {
  strategy: 'covered-call' | 'wheel' | 'credit-spread';
  shortDelta?: number;
  dte?: number;
  initialCapital?: number;
  spreadType?: 'bull-put' | 'bear-call';
  spreadWidth?: number;
}

type OptionKind = 'CALL' | 'PUT';
interface Position {
  kind: OptionKind;
  shortStrike: number;
  longStrike: number | null;
  credit: number;
  openedOn: string;
  expiration: number;
  openingEquity: number;
}

interface SettledTrade {
  openedOn: string;
  closedOn: string;
  kind: OptionKind;
  shortStrike: number;
  longStrike: number | null;
  credit: number;
  outcome: 'expired' | 'assigned' | 'called-away' | 'spread-settled';
  pnl: number;
}

function bounded(value: unknown, label: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
      (integer && !Number.isInteger(value))) {
    throw new ValidationError(`${label} must be ${integer ? 'a whole number ' : ''}between ${min} and ${max}.`);
  }
  return value;
}

function configFrom(input: Record<string, unknown>): Required<BacktestConfig> {
  const {strategy, shortDelta = 0.30, dte = 30, initialCapital = 25_000,
    spreadType = 'bull-put', spreadWidth = 5} = input;
  if (strategy !== 'covered-call' && strategy !== 'wheel' && strategy !== 'credit-spread') {
    throw new ValidationError('Choose Covered Call, Wheel, or Credit Spread.');
  }
  if (spreadType !== 'bull-put' && spreadType !== 'bear-call') {
    throw new ValidationError('Choose a bull put or bear call credit spread.');
  }
  return {strategy, spreadType, shortDelta: bounded(shortDelta, 'Absolute short delta', 0.05, 0.50),
    dte: bounded(dte, 'Days to expiration', 1, 365, true),
    initialCapital: bounded(initialCapital, 'Initial capital', 1, 1_000_000_000),
    spreadWidth: bounded(spreadWidth, 'Spread width', 0.01, 1_000_000)};
}

function parseBars(input: unknown) {
  if (!Array.isArray(input) || input.length < 2 || input.length > BACKTEST_MAX_BARS) {
    throw new ValidationError(`Provide 2 to ${BACKTEST_MAX_BARS} daily OHLCV bars.`);
  }
  const bars = Array.from(input, (value: unknown, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError(`Invalid bar ${index + 1}.`);
    const bar = value as Record<string, unknown>;
    const date = calendarDay(bar.date, `date on bar ${index + 1}`);
    const open = bounded(bar.open, `Open on ${date}`, 0.01, 1_000_000);
    const high = bounded(bar.high, `High on ${date}`, 0.01, 1_000_000);
    const low = bounded(bar.low, `Low on ${date}`, 0.01, 1_000_000);
    const close = bounded(bar.close, `Close on ${date}`, 0.01, 1_000_000);
    bounded(bar.volume, `Volume on ${date}`, 0, Number.MAX_SAFE_INTEGER, true);
    if (low > Math.min(open, close) || high < Math.max(open, close)) {
      throw new ValidationError(`High and low must bracket open and close on ${date}.`);
    }
    return {date, time: Date.parse(date), close};
  }).sort((a, b) => a.time - b.time);
  if (bars.some((bar, index) => bar.time === bars[index - 1]?.time)) {
    throw new ValidationError('Provide one bar per date.');
  }
  return bars;
}

function sampleDeviation(values: readonly number[], mean: number) {
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
}

function volatilityFor(returns: number[]) {
  if (returns.length < volatilityLookback) return fallbackVolatility;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  return Math.max(0.05, Math.min(3, sampleDeviation(returns, mean) * Math.sqrt(sessionsPerYear)));
}

type Pricing = {spot: number; years: number; volatility: number; riskFreeRate: number};

function strikeForDelta(kind: OptionKind, target: number, pricing: Pricing) {
  let low = -12;
  let high = 12;
  for (let step = 0; step < 40; step++) {
    const middle = (low + high) / 2;
    const strike = pricing.spot * Math.exp(middle);
    const delta = Math.abs(blackScholes(kind, {...pricing, strike}).delta);
    if (kind === 'CALL' ? delta > target : delta < target) low = middle;
    else high = middle;
  }
  return Math.max(0.01, Math.round(pricing.spot * Math.exp((low + high) / 2) * 100) / 100);
}

function openPosition(config: Required<BacktestConfig>, cash: number, shares: number,
  bar: {time: number; date: string; close: number}, volatility: number) {
  const spread = config.strategy === 'credit-spread';
  const kind = (spread ? config.spreadType === 'bear-call' : config.strategy === 'covered-call' || shares > 0)
    ? 'CALL' : 'PUT';
  const buyShares = config.strategy === 'covered-call' && shares === 0;
  const pricing = {spot: bar.close, years: config.dte / 365, volatility, riskFreeRate: 0};
  const shortStrike = strikeForDelta(kind, config.shortDelta, pricing);
  const longStrike = spread ? Math.round((shortStrike + (kind === 'CALL' ? 1 : -1) * config.spreadWidth) * 100) / 100 : null;
  if (longStrike !== null && (longStrike <= 0 || longStrike === shortStrike)) return null;

  const credit = blackScholes(kind, {...pricing, strike: shortStrike}).price -
    (longStrike === null ? 0 : blackScholes(kind, {...pricing, strike: longStrike}).price);
  const collateral = longStrike !== null ? Math.abs(shortStrike - longStrike) - credit :
    kind === 'PUT' ? shortStrike : buyShares ? bar.close : 0;
  if (credit <= 0 || collateral < 0 || cash < collateral * contractSize) return null;
  const position: Position = {kind, shortStrike, longStrike, credit, openedOn: bar.date,
    expiration: bar.time + config.dte * dayMs, openingEquity: cash + shares * bar.close};
  return {position, buyShares};
}

function intrinsic(kind: OptionKind, strike: number, spot: number) {
  return Math.max(0, kind === 'CALL' ? spot - strike : strike - spot);
}

function optionValue(position: Position, pricing: Pricing) {
  const short = blackScholes(position.kind, {...pricing, strike: position.shortStrike}).price;
  const long = position.longStrike === null ? 0 :
    blackScholes(position.kind, {...pricing, strike: position.longStrike}).price;
  return Math.max(0, short - long) * contractSize;
}

export function runBacktest(bars: readonly PriceBar[], config: BacktestConfig) {
  return simulateBacktest({bars, ...config});
}

export function simulateBacktest(input: Record<string, unknown>) {
  const config = configFrom(input);
  const bars = parseBars(input.bars);
  const equityCurve: {date: string; equity: number}[] = [];
  const trades: SettledTrade[] = [];
  const stockReturns: number[] = [];
  let cash = config.initialCapital;
  let shares = 0;
  let position: Position | null = null;

  for (const [index, bar] of bars.entries()) {
    if (index) {
      stockReturns.push(Math.log(bar.close / bars[index - 1].close));
      if (stockReturns.length > volatilityLookback) stockReturns.shift();
    }
    const volatility = volatilityFor(stockReturns);
    if (position && bar.time >= position.expiration) {
      const shortValue = intrinsic(position.kind, position.shortStrike, bar.close);
      let outcome: SettledTrade['outcome'] = 'expired';
      if (position.longStrike !== null) {
        cash -= (shortValue - intrinsic(position.kind, position.longStrike, bar.close)) * contractSize;
        outcome = 'spread-settled';
      } else if (shortValue > 0 && position.kind === 'PUT') {
        shares = contractSize;
        cash -= position.shortStrike * shares;
        outcome = 'assigned';
      } else if (shortValue > 0) {
        cash += position.shortStrike * shares;
        shares = 0;
        outcome = 'called-away';
      }
      trades.push({openedOn: position.openedOn, closedOn: bar.date, kind: position.kind,
        shortStrike: position.shortStrike, longStrike: position.longStrike, credit: position.credit, outcome,
        pnl: cash + shares * bar.close - position.openingEquity});
      position = null;
    } else if (!position && index < bars.length - 1) {
      const entry = openPosition(config, cash, shares, bar, volatility);
      if (entry) {
        position = entry.position;
        if (entry.buyShares) {
          shares = contractSize;
          cash -= shares * bar.close;
        }
        cash += position.credit * contractSize;
      }
    }

    const liability = position === null ? 0 : optionValue(position, {spot: bar.close, volatility,
      years: (position.expiration - bar.time) / (365 * dayMs), riskFreeRate: 0});
    equityCurve.push({date: bar.date, equity: Math.max(0, cash + shares * bar.close - liability)});
  }

  const endingEquity = equityCurve.at(-1)!.equity;
  let peak = config.initialCapital;
  let maxDrawdown = 0;
  const returns: number[] = [];
  for (const [index, {equity}] of equityCurve.entries()) {
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak);
    const previous = equityCurve[index - 1]?.equity;
    if (previous > 0) returns.push(equity / previous - 1);
  }
  const mean = returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : 0;
  const deviation = returns.length > 1 ? sampleDeviation(returns, mean) : 0;
  const wins = trades.filter(trade => Math.round(trade.pnl * 100) > 0).length;
  const openTrade = position && {openedOn: position.openedOn,
    expiration: new Date(position.expiration).toISOString().split('T')[0], kind: position.kind,
    shortStrike: position.shortStrike, longStrike: position.longStrike, credit: position.credit,
    pnl: endingEquity - position.openingEquity};
  return {config, equityCurve, trades, openTrade, endingShares: shares,
    metrics: {endingEquity, winRate: trades.length ? wins / trades.length : null, maxDrawdown,
      totalReturn: endingEquity / config.initialCapital - 1,
      sharpeRatio: deviation > 1e-12 ? mean / deviation * Math.sqrt(sessionsPerYear) : null}};
}
