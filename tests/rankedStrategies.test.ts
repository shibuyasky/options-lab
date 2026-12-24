// The maths of multi-leg positions. Every expected value is worked out by hand from the prices beside it; $0.65 for each contract and leg.
import test from 'node:test';
import assert from 'node:assert/strict';
import type {LegFill,LegSpec,StrategyType} from '../src/services/botTypes.ts';
import {replay,STARTING_CENTS} from '../src/services/rankedPaper.ts';
import type {LedgerEvent} from '../src/services/rankedPaper.ts';
import {feeOf,maxRiskCents,netOf,priceClose,priceOpen,quoteFresh,settleStrategy,strategyValue,validateStrategy} from '../src/services/rankedStrategies.ts';
import {aggregateCycles} from '../src/services/userLeaderboardScoring.ts';

const near = '2026-12-18', far = '2027-05-21', monday = Date.parse('2026-12-07T16:00:00Z');
const spec = (code:string):LegSpec => { const [side,kind,strike,expiration = near] = code.split(' ');
  return {side:side === 'L' ? 'LONG' : 'SHORT',kind:kind === 'P' ? 'PUT' : 'CALL',strikeCents:Number(strike)*100,expiration}; };
const fills = (codes:string[], prices:number[], contracts:number, closing = false) => codes.map((code,i):LegFill => { const leg = spec(code);
  return {...leg,contracts,priceCents:Math.round(prices[i]*100),quoteSource:'Tradier',action:leg.side === 'LONG' ? closing ? 'STC' : 'BTO' : closing ? 'BTC' : 'STO'}; });
const event = (type:LedgerEvent['type'], when:string, strategyType:StrategyType, contracts:number, legs:LegFill[], positionId?:string):LedgerEvent => {
  const id = crypto.randomUUID();
  return {...legs[0],id,type,ticker:'ABC',contracts,priceCents:0,feeCents:feeOf(legs),rollOf:null,evidence:{},at:new Date(when),strategyType,positionId:positionId ?? id,legs,netCents:netOf(legs)};
};

