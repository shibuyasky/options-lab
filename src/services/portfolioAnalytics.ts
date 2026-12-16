import {blackScholes} from './blackScholes.ts';
import {DAY_MS, marketDate, optionDte} from '../market-date.ts';
import type {DailyClose} from './marketDataFeeds.ts';

export interface BrokerPosition {
  kind: string;
  ticker: string;
  quantity: string | number | null;
  currency?: string | null;
  marketValue?: string | number | null;
  putCall?: string | null;
  strike?: string | number | null;
  expiration?: string | null;
  multiplier?: number | null;
  sector?: string | null;
  impliedVolatility?: number | null;
}

export interface BrokerBalance {
  currency: string | null;
  cash: string | null;
  buyingPower?: string | null;
  optionsBuyingPower?: string | number | null;
  netValue?: string | null;
  marginDebit?: string | null;
}

export interface BrokerPortfolio {
  account_id: string;
  account?: {id?: string; name?: string; number?: string;
    dataFreshness?: {balancesAsOf: string | null; positionsAsOf: string | null}};
  synced_at?: string | Date;
  balances?: BrokerBalance[];
  positions: BrokerPosition[];
}

export interface Greeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
}

export interface AssignmentAlert {
  accountId: string;
  account?: BrokerPortfolio['account'];
  ticker: string;
  currency: string;
  expiration: string;
  strike: number;
  spot: number;
  contracts: number;
  daysToExpiration: number;
  moneynessPct: number;
  severity: 'watch' | 'high';
}

const equityKinds = new Set(['stock', 'etf', 'adr', 'cef', 'preferred_stock']);
const greekAssumptions = {volatility: 0.30, riskFreeRate: 0.04, dividendYield: 0};

const numeric = (value: unknown) =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const currencyOf = (value?: string | null) => value?.trim().toUpperCase() || 'Unknown';

// Account balances are independent of mark-to-market analytics. Never present
// cash plus a partial list of positions as the broker's reported net equity.
export function syncedUsd(accounts: BrokerPortfolio[]) {
  const usdBalance = (a: BrokerPortfolio) => !!a.balances?.some(b => !b.currency || currencyOf(b.currency) === 'USD');
  const candidates = accounts.filter(usdBalance).filter(a => {
    const usd = a.balances?.filter(b => currencyOf(b.currency) === 'USD');
    return usd?.length === 1 && numeric(usd[0].netValue) !== null;
  });
  const timed = (a: BrokerPortfolio) => [a.account?.dataFreshness?.balancesAsOf, a.account?.dataFreshness?.positionsAsOf]
    .every(t => Number.isFinite(Date.parse(t ?? '')));
  const rows = candidates.some(a => a.account?.dataFreshness) ? candidates.filter(timed) : candidates;
  const incomplete = accounts.filter(a => usdBalance(a) ? !rows.includes(a) :
    (!a.balances?.length || (a.positions ?? []).some(p => currencyOf(p.currency) === 'USD')));
  const sum = (values: (number | null)[]) => {
    if (!values.length || values.includes(null)) return null;
    const total = values.reduce<number>((s, v) => s + (v ?? 0), 0);
    return Number.isFinite(total) ? total : null;
  };
  const accountTotals = rows.map(a => {
    const balances = a.balances?.filter(b => currencyOf(b.currency) === 'USD');
    const balance = balances?.length === 1 ? balances[0] : null;
    let reserved = 0;
    let complete = Array.isArray(a.positions) && (!a.account?.dataFreshness || !!a.account.dataFreshness.positionsAsOf);
    for (const p of a.positions ?? []) {
      if (p.kind !== 'option' || p.putCall?.toUpperCase() === 'CALL') continue;
      const quantity = numeric(p.quantity), strike = numeric(p.strike), size = numeric(p.multiplier);
      if (quantity !== null && quantity >= 0) continue;
      if (p.currency && currencyOf(p.currency) !== 'USD') continue;
      if (!p.currency || p.putCall?.toUpperCase() !== 'PUT' || quantity === null ||
          !strike || strike < 0 || !size || size < 0) { complete = false; break; }
      reserved += -quantity * strike * size;
    }
    const cash = numeric(balance?.cash);
    return {net:numeric(balance?.netValue), power:numeric(balance?.optionsBuyingPower ?? balance?.buyingPower),
      collateral:complete ? reserved : null, free:complete && cash !== null ? Math.max(0, cash - reserved) : null};
  });
  const oldest = (times: number[]) => times.length && times.every(Number.isFinite)
    ? new Date(Math.min(...times)).toISOString() : null;
  return {
    netLiquidity:sum(accountTotals.map(a=>a.net)), buyingPower:sum(accountTotals.map(a=>a.power)),
    putCollateral:sum(accountTotals.map(a=>a.collateral)), unreservedCash:sum(accountTotals.map(a=>a.free)),
    syncedAt:oldest(rows.map(a=>new Date(a.synced_at ?? '').getTime())),
    balancesAsOf:oldest(rows.map(a=>Date.parse(a.account?.dataFreshness?.balancesAsOf ?? ''))),
    positionsAsOf:oldest(rows.map(a=>Date.parse(a.account?.dataFreshness?.positionsAsOf ?? ''))),
    partial:incomplete.length > 0 && rows.length > 0,
    incompleteAccounts:incomplete.map(a => ({id:a.account_id, name:a.account?.name ?? ''})),
  };
}
const tickerOf = (position: BrokerPosition) => position.ticker?.trim().toUpperCase();
const holdingKey = (currency: string, ticker: string) => `${currency}:${ticker}`;
function underlyingSpot(currency: string, ticker: string, spots: ReturnType<typeof syncedSpots>,
  usdQuotes: ReadonlyMap<string, number>) {
  const quote = currency === 'USD' ? numeric(usdQuotes.get(ticker)) : null;
  return quote !== null && quote > 0 ? quote : spots.get(holdingKey(currency, ticker))?.price;
}
function percent(numerator: number, denominator: number) {
  const ratio = denominator > 0 ? numerator / denominator * 100 : NaN;
  return Number.isFinite(ratio) ? ratio : null;
}
const zeroGreeks = (): Greeks => ({delta: 0, gamma: 0, theta: 0, vega: 0});

