import test from 'node:test';
import assert from 'node:assert/strict';
import {optimizeRoll} from '../src/services/rollOptimizer.ts';
import type {HeldShort,RollCandidate,RollPlan,RollQuote} from '../src/services/rollOptimizer.ts';

const now = Date.parse('2026-12-16T16:00:00Z');       // Wednesday 11:00 in New York
const expiries = [['2026-12-18',2],['2026-12-24',8],['2027-01-15',30],['2027-02-19',65]] as const;
const quote = (strike:number, i:number, bid:number, delta:number, extra:Partial<RollQuote> = {}):RollQuote =>
  ({strike,expiration:expiries[i][0],dte:expiries[i][1],bid,ask:Math.round(bid*104)/100,delta,openInterest:500,volume:100,iv:.4,fresh:true,...extra});
const put:HeldShort = {kind:'PUT',ticker:'XYZ',strike:95,expiration:'2026-12-24',contracts:2,entryCredit:2,ask:3,dte:8};
const call:HeldShort = {kind:'CALL',ticker:'XYZ',strike:105,expiration:'2026-12-24',contracts:2,entryCredit:2,ask:3,dte:8,lockedLotEntries:[100,108]};
const puts = [2,3].flatMap(i => [88,90,92,95,97].map((k,n) => quote(k,i,1.6+n*.7+(i-2)*1.2,-.2-n*.05)));
const calls = [2,3].flatMap(i => [103,105,107,108,110,115].map((k,n) => quote(k,i,4.8-n*.6+(i-2)*1.2,.39-n*.04)));

/** The binding rules that every candidate has to satisfy, whatever its style. */
function legal(held:HeldShort, chain:RollQuote[], plan:RollPlan) {
  assert.equal(new Set(plan.rollCandidates.map(c => c.style)).size, plan.rollCandidates.length, 'one candidate per style');
  for (const style of ['defensive','time-yield','repair'] as const) {
    if (!plan.rollCandidates.some(c => c.style === style)) assert.ok(plan.unavailable[style], style+' explains itself');
  }
  for (const c of plan.rollCandidates) {
    const q = chain.find(row => row.strike === c.strike && row.expiration === c.expiration);
    const at = JSON.stringify({held,c,q});
    assert.ok(q?.fresh && q.bid! > 0 && q.ask! >= q.bid!, 'fresh two-sided quote '+at);
    assert.ok(c.expiration > held.expiration && c.incrementalDte === q.dte-held.dte && c.incrementalDte > 0, 'later '+at);
    assert.ok(held.kind === 'PUT' ? c.strike <= held.strike : c.strike >= held.strike, 'direction '+at);
    assert.ok(q.delta !== null && Math.abs(q.delta) <= .4, 'delta '+at);
    assert.ok(200*(q.ask!-q.bid!)/(q.ask!+q.bid!) <= 25+1e-9, 'spread '+at);
    if (held.kind === 'CALL') assert.ok(c.strike >= Math.max(...held.lockedLotEntries!), 'locked lots '+at);
    // Close at the ask, reopen at the bid.
    assert.ok(Math.abs(c.netPerShare-(q.bid!-held.ask!)) < 1e-6 && Math.abs(c.netCredit-c.netPerShare*100*held.contracts) < 1e-3, 'net '+at);
    if (held.kind === 'PUT') assert.ok(Math.abs(c.collateralDelta-(c.strike-held.strike)*100*held.contracts) < 1e-6, 'collateral '+at);
    for (const v of Object.values(c)) if (typeof v === 'number') assert.ok(Number.isFinite(v), at);
  }
}
const only = (plan:RollPlan):RollCandidate => { assert.ok(plan.rollCandidates.length, JSON.stringify(plan.unavailable)); return plan.rollCandidates[0]; };

test('a normal put and call each produce legal rolls', () => {
  for (const [held,chain,spot] of [[put,puts,94],[call,calls,106]] as const) {
    const plan = optimizeRoll(held,chain,{spot,now});
    assert.ok(plan.rollCandidates.length, JSON.stringify(plan));
    legal(held,chain,plan);
  }
});

