import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {test} from 'node:test';
import {apiPath} from '../src/api-routing.ts';
import {DAY, occContract, RiskBlock} from '../src/risk.ts';
import type {RiskLimits} from '../src/risk.ts';
import {draft, evaluateContract, payoff, templates, wheelTransition} from '../src/strategies.ts';
import {AlpacaPaperOptionsAdapter, FixtureMarketData, InMemoryPaperBroker, SnapTradeAdapter} from '../src/services/brokers.ts';
import {PaperTradingEngine} from '../src/services/orders.ts';
import type {ExecutionMode, MarketQuote, OrderProposal} from '../src/types.ts';

const now = Date.UTC(2026,0,1,20);
const put = occContract('ABC   260121P00090000');
const call = occContract('ABC   260210C00105000');
const limits:RiskLimits = {maxQuoteAgeMs:60_000,maxSpreadBps:500,minOpenInterest:20,minVolume:10,
  strategyCapital:2_000_000,accountCapital:3_000_000,strategyContracts:2,accountContracts:3};
const customRules = {minDays:7,maxDays:45,minBufferBps:100,minCredit:50,blackoutDays:1,
  kind:'either',rankBy:'premium-per-day'};
const quoteFor = (contract = put, observedAt = now):MarketQuote => ({
  ...contract,bid:100,ask:104,openInterest:50,volume:30,observedAt,
});
const blocked = (fn:()=>unknown, code:string) => assert.throws(fn,
  (error:unknown) => error instanceof RiskBlock && error.code === code);

function fixture(mode:ExecutionMode = 'paper', template = 'wheel', cash = 2_000_000,
  holdings:Record<string,{shares:number;originalCostBasis:number}> = {}, historicalPnl = -50_000) {
  const market = new FixtureMarketData([quoteFor()]);
  const broker = new InMemoryPaperBroker('account',cash,holdings);
  const engine = new PaperTradingEngine(broker,market,limits,historicalPnl);
  const definition = draft({template,description:'Fixture',...(template === 'custom' && {rules:customRules})});
  engine.register({id:'s',version:1,mode,definition,limits});
  const ticket:OrderProposal = {accountId:'account',strategyId:'s',strategyVersion:1, mode, contract:put,quantity:1,
    key:'order-1',createdAt:now,expiresAt:now+100_000,minCredit:90};
  engine.sync('ABC',10_000,now);
  return {market,broker,engine,definition,ticket};
}

test('payoff and time-normalized premiums use collateral and contract multiplier', () => {
  assert.equal(payoff('put',9000,100,8000,2),-180_000);
  assert.equal(payoff('put',9000,100,9500,1),10_000);
  assert.equal(payoff('call',10500,100,11_000,1,9000),160_000);
  const definition = draft({template:'time-efficiency',description:'Near term'});
  const score = evaluateContract(definition,quoteFor(),{now,spot:10_000,events:[],limits});
  assert.equal(score.premiumPerDay,500);
  assert.equal(score.annualizedYield,(100/9000)*(365/20));
});

test('each template has versioned deterministic rules and custom filtering', () => {
  for (const template of templates) {
    const {engine,definition} = fixture('paper',template);
    assert.equal(definition.schemaVersion,1);
    assert.deepEqual(engine.scan('s','ABC',now),engine.scan('s','ABC',now));
    assert.equal(engine.scan('s','ABC',now).length,1);
  }
  const {engine,market} = fixture('paper','custom');
  const shorter = occContract('ABC   260111P00088000');
  market.setQuote(quoteFor(shorter));
  assert.equal(engine.scan('s','ABC',now)[0].quote.symbol,shorter.symbol);
  assert.throws(() => draft({template:'custom',description:'Bad',rules:{...customRules,kind:'unknown'}}));
});

test('earnings and ex-dividend blackouts are checked again at approval', () => {
  const {engine,market,ticket} = fixture('approval_required');
  engine.queue(ticket,now);
  for (const kind of ['earnings','ex-dividend'] as const) {
    market.setEvents('ABC',[{kind,date:now+DAY}]);
    assert.deepEqual(engine.scan('s','ABC',now),[]);
    blocked(() => engine.approve(ticket.key,now),'event-blackout');
  }
});