function addGreeks(total: Greeks, greeks: Greeks, units = 1) {
  total.delta += greeks.delta * units;
  total.gamma += greeks.gamma * units;
  total.theta += greeks.theta * units;
  total.vega += greeks.vega * units;
}

function syncedSpots(accounts: BrokerPortfolio[]) {
  const spots = new Map<string, {price: number; synced: number}>();
  for (const account of accounts) {
    if (account.account?.dataFreshness && !account.account.dataFreshness.positionsAsOf) continue;
    const synced = new Date(account.account?.dataFreshness?.positionsAsOf ?? account.synced_at ?? 0).getTime() || 0;
    for (const position of account.positions) {
      if (!equityKinds.has(position.kind) || !tickerOf(position)) continue;
      const quantity = numeric(position.quantity);
      const value = numeric(position.marketValue);
      if (!quantity || value === null) continue;
      const price = value / quantity;
      if (!Number.isFinite(price) || price <= 0) continue;
      const key = holdingKey(currencyOf(position.currency), tickerOf(position));
      if ((spots.get(key)?.synced ?? -Infinity) < synced) spots.set(key, {price, synced});
    }
  }
  return spots;
}

export function missingUsdUnderlyingTickers(accounts: BrokerPortfolio[], now: number) {
  const spots = syncedSpots(accounts);
  const underlyings = accounts.flatMap(account => account.positions.filter(position =>
    position.kind === 'option' && currencyOf(position.currency) === 'USD' && numeric(position.quantity) &&
    position.expiration && optionDte(position.expiration, now) > 0,
  ).map(tickerOf));
  return [...new Set(underlyings)].filter(ticker => /^[A-Z][A-Z0-9.\-]{0,14}$/.test(ticker) &&
    !spots.has(holdingKey('USD', ticker))).sort();
}

function emptyHolding(ticker: string, currency: string) {
  return {ticker, currency, grossMarketValue: 0, unpricedPositions: 0, greeks: zeroGreeks(),
    estimatedOptionPositions: 0, unestimatedOptionPositions: 0, longShares: 0, coveredShares: 0,
    shortCallShares: 0, uncoveredCallShares: 0, availableCoveredCallContracts: 0, shortPutCollateral: 0};
}