test('one available quote gives hand-worked economics', () => {
  const c = only(optimizeRoll(put,[quote(92,2,3.5,-.3)],{spot:94,now}));
  // Two contracts: buy back at 3.00, sell at 3.50 = 0.50 a share, $100 in all. 30 - 8 = 22 more days, $600 less collateral.
  assert.deepEqual([c.strike,c.netCredit,c.incrementalDte,c.collateralDelta], [92,100,22,-600]);
  assert.ok(Math.abs(c.netPerShare-.5) < 1e-9);
  // Original 2.00 credit plus 0.50 roll credit is kept: 92 - 2.50.
  assert.ok(Math.abs(c.newBreakeven!-89.5) < 1e-9, 'break-even '+c.newBreakeven);
});

test('no call roll of any style goes under the highest locked lot', () => {
  // 105 and 107 are above the held strike but under the 108 lot, and are the richest quotes on the chain.
  const under = calls.filter(q => q.strike < 108).map(q => ({...q,bid:q.bid!+3,ask:q.bid!+3.1}));
  const bait = [...under,...calls.filter(q => q.strike >= 108)];
  for (const spot of [90,100,106,112]) for (const netPremiumPerShare of [undefined,0,2,12]) {
    const held = {...call,netPremiumPerShare};
    legal(held,bait,optimizeRoll(held,bait,{spot,now}));
    assert.deepEqual(optimizeRoll(held,under,{spot,now}).rollCandidates, [], 'nothing legal means no candidate, repair included');
  }
  // Exactly on the lot is allowed.
  assert.equal(only(optimizeRoll(call,[quote(108,2,3.2,.3)],{spot:106,now})).strike, 108);
});

test('time-yield keeps the strike and adds 7 to 21 days for a credit', () => {
  // Held to 24 December (8 DTE), bought back at 3.00.
  const at = (strike:number, added:number, bid:number, sign = -1):RollQuote => ({...quote(strike,2,bid,sign*.3),dte:8+added,
    expiration:new Date(Date.parse('2026-12-24')+added*86_400_000).toISOString().slice(0,10)});
  for (const [held,other,spot,sign] of [[put,92,94,-1],[{...call,lockedLotEntries:[100]},108,106,1]] as [HeldShort,number,number,number][]) {
    const pick = (chain:RollQuote[]) => {
      const plan = optimizeRoll(held,chain,{spot,now});
      legal(held,chain,plan);
      return {plan,found:plan.rollCandidates.find(c => c.style === 'time-yield')};
    };
    // Each of these pays far more than the honest roll, and none of them is one.
    const bait = [at(other,14,9,sign),at(held.strike,6,9,sign),at(held.strike,22,9,sign)];
    const {found} = pick([...bait,at(held.strike,14,3.5,sign)]);
    assert.deepEqual([found?.strike,found?.incrementalDte,found?.netCredit], [held.strike,14,100], held.kind);
    const without = pick(bait);
    assert.equal(without.found, undefined, held.kind+' bait alone');
    assert.ok(without.plan.unavailable['time-yield']);
    for (const added of [7,21]) assert.equal(pick([at(held.strike,added,3.5,sign)]).found?.incrementalDte, added, 'both ends count');
    for (const bid of [3,2.9]) assert.equal(pick([at(held.strike,14,bid,sign)]).found, undefined, 'even money or a debit is not a credit');
  }
});

test('missing or unusable lot data fails closed for calls', () => {
  for (const lockedLotEntries of [undefined,[],[NaN],[100,null],[100,NaN]] as unknown as (number[]|undefined)[]) {
    const plan = optimizeRoll({...call,lockedLotEntries},calls,{spot:106,now});
    assert.deepEqual(plan.rollCandidates, [], JSON.stringify(lockedLotEntries));
    assert.equal(Object.keys(plan.unavailable).length, 3);
  }
});

