import {blackScholes} from './blackScholes.ts';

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
}

export interface BrokerBalance {
  currency: string | null;
  cash: string | null;
  buyingPower?: string | null;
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

const day = 86_400_000;
const equityKinds = new Set(['stock', 'etf', 'adr', 'cef', 'preferred_stock']);
const greekAssumptions = {volatility: 0.30, riskFreeRate: 0.04, dividendYield: 0};
const exchangeHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23',
});

function expirationDays(expiration: string, now: number) {
  const utc = Date.parse(expiration + 'T20:00:00Z');
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== expiration) return NaN;
  return (utc + (16 - Number(exchangeHour.format(utc))) * 3_600_000 - now) / day;
}

const numeric = (value: unknown) =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const currencyOf = (value?: string | null) => value?.trim().toUpperCase() || 'Unknown';
const tickerOf = (position: BrokerPosition) => position.ticker?.trim().toUpperCase();
const holdingKey = (currency: string, ticker: string) => `${currency}:${ticker}`;
const percent = (numerator: number, denominator: number) => denominator > 0 ? 100 * numerator / denominator : null;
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
    const synced = new Date(account.synced_at ?? 0).getTime() || 0;
    for (const position of account.positions) {
      if (!equityKinds.has(position.kind) || !tickerOf(position)) continue;
      const quantity = numeric(position.quantity);
      const value = numeric(position.marketValue);
      if (!quantity || value === null || value / quantity <= 0) continue;
      const key = holdingKey(currencyOf(position.currency), tickerOf(position));
      if ((spots.get(key)?.synced ?? -Infinity) < synced) spots.set(key, {price: value / quantity, synced});
    }
  }
  return spots;
}

export function missingUsdUnderlyingTickers(accounts: BrokerPortfolio[], now: number) {
  const spots = syncedSpots(accounts);
  const underlyings = accounts.flatMap(account => account.positions.filter(position =>
    position.kind === 'option' && currencyOf(position.currency) === 'USD' && numeric(position.quantity) &&
    position.expiration && expirationDays(position.expiration, now) > 0,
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

export function computePortfolioAnalytics(accounts: BrokerPortfolio[], now: number, usdQuotes: ReadonlyMap<string, number> = new Map()) {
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
      const days = expirationDays(expiration, now);
      if (days <= 0) continue;
      const kind = position.putCall?.toUpperCase();
      const strike = numeric(position.strike);
      const multiplier = numeric(position.multiplier);
      const units = quantity === null ? null : quantity * (multiplier !== null && multiplier > 0 ? multiplier : 100);
      const quote = currency === 'USD' ? usdQuotes.get(ticker) : undefined;
      const spot = quote ?? (ticker ? spots.get(key)?.price : undefined);

      if (units !== null && units < 0 && kind === 'CALL') {
        local.shortCallShares -= units;
        if (spot && strike && strike > 0 && Number.isFinite(days) && spot >= strike * 0.98) {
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
        addGreeks(holding.greeks, blackScholes(kind, {spot, strike, years: days / 365, ...greekAssumptions}), units);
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
