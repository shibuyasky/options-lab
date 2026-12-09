import type {PoolClient} from 'pg';
import {checkQuote, KillSwitch, MULTIPLIER, natural, positive, preTrade, RiskBlock, tickerValid, verifyContract} from '../risk.ts';
import type {AutomationScope, RiskLimits} from '../risk.ts';
import {draft, evaluateContract, recoveryUpdate, wheelTransition} from '../strategies.ts';
import type {StrategyDefinition, WheelState} from '../strategies.ts';
import type {ExecutionMode, OrderProposal, PaperFill, MarketDataProvider} from '../types.ts';
import {InMemoryPaperBroker} from './brokers.ts';
import type {Settlement} from './brokers.ts';
import {scanOpportunities} from './opportunities.ts';

interface StrategyRegistration {
  readonly id:string;
  readonly version:number;
  readonly mode:ExecutionMode;
  readonly definition:StrategyDefinition;
  readonly limits:RiskLimits;
}
interface OrderRecord {
  readonly proposal:OrderProposal;
  readonly state:'analysis'|'queued'|'awaiting_approval'|'filled'|'cancelled'|'settled';
  readonly fill?:PaperFill;
}
type JournalEntry = Readonly<{event:'paper-fill'; fill:PaperFill} | {event:'paper-settlement'; settlement:Settlement}>;
const modes:readonly ExecutionMode[] = ['paper','analysis_only','approval_required','auto_scoped'];

export class PaperTradingEngine {
  readonly killSwitch = new KillSwitch();
  #strategies = new Map<string,StrategyRegistration>();
  #scopes = new Map<string,AutomationScope>();
  #orders = new Map<string,OrderRecord>();
  #activeContracts = new Map<string,string>();
  #spot = new Map<string,{price:number; observedAt:number}>();
  #wheels = new Map<string,WheelState>();
  #journal:JournalEntry[] = [];
  #recovery:ReturnType<typeof recoveryUpdate>;
  #accountCaps:Pick<RiskLimits,'accountCapital'|'accountContracts'>;

  readonly #broker:InMemoryPaperBroker;
  readonly #market:MarketDataProvider;

  constructor(broker:InMemoryPaperBroker, market:MarketDataProvider,
    accountCaps:Pick<RiskLimits,'accountCapital'|'accountContracts'>, historicalPnl = 0) {
    if (!positive(accountCaps.accountCapital) || !positive(accountCaps.accountContracts)) {
      throw new RiskBlock('invalid-account-caps');
    }
    this.#broker = broker;
    this.#market = market;
    this.#accountCaps = Object.freeze({...accountCaps});
    this.#recovery = recoveryUpdate(historicalPnl,0);
  }