function emptyCurrency(currency: string) {
  return {currency, grossMarketValue: 0, unpricedPositions: 0, greeks: zeroGreeks(),
    cash: 0, cashAccounts: 0, buyingPower: 0, buyingPowerAccounts: 0, positiveCash: 0,
    putCollateral: 0, reservedCash: 0, putCollateralShortfall: 0, unpricedShortPuts: 0, netValue: 0,
    netValueAccounts: 0, marginDebit: 0, marginDebitAccounts: 0, estimatedMarginAccounts: 0, accountCount: 0};
}

function capitalMetrics(total: ReturnType<typeof emptyCurrency>) {
  const equity = total.netValueAccounts === total.accountCount ? total.netValue : null;
  const marginDebit = total.marginDebitAccounts ? total.marginDebit : null;
  return {
    cash: total.cashAccounts ? total.cash : null, cashAccounts: total.cashAccounts,
    buyingPower: total.buyingPowerAccounts ? total.buyingPower : null, buyingPowerAccounts: total.buyingPowerAccounts,
    shortPutCollateral: total.putCollateral, reservedCash: total.reservedCash,
    shortPutCollateralShortfall: total.putCollateralShortfall, unpricedShortPuts: total.unpricedShortPuts,
    cashUtilizationPct: percent(total.reservedCash, total.positiveCash),
    netValue: equity, marginDebit, marginDebitAccounts: total.marginDebitAccounts,
    estimatedMarginAccounts: total.estimatedMarginAccounts,
    marginUtilizationPct: total.marginDebitAccounts === total.accountCount && equity !== null
      ? percent(total.marginDebit, equity) : null,
    accountCount: total.accountCount,
  };
}