test('Portfolio Recovery rejects yield chasing and risk relaxation after losses', () => {
  const {engine,definition} = fixture('paper','portfolio-recovery');
  blocked(() => draft({...definition,rules:{...definition.rules,rankBy:'annualized-yield'}}),'anti-tilt');
  blocked(() => draft({...definition,rules:{...definition.rules,minBufferBps:100}}),'anti-tilt');
  blocked(() => engine.register({id:'s',version:2,mode:'paper',definition,limits:{...limits,strategyCapital:limits.strategyCapital+1}}),'anti-tilt');
  blocked(() => engine.register({id:'s',version:2,mode:'paper',definition,limits:{...limits,maxSpreadBps:501}}),'anti-tilt');
  assert.deepEqual(engine.scan('s','ABC',now),fixture('paper','portfolio-recovery',2_000_000,{},0).engine.scan('s','ABC',now));
});

test('stale, future, wide, and illiquid quotes block paper orders', () => {
  const {engine,market,ticket} = fixture();
  for (const [change,reason] of [
    [{observedAt:now-limits.maxQuoteAgeMs-1},'stale-quote'],
    [{observedAt:now+1},'stale-quote'], [{ask:140},'wide-spread'],
    [{openInterest:19},'low-liquidity'], [{volume:9},'low-liquidity'],
  ] as const) {
    market.setQuote({...quoteFor(),...change});
    blocked(() => engine.queue(ticket,now),reason);
  }
});

test('cash, share, original basis, quantity, and aggregate caps fail closed', () => {
  const low = fixture('paper','maximum-income',899_999);
  blocked(() => low.engine.queue(low.ticket,now),'cash-collateral');
  const options = fixture('paper','maximum-income');
  options.market.setQuote(quoteFor(call));
  blocked(() => options.engine.queue({...options.ticket,contract:call},now),'share-collateral');
  const belowCost = fixture('paper','maximum-income',2_000_000,{ABC:{shares:100,originalCostBasis:11_000}});
  belowCost.market.setQuote(quoteFor(call));
  blocked(() => belowCost.engine.queue({...belowCost.ticket,contract:call},now),'original-cost-basis');
  blocked(() => options.engine.queue({...options.ticket,quantity:1.5},now),'invalid-quantity');
  blocked(() => options.engine.queue({...options.ticket,quantity:3},now),'cash-collateral');
  const capped = fixture('paper','maximum-income',8_000_000);
  blocked(() => capped.engine.queue({...capped.ticket,quantity:3},now),'exposure-cap');
  capped.engine.register({id:'b',version:1,mode:'paper',definition:capped.definition,limits:{...limits,strategyContracts:9,strategyCapital:9_000_000}});
  const alternate = occContract('ABC   260122P00089000');
  capped.market.setQuote(quoteFor(alternate));
  capped.engine.queue({...capped.ticket,quantity:2},now);
  capped.engine.submit(capped.ticket.key,now);
  blocked(() => capped.engine.queue({...capped.ticket,key:'second',strategyId:'b',contract:alternate,quantity:2},now),'exposure-cap');
});

test('approval requires current quote and is idempotent with immutable tickets', () => {
  const {engine,market,broker,ticket} = fixture('approval_required');
  const queued = engine.queue(ticket,now);
  assert.equal(queued.state,'awaiting_approval');
  assert(Object.isFrozen(queued.proposal) && Object.isFrozen(queued.proposal.contract));
  blocked(() => engine.queue({...ticket,quantity:2},now),'idempotency-conflict');
  blocked(() => engine.queue({...ticket,key:'different'},now),'duplicate-contract');
  blocked(() => engine.submit(ticket.key,now),'approval-required');
  market.setQuote({...quoteFor(),bid:80,ask:82});
  blocked(() => engine.approve(ticket.key,now),'credit-below-limit');
  market.setQuote(quoteFor());
  assert.equal(engine.approve(ticket.key,now),engine.approve(ticket.key,now+200_000));
  assert.equal(engine.journal().length,1);
  assert.equal(broker.snapshot(now).openContracts,1);
});