test('never down on a call or up on a put, even when that is the only credit', () => {
  assert.deepEqual(optimizeRoll(put,[quote(97,2,6,-.3),quote(100,3,8,-.35)],{spot:94,now}).rollCandidates, []);
  assert.deepEqual(optimizeRoll({...call,lockedLotEntries:[90]},[quote(103,2,6,.3),quote(100,3,8,.35)],{spot:106,now}).rollCandidates, []);
});

test('each quote rule removes the only candidate', () => {
  const good = quote(92,2,3.5,-.3);
  assert.ok(optimizeRoll(put,[good],{spot:94,now}).rollCandidates.length);
  for (const [name,change] of Object.entries({
    stale:{fresh:false}, 'no bid':{bid:null}, 'zero bid':{bid:0}, 'no ask':{ask:null}, crossed:{ask:3.4}, 'wide spread':{ask:4.6},  // 1.10 / 4.05 = 27%
    'delta over 0.40':{delta:-.41}, 'unknown delta':{delta:null}, 'same expiry':{expiration:'2026-12-24',dte:8}, 'earlier expiry':{expiration:'2026-12-18',dte:2},
  })) assert.deepEqual(optimizeRoll(put,[{...good,...change}],{spot:94,now}).rollCandidates, [], name);
  assert.deepEqual(optimizeRoll({...put,ask:null},[good],{spot:94,now}).rollCandidates, [], 'no price to buy back');
  assert.ok(optimizeRoll({...put,ask:.1},[{...good,bid:.35,ask:.45}],{spot:94,now}).rollCandidates.length, 'a spread of exactly 25%, which rounds up in binary');
});

test('a seeded search over random chains never finds an illegal candidate', () => {
  let seed = 64;
  const random = () => (seed = seed*16807%2147483647)/2147483647;
  const pick = <T>(list:readonly T[]) => list[Math.floor(random()*list.length)];
  let found = 0;
  for (let run = 0; run < 1500; run++) {
    const kind = pick(['PUT','CALL'] as const), strike = 90+Math.floor(random()*21);
    const chain = Array.from({length:30},() => {
      const k = 80+Math.floor(random()*41), bid = Math.round(random()*800)/100;
      return quote(k,Math.floor(random()*4),bid,(kind === 'PUT' ? -1 : 1)*random()*.6,
        {ask:random() < .05 ? null : Math.round(bid*(98+random()*35))/100,fresh:random() > .1});
    }).filter((q,i,all) => all.findIndex(o => o.strike === q.strike && o.expiration === q.expiration) === i);
    const held:HeldShort = {kind,ticker:'XYZ',strike,expiration:'2026-12-24',contracts:1+Math.floor(random()*5),entryCredit:random()*4,
      ask:Math.round(5+random()*600)/100,dte:8,netPremiumPerShare:pick([undefined,0,3,-1]),
      ...(kind === 'CALL' ? {lockedLotEntries:Array.from({length:1+Math.floor(random()*3)},() => 85+Math.floor(random()*30))} : {})};
    const plan = optimizeRoll(held,chain,{spot:85+random()*30,now,maxDebitPct:pick([undefined,0,5])});
    legal(held,chain,plan);
    found += plan.rollCandidates.length;
  }
  assert.ok(found > 200, 'the search is not vacuous: '+found);
});

test('hostile held positions give no candidates instead of NaN', () => {
  for (const value of [NaN,Infinity,-1,0,null,undefined,'x']) for (const key of ['strike','contracts','ask','dte','expiration','entryCredit']) {
    const held = {...put,[key]:value} as HeldShort;
    for (const c of optimizeRoll(held,puts,{spot:94,now}).rollCandidates)
      for (const v of Object.values(c)) if (typeof v === 'number') assert.ok(Number.isFinite(v), key+' '+value+' '+JSON.stringify(c));
  }
  assert.deepEqual(optimizeRoll(put,[],{spot:94,now}).rollCandidates, []);
});