export function computePortfolioAnalytics(accounts: BrokerPortfolio[], now: number, usdQuotes: ReadonlyMap<string, number> = new Map(),
  usdVolatilities: ReadonlyMap<string, number> = new Map()) {
  const spots = syncedSpots(accounts);
  const currencies = new Map<string, ReturnType<typeof emptyCurrency>>();
  const holdings = new Map<string, ReturnType<typeof emptyHolding>>();
  const assignmentAlerts: AssignmentAlert[] = [];

  for (const account of accounts) {
    const accountHoldings = new Map<string, {holding: ReturnType<typeof emptyHolding>; shares: number; shortCallShares: number}>();
    const balances = new Map((account.balances ?? []).map(balance => [currencyOf(balance.currency), balance]));
    const accountCapital = new Map<string, {value: number; unpriced: number; shortPuts: number; unpricedShortPuts: number}>();
    for (const currency of balances.keys()) accountCapital.set(currency, {value: 0, unpriced: 0, shortPuts: 0, unpricedShortPuts: 0});

    for (const position of account.positions) {
      const ticker = tickerOf(position);
      const quantity = numeric(position.quantity);
      if (quantity === 0) continue;
      const currency = currencyOf(position.currency);
      const key = holdingKey(currency, ticker || 'Unknown');
      const marketValue = numeric(position.marketValue);
      const total = currencies.get(currency) ?? emptyCurrency(currency);
      const holding = holdings.get(key) ?? emptyHolding(ticker || 'Unknown', currency);
      const local = accountHoldings.get(key) ?? {holding, shares: 0, shortCallShares: 0};
      const capital = accountCapital.get(currency) ?? {value: 0, unpriced: 0, shortPuts: 0, unpricedShortPuts: 0};
      currencies.set(currency, total);
      holdings.set(key, holding);
      accountHoldings.set(key, local);
      accountCapital.set(currency, capital);

      if (marketValue === null) {
        holding.unpricedPositions++;
        total.unpricedPositions++;
        capital.unpriced++;
      } else {
        holding.grossMarketValue += Math.abs(marketValue);
        total.grossMarketValue += Math.abs(marketValue);
        capital.value += marketValue;
      }

      if (equityKinds.has(position.kind) && quantity !== null) {
        holding.greeks.delta += quantity;
        local.shares += quantity;
      }
      if (position.kind !== 'option') continue;

      const expiration = position.expiration ?? '';
      const days = optionDte(expiration, now);
      const kind = position.putCall?.toUpperCase();
      const strike = numeric(position.strike);
      const multiplier = numeric(position.multiplier);
      const units = quantity === null ? null : quantity * (multiplier !== null && multiplier > 0 ? multiplier : 100);
      const spot = underlyingSpot(currency, ticker, spots, usdQuotes);

      if (units !== null && units < 0 && kind === 'CALL') {
        local.shortCallShares -= units;
        if (spot && strike && strike > 0 && days > 0 && spot >= strike * 0.98) {
          assignmentAlerts.push({accountId: account.account_id, account: account.account, ticker: holding.ticker, currency, expiration,
            strike, spot, contracts: -quantity!, daysToExpiration: Math.ceil(days),
            moneynessPct: (spot / strike - 1) * 100, severity: spot > strike ? 'high' : 'watch'});
        }
      }
      if (units !== null && units < 0 && kind === 'PUT') {
        if (strike && strike > 0) {
          capital.shortPuts -= units * strike;
          holding.shortPutCollateral -= units * strike;
        } else capital.unpricedShortPuts++;
      }
      if (spot && spot > 0 && strike && strike > 0 && days > 0 && units !== null && (kind === 'CALL' || kind === 'PUT')) {
        const positionIv = numeric(position.impliedVolatility);
        const underlyingIv = currency === 'USD' ? numeric(usdVolatilities.get(ticker)) : null;
        const volatility = positionIv && positionIv >= 0.0001 && positionIv <= 10 ? positionIv
          : underlyingIv && underlyingIv >= 0.0001 && underlyingIv <= 10 ? underlyingIv : greekAssumptions.volatility;
        addGreeks(holding.greeks, blackScholes(kind, {spot, strike, years: days / 365,
          riskFreeRate: greekAssumptions.riskFreeRate, volatility}), units);
        holding.estimatedOptionPositions++;
      } else {
        holding.unestimatedOptionPositions++;
      }
    }

    for (const {holding, shares, shortCallShares} of accountHoldings.values()) {
      const longShares = Math.max(0, shares);
      const covered = Math.min(longShares, shortCallShares);
      holding.longShares += longShares;
      holding.coveredShares += covered;
      holding.shortCallShares += shortCallShares;
      holding.uncoveredCallShares += shortCallShares - covered;
      holding.availableCoveredCallContracts += Math.floor((longShares - covered) / 100);
    }

    for (const [currency, capital] of accountCapital) {
      const total = currencies.get(currency) ?? emptyCurrency(currency);
      currencies.set(currency, total);
      const balance = balances.get(currency);
      const cash = numeric(balance?.cash);
      const buyingPower = numeric(balance?.buyingPower);
      const netValue = numeric(balance?.netValue) ?? (cash !== null && !capital.unpriced ? capital.value + cash : null);
      const reportedDebit = numeric(balance?.marginDebit);
      const estimatedDebit = cash !== null && cash < 0 ? -cash : null;
      const marginDebit = reportedDebit ?? estimatedDebit;
      const positiveCash = Math.max(0, cash ?? 0);
      const reserved = Math.min(positiveCash, capital.shortPuts);
      total.accountCount++;
      total.cash += cash ?? 0;
      total.cashAccounts += Number(cash !== null);
      total.buyingPower += buyingPower ?? 0;
      total.buyingPowerAccounts += Number(buyingPower !== null);
      total.positiveCash += positiveCash;
      total.putCollateral += capital.shortPuts;
      total.reservedCash += reserved;
      if (cash !== null) total.putCollateralShortfall += Math.max(0, capital.shortPuts - positiveCash);
      total.unpricedShortPuts += capital.unpricedShortPuts;
      total.netValue += netValue ?? 0;
      total.netValueAccounts += Number(netValue !== null);
      total.marginDebit += marginDebit ?? 0;
      total.marginDebitAccounts += Number(marginDebit !== null);
      total.estimatedMarginAccounts += Number(reportedDebit === null && estimatedDebit !== null);
    }
  }

  const rankedHoldings = [...holdings.values()].map(holding => {
    const total = currencies.get(holding.currency)!;
    addGreeks(total.greeks, holding.greeks);
    const uncoveredShares = holding.longShares - holding.coveredShares;
    return {...holding, uncoveredShares, concentrationPct: percent(holding.grossMarketValue, total.grossMarketValue),
      coveredSharesPct: percent(holding.coveredShares, holding.longShares),
      uncoveredSharesPct: percent(uncoveredShares, holding.longShares)};
  }).sort((a, b) => a.currency.localeCompare(b.currency) || b.grossMarketValue - a.grossMarketValue || a.ticker.localeCompare(b.ticker));
  const {longShares, coveredShares, uncoveredShares, shortCallShares, uncoveredCallShares} = rankedHoldings.reduce(
    (total, holding) => ({longShares: total.longShares + holding.longShares,
      coveredShares: total.coveredShares + holding.coveredShares, uncoveredShares: total.uncoveredShares + holding.uncoveredShares,
      shortCallShares: total.shortCallShares + holding.shortCallShares, uncoveredCallShares: total.uncoveredCallShares + holding.uncoveredCallShares}),
    {longShares: 0, coveredShares: 0, uncoveredShares: 0, shortCallShares: 0, uncoveredCallShares: 0});

  return {
    asOf: new Date(now).toISOString(), accountCount: accounts.length, greekAssumptions,
    coverage: {longShares, coveredShares, uncoveredShares, shortCallShares, uncoveredCallShares,
      coveredSharesPct: percent(coveredShares, longShares), uncoveredSharesPct: percent(uncoveredShares, longShares)},
    currencies: [...currencies.values()].sort((a, b) => a.currency.localeCompare(b.currency)).map(total => ({
      currency: total.currency, grossMarketValue: total.grossMarketValue, unpricedPositions: total.unpricedPositions,
      greeks: total.greeks, capital: capitalMetrics(total),
    })),
    holdings: rankedHoldings,
    assignmentAlerts: assignmentAlerts.sort((a, b) => Number(b.severity === 'high') - Number(a.severity === 'high') ||
      a.daysToExpiration - b.daysToExpiration || a.ticker.localeCompare(b.ticker)),
  };
}

