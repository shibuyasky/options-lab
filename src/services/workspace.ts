import {randomUUID} from 'node:crypto';
import {DAY, occContract, RiskBlock} from '../risk.ts';
import {ValidationError, text} from '../security.ts';
import {draft, recoveryUpdate, templates} from '../strategies.ts';
import type {StrategyDefinition} from '../strategies.ts';
import type {ExecutionMode, MarketDataProvider, MarketQuote} from '../types.ts';
import {AuditLog} from './audit.ts';
import {FixtureMarketData, InMemoryPaperBroker} from './brokers.ts';
import {scanOpportunities} from './opportunities.ts';
import {PaperTradingEngine} from './orders.ts';

export const LIVE_EXECUTION_ENABLED = false;
const modes:readonly ExecutionMode[] = ['paper','analysis_only','approval_required','auto_scoped'];
const limits = Object.freeze({maxQuoteAgeMs:30_000,maxSpreadBps:650,minOpenInterest:20,minVolume:10,
  strategyCapital:2_000_000,accountCapital:3_000_000,strategyContracts:2,accountContracts:3});
const ticker = 'DEMO';
const spot = 10_000;
const originalBasis = 9_500;
type Body = Record<string,unknown>;
type Method = 'GET'|'POST'|'PUT';
type Strategy = Readonly<{id:string;version:number;mode:ExecutionMode;active:boolean;definition:StrategyDefinition}>;
export interface ApiResult {status:number;data?:unknown;error?:string}

function mode(value:unknown):ExecutionMode {
  if (typeof value !== 'string' || !modes.includes(value as ExecutionMode)) throw new ValidationError('Invalid execution mode');
  return value as ExecutionMode;
}
function expiration(now:number, days:number) {
  const date = new Date(now + days * DAY);
  return date.toISOString().slice(2,10).replaceAll('-','');
}

export class OfflineWorkspace {
  readonly audit = new AuditLog();
  readonly #owner:string;
  readonly #clock:()=>number;
  readonly #broker:InMemoryPaperBroker;
  readonly #market:MarketDataProvider;
  readonly #fixtures?:FixtureMarketData;
  readonly #accountMode:ExecutionMode;
  readonly #engine:PaperTradingEngine;
  readonly #strategies = new Map<string,readonly Strategy[]>();
  readonly #orderIds = new Set<string>();
  readonly #previews = new Map<string,MarketQuote>();
  readonly #strategyHalts = new Set<string>();
  #globalHalted = false;

  constructor(owner:string, clock = Date.now, inputs?:{
    market:MarketDataProvider; broker:InMemoryPaperBroker; accountMode:ExecutionMode;
  }) {
    this.#owner = owner;
    this.#clock = clock;
    if (inputs && inputs.broker.accountId !== owner) throw new RiskBlock('account-mismatch');
    this.#broker = inputs?.broker ?? new InMemoryPaperBroker(owner,2_500_000,{DEMO:{shares:100,originalCostBasis:originalBasis}});
    this.#fixtures = inputs ? undefined : new FixtureMarketData([]);
    this.#market = inputs?.market ?? this.#fixtures!;
    this.#accountMode = inputs?.accountMode ?? 'paper';
    this.#engine = new PaperTradingEngine(this.#broker,this.#market,limits,-50_000);
  }

