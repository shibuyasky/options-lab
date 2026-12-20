import {cspCash} from './csp.js';
import {liveLots} from './components/ccSignals.js';

const usd = account => account.balances?.find(balance => balance.currency === 'USD');
const amount = value => value == null || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
/** Brokers name share types (stock, etf, adr…). The browser uses one kind; the server keeps the original for its own checks. */
const shareKinds = new Set(['stock','etf','adr','cef','preferred_stock']);
export const normalizeAccounts = accounts => accounts.map(account => Array.isArray(account.positions) ? {...account,
  positions:account.positions.map(p => shareKinds.has(p.kind) ? {...p,kind:'equity'} : p)} : account);
/** Sum of the known values, or null when none is known. */
const total = values => values.some(value => value !== null) ? values.reduce((sum, value) => sum + (value ?? 0), 0) : null;

/**
 * USD totals for one or more accounts. `partial` means at least one account reported no USD net value or cash.
 * Pass the server's `synced` totals when every account is selected: the header shows those, so both always agree.
 */
export function selectAccount(all, synced = null, ledger = {}) {
  const accounts = synced ? all.filter(account => !synced.incompleteAccounts?.some(item => item.id === account.account_id)) : all;
  const net = accounts.map(account => amount(usd(account)?.netValue)), cash = accounts.map(account => amount(usd(account)?.cash));
  const stamps = accounts.map(account => Date.parse(account.synced_at)).filter(Number.isFinite);
  const owed = cash.reduce((sum, value) => sum + Math.max(0, -(value ?? 0)), 0);
  const holdings = liveLots(accounts);
  const shorts = [];
  const exposures = new Map();
  let complete = accounts.every(a=>Array.isArray(a.positions)) && synced?.putCollateral !== null;
  for (const account of accounts) for (const p of account.positions ?? []) {
    if (p.currency !== 'USD') continue;
    if (amount(p.quantity) == null) complete = false;
    const {ticker, expiration} = p;
    const contracts = -Number(p.quantity), kind = p.putCall?.toUpperCase(), strike = Number(p.strike);
    let value = 0;
    if (p.kind === 'equity' && contracts < 0) {
      value = amount(p.marketValue);
      if (value == null) complete = false;
    } else if (p.kind === 'option' && contracts > 0) {
      if (!['PUT','CALL'].includes(kind) || Number(p.multiplier) !== 100 || !(strike > 0) || !expiration) {
        complete = false;
        continue;
      }
      const mark = amount(p.marketValue);
      shorts.push({ticker, expiration, kind, strike, contracts, accountId:account.account_id,
        entry:Math.abs(amount(p.averageCost)) || null, mark:mark == null ? null : Math.abs(mark)/(100*contracts)});
      if (kind === 'PUT') value = contracts*100*strike;
    }
    exposures.set(ticker,(exposures.get(ticker) ?? 0) + value);
  }
  const values = [...exposures.values()];
  const deployed = complete ? values.reduce((sum,n)=>sum+n,0) : null;
  const contracts = shorts.reduce((sum,t)=>sum+t.contracts,0);
  return {balancesAsOf:synced?.balancesAsOf, accounts, holdings, shorts, contracts, deployed, complete,
    active:ledger.active === 0 && contracts ? contracts : ledger.active ?? (contracts || null),
    realized:ledger.realized ?? null, top:complete ? Math.max(0,...values) : null,
    net: synced ? amount(synced.netLiquidity) : total(net), cash: total(cash), marginDebit: owed, collateral: amount(synced?.putCollateral),
    buyingPower: synced && "buyingPower" in synced ? amount(synced.buyingPower) : total(accounts.map(account => amount(usd(account)?.optionsBuyingPower ?? usd(account)?.buyingPower))),
    freeCash: synced && "unreservedCash" in synced ? amount(synced.unreservedCash) : total(accounts.map((account, i) => cash[i] < 0 ? 0 : cspCash(account))), lots: holdings.reduce((sum, lot) => sum + lot.capacity, 0),
    syncedAt: stamps.length ? Math.min(...stamps) : null, partial: accounts.length < all.length || net.includes(null) || cash.includes(null)};
}

export const accountSummary = selectAccount;