export type PortfolioAnalytics = ReturnType<typeof computePortfolioAnalytics>;

interface TelemetryMarketData {
  quotes?: ReadonlyMap<string, number>;
  closes?: ReadonlyMap<string, readonly DailyClose[]>;
  sectors?: ReadonlyMap<string, string>;
  volatilities?: ReadonlyMap<string, number>;
}

const benchmark = 'SPY';
const sectorFunds = new Map(Object.entries({
  SPY: 'Broad Market', QQQ: 'Broad Market', VTI: 'Broad Market', IWM: 'Broad Market',
  XLC: 'Communication Services', XLY: 'Consumer Discretionary', XLP: 'Consumer Staples',
  XLE: 'Energy', XLF: 'Financials', XLV: 'Health Care', XLI: 'Industrials',
  XLB: 'Materials', XLRE: 'Real Estate', XLK: 'Technology', XLU: 'Utilities',
}));

export function telemetryMarketTickers(accounts: BrokerPortfolio[]) {
  const weights = new Map<string, number>();
  for (const account of accounts) {
    for (const position of account.positions) {
      const ticker = tickerOf(position);
      if (currencyOf(position.currency) !== 'USD' || !numeric(position.quantity) ||
          !/^[A-Z][A-Z0-9.\-]{0,14}$/.test(ticker)) continue;
      weights.set(ticker, (weights.get(ticker) ?? 0) + Math.abs(numeric(position.marketValue) ?? 0));
    }
  }
  if (!weights.size) return [];
  const tickers = [...weights].filter(([ticker]) => ticker !== benchmark)
    .sort(([a, left], [b, right]) => right - left || a.localeCompare(b));
  return [benchmark, ...tickers.slice(0, 15).map(([ticker]) => ticker)];
}

function betaToSpy(asset: readonly DailyClose[], spy: readonly DailyClose[]) {
  const closes = new Map(asset.map(bar => [bar.date, bar.close]));
  const matched = spy.filter(bar => closes.has(bar.date)).slice(-61);
  const returns = matched.slice(1).map((bar, i) => ({
    market: bar.close / matched[i].close - 1,
    asset: closes.get(bar.date)! / closes.get(matched[i].date)! - 1,
  }));
  if (returns.length < 20) return null;
  const meanMarket = returns.reduce((sum, row) => sum + row.market, 0) / returns.length;
  const meanAsset = returns.reduce((sum, row) => sum + row.asset, 0) / returns.length;
  const variance = returns.reduce((sum, row) => sum + (row.market - meanMarket) ** 2, 0);
  const covariance = returns.reduce((sum, row) =>
    sum + (row.market - meanMarket) * (row.asset - meanAsset), 0);
  return variance > 0 && Number.isFinite(covariance / variance) ? covariance / variance : null;
}