type Case = {type:StrategyType;contracts:number;legs:string[];open:number[];net:number;hold:number;risk:number;close:number[];closed:number;ends:[number,number][]};
// `net`, `hold` and `risk` in cents after opening; `closed` the profit of the early close and `ends` [stock, profit] at expiration, in dollars after fees.
const cases:Case[] = [
  {type:'bull_put_spread',contracts:2,legs:['S P 95','L P 90'],open:[2,.8],net:24_000,hold:100_000,risk:76_000,close:[.9,.3],closed:114.8,ends:[[96,237.4],[93,-162.6],[85,-762.6]]},
  {type:'bear_call_spread',contracts:1,legs:['S C 105','L C 110'],open:[1.5,.5],net:10_000,hold:50_000,risk:40_000,close:[.6,.1],closed:47.4,ends:[[104,98.7],[107,-101.3],[120,-401.3]]},
  {type:'bull_call_spread',contracts:3,legs:['L C 100','S C 105'],open:[4,1.8],net:-66_000,hold:0,risk:66_000,close:[5,2.3],closed:142.2,ends:[[110,836.1],[102,-63.9],[99,-663.9]]},
  {type:'bear_put_spread',contracts:1,legs:['L P 100','S P 95'],open:[3.5,1.5],net:-20_000,hold:0,risk:20_000,close:[4.1,1.7],closed:37.4,ends:[[90,298.7],[97,98.7],[101,-201.3]]},
  // The call side is 10 wide and the put side 5: the wider one is held, once.
  {type:'iron_condor',contracts:1,legs:['L P 85','S P 90','S C 110','L C 120'],open:[.4,1,1.1,.3],net:14_000,hold:100_000,risk:86_000,close:[.2,.5,.6,.1],closed:54.8,
    ends:[[100,137.4],[88,-62.6],[80,-362.6],[130,-862.6]]},
  // 25.00 - 1.50 is paid, so the short call must be at 103.50 or higher. In the money it takes the long call with it: 32 - 4 = 28.
  {type:'pmcc_diagonal',contracts:1,legs:['L C 80 '+far,'S C 108'],open:[25,1.5],net:-235_000,hold:0,risk:235_000,close:[26,1],closed:147.4,ends:[[112,448.7]]},
  {type:'long_call',contracts:2,legs:['L C 100'],open:[3],net:-60_000,hold:0,risk:60_000,close:[4.2],closed:237.4,ends:[[106,598.7],[102,-201.3],[99,-601.3]]},
  {type:'long_put',contracts:1,legs:['L P 100'],open:[2],net:-20_000,hold:0,risk:20_000,close:[2.5],closed:48.7,ends:[[94,399.35],[99,-100.65],[101,-200.65]]},
];
for (const c of cases) test(c.type+': open, early close and expiration', () => {
  const opened = event('STRAT_OPEN','2026-12-07T16:00:00Z',c.type,c.contracts,fills(c.legs,c.open,c.contracts)), state = replay([opened]);
  const fee = 65*c.legs.length*c.contracts, [held] = state.strategies;
  assert.equal(validateStrategy(c.type,held.legs,c.contracts,held.netCents,monday), null);
  assert.deepEqual([held.netCents,held.feeCents,held.holdCents,held.maxRiskCents,state.reserved], [c.net,fee,c.hold,c.risk,c.hold]);
  assert.equal(state.cash, STARTING_CENTS+c.net-fee);
  // Buying power falls by the most it can lose and the fee: the credit is not counted twice.
  assert.equal(STARTING_CENTS-(state.cash-state.reserved), c.risk+fee);
  assert.deepEqual(aggregateCycles(state.cycles), [{id:opened.id,status:'open',pnl:null,win:null}]);

  const over = (end:LedgerEvent, profit:number) => {
    const done = replay([end,opened]);
    assert.deepEqual([done.strategies,done.reserved,done.cash], [[],0,STARTING_CENTS+Math.round(profit*100)]);
    assert.deepEqual(aggregateCycles(done.cycles), [{id:opened.id,status:'closed',pnl:profit,win:profit > 0}]);
  };
  over(event('STRAT_CLOSE','2026-12-09T16:00:00Z',c.type,c.contracts,fills(c.legs,c.close,c.contracts,true),opened.id), c.closed);
  for (const [stock,profit] of c.ends) {
    const {type,legs,netCents} = settleStrategy(held,stock*100,expiration => expiration === near);
    assert.equal(netCents, netOf(legs));
    assert.equal(type, 'STRAT_SETTLE');
    over(event(type,'2026-12-18T21:00:00Z',c.type,c.contracts,legs,opened.id), profit);
  }
});

test('a diagonal rolls, lets its short call lapse and ends with its long call', () => {
  const opened = event('STRAT_OPEN','2026-12-07T16:00:00Z','pmcc_diagonal',1,fills(['L C 80 '+far,'S C 108'],[25,1.5],1));
  // Back for 0.50, out for 1.80: 2,350 - 130 = 2,220 is still paid in.
  const rolled = event('STRAT_ADJUST','2026-12-14T16:00:00Z','pmcc_diagonal',1,[...fills(['S C 108'],[.5],1,true),...fills(['S C 107 2027-01-15'],[1.8],1)],opened.id);
  const [held] = replay([opened,rolled]).strategies;
  assert.deepEqual([held.netCents,held.feeCents,held.holdCents,held.maxRiskCents,held.legs.map(l => [l.strikeCents,l.entryPriceCents])], [-222_000,260,0,222_000,[[8_000,2_500],[10_700,180]]]);
  assert.equal(validateStrategy('pmcc_diagonal',held.legs,1,held.netCents,monday), null);
  // 80 + 22.20 = 102.20 is the lowest strike that cannot lock in a loss.
  const at = (strikeCents:number) => validateStrategy('pmcc_diagonal',[held.legs[0],{...held.legs[1],strikeCents}],1,held.netCents,monday);
  assert.equal(at(10_220), null);
  assert.match(at(10_219)!, /below the long strike/);

  const lapse = settleStrategy(held,10_700,expiration => expiration === '2027-01-15');
  assert.deepEqual([lapse.type,lapse.netCents,lapse.legs.map(l => [l.side,l.priceCents])], ['STRAT_ADJUST',0,[['SHORT',0]]]);
  const lapsed = event('STRAT_ADJUST','2027-01-15T21:00:00Z','pmcc_diagonal',1,lapse.legs,opened.id), alone = replay([opened,rolled,lapsed]);
  assert.deepEqual([alone.strategies[0].legs.length,alone.cycles.map(c => c.contracts),aggregateCycles(alone.cycles)[0].status], [1,[1,0,0],'open']);
  const end = settleStrategy(alone.strategies[0],10_000,() => true), done = replay([opened,rolled,lapsed,event('STRAT_SETTLE','2027-05-21T20:00:00Z','pmcc_diagonal',1,end.legs,opened.id)]);
  // 2,000 - 2,220 - 2.60 in fees.
  assert.deepEqual(aggregateCycles(done.cycles), [{id:opened.id,status:'closed',pnl:-222.6,win:false}]);
});