  register(registration:StrategyRegistration) {
    const previous = this.#strategies.get(registration.id);
    if (!registration.id || !positive(registration.version) || !modes.includes(registration.mode)
      || (previous && registration.version <= previous.version)) throw new RiskBlock('strategy-version');
    const limits = Object.freeze({...registration.limits,
      accountCapital:Math.min(registration.limits.accountCapital,this.#accountCaps.accountCapital),
      accountContracts:Math.min(registration.limits.accountContracts,this.#accountCaps.accountContracts)});
    const definition = draft(registration.definition);
    // Recovery versions may tighten risk controls but never increase risk or weaken liquidity.
    // Recovery versions may tighten risk controls but never loosen them.
    if (previous?.definition.template === 'portfolio-recovery') {
      const old = previous.limits;
      if (definition.template !== 'portfolio-recovery' || limits.strategyCapital > old.strategyCapital
        || limits.accountCapital > old.accountCapital || limits.strategyContracts > old.strategyContracts
        || limits.accountContracts > old.accountContracts || limits.maxSpreadBps > old.maxSpreadBps
        || limits.maxQuoteAgeMs > old.maxQuoteAgeMs || limits.minOpenInterest < old.minOpenInterest
        || limits.minVolume < old.minVolume) throw new RiskBlock('anti-tilt');
    }
    if (previous && previous.definition.template !== definition.template) throw new RiskBlock('strategy-template-change');
    if (![limits.strategyCapital,limits.strategyContracts,limits.accountCapital,limits.accountContracts,
      limits.maxQuoteAgeMs].every(value => positive(value)) || !natural(limits.maxSpreadBps,10_000)
      || !natural(limits.minOpenInterest) || !natural(limits.minVolume)) throw new RiskBlock('invalid-limits');
    this.#strategies.set(registration.id,Object.freeze({...registration,limits,definition}));
  }

  authorize(scope:AutomationScope) {
    const strategy = this.#strategy(scope.strategyId);
    if (strategy.mode !== 'auto_scoped' || scope.accountId !== this.#broker.accountId
      || strategy.version !== scope.strategyVersion || !scope.allowedTickers.length
      || !scope.allowedTickers.every(tickerValid) || !positive(scope.maxCapital)
      || !positive(scope.maxDailyLoss) || !positive(scope.expiresAt)) throw new RiskBlock('automation-scope');
    this.#scopes.set(scope.strategyId,Object.freeze({...scope,allowedTickers:Object.freeze([...scope.allowedTickers])}));
  }

  revokeAuthorization(strategyId:string) { this.#scopes.delete(strategyId); }

  sync(ticker:string, spot:number, now:number) {
    if (!tickerValid(ticker) || !positive(spot,100_000_000)) throw new RiskBlock('invalid-underlying-price');
    const snapshot = this.#broker.snapshot(now);
    this.#spot.set(ticker,{price:spot,observedAt:now});
    return snapshot;
  }

  #strategy(id:string) {
    const strategy = this.#strategies.get(id);
    if (!strategy) throw new RiskBlock('unknown-strategy');
    return strategy;
  }

  #scanContext(strategy:StrategyRegistration, ticker:string, now:number) {
    const spot = this.#spot.get(ticker);
    if (!spot || spot.observedAt > now || now - spot.observedAt > strategy.limits.maxQuoteAgeMs) {
      throw new RiskBlock('underlying-not-synced');
    }
    return {spot:spot.price,now,limits:strategy.limits,wheel:this.wheel(strategy.id,ticker)};
  }

  #wheelKey(strategyId:string, ticker:string) { return JSON.stringify([strategyId,ticker]); }
  wheel(strategyId:string, ticker:string):WheelState {
    return this.#wheels.get(this.#wheelKey(strategyId,ticker)) ?? 'CASH';
  }

  scan(strategyId:string, ticker:string, now:number) {
    this.killSwitch.assertRunning(strategyId);
    const strategy = this.#strategy(strategyId);
    return scanOpportunities(strategy.definition,this.#market,ticker,this.#broker.snapshot(now),this.#scanContext(strategy,ticker,now));
  }

  #validate(proposal:OrderProposal, now:number) {
    this.killSwitch.assertRunning(proposal.strategyId);
    const strategy = this.#strategy(proposal.strategyId);
    if (strategy.version !== proposal.strategyVersion || strategy.mode !== proposal.mode) throw new RiskBlock('strategy-version');
    if (strategy.definition.template === 'wheel' && proposal.quantity !== 1) throw new RiskBlock('wheel-quantity');
    const quote = this.#market.quote(proposal.contract.symbol);
    if (!quote) throw new RiskBlock('missing-quote');
    const snapshot = this.#broker.snapshot(now);
    let dailyLoss = snapshot.dailyLoss;
    if (proposal.mode === 'auto_scoped') {
      for (const position of this.#broker.openPositions()) {
        const mark = this.#market.quote(position.proposal.contract.symbol);
        if (!mark || mark.symbol !== position.proposal.contract.symbol) throw new RiskBlock('missing-risk-mark');
        checkQuote(mark,now,strategy.limits);
        dailyLoss += Math.max(0,mark.ask * position.proposal.quantity * MULTIPLIER - position.credit);
      }
    }
    const account = {...snapshot,dailyLoss};
    preTrade(proposal,quote,account,strategy.limits,now,this.#scopes.get(strategy.id));
    const context = this.#scanContext(strategy,quote.ticker,now);
    evaluateContract(strategy.definition,quote,{...context,events:this.#market.events(quote.ticker)},
      account.holdings[quote.ticker]?.originalCostBasis ?? undefined);
    return quote;
  }

  queue(ticket:OrderProposal, now:number):OrderRecord {
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(ticket.key)) throw new RiskBlock('invalid-idempotency-key');
    verifyContract(ticket.contract);
    const {key,accountId,strategyId,strategyVersion,mode,quantity,minCredit,createdAt,expiresAt} = ticket;
    const {symbol,ticker,kind,strike,expiresAt:contractExpiry} = ticket.contract;
    const proposal = Object.freeze({key,accountId,strategyId,strategyVersion,mode,quantity,minCredit,createdAt,expiresAt,
      contract:Object.freeze({symbol,ticker,kind,strike,expiresAt:contractExpiry})});
    const existing = this.#orders.get(key);
    if (existing) {
      if (JSON.stringify(existing.proposal) !== JSON.stringify(proposal)) throw new RiskBlock('idempotency-conflict');
      return existing;
    }
    this.#validate(proposal,now);
    const activeKey = this.#activeContracts.get(symbol);
    if (activeKey && mode !== 'analysis_only') {
      const active = this.#orders.get(activeKey)!;
      if (active.state === 'filled' || now < active.proposal.expiresAt) throw new RiskBlock('duplicate-contract');
      this.cancel(activeKey);
    }
    const state = mode === 'analysis_only' ? 'analysis' : mode === 'approval_required' ? 'awaiting_approval' : 'queued';
    const order = Object.freeze({proposal,state});
    this.#orders.set(key,order);
    if (state !== 'analysis') this.#activeContracts.set(symbol,key);
    return order;
  }

  cancel(key:string) {
    const order = this.#orders.get(key);
    if (!order || (order.state !== 'queued' && order.state !== 'awaiting_approval')) throw new RiskBlock('order-state');
    this.#activeContracts.delete(order.proposal.contract.symbol);
    this.#orders.set(key,Object.freeze({proposal:order.proposal,state:'cancelled'}));
  }

  submit(key:string, now:number) { return this.#submit(key,now,false); }
  approve(key:string, now:number) { return this.#submit(key,now,true); }

  #submit(key:string, now:number, approval:boolean):PaperFill {
    const order = this.#orders.get(key);
    if (!order || (order.proposal.mode === 'approval_required') !== approval) throw new RiskBlock('approval-required');
    if (order.fill) return order.fill;
    if (order.state !== 'queued' && order.state !== 'awaiting_approval') throw new RiskBlock('order-state');
    const {proposal} = order;
    const quote = this.#validate(proposal,now);
    const wheelKey = this.#wheelKey(proposal.strategyId,quote.ticker);
    const isWheel = this.#strategy(proposal.strategyId).definition.template === 'wheel';
    const next = isWheel ? wheelTransition(this.wheel(proposal.strategyId,quote.ticker),
      quote.kind === 'put' ? 'sell-put' : 'sell-call') : undefined;
    const fill = this.#broker.fill(proposal,quote,now);
    if (next) this.#wheels.set(wheelKey,next);
    this.#orders.set(key,Object.freeze({proposal,state:'filled',fill}));
    this.#journal.push(Object.freeze({event:'paper-fill',fill}));
    return fill;
  }

  settle(key:string, underlying:number, now:number) {
    const order = this.#orders.get(key);
    if (!order?.fill || order.state !== 'filled') throw new RiskBlock('order-state');
    const {proposal,fill} = order;
    const {ticker,kind,symbol} = proposal.contract;
    const wheelKey = this.#wheelKey(proposal.strategyId,ticker);
    if (Math.abs(this.#recovery.netPnl) > Number.MAX_SAFE_INTEGER - fill.capital - fill.credit
      - proposal.contract.strike * proposal.quantity * MULTIPLIER) throw new RiskBlock('recovery-pnl-overflow');
    const settlement = this.#broker.settle(key,underlying,now);
    const wheel = this.#wheels.get(wheelKey);
    if (wheel) this.#wheels.set(wheelKey,wheelTransition(wheel,kind === 'put'
      ? (settlement.assigned ? 'put-assigned' : 'put-expired')
      : (settlement.assigned ? 'call-assigned' : 'call-expired')));
    this.#recovery = recoveryUpdate(this.#recovery.netPnl,settlement.pnl);
    this.#orders.set(key,Object.freeze({proposal,state:'settled',fill}));
    this.#activeContracts.delete(symbol);
    this.#journal.push(Object.freeze({event:'paper-settlement',settlement}));
    return settlement;
  }

  order(key:string) { return this.#orders.get(key); }
  journal():readonly JournalEntry[] { return [...this.#journal]; }
  recovery() { return this.#recovery; }
}

export async function orders(c:PoolClient,u:{id:string},method:string,path:string):Promise<unknown> {
  if (method === 'GET' && path === 'orders/list') {
    return (await c.query('SELECT id,account_id,state,ticket FROM orders WHERE user_id=$1 LIMIT 100',[u.id])).rows;
  }
  return null;
}