function upcomingExpirations(accounts: BrokerPortfolio[], now: number, spots: ReturnType<typeof syncedSpots>,
  quotes: ReadonlyMap<string, number>) {
  const cells = new Map<string, {
    currency: string; ticker: string; expiration: string; daysToExpiration: number;
    longContracts: number; shortCalls: number; shortPuts: number;
    assignmentRisk: {high: number; watch: number; low: number; unknown: number};
  }>();
  for (const account of accounts) {
    for (const position of account.positions) {
      if (position.kind !== 'option' || !position.expiration) continue;
      const expiration = position.expiration;
      const days = optionDte(expiration, now);
      const quantity = numeric(position.quantity);
      if (!(days > 0) || !quantity) continue;
      const ticker = tickerOf(position) || 'Unknown';
      const currency = currencyOf(position.currency);
      const kind = position.putCall?.toUpperCase();
      if (kind !== 'CALL' && kind !== 'PUT') continue;
      const key = JSON.stringify([currency, ticker, expiration]);
      const cell = cells.get(key) ?? {currency, ticker, expiration, daysToExpiration: Math.ceil(days),
        longContracts: 0, shortCalls: 0, shortPuts: 0, assignmentRisk: {high: 0, watch: 0, low: 0, unknown: 0}};
      cells.set(key, cell);
      if (quantity > 0) {
        cell.longContracts += quantity;
        continue;
      }
      if (kind === 'CALL') cell.shortCalls -= quantity;
      else cell.shortPuts -= quantity;
      const spot = underlyingSpot(currency, ticker, spots, quotes);
      const strike = numeric(position.strike);
      if (!spot || strike === null || strike <= 0) {
        cell.assignmentRisk.unknown -= quantity;
        continue;
      }
      const moneyness = (spot / strike - 1) * (kind === 'CALL' ? 1 : -1);
      const severity = moneyness > 0 ? 'high' : moneyness >= -0.02 - Number.EPSILON ? 'watch' : 'low';
      cell.assignmentRisk[severity] -= quantity;
    }
  }
  return [...cells.values()].sort((a, b) => a.expiration.localeCompare(b.expiration) ||
    a.currency.localeCompare(b.currency) || a.ticker.localeCompare(b.ticker));
}

