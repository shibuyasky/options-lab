import type {PoolClient} from 'pg';
import {checkCollateral, DAY, MULTIPLIER, natural, occContract, positive, RiskBlock, tickerValid, verifyContract} from '../risk.ts';
import type {AccountState, BrokerAdapter, BrokerCapabilities, Holding, MarketDataProvider, MarketEvent,
  MarketQuote, OrderProposal, PaperFill} from '../types.ts';

const capabilities = (overrides:Partial<BrokerCapabilities> = {}):Readonly<BrokerCapabilities> => Object.freeze({
  supportsRead:false, supportsLiveOptions:false, supportsMultiLeg:false, supportsPaperSandbox:false,
  supportsOptionChains:false, supportsOrderCancel:false, supportsTaxLots:false, ...overrides,
});

export class FixtureMarketData implements MarketDataProvider {
  readonly capabilities = capabilities({supportsRead:true,supportsOptionChains:true});
  #quotes = new Map<string,MarketQuote>();
  #events = new Map<string,readonly MarketEvent[]>();

  constructor(quotes:readonly MarketQuote[], events:Readonly<Record<string,readonly MarketEvent[]>> = {}) {
    for (const quote of quotes) this.setQuote(quote);
    for (const [ticker, calendar] of Object.entries(events)) this.setEvents(ticker,calendar);
  }
  setQuote(quote:MarketQuote) {
    verifyContract(quote);
    this.#quotes.set(quote.symbol,Object.freeze({...quote}));
  }
  setEvents(ticker:string, calendar:readonly MarketEvent[]) {
    if (!tickerValid(ticker)) throw new RiskBlock('invalid-ticker');
    this.#events.set(ticker,Object.freeze(calendar.map(event => Object.freeze({...event}))));
  }
  quote(symbol:string) { return this.#quotes.get(symbol); }
  chain(ticker:string) { return [...this.#quotes.values()].filter(quote => quote.ticker === ticker); }
  events(ticker:string) { return this.#events.get(ticker) ?? []; }
}

export interface Settlement { readonly fill:PaperFill; readonly assigned:boolean; readonly pnl:number; readonly at:number }

export class InMemoryPaperBroker implements BrokerAdapter {
  readonly capabilities = capabilities({supportsRead:true,supportsPaperSandbox:true});
  readonly accountId:string;
  #cash:number;
  #holdings = new Map<string,{shares:number;originalCostBasis:number}[]>();
  #open = new Map<string,PaperFill>();
  #fills = new Map<string,PaperFill>();
  #settlements = new Map<string,Settlement>();

  constructor(accountId:string, cash:number,
    holdings:Readonly<Record<string,{shares:number;originalCostBasis:number}>> = {}) {
    if (!accountId || !natural(cash)) throw new RiskBlock('invalid-account');
    this.accountId = accountId;
    this.#cash = cash;
    for (const [ticker,lot] of Object.entries(holdings)) {
      if (!tickerValid(ticker) || !natural(lot.shares,1_000_000_000) || !positive(lot.originalCostBasis,10_000_000)) {
        throw new RiskBlock('invalid-holding');
      }
      if (lot.shares) this.#holdings.set(ticker,[{...lot}]);
    }
  }

  snapshot(now:number):AccountState {
    if (!positive(now)) throw new RiskBlock('invalid-clock');
    const holdings:Record<string,Holding> = Object.create(null);
    const byStrategy:Record<string,{capital:number;contracts:number}> = Object.create(null);
    for (const [ticker,lots] of this.#holdings) {
      const shares = lots.reduce((sum,lot) => sum + lot.shares,0);
      const originalCostBasis = lots.reduce((highest,lot) => Math.max(highest,lot.originalCostBasis),0);
      holdings[ticker] = {shares,reservedShares:0,originalCostBasis};
    }
    let reservedCash = 0;
    let openCapital = 0;
    let openContracts = 0;
    for (const {proposal,capital} of this.#open.values()) {
      const {contract,quantity,strategyId} = proposal;
      if (contract.kind === 'put') reservedCash += capital;
      else {
        const lot = holdings[contract.ticker];
        holdings[contract.ticker] = {...lot,reservedShares:lot.reservedShares + quantity * MULTIPLIER};
      }
      const current = byStrategy[strategyId] ?? {capital:0,contracts:0};
      byStrategy[strategyId] = {capital:current.capital + capital, contracts:current.contracts + quantity};
      openCapital += capital;
      openContracts += quantity;
    }
    let realizedPnl = 0;
    let dailyLoss = 0;
    for (const {pnl,at} of this.#settlements.values()) {
      realizedPnl += pnl;
      if (Math.floor(at / DAY) === Math.floor(now / DAY)) dailyLoss += Math.max(0,-pnl);
    }
    return {accountId:this.accountId,availableCash:this.#cash - reservedCash,holdings,
      byStrategy,openCapital,openContracts,realizedPnl,dailyLoss};
  }

  openPositions():readonly PaperFill[] { return [...this.#open.values()]; }

  fill(proposal:OrderProposal, quote:MarketQuote, now:number):PaperFill {
    if (this.#fills.has(proposal.key)) throw new RiskBlock('duplicate-fill');
    if (this.accountId !== proposal.accountId || proposal.mode === 'analysis_only'
      || now < proposal.createdAt || now >= proposal.expiresAt || now >= quote.expiresAt
      || quote.symbol !== proposal.contract.symbol
      || !positive(proposal.minCredit) || !positive(quote.bid,10_000_000) || quote.bid < proposal.minCredit) {
      throw new RiskBlock('invalid-paper-fill');
    }
    verifyContract(quote);
    const capital = checkCollateral(proposal.contract,proposal.quantity,this.snapshot(now));
    const credit = quote.bid * proposal.quantity * MULTIPLIER;
    if (!natural(this.#cash + credit)) throw new RiskBlock('cash-overflow');
    const recorded = Object.freeze({...proposal,contract:Object.freeze({...proposal.contract})});
    const fill = Object.freeze({proposal:recorded,credit,capital,filledAt:now});
    this.#cash += credit;
    this.#fills.set(recorded.key,fill);
    this.#open.set(recorded.key,fill);
    return fill;
  }

  settle(key:string, underlyingAtExpiry:number, now:number):Settlement {
    const fill = this.#open.get(key);
    if (!fill) throw new RiskBlock('position-not-open');
    const {contract,quantity} = fill.proposal;
    if (!positive(now) || now < contract.expiresAt || !natural(underlyingAtExpiry,100_000_000)) {
      throw new RiskBlock('invalid-settlement');
    }
    const {ticker,strike,kind} = contract;
    const shares = quantity * MULTIPLIER;
    const lots = this.#holdings.get(ticker) ?? [];
    const assigned = kind === 'put' ? underlyingAtExpiry < strike : underlyingAtExpiry > strike;
    let pnl = fill.credit;
    if (assigned && kind === 'put') {
      const updatedShares = lots.reduce((sum,lot) => sum + lot.shares,shares);
      if (!natural(updatedShares,1_000_000_000)) throw new RiskBlock('share-overflow');
      this.#cash -= strike * shares;
      this.#holdings.set(ticker,[...lots,{shares,originalCostBasis:strike}]);
    }
    if (assigned && kind === 'call') {
      if (!natural(this.#cash + strike * shares)) throw new RiskBlock('settlement-collateral');
      let remaining = shares;
      const retained = [];
      for (const lot of lots) {
        const sold = Math.min(remaining,lot.shares);
        remaining -= sold;
        pnl += (strike - lot.originalCostBasis) * sold;
        if (sold < lot.shares) retained.push({...lot,shares:lot.shares-sold});
      }
      if (remaining) throw new RiskBlock('settlement-collateral');
      this.#cash += strike * shares;
      if (retained.length) this.#holdings.set(ticker,retained);
      else this.#holdings.delete(ticker);
    }
    const settlement = Object.freeze({fill,assigned,pnl,at:now});
    this.#open.delete(key);
    this.#settlements.set(key,settlement);
    return settlement;
  }
}

// Provider matrices deliberately expose only the subset targeted by these skeletons.
export class SnapTradeAdapter implements BrokerAdapter {
  readonly capabilities = capabilities({supportsRead:true});
  snapshot(_now:number):AccountState { throw new RiskBlock('snaptrade-transport-unavailable'); }
  fill(_proposal:OrderProposal,_quote:MarketQuote,_now:number):PaperFill { throw new RiskBlock('snaptrade-transport-unavailable'); }
}

export interface AlpacaOptionOrder {
  readonly symbol:string;
  readonly qty:number;
  readonly timeInForce:'day'|'gtc';
  readonly notional?:never;
  readonly extendedHours?:false;
}

export class AlpacaPaperOptionsAdapter implements BrokerAdapter {
  readonly capabilities = capabilities({supportsRead:true,supportsPaperSandbox:true,supportsOptionChains:true,supportsOrderCancel:true});
  validate(order:AlpacaOptionOrder) {
    if (!positive(order.qty,10_000) || (order.timeInForce !== 'day' && order.timeInForce !== 'gtc')
      || 'notional' in order || 'extended_hours' in order
      || (order.extendedHours !== undefined && order.extendedHours !== false)) {
      throw new RiskBlock('unsupported-alpaca-option-order');
    }
    // Alpaca accepts compact OCC symbols, with the padding omitted.
    const match = /^([A-Z][A-Z0-9]{0,5})(\d{6}[CP]\d{8})$/.exec(order.symbol);
    return occContract(match ? match[1].padEnd(6) + match[2] : order.symbol);
  }
  snapshot(_now:number):AccountState { throw new RiskBlock('alpaca-transport-unavailable'); }
  fill(proposal:OrderProposal,_quote:MarketQuote,_now:number):PaperFill {
    this.validate({symbol:proposal.contract.symbol,qty:proposal.quantity,timeInForce:'day'});
    throw new RiskBlock('alpaca-transport-unavailable');
  }
}

export async function brokers(c:PoolClient,u:{id:string},method:string,path:string,b:Record<string,unknown>):Promise<unknown> {
  if (method === 'GET' && path === 'brokers/accounts') return (await c.query('SELECT id,label,mode,paused FROM accounts WHERE user_id=$1 ORDER BY id LIMIT 100',[u.id])).rows;
  if (method === 'GET' && path === 'brokers/connections') return (await c.query('SELECT id,provider,state,created_at FROM connections WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[u.id])).rows;
  if (method === 'POST' && path === 'brokers/accounts') {
    // Keep database-backed account creation separate from importing the offline adapter.
    const {audit} = await import('../db.ts');
    const {text} = await import('../security.ts');
    const label = text(b.label);
    const {rows:[a]} = await c.query("INSERT INTO accounts(user_id,label,mode) VALUES($1,$2,'analysis') RETURNING id,label,mode,paused",[u.id,label]);
    await audit(c,u.id,'manual_account_created',{id:a.id});
    return a;
  }
  return null;
}