test('a position settled as of an earlier day ignores what was traded on it later, and nothing else is forgiven', () => {
  const opened = event('STRAT_OPEN','2026-12-07T16:00:00Z','long_call',1,fills(['L C 100'],[3],1));
  const settled = event('STRAT_SETTLE','2026-12-09T14:30:00Z','long_call',1,[{...spec('L C 100'),action:'SETTLE',contracts:1,priceCents:400,quoteSource:'model'}],opened.id);
  const closed = event('STRAT_CLOSE','2026-12-09T16:00:00Z','long_call',1,fills(['L C 100'],[2],1,true),opened.id);
  assert.deepEqual([replay([opened,closed,settled]).cash,replay([opened,closed,settled]).cycles.length], [STARTING_CENTS+10_000-65,2]);
  assert.throws(() => replay([opened,closed,{...closed,id:crypto.randomUUID()}]), /does not hold/);
  assert.throws(() => replay([opened,{...closed,legs:fills(['L C 101'],[2],1,true)}]), /does not hold/);
});

test('only the listed structures are strategies', () => {
  const refused = (type:StrategyType, legs:string[], net:number, reason:RegExp, contracts = 1) => assert.match(validateStrategy(type,legs.map(spec),contracts,net,monday) ?? 'accepted', reason, type+' '+legs+' '+net);
  const shape = /do not form/, credit = /credit must be/, debit = /debit must be/;
  refused('bull_put_spread',['S P 95'],100,shape);
  refused('bull_put_spread',['S P 90','L P 95'],10_000,shape);
  refused('bull_put_spread',['S P 95','L C 90'],10_000,shape);
  refused('bear_call_spread',['S C 110','L C 105'],10_000,shape);
  refused('bull_call_spread',['S C 100','L C 105'],-10_000,shape);
  refused('bear_put_spread',['L P 95','S P 100'],-10_000,shape);
  refused('iron_condor',['L P 85','S P 90','S C 110'],10_000,shape);
  refused('iron_condor',['L P 85','S P 111','S C 110','L C 120'],10_000,shape);
  refused('iron_condor',['L P 85','S P 100','S C 100','L C 120'],10_000,/same strike/);
  refused('long_call',['L P 100'],-100,shape);
  refused('long_put',['S P 100'],100,shape);
  refused('bull_put_spread',['S P 95','L P 90 '+far],10_000,/same day/);
  for (const net of [0,-100,50_000]) refused('bull_put_spread',['S P 95','L P 90'],net,credit);
  for (const net of [0,100,-50_000]) refused('bull_call_spread',['L C 100','S C 105'],net,debit);
  refused('long_call',['L C 100'],0,/cost something/);
  refused('pmcc_diagonal',['L C 80','S C 108 '+far],-235_000,/expires after/);
  refused('pmcc_diagonal',['L C 80 '+far,'S C 103'],-235_000,/below the long strike/);
  for (const contracts of [0,-1,1.5]) refused('long_call',['L C 100'],-100,/whole number/,contracts);
  // Today, yesterday, a Saturday and Christmas.
  for (const day of ['2026-12-07','2026-12-04','2026-12-12','2026-12-25']) refused('long_call',['L C 100 '+day],-100,/at least 1 day/);
  assert.equal(validateStrategy('long_call',[spec('L C 100 2026-12-08')],1,-100,monday), null);
  // For two contracts the credit counts per share: 5.00 is the whole width.
  refused('bull_put_spread',['S P 95','L P 90'],100_000,credit,2);
});

