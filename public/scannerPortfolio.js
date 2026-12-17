// Turns synced brokerage accounts into scanner inputs: labels with balances, coverage, and what each ticker can open.
import {capacity, cspCash} from './csp.js';
import {liveLots} from './components/ccSignals.js';
import {accountLabel} from './formatters.js';
import {money, number} from './ui.js';

export const ALL_ACCOUNTS = 'all';
const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
const usd = account => account.balances?.find(balance => balance.currency === 'USD');
const amount = value => value == null || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
/** Sum of the known values, or null when none is known. */
const total = values => values.some(value => value !== null) ? values.reduce((sum, value) => sum + (value ?? 0), 0) : null;

export const chosenAccounts = (accounts, id) => id === ALL_ACCOUNTS ? accounts : accounts.filter(account => account.account_id === id);

/**
 * USD totals for one or more accounts. `partial` means at least one account reported no USD net value or cash.
 * Pass the server's `synced` totals when every account is selected: the header shows those, so both always agree.
 */
export function accountSummary(all, synced = null) {
  const accounts = synced ? all.filter(account => !synced.incompleteAccounts?.some(item => item.id === account.account_id)) : all;
  const net = accounts.map(account => amount(usd(account)?.netValue)), cash = accounts.map(account => amount(usd(account)?.cash));
  const stamps = accounts.map(account => Date.parse(account.synced_at)).filter(Number.isFinite);
  const owed = cash.reduce((sum, value) => sum + Math.max(0, -(value ?? 0)), 0);
  return {net: synced ? amount(synced.netLiquidity) : total(net), cash: total(cash), marginDebit: owed, buyingPower: total(accounts.map(account => amount(usd(account)?.buyingPower))),
    freeCash: total(accounts.map((account, i) => cash[i] < 0 ? 0 : cspCash(account))), lots: liveLots(all).reduce((sum, lot) => sum + lot.capacity, 0),
    syncedAt: stamps.length ? Math.min(...stamps) : null, partial: accounts.length < all.length || net.includes(null) || cash.includes(null)};
}

/** "Robinhood Individual (••8855) — Net $6,641.68 · Cash $0.00 · 1 CC-ready". Never shows an account id. */
export function accountOption(accounts, label = accountLabel(accounts[0]?.account), synced = null) {
  const {net, cash, marginDebit, freeCash, buyingPower, lots, partial} = accountSummary(accounts, synced);
  return label + ' — ' + (net === null ? 'Net unavailable' : 'Net ' + money(net) + (partial ? ' (partial)' : '')) + ' · ' +
    (marginDebit ? 'Margin Debit ' + money(marginDebit) + ' · Available Cash ' + money(freeCash) : cash !== null ? 'Cash ' + money(cash) : buyingPower !== null ? 'BP ' + money(buyingPower) : 'Cash unavailable') + (lots ? ' · ' + lots + ' CC-ready' : '');
}

/** How many contracts the accounts can open, and the one account that can open the most. null = unknown. */
export function maxContracts(row, accounts) {
  const each = accounts.map(account => ({accountId: account.account_id, contracts: row.kind === 'CALL'
    ? liveLots([account]).find(lot => lot.ticker === row.ticker)?.capacity ?? 0 : capacity(account, row.collateral)}));
  return {contracts: total(each.map(item => item.contracts)),
    best: each.reduce((best, item) => (item.contracts ?? -1) > (best?.contracts ?? -1) ? item : best, null)};
}

/** Dollars without empty cents: $45, $27.50. */
export const wholeMoney = value => money(value).replace(/\.00$/, '');

/**
 * What one contract means for the synced accounts, in a few words.
 * count is how many contracts `credit` and `maxProfit` cover: every free lot for a covered call, otherwise one.
 */
export function position(row, accounts) {
  const call = row.kind === 'CALL', lot = liveLots(accounts).find(item => item.ticker === row.ticker);
  const {contracts} = maxContracts(row, accounts), shares = lot?.shares ?? 0, basis = lot?.basis ?? null;
  const count = call ? Math.max(1, contracts ?? 1) : 1, credit = row.premium === null ? null : row.premium * count;
  const base = {shares, basis, contracts, count, credit, owned: call && contracts > 0 && basis > 0};
  const held = number(shares) + ' sh';
  if (!call) return {...base, maxProfit: credit, ...(contracts > 0 ? {text: 'Fits cash · ' + contracts + 'x', note: wholeMoney(row.collateral) + ' each'} :
    {text: wholeMoney(row.collateral) + (contracts === 0 ? ' cash needed' : ' collateral'), note: ''})};
  // Without an owned lot, the upside assumes buying 100 shares at today's price.
  const cost = base.owned ? basis : row.spot;
  const maxProfit = credit === null || !(cost > 0) ? null : credit + (row.strike - cost) * 100 * count;
  if (base.owned && maxProfit !== null) return {...base, maxProfit, note: 'Avg ' + money(basis),
    text: held + ' · ' + (maxProfit >= 0 ? '+' + wholeMoney(Math.round(maxProfit)) + ' max profit' : wholeMoney(Math.round(maxProfit)) + ' if called')};
  if (contracts > 0) return {...base, maxProfit, text: held + ' held · ' + contracts + ' CC ready', note: ''};
  if (shares >= 100) return {...base, maxProfit, text: held + ' held · already covering calls', note: ''};
  const missing = 100 - shares;
  return {...base, maxProfit, text: 'Needs ' + number(missing) + (shares ? ' more' : '') + ' sh (' + wholeMoney(Math.round(row.spot * missing)) + ')', note: shares ? held + ' held' : ''};
}

/** Covered calls for every free 100-share lot, then cash-secured puts for small holdings and watched tickers the cash can secure. */
export function portfolioPlan(accounts, watchlist = [], prices = new Map()) {
  const lots = liveLots(accounts).filter(lot => tickerPattern.test(lot.ticker));
  const calls = lots.filter(lot => lot.capacity > 0).map(lot => ({ticker: lot.ticker, kind: 'CALL', shares: lot.shares, basis: lot.basis, contracts: lot.capacity}));
  const cash = accounts.map(cspCash);
  const small = lots.filter(lot => lot.shares < 100);
  const puts = [...new Set([...small.map(lot => lot.ticker), ...watchlist])].flatMap(ticker => {
    const lot = lots.find(item => item.ticker === ticker), price = prices.get(ticker);
    if (lot?.shares >= 100 || !(price > 0)) return [];
    const contracts = cash.reduce((sum, free) => sum + Math.floor((free ?? 0) / (price * 100)), 0);
    return contracts > 0 ? [{ticker, kind: 'PUT', shares: lot?.shares ?? 0, basis: lot?.basis ?? null, contracts}] : [];
  });
  return [...calls.sort((a, b) => b.contracts - a.contracts), ...puts];
}
/** Last synced price per share, from the broker's own market value. */
export const syncedPrices = accounts => new Map(accounts.flatMap(({positions}) => positions ?? [])
  .filter(p => p.kind === 'equity' && p.currency === 'USD' && Number(p.quantity) > 0 && Number(p.marketValue) > 0)
  .map(p => [p.ticker, Number(p.marketValue) / Number(p.quantity)]));