test('global and strategy kill switches apply at submission time', () => {
  const {engine,ticket} = fixture('approval_required');
  engine.queue(ticket,now);
  engine.killSwitch.setGlobal(true);
  blocked(() => engine.approve(ticket.key,now),'kill-switch');
  engine.killSwitch.setGlobal(false);
  engine.killSwitch.setStrategy('s',true);
  blocked(() => engine.approve(ticket.key,now),'kill-switch');
  engine.killSwitch.setStrategy('s',false);
  assert.equal(engine.approve(ticket.key,now).credit,10_000);
});

test('analysis mode is non-executable and automation enforces explicit authorization', () => {
  const analysis = fixture('analysis_only');
  assert.equal(analysis.engine.queue(analysis.ticket,now).state,'analysis');
  blocked(() => analysis.engine.submit(analysis.ticket.key,now),'order-state');
  const {engine,ticket,definition} = fixture('auto_scoped');
  const scope = {accountId:'account',strategyId:'s',strategyVersion:1,allowedTickers:['ABC'],
    maxCapital:900_000,maxDailyLoss:1000,expiresAt:now+10};
  blocked(() => engine.queue(ticket,now),'automation-scope');
  blocked(() => engine.authorize({...scope,strategyVersion:2}),'automation-scope');
  engine.authorize({...scope,allowedTickers:['XYZ']});
  blocked(() => engine.queue(ticket,now),'automation-scope');
  engine.authorize({...scope,maxCapital:899_999});
  blocked(() => engine.queue(ticket,now),'automation-scope');
  engine.authorize(scope);
  engine.queue(ticket,now);
  blocked(() => engine.submit(ticket.key,now+10),'automation-scope');
  engine.authorize({...scope,expiresAt:now+100});
  engine.revokeAuthorization('s');
  blocked(() => engine.submit(ticket.key,now),'automation-scope');
  engine.authorize(scope);
  engine.register({id:'s',version:2,mode:'auto_scoped',definition,limits});
  blocked(() => engine.submit(ticket.key,now),'strategy-version');
});

test('scoped automation also halts after adverse marks breach the daily loss cap', () => {
  const {engine,market,ticket} = fixture('auto_scoped','maximum-income');
  engine.authorize({accountId:'account',strategyId:'s',strategyVersion:1,allowedTickers:['ABC'],
    maxCapital:2_000_000,maxDailyLoss:1000,expiresAt:now+DAY});
  engine.queue(ticket,now);
  engine.submit(ticket.key,now);
  const alternate = occContract('ABC   260122P00089000');
  market.setQuote(quoteFor(alternate));
  const next = {...ticket,key:'additional',contract:alternate};
  engine.queue(next,now);
  market.setQuote({...quoteFor(),bid:120,ask:124});
  blocked(() => engine.submit(next.key,now),'automation-scope');
});

test('Wheel transition table covers assignment, expiry, and invalid events', () => {
  assert.equal(wheelTransition('CASH','sell-put'),'CSP');
  assert.equal(wheelTransition('CSP','put-expired'),'CASH');
  assert.equal(wheelTransition('CSP','put-assigned'),'ASSIGNED');
  assert.equal(wheelTransition('ASSIGNED','sell-call'),'CC');
  assert.equal(wheelTransition('CC','call-expired'),'ASSIGNED');
  assert.equal(wheelTransition('CC','call-assigned'),'CASH');
  blocked(() => wheelTransition('CASH','sell-call'),'wheel-transition');
});