  #latest(id:string) {
    const strategy = this.#strategies.get(id)?.at(-1);
    if (!strategy) throw new RiskBlock('strategy-not-found');
    return strategy;
  }

  #save(body:Body, previous?:Strategy) {
    if (previous && body.version !== previous.version) throw new RiskBlock('strategy-version-conflict');
    const active = body.active ?? previous?.active ?? true;
    if (typeof active !== 'boolean') throw new ValidationError('Invalid strategy status');
    const input = body.definition ?? previous?.definition;
    const definition = draft(input);
    const strategy = Object.freeze({id:previous?.id ?? randomUUID(),version:(previous?.version ?? 0)+1,
      mode:mode(body.mode ?? previous?.mode ?? 'paper'),active,definition});
    this.#engine.register({...strategy,limits});
    this.#strategies.set(strategy.id,Object.freeze([...(this.#strategies.get(strategy.id) ?? []),strategy]));
    return strategy;
  }

  #sync(now:number, symbol?:string) {
    const quotes = this.#fixtures ? [
      {date:expiration(now,18),leg:'P',strike:'00090000',bid:120,ask:125,delta:-0.23,gamma:0.022,theta:-0.09,vega:0.12},
      {date:expiration(now,26),leg:'P',strike:'00088000',bid:155,ask:161,delta:-0.19,gamma:0.017,theta:-0.07,vega:0.15},
      {date:expiration(now,20),leg:'C',strike:'00108000',bid:90,ask:94,delta:0.21,gamma:0.018,theta:-0.05,vega:0.11},
    ] : [];
    for (const q of quotes) {
      const contract = occContract('DEMO  '+q.date+q.leg+q.strike);
      const market:MarketQuote = {...contract,bid:q.bid,ask:q.ask,openInterest:240,volume:82,observedAt:now,
        delta:q.delta,gamma:q.gamma,theta:q.theta,vega:q.vega};
      this.#fixtures!.setQuote(market);
    }
    if (symbol && (!this.#market.quote(symbol) || (this.#fixtures && !quotes.some(q => 'DEMO  '+q.date+q.leg+q.strike === symbol)))) {
      throw new RiskBlock('quote-unavailable');
    }
    return this.#engine.sync(ticker,spot,now);
  }

  #proposal(key:string) {
    const order = this.#engine.order(key);
    return order ? {...order,preview:this.#previews.get(key)} : undefined;
  }

  #write(at:number, kind:Parameters<AuditLog['append']>[2], details:Parameters<AuditLog['append']>[3]) {
    this.audit.append(this.#owner,at,kind,details);
  }

  route(method:Method, path:string, query:URLSearchParams, b:Body):ApiResult | null {
    const now = this.#clock();
    if (path === 'risk/status' && method === 'GET') {
      return {status:200,data:{executionEnabled:LIVE_EXECUTION_ENABLED,accountMode:this.#accountMode,halted:this.#globalHalted}};
    }
    if (path === 'strategies') {
      if (method === 'GET') {
        const id = query.get('id');
        return {status:200,data:id ? {versions:this.#strategies.get(id) ?? []}
          : {templates,strategies:[...this.#strategies.values()].map(v => v.at(-1))}};
      }
      if (method === 'PUT') return {status:200,data:this.#save(b,this.#latest(text(b.id,100)))};
      if (b.action === 'dry-run') {
        try {
          const definition = draft(b.definition);
          const account = this.#sync(now);
          const ranked = scanOpportunities(definition,this.#market,ticker,account,{now,spot,limits,wheel:'CASH'});
          this.#write(now,'scan',{dryRun:true,count:ranked.length});
          return {status:200,data:ranked};
        } catch (error) {
          this.#write(now,'scan',{dryRun:true,error:error instanceof RiskBlock ? error.code : 'scan-failed'});
          throw error;
        }
      }
      if (b.action === 'duplicate') {
        const source = b.id === undefined ? undefined : this.#latest(text(b.id,100));
        return {status:201,data:this.#save({...b,definition:source?.definition ?? b.definition,mode:'paper'})};
      }
      if (b.action !== undefined) throw new ValidationError('Invalid strategy action');
      return {status:201,data:this.#save(b)};
    }
    if (path === 'opportunities/scan' && method === 'POST') {
      const id = text(b.strategyId,100);
      try {
        if (!this.#latest(id).active) throw new RiskBlock('strategy-inactive');
        this.#sync(now);
        const data = this.#engine.scan(id,ticker,now);
        this.#write(now,'scan',{id,count:data.length});
        return {status:200,data};
      } catch (error) {
        this.#write(now,'scan',{id,error:error instanceof RiskBlock ? error.code : 'scan-failed'});
        throw error;
      }
    }
    if (path === 'orders/proposals' && method === 'GET') {
      return {status:200,data:[...this.#orderIds].map(id => this.#proposal(id))};
    }
    if (path === 'orders/proposals' && method === 'POST') {
      const key = text(b.idempotencyKey,100);
      if (!/^[a-z0-9][a-z0-9-]*$/.test(key)) throw new ValidationError('Invalid idempotency key');
      const id = text(b.strategyId,100);
      const symbol = occContract(text(b.symbol,30)).symbol;
      const existing = this.#engine.order(key);
      const {quantity,minCredit} = b;
      if (typeof quantity !== 'number' || typeof minCredit !== 'number') throw new ValidationError('Invalid proposal');
      if (existing) {
        const p = existing.proposal;
        if (p.strategyId !== id || p.contract.symbol !== symbol || p.quantity !== quantity || p.minCredit !== minCredit) {
          this.#write(now,'revalidation-failure',{id:key,stage:'proposal',code:'idempotency-conflict'});
          throw new RiskBlock('idempotency-conflict');
        }
        return {status:200,data:this.#proposal(key)};
      }
      const strategy = this.#latest(id);
      try {
        if (!strategy.active) throw new RiskBlock('strategy-inactive');
        if (strategy.mode === 'auto_scoped') throw new RiskBlock('live-execution-disabled');
        this.#sync(now,symbol);
        this.#engine.queue({key,accountId:this.#owner,strategyId:id,strategyVersion:strategy.version,
          mode:strategy.mode,contract:occContract(symbol),quantity,minCredit,createdAt:now,expiresAt:now+5*60_000},now);
        this.#orderIds.add(key);
        const preview = this.#market.quote(symbol);
        if (preview) this.#previews.set(key,Object.freeze({...preview}));
        this.#write(now,'proposal',{id:key,strategy:id});
        return {status:201,data:this.#proposal(key)};
      } catch (error) {
        this.#write(now,'revalidation-failure',{id:key,stage:'proposal',code:error instanceof RiskBlock ? error.code : 'rejected'});
        throw error;
      }
    }
    const decision = /^orders\/proposals\/([a-z0-9][a-z0-9-]*)\/(approve|decline)$/.exec(path);
    if (decision && method === 'POST') {
      const [,key,action] = decision;
      const row = this.#engine.order(key);
      if (!row) throw new RiskBlock('proposal-not-found');
      if (action === 'decline') {
        if (row.state !== 'cancelled') {
          this.#engine.cancel(key);
          this.#write(now,'decline',{id:key});
        }
        return {status:200,data:this.#proposal(key)};
      }
      if (row.fill) return {status:200,data:this.#proposal(key)};
      try {
        const strategy = this.#latest(row.proposal.strategyId);
        if (this.#accountMode !== 'paper' || !strategy.active || strategy.mode !== 'paper' || row.proposal.mode !== 'paper') throw new RiskBlock('paper-mode-required');
        this.#sync(now,row.proposal.contract.symbol);
        const fill = this.#engine.submit(key,now);
        this.#write(now,'approval',{id:key});
        this.#write(now,'paper-fill',{id:key,credit:fill.credit});
        return {status:200,data:this.#proposal(key)};
      } catch (error) {
        this.#write(now,'revalidation-failure',{id:key,stage:'approval',code:error instanceof RiskBlock ? error.code : 'rejected'});
        throw error;
      }
    }
    if (path === 'risk/kill-switch' && method === 'POST') {
      const {halted,strategyId} = b;
      if (typeof halted !== 'boolean') throw new ValidationError('Invalid kill switch state');
      if (strategyId === undefined) {
        this.#globalHalted = halted;
        this.#engine.killSwitch.setGlobal(halted);
      } else {
        const id = this.#latest(text(strategyId,100)).id;
        if (halted) this.#strategyHalts.add(id);
        else this.#strategyHalts.delete(id);
        this.#engine.killSwitch.setStrategy(id,halted);
      }
      this.#write(now,'kill-switch',{strategy:typeof strategyId === 'string' ? strategyId : null,halted});
      return {status:200,data:{halted:this.#globalHalted,strategies:[...this.#strategyHalts]}};
    }
    if (path === 'recovery' && method === 'GET') {
      const state = this.#broker.snapshot(now);
      const journal = this.#engine.journal();
      const cumulativePremium = journal.reduce((sum,event) => sum + (event.event === 'paper-fill' ? event.fill.credit : 0),0);
      return {status:200,data:{...recoveryUpdate(-50_000,state.realizedPnl),startingLoss:50_000,
        costBasis:state.holdings[ticker]?.originalCostBasis ?? null,realizedPnl:state.realizedPnl,
        unrealizedPnl:state.holdings[ticker] ? (spot-(state.holdings[ticker].originalCostBasis ?? spot))*state.holdings[ticker].shares : 0,
        cumulativePremium,marginReduction:0,accountMode:this.#accountMode,halted:this.#globalHalted}};
    }
    if (path === 'journal' && method === 'GET') return {status:200,data:{journal:this.#engine.journal(),audit:this.audit.entries()}};
    return null;
  }
}

export function isWorkspacePath(path:string) {
  return ['strategies','opportunities/scan','orders/proposals','risk/kill-switch','risk/status','recovery','journal'].includes(path)
    || /^orders\/proposals\/[a-z0-9-]+\/(approve|decline)$/.test(path);
}
