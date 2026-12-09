import type {AccountState, Contract, MarketQuote, OrderProposal} from './types.ts';

export function executionGate():never { throw new Error('Live execution disabled'); }
export function canRead(role:string) { return ['member','support','admin'].includes(role); }

export const DAY = 86_400_000;
export const MULTIPLIER = 100;
export const natural = (value:number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;
export const positive = (value:number, max = Number.MAX_SAFE_INTEGER) => natural(value,max) && value > 0;
export const tickerValid = (ticker:string) => /^[A-Z][A-Z0-9]{0,5}$/.test(ticker);

export class RiskBlock extends Error {
  readonly code:string;
  constructor(code:string) { super(code); this.code = code; }
}

export function occContract(symbol:string): Contract {
  const parts = /^([A-Z][A-Z0-9 ]{5})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(symbol);
  if (!parts || !tickerValid(parts[1].trimEnd())) throw new RiskBlock('invalid-occ-symbol');
  const [, root, yy, mm, dd, code, mills] = parts;
  // Paper fixtures use a fixed conservative 20:00 UTC expiry convention.
  const expiresAt = Date.UTC(2000 + Number(yy), Number(mm) - 1, Number(dd), 20);
  const date = new Date(expiresAt);
  if (date.getUTCMonth() + 1 !== Number(mm) || date.getUTCDate() !== Number(dd)
    || Number(mills) % 10 !== 0 || !positive(Number(mills))) throw new RiskBlock('invalid-occ-contract');
  return Object.freeze({symbol,ticker:root.trimEnd(),kind:code === 'P' ? 'put' : 'call',strike:Number(mills)/10,expiresAt});
}

export function verifyContract(contract:Contract) {
  const expected = occContract(contract.symbol);
  if (expected.ticker !== contract.ticker || expected.kind !== contract.kind
    || expected.expiresAt !== contract.expiresAt || expected.strike !== contract.strike) {
    throw new RiskBlock('contract-mismatch');
  }
}

export interface RiskLimits {
  readonly maxQuoteAgeMs:number;
  readonly maxSpreadBps:number;
  readonly minOpenInterest:number;
  readonly minVolume:number;
  readonly strategyCapital:number;
  readonly accountCapital:number;
  readonly strategyContracts:number;
  readonly accountContracts:number;
}

export interface AutomationScope {
  readonly accountId:string;
  readonly strategyId:string;
  readonly strategyVersion:number;
  readonly allowedTickers:readonly string[];
  readonly maxCapital:number;
  readonly maxDailyLoss:number;
  readonly expiresAt:number;
}

export class KillSwitch {
  #global = false;
  #strategies = new Set<string>();
  setGlobal(halted:boolean) { this.#global = halted; }
  setStrategy(id:string, halted:boolean) {
    if (halted) this.#strategies.add(id);
    else this.#strategies.delete(id);
  }
  assertRunning(id:string) {
    if (this.#global || this.#strategies.has(id)) throw new RiskBlock('kill-switch');
  }
}

export function checkQuote(quote:MarketQuote, now:number, limits:RiskLimits) {
  verifyContract(quote);
  if (!positive(now) || !positive(limits.maxQuoteAgeMs) || !positive(quote.observedAt)
    || quote.observedAt > now || now - quote.observedAt > limits.maxQuoteAgeMs
    || now >= quote.expiresAt) throw new RiskBlock('stale-quote');
  if (!positive(quote.bid, 10_000_000) || !positive(quote.ask, 10_000_000) || quote.ask < quote.bid
    || !natural(limits.maxSpreadBps, 10_000)) throw new RiskBlock('invalid-quote');
  // Spread as a fraction of the bid/ask midpoint, using integer comparisons.
  if ((quote.ask - quote.bid) * 20_000 > limits.maxSpreadBps * (quote.bid + quote.ask)) {
    throw new RiskBlock('wide-spread');
  }
  if (!natural(limits.minOpenInterest) || !natural(limits.minVolume)
    || !natural(quote.openInterest) || !natural(quote.volume)
    || quote.openInterest < limits.minOpenInterest || quote.volume < limits.minVolume) {
    throw new RiskBlock('low-liquidity');
  }
}

export function checkCollateral(contract:Contract, quantity:number, account:AccountState) {
  verifyContract(contract);
  if (!positive(quantity, 10_000)) throw new RiskBlock('invalid-quantity');
  const shares = quantity * MULTIPLIER;
  const holding = account.holdings[contract.ticker];
  if (contract.kind === 'put') {
    const capital = contract.strike * shares;
    if (!natural(account.availableCash) || account.availableCash < capital) throw new RiskBlock('cash-collateral');
    return capital;
  }
  if (!holding || !natural(holding.shares) || !natural(holding.reservedShares)
    || holding.shares - holding.reservedShares < shares) throw new RiskBlock('share-collateral');
  if (holding.originalCostBasis === null || !positive(holding.originalCostBasis, 10_000_000)
    || contract.strike < holding.originalCostBasis) throw new RiskBlock('original-cost-basis');
  return holding.originalCostBasis * shares;
}

export function preTrade(proposal:OrderProposal, quote:MarketQuote, account:AccountState,
  limits:RiskLimits, now:number, scope?:AutomationScope) {
  if (account.accountId !== proposal.accountId) throw new RiskBlock('account-mismatch');
  if (!positive(proposal.createdAt) || !positive(proposal.expiresAt)
    || now < proposal.createdAt || now >= proposal.expiresAt) throw new RiskBlock('proposal-expired');
  verifyContract(proposal.contract);
  if (proposal.contract.symbol !== quote.symbol) throw new RiskBlock('quote-mismatch');
  checkQuote(quote, now, limits);
  if (!positive(proposal.minCredit) || quote.bid < proposal.minCredit) throw new RiskBlock('credit-below-limit');
  const capital = checkCollateral(proposal.contract, proposal.quantity, account);
  const used = Object.hasOwn(account.byStrategy, proposal.strategyId) ? account.byStrategy[proposal.strategyId] : {capital:0,contracts:0};
  const exposures = [
    [used.capital, capital, limits.strategyCapital],
    [used.contracts, proposal.quantity, limits.strategyContracts],
    [account.openCapital, capital, limits.accountCapital],
    [account.openContracts, proposal.quantity, limits.accountContracts],
  ];
  if (exposures.some(([current, add, max]) => !natural(current) || !positive(max) || add > max - current)) {
    throw new RiskBlock('exposure-cap');
  }
  if (proposal.mode === 'auto_scoped' && (!scope
    || scope.accountId !== proposal.accountId || scope.strategyId !== proposal.strategyId
    || scope.strategyVersion !== proposal.strategyVersion || !scope.allowedTickers.includes(quote.ticker)
    || !positive(scope.expiresAt) || now >= scope.expiresAt
    || !positive(scope.maxCapital) || capital > scope.maxCapital - used.capital
    || !positive(scope.maxDailyLoss) || !natural(account.dailyLoss) || account.dailyLoss >= scope.maxDailyLoss)) {
    throw new RiskBlock('automation-scope');
  }
  return capital;
}
