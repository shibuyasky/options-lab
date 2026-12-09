import {text, ValidationError} from './security.ts';
import {checkQuote, DAY, MULTIPLIER, natural, positive, RiskBlock} from './risk.ts';
import type {RiskLimits} from './risk.ts';
import type {MarketEvent, MarketQuote} from './types.ts';

export const templates = ['time-efficiency','capital-protection','maximum-income','wheel','portfolio-recovery','custom'] as const;
export type Template = typeof templates[number];
export type WheelState = 'CASH' | 'CSP' | 'ASSIGNED' | 'CC';
export type WheelEvent = 'sell-put' | 'put-assigned' | 'put-expired' | 'sell-call' | 'call-assigned' | 'call-expired';
export type RankMetric = 'premium-per-day' | 'downside-buffer' | 'annualized-yield';
export interface RuleSet {
  readonly minDays:number;
  readonly maxDays:number;
  readonly minBufferBps:number;
  readonly minCredit:number;
  readonly blackoutDays:number;
  readonly kind:'put'|'call'|'either';
  readonly rankBy:RankMetric;
}
export interface StrategyDefinition {
  readonly schemaVersion:1;
  readonly template:Template;
  readonly description:string;
  readonly executionEnabled:false;
  readonly rules:RuleSet;
}
const base:RuleSet = {minDays:7,maxDays:45,minBufferBps:100,minCredit:1,blackoutDays:1,kind:'either',rankBy:'annualized-yield'};
const recovery = Object.freeze({...base,minDays:14,maxDays:35,minBufferBps:500,blackoutDays:3,rankBy:'downside-buffer'} as const);
const presets:Record<Exclude<Template,'custom'>,RuleSet> = {
  'time-efficiency': {...base,maxDays:21,rankBy:'premium-per-day'},
  'capital-protection': {...base,minBufferBps:500,blackoutDays:3,rankBy:'downside-buffer'},
  'maximum-income': base,
  wheel: {...base,minBufferBps:200},
  'portfolio-recovery': recovery,
};

function object(value:unknown):Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Invalid strategy');
  return value as Record<string,unknown>;
}

function parseRules(value:unknown):RuleSet {
  const v = object(value);
  const {minDays,maxDays,minBufferBps,minCredit,blackoutDays,kind,rankBy} = v;
  if (typeof minDays !== 'number' || !positive(minDays,365)
    || typeof maxDays !== 'number' || !positive(maxDays,365) || maxDays < minDays
    || typeof minBufferBps !== 'number' || !natural(minBufferBps,10_000)
    || typeof minCredit !== 'number' || !positive(minCredit,10_000_000)
    || typeof blackoutDays !== 'number' || !positive(blackoutDays,30)
    || (kind !== 'put' && kind !== 'call' && kind !== 'either')
    || (rankBy !== 'premium-per-day' && rankBy !== 'downside-buffer' && rankBy !== 'annualized-yield')) {
    throw new ValidationError('Invalid custom rules');
  }
  return {minDays,maxDays,minBufferBps,minCredit,blackoutDays,kind,rankBy};
}

export function draft(input:unknown):StrategyDefinition {
  const v = object(input);
  const template = text(v.template,40) as Template;
  if (!templates.includes(template)) throw new ValidationError('Unknown template');
  if (v.schemaVersion !== undefined && v.schemaVersion !== 1) throw new ValidationError('Unknown strategy schema');
  let rules:RuleSet;
  if (template === 'custom') {
    rules = parseRules(v.rules);
  } else {
    rules = presets[template];
    if (template === 'portfolio-recovery' && v.rules !== undefined) {
      const requested = parseRules(v.rules);
      if (Object.keys(recovery).some(key => recovery[key as keyof RuleSet] !== requested[key as keyof RuleSet])) {
        throw new RiskBlock('anti-tilt');
      }
    }
  }
  return Object.freeze({schemaVersion:1,template,description:text(v.description,2000),executionEnabled:false,
    rules:Object.freeze({...rules})});
}

const wheelTransitions:Record<WheelState,Partial<Record<WheelEvent,WheelState>>> = {
  CASH:{'sell-put':'CSP'},
  CSP:{'put-assigned':'ASSIGNED','put-expired':'CASH'},
  ASSIGNED:{'sell-call':'CC'},
  CC:{'call-assigned':'CASH','call-expired':'ASSIGNED'},
};
export function wheelTransition(state:WheelState,event:WheelEvent):WheelState {
  const next = Object.hasOwn(wheelTransitions[state] ?? {},event) ? wheelTransitions[state][event] : undefined;
  if (!next) throw new RiskBlock('wheel-transition');
  return next;
}