export function computePortfolioTelemetry(accounts: BrokerPortfolio[], now: number, market: TelemetryMarketData = {}) {
  const quotes = market.quotes ?? new Map<string, number>();
  const metrics = computePortfolioAnalytics(accounts, now, quotes, market.volatilities);
  const spots = syncedSpots(accounts);
  const positionSectors = new Map<string, string>();
  const power = new Map<string, {total: number; count: number; generic: number}>();
  for (const account of accounts) {
    const balances = new Map((account.balances ?? []).map(balance => [currencyOf(balance.currency), balance]));
    for (const [currency, balance] of balances) {
      const options = numeric(balance.optionsBuyingPower);
      const amount = options ?? numeric(balance.buyingPower);
      if (amount === null) continue;
      const aggregate = power.get(currency) ?? {total: 0, count: 0, generic: 0};
      aggregate.total += amount;
      aggregate.count++;
      aggregate.generic += Number(options === null);
      power.set(currency, aggregate);
    }
    for (const position of account.positions) {
      const sector = position.sector?.trim();
      if (sector) positionSectors.set(holdingKey(currencyOf(position.currency), tickerOf(position)), sector);
    }
  }

  const asOfDate = marketDate(now);
  const earliestDate = marketDate(now - 120 * DAY_MS);
  const historical = (ticker: string) => [...new Map((market.closes?.get(ticker) ?? [])
    .filter(bar => bar.date >= earliestDate && bar.date <= asOfDate && Number.isFinite(bar.close) && bar.close > 0)
    .map(bar => [bar.date, bar])).values()].sort((a, b) => a.date.localeCompare(b.date));
  const spy = historical(benchmark);
  const lastSpy = spy.at(-1);
  const spySpot = underlyingSpot('USD', benchmark, spots, quotes) ??
    (lastSpy && lastSpy.date >= marketDate(now - 7 * DAY_MS) ? lastSpy.close : null);
  const missingBetaTickers: string[] = [];
  let coveredTickers = 0;
  let betaDelta = 0;

  const tickerConcentration = metrics.holdings.map(holding => {
    const {currency, ticker, grossMarketValue, concentrationPct, greeks, unestimatedOptionPositions} = holding;
    const sector = (currency === 'USD' ? sectorFunds.get(ticker) ?? market.sectors?.get(ticker) : undefined)
      ?? positionSectors.get(holdingKey(currency, ticker)) ?? 'Unknown';
    const spot = underlyingSpot(currency, ticker, spots, quotes);
    const beta = currency === 'USD' ? ticker === benchmark ? 1 : betaToSpy(historical(ticker), spy) : null;
    let betaWeightedSpyDelta: number | null = null;
    if (currency === 'USD') {
      if (!unestimatedOptionPositions && greeks.delta === 0) {
        betaWeightedSpyDelta = 0;
        coveredTickers++;
      } else if (beta !== null && spySpot && (spot || ticker === benchmark)) {
        betaWeightedSpyDelta = ticker === benchmark ? greeks.delta : greeks.delta * beta * spot! / spySpot;
        betaDelta += betaWeightedSpyDelta;
        coveredTickers++;
      }
      if (betaWeightedSpyDelta === null || unestimatedOptionPositions) missingBetaTickers.push(ticker);
    }
    return {ticker, currency, sector, grossMarketValue, concentrationPct, beta, betaWeightedSpyDelta,
      unpricedPositions: holding.unpricedPositions, unestimatedOptionPositions};
  });

  const bySector = new Map<string, {sector: string; currency: string; grossMarketValue: number}>();
  const grossByCurrency = new Map(metrics.currencies.map(row => [row.currency, row.grossMarketValue]));
  for (const {sector, currency, grossMarketValue} of tickerConcentration) {
    const key = holdingKey(currency, sector);
    const row = bySector.get(key) ?? {currency, sector, grossMarketValue: 0};
    row.grossMarketValue += grossMarketValue;
    bySector.set(key, row);
  }
  const sectorConcentration = [...bySector.values()].map(row => ({
    ...row, concentrationPct: percent(row.grossMarketValue, grossByCurrency.get(row.currency)!),
  })).sort((a, b) => a.currency.localeCompare(b.currency) || b.grossMarketValue - a.grossMarketValue ||
    a.sector.localeCompare(b.sector));

  const usdHoldings = tickerConcentration.filter(row => row.currency === 'USD');
  const synced = syncedUsd(accounts);
  return {
    asOf: metrics.asOf, accountCount: metrics.accountCount,
    currencies: metrics.currencies.map(({currency, capital, greeks}) => {
      const buyingPower = power.get(currency);
      const completePower = buyingPower?.count === capital.accountCount;
      const holdings = tickerConcentration.filter(row => row.currency === currency);
      const netLiquidity = currency === 'USD' ? synced.netLiquidity : capital.netValue;
      return {
        currency, netLiquidity,
        optionsBuyingPower: completePower ? buyingPower.total : null,
        buyingPowerSource: completePower ? buyingPower.generic ? 'includes-broker-buying-power' : 'broker-options-buying-power' : null,
        cashReservePct: (currency !== 'USD' || !synced.partial) && capital.cashAccounts === capital.accountCount && capital.cash !== null && netLiquidity !== null
          ? percent(capital.cash, netLiquidity) : null,
        dailyThetaDecay: greeks.theta, vegaPerIvPoint: greeks.vega, greeks,
        unestimatedOptionPositions: holdings.reduce((sum, row) => sum + row.unestimatedOptionPositions, 0),
      };
    }),
    betaWeightedSpyDelta: coveredTickers || !usdHoldings.length ? betaDelta : null,
    spyPrice: spySpot, missingBetaTickers: missingBetaTickers.sort(),
    tickerConcentration, sectorConcentration,
    expirationHeatmap: upcomingExpirations(accounts, now, spots, quotes),
    assumptions: {
      ...metrics.greekAssumptions,
      impliedVolatility: 'Position IV, underlying 30-day IV, or 30% fallback, in that order.',
      cashReserve: 'Net cash divided by net liquidity in the same currency.',
      betaWeightedDelta: 'USD holdings in equivalent SPY shares. Beta uses 20 to 60 matched daily returns.',
      assignmentRisk: 'Short contracts are high when in the money and watch at the money or within 2% out of the money.',
    },
  };
}