test('fills pay the ask and take the bid, and opening needs a good quote', () => {
  const quote = {bid:2,ask:2.2,iv:.3,multiplier:100};
  assert.deepEqual([priceOpen(quote,'LONG'),priceOpen(quote,'SHORT'),priceClose(quote,'LONG'),priceClose(quote,'SHORT')], [220,200,200,220]);
  const fraction = {...quote,bid:2.009,ask:2.101};
  assert.deepEqual([priceOpen(fraction,'LONG'),priceOpen(fraction,'SHORT'),priceClose(fraction,'LONG'),priceClose(fraction,'SHORT')], [211,200,200,211]);
  assert.equal(priceOpen({...quote,bid:1.1,ask:1.15},'LONG'), 115, 'no cent is added by floating-point noise');
  for (const bad of [{bid:null},{ask:null},{bid:.04,ask:.05},{bid:2.2},{bid:2.3},{ask:2.6},{iv:null},{iv:0},{multiplier:10},{multiplier:null},{bid:NaN},{ask:NaN}])
    for (const side of ['LONG','SHORT'] as const) assert.equal(priceOpen({...quote,...bad},side), null, JSON.stringify(bad));
  assert.equal(priceOpen({...quote,bid:.05,ask:.06},'SHORT'), 5);
  // 25% of the middle is the limit: 1.75 and 2.25.
  assert.deepEqual([priceOpen({...quote,bid:1.75,ask:2.25},'LONG'),priceOpen({...quote,bid:1.74,ask:2.25},'LONG')], [225,null]);
  for (const worthless of [{bid:0},{bid:null}]) assert.deepEqual([priceClose({...quote,...worthless,ask:.05},'LONG'),priceClose({...quote,...worthless,ask:.05},'SHORT')], [0,5]);
  for (const bad of [{ask:null},{ask:0},{bid:2.3},{multiplier:10},{ask:NaN}]) for (const side of ['LONG','SHORT'] as const) assert.equal(priceClose({...quote,...bad},side), null, JSON.stringify(bad));
  // Wide in cents and in percent is junk, on either side. Narrow in one of the two may close.
  for (const junk of [{bid:.05,ask:5},{bid:.5,ask:9},{bid:0,ask:.15},{bid:null,ask:2}]) for (const side of ['LONG','SHORT'] as const) assert.equal(priceClose({...quote,...junk},side), null, JSON.stringify(junk));
  assert.deepEqual([priceClose({...quote,bid:.02,ask:.12,iv:null},'SHORT'),priceClose({...quote,bid:40,ask:48,iv:null},'LONG')], [12,4000]);
});

test('the age of a quote is proved by its own time, or for Yahoo by when it was read and how old the stock price is', () => {
  const ago = (seconds:number) => new Date(monday-seconds*1000).toISOString();
  const timed = (quoteAt:string|null) => quoteFresh({source:'Tradier',quoteAt,retrievedAt:ago(0),spotAsOf:ago(0)},monday);
  assert.deepEqual([timed(ago(60)),timed(ago(61)),timed(null),timed(ago(-5)),timed(ago(-6))], [true,false,false,true,false]);
  const delayed = (retrieved:number, spot:string|null) => quoteFresh({source:'Yahoo Delayed',quoteAt:null,retrievedAt:ago(retrieved),spotAsOf:spot},monday);
  assert.deepEqual([delayed(60,ago(1200)),delayed(61,ago(0)),delayed(0,ago(1201)),delayed(0,null)], [true,false,false,false]);
});

test('a valuation never leaves what the position can be worth', () => {
  const value = (type:StrategyType, codes:string[], prices:number[]) => { const legs = fills(codes,prices,2).map(l => ({...l,entryPriceCents:l.priceCents}));
    return strategyValue({type,legs,contracts:2},leg => leg.entryPriceCents); };
  assert.equal(value('bull_put_spread',['S P 95','L P 90'],[2,.8]), -24_000);
  assert.equal(value('bull_put_spread',['S P 95','L P 90'],[12,6]), -100_000);
  assert.equal(value('bear_call_spread',['S C 105','L C 110'],[1,1.1]), 0);
  assert.equal(value('bull_call_spread',['L C 100','S C 105'],[12,6]), 100_000);
  assert.equal(value('bear_put_spread',['L P 100','S P 95'],[0,.05]), 0);
  assert.equal(value('pmcc_diagonal',['L C 80 '+far,'S C 108'],[60,2]), 1_160_000);
  assert.equal(maxRiskCents('pmcc_diagonal',[],1,5_000), 0);
});