export function payoff(kind:'put'|'call', strike:number, credit:number, underlyingAtExpiry:number, quantity:number, costBasis?:number) {
  if (!positive(strike,10_000_000) || !positive(credit,10_000_000) || !natural(underlyingAtExpiry,100_000_000)
    || !positive(quantity,10_000) || (kind !== 'put' && (kind !== 'call' || costBasis === undefined
      || !positive(costBasis,10_000_000)))) throw new RiskBlock('invalid-payoff');
  const perShare = kind === 'put' ? credit - Math.max(0,strike-underlyingAtExpiry)
    : Math.min(underlyingAtExpiry,strike) + credit - costBasis!;
  return perShare * MULTIPLIER * quantity;
}

export function recoveryUpdate(priorNetPnl:number, settledPnl:number) {
  const netPnl = priorNetPnl + settledPnl;
  if (!Number.isSafeInteger(priorNetPnl) || !Number.isSafeInteger(settledPnl) || !Number.isSafeInteger(netPnl)) {
    throw new RiskBlock('invalid-recovery-pnl');
  }
  return Object.freeze({netPnl, remainingLoss:Math.max(0,-netPnl)});
}

export interface ScanContext {
  readonly now:number;
  readonly spot:number;
  readonly events:readonly MarketEvent[];
  readonly limits:RiskLimits;
  readonly wheel?:WheelState;
}
export interface RankedContract {
  readonly quote:MarketQuote;
  readonly days:number;
  readonly premiumPerDay:number;
  readonly annualizedYield:number;
  readonly bufferBps:number;
}

export function evaluateContract(definition:StrategyDefinition, quote:MarketQuote, context:ScanContext,
  costBasis?:number):RankedContract {
  const strategy = draft(definition);
  const {now,spot,events,limits,wheel} = context;
  const {rules} = strategy;
  checkQuote(quote,now,limits);
  if (!positive(spot,100_000_000)) throw new RiskBlock('invalid-underlying-price');
  const days = (quote.expiresAt - now) / DAY;
  if (days < rules.minDays || days > rules.maxDays || quote.bid < rules.minCredit
    || (rules.kind !== 'either' && rules.kind !== quote.kind)) throw new RiskBlock('strategy-filter');
  if (strategy.template === 'wheel' && ((wheel !== 'CASH' || quote.kind !== 'put')
    && (wheel !== 'ASSIGNED' || quote.kind !== 'call'))) throw new RiskBlock('wheel-state');
  const bufferBps = (quote.kind === 'put' ? spot - quote.strike : quote.strike - spot) * 10_000 / spot;
  if (bufferBps < rules.minBufferBps) throw new RiskBlock('strike-buffer');
  if (!Array.isArray(events) || events.some(event => !positive(event.date)
    || !['earnings','ex-dividend'].includes(event.kind))) throw new RiskBlock('invalid-event-calendar');
  if (events.some(event => event.date >= now - rules.blackoutDays * DAY
    && event.date <= quote.expiresAt + rules.blackoutDays * DAY)) throw new RiskBlock('event-blackout');
  const capitalPerShare = quote.kind === 'put' ? quote.strike : costBasis;
  if (capitalPerShare === undefined || !positive(capitalPerShare,10_000_000)) throw new RiskBlock('missing-cost-basis');
  return Object.freeze({quote,days,bufferBps,premiumPerDay:quote.bid * MULTIPLIER / days,
    annualizedYield:(quote.bid / capitalPerShare) * (365 / days)});
}

export function rankContracts(strategy:StrategyDefinition, candidates:readonly RankedContract[]) {
  const metric = draft(strategy).rules.rankBy;
  const score = (c:RankedContract) => metric === 'premium-per-day' ? c.premiumPerDay
    : metric === 'downside-buffer' ? c.bufferBps : c.annualizedYield;
  return [...candidates].sort((a,b) => score(b) - score(a)
    || (a.quote.symbol < b.quote.symbol ? -1 : a.quote.symbol > b.quote.symbol ? 1 : 0));
}