test('sync to ranking, queued fill, wheel settlement, journal and recovery end-to-end', () => {
  const {engine,market,broker,ticket} = fixture();
  const scan = engine.scan('s','ABC',now);
  assert.equal(scan[0].quote.symbol,put.symbol);
  assert.equal(engine.queue({...ticket,contract:scan[0].quote},now).state,'queued');
  engine.submit(ticket.key,now);
  assert.equal(engine.wheel('s','ABC'),'CSP');
  assert.equal(broker.snapshot(now).availableCash,1_110_000);
  assert.equal(engine.settle(ticket.key,8500,put.expiresAt).assigned,true);
  assert.equal(engine.wheel('s','ABC'),'ASSIGNED');
  assert.equal(broker.snapshot(put.expiresAt).holdings.ABC.originalCostBasis,9000);
  market.setQuote(quoteFor(call,put.expiresAt));
  engine.sync('ABC',9900,put.expiresAt);
  const coveredCall = engine.scan('s','ABC',put.expiresAt)[0];
  assert.equal(coveredCall.quote.symbol,call.symbol);
  const next = {...ticket,key:'covered-call',contract:coveredCall.quote,
    createdAt:put.expiresAt,expiresAt:put.expiresAt+100_000};
  engine.queue(next,put.expiresAt);
  engine.submit(next.key,put.expiresAt);
  assert.equal(engine.wheel('s','ABC'),'CC');
  engine.settle(next.key,11_000,call.expiresAt);
  assert.equal(engine.wheel('s','ABC'),'CASH');
  assert.equal(broker.snapshot(call.expiresAt).holdings.ABC,undefined);
  assert.deepEqual(engine.journal().map(entry => entry.event),['paper-fill','paper-settlement','paper-fill','paper-settlement']);
  assert.deepEqual(engine.recovery(),{netPnl:120_000,remainingLoss:0});
});

test('provider skeletons validate Alpaca option inputs and fail closed without I/O', () => {
  const alpaca = new AlpacaPaperOptionsAdapter();
  const order = {symbol:'ABC260121P00090000',qty:1,timeInForce:'gtc'} as const;
  assert.deepEqual(alpaca.validate(order),put);
  blocked(() => alpaca.validate({...order,qty:0.5}),'unsupported-alpaca-option-order');
  for (const extra of [{timeInForce:'ioc'},{notional:100},{extendedHours:true}]) {
    blocked(() => alpaca.validate({...order,...extra} as typeof order),'unsupported-alpaca-option-order');
  }
  blocked(() => alpaca.validate({...order,symbol:'ABC260231P00090000'}),'invalid-occ-contract');
  blocked(() => alpaca.snapshot(now),'alpaca-transport-unavailable');
  blocked(() => new SnapTradeAdapter().snapshot(now),'snaptrade-transport-unavailable');
});

test('Vercel rewrite names a physical API function for nested paths', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
  assert(config.rewrites.some((rewrite:{source:string;destination:string}) => rewrite.source === '/api/:area/:action+'
    && rewrite.destination === '/api/dispatch?routeArea=:area&routeAction=:action*'));
  assert(existsSync(new URL('../api/dispatch.ts',import.meta.url)));
  assert(!existsSync(new URL('../api/%5B...route%5D.ts',import.meta.url)));
});

test('routing resolves nested original and rewritten paths and rejects ambiguous inputs', () => {
  assert.equal(apiPath({url:'/api/auth/session?routeArea=orders'}),'auth/session');
  assert.equal(apiPath({url:'/api/strategies/version/detail'}),'strategies/version/detail');
  assert.equal(apiPath({url:'/api/dispatch?routeArea=auth&routeAction=session'}),'auth/session');
  assert.equal(apiPath({url:'/api/dispatch',query:{routeArea:'strategies',routeAction:'version/detail'}}),'strategies/version/detail');
  assert.equal(apiPath({url:'/api/dispatch'}),null);
  assert.equal(apiPath({url:'/api/dispatch?routeArea=auth&routeArea=orders&routeAction=session'}),null);
  assert.equal(apiPath({url:'/api/dispatch',query:{routeArea:'auth',routeAction:['session','logout']}}),null);
  assert.equal(apiPath({url:'/api/dispatch?routeArea=auth&routeAction=%2Fsession'}),null);
});
