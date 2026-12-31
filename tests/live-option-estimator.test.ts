import test from 'node:test';
import assert from 'node:assert/strict';
import {blackScholes} from '../src/services/blackScholes.ts';
import {riskFreeRate} from '../src/services/marketDataEngine.ts';
import {estimateMark, type AnchorQuote, type ChainAnchor} from '../src/services/liveOptionEstimator.ts';

const years = 30 / 365, iv = .3;
const bs = (kind: 'PUT' | 'CALL', spot: number, strike: number, t = years) => blackScholes(kind, {spot, strike, years: t, volatility: iv, riskFreeRate});
// Anchors priced by the model itself, with a 4-cent spread, so the estimate can be compared with the true model price.
function anchor(kind: 'PUT' | 'CALL', strike: number, withGreeks = true): AnchorQuote {
  const m = bs(kind, 100, strike);
  return {kind, strike, bid: m.price - .02, ask: m.price + .02, iv, ...(withGreeks ? {delta: m.delta, gamma: m.gamma} : {})};
}
const delayed: ChainAnchor = {isRealtime: false, anchorSpotPrice: 100, yearsAtAnchor: years, yearsNow: years};

test('small moves use delta-gamma and track Black-Scholes for puts and calls', () => {
  for (const [kind, strike] of [['PUT', 95], ['CALL', 105]] as const) {
    const base = anchor(kind, strike), mark0 = (base.bid + base.ask) / 2;
    const up = estimateMark(base, delayed, 101)!, down = estimateMark(base, delayed, 98.5)!;
    assert.equal(up.method, 'delta_gamma');
    assert.equal(up.isEstimated, true);
    assert.equal(up.pricingSource, 'live_estimated');
    if (kind === 'PUT') { assert.ok(up.mark < mark0); assert.ok(down.mark > mark0); }
    else { assert.ok(up.mark > mark0); assert.ok(down.mark < mark0); }
    assert.ok(Math.abs(up.mark - bs(kind, 101, strike).price) <= .02, kind + ' +1%');
    assert.ok(Math.abs(down.mark - bs(kind, 98.5, strike).price) <= .02, kind + ' -1.5%');
  }
});

test('an -8% shock on a CSP falls back to an IV-anchored Black-Scholes reprice above intrinsic', () => {
  const e = estimateMark(anchor('PUT', 95), delayed, 92)!;
  assert.equal(e.method, 'black_scholes');
  assert.ok(e.mark >= 95 - 92);
  assert.ok(Math.abs(e.mark - bs('PUT', 92, 95).price) <= .05);
  assert.ok(e.delta! <= -.01 && e.delta! >= -.99);
  // No gamma means Black-Scholes even on a small move, and no jump when the stock has not moved.
  const flat = estimateMark(anchor('PUT', 95, false), delayed, 100)!;
  assert.equal(flat.method, 'black_scholes');
  assert.ok(Math.abs(flat.mark - (bs('PUT', 100, 95).price)) <= .01);
});

test('a real-time chain passes through untouched', () => {
  const q = {kind: 'PUT' as const, strike: 95, bid: 1.23, ask: 1.31, delta: -.2, gamma: .03};
  assert.deepEqual(estimateMark(q, {...delayed, isRealtime: true}, 120), {bid: 1.23, ask: 1.31, mark: 1.27, delta: -.2,
    pricingSource: 'live', isEstimated: false, method: 'pass_through'});
});

test('bid <= mark <= ask on valid ticks with no NaN, and bad anchors return null', () => {
  for (const spot of [50, 80, 92, 97, 100, 103, 110, 160]) for (const [kind, strike] of [['PUT', 95], ['CALL', 105], ['PUT', 140]] as const) {
    const e = estimateMark(anchor(kind, strike), delayed, spot);
    if (!e) continue;
    assert.ok([e.bid, e.ask, e.mark].every(Number.isFinite));
    assert.ok(e.bid <= e.mark && e.mark <= e.ask, kind + strike + '@' + spot);
    assert.ok(e.mark >= Math.max(.01, kind === 'PUT' ? strike - spot : spot - strike) - 1e-9);
    const t = e.mark < 3 ? .01 : .05;
    assert.ok(Math.abs(e.mark / t - Math.round(e.mark / t)) < 1e-6);
  }
  const q = anchor('PUT', 95);
  for (const bad of [{...q, bid: 2, ask: 1}, {...q, ask: 0}, {...q, bid: NaN}]) assert.equal(estimateMark(bad, delayed, 100), null);
  assert.equal(estimateMark(q, delayed, 0), null);
  assert.equal(estimateMark(q, {...delayed, anchorSpotPrice: NaN}, 100), null);
});

import {repriceRows, contractKey, LIVE_ROW_LIMIT} from '../src/services/leaderboardLive.ts';
import type {Row} from '../src/services/leaderboardEngine.ts';

const open = Date.parse('2026-12-22T16:00:00Z'), refreshed = '2026-12-22T15:00:00Z';
const pick = {rank_index: 1, ticker: 'SPY', company_name: 'SPDR', strategy: 'csp', strike: 95, expiration_date: '2027-01-15', dte: 24,
  mark_price: 1.5, bid: 1.48, ask: 1.52, spread_pct: 2.7, stock_price: 100, day_change_pct: .5, roc_pct: 1.58, annualized_yield_pct: 24,
  days_to_er: null, otm_pct: 5, iv_pct: 25, delta: -.25, delta_source: 'estimated_bs', open_interest: 900, volume: 300, wheel_score: 80,
  earnings_safe: true, reason_summary: '', source: 'Yahoo Delayed', entry_mark: 1.6, entry_at: '2026-12-21T15:00:00Z'} as unknown as Row;
const spot = (price: number) => new Map([['SPY', {symbol: 'SPY', price, asOf: new Date(open).toISOString(), provider: 'Finnhub' as const, isRealtime: true, previousClose: 100}]]);

test('live repricing estimates This Week rows without touching frozen entry or settlement fields', () => {
  const rows = Object.freeze([Object.freeze({...pick})]);
  const out = repriceRows({refreshed_at: refreshed}, {vix: 15}, rows as Row[], spot(102), open);
  assert.equal(out.pricingMode, 'live_estimated');
  assert.equal(out.spotProvider, 'Finnhub');
  assert.equal(out.isStale, true);
  const u = out.updatesByContractKey[contractKey(pick)] as Record<string, number | boolean>;
  assert.equal(u.isEstimated, true);
  assert.ok((u.mark_price as number) < 1.5, 'put loses value as the stock rises');
  assert.ok((u.bid as number) <= (u.mark_price as number) && (u.mark_price as number) <= (u.ask as number));
  assert.ok(Number.isFinite(u.wheel_score as number) && Number.isFinite(u.roc_pct as number));
  assert.ok(Math.abs((u.day_change_pct as number) - 2) < 1e-9, 'day change from the feed previous close');
  for (const key of ['entry_mark', 'exit_mark', 'settlement_source', 'entry_at']) assert.equal(key in u, false);
  assert.equal(rows[0].entry_mark, 1.6);
  // Closed market: last close stands, nothing is estimated.
  const closed = repriceRows({refreshed_at: refreshed}, null, rows as Row[], spot(102), Date.parse('2026-12-22T23:30:00Z'));
  assert.equal(closed.pricingMode, 'delayed');
  assert.deepEqual(closed.updatesByContractKey, {});
  // At most 25 rows per call.
  const many = Array.from({length: 40}, (_, i) => ({...pick, strike: 60 + i})) as Row[];
  assert.ok(Object.keys(repriceRows({refreshed_at: refreshed}, null, many, spot(100), open).updatesByContractKey).length <= LIVE_ROW_LIMIT);
});

import {evaluateContract,daysUntil} from '../src/services/leaderboardEngine.ts';
// @ts-ignore Browser module
import {applyTick} from '../public/components/leaderboardView.js';

const stamp = (offset = 0) => new Date(open + offset).toISOString();
const observed = evaluateContract('SPY',{price:105,quoteAt:stamp(),dataSource:'live'},{
  symbol:'SPY',kind:'PUT',strike:100,expiration:'2027-01-15',multiplier:100,
  bid:1.48,ask:1.52,last:null,iv:.3,delta:-.25,gamma:.04,theta:-.24,vega:null,rho:null,
  quoteAt:stamp(),volume:500,openInterest:900
},'2026-12-24',open,'Alpaca',stamp())!;
const ticks = (row:Row, price=103) => repriceRows({refreshed_at:stamp()},null,[row],spot(price),open);
const tick = (row:Row, price=103) => ticks(row,price).updatesByContractKey[contractKey(row)];

test('live badge requires every quote and retrieval timestamp within the inclusive skew window', () => {
  assert.equal(ticks(observed).pricingMode,'live');
  for(const key of ['option_quote_at','spot_quote_at','retrieved_at'] as const) {
    for(const value of [null,stamp(-180000),stamp(10000),'invalid']) {
      assert.notEqual(ticks({...observed,[key]:value}).pricingMode,'live');
    }
    for(const value of [stamp(-120000),stamp(5000)]) {
      assert.equal(ticks({...observed,[key]:value}).pricingMode,'live');
    }
  }
  assert.notEqual(ticks({...observed,spot_quote_at:null,option_quote_at:null,retrieved_at:null}).pricingMode,'live');
});

test('reported gamma and signed daily theta reach live repricing only in the anchor session', () => {
  const row = {...observed,realtime_feed:false};
  assert.equal(row.greeks_source,'Alpaca');
  const update=tick(row);
  assert.deepEqual([update.mark_price,update.delta],[2.08,-.33]);
  assert.ok(Number.isFinite(update.wheel_score));
  const strict=repriceRows({refreshed_at:stamp()},null,[row],spot(103),open,.30).updatesByContractKey[contractKey(row)];
  assert.deepEqual([strict.delta,strict.wheel_score,strict.roc_pct],[-.33,null,null]);
  assert.equal(tick({...row,option_quote_at:stamp(-3600000)}).mark_price,2.07);
  assert.equal(tick({...row,option_quote_at:stamp(-86400000)}),undefined);
  assert.equal(tick({...row,expiration_date:'2026-12-22'}),undefined);
  assert.equal(tick({...row,bid:0}).bid,0);
  assert.equal(tick({...row,bid:.10,ask:2}),undefined);
  assert.ok(Number(tick(row,60).mark_price)>=40);
});

test('ITM tick clears previous score, yield, spread and cushion tooltip', () => {
  const current={...observed,wheel_score:84,reason_summary:'5% cushion'};
  const update=JSON.parse(JSON.stringify(tick(current,96)));
  const cells=['wheel_score','roc_pct','annualized_yield_pct','spread_pct'].map(field=>({
    dataset:{field,live:'84'},textContent:'84',className:'up',title:field==='wheel_score'?'5% cushion':''
  }));
  const mark={title:'Old quote'};
  applyTick({querySelectorAll:()=>cells,querySelector:()=>mark},current,update);
  for(const cell of cells) {
    assert.equal(update[cell.dataset.field],null);
    assert.equal(cell.textContent,'\u2014');
    assert.equal(cell.className,'muted');
    assert.equal(cell.dataset.live,'');
    assert.equal(cell.title,'');
  }
  assert.equal(mark.title,'');
  assert.equal(current.reason_summary,null);
});

test('earnings offset is an Eastern calendar day count, including across UTC midnight', () => {
  const at='2026-12-21T16:00:00Z', now=Date.parse(at);
  const row={...pick,days_to_er:3};
  assert.equal(daysUntil('2026-12-24',now),3);
  const quotes=spot(102);
  quotes.get('SPY')!.asOf=at;
  const out=repriceRows({refreshed_at:at},null,[row],quotes,now);
  assert.equal(out.updatesByContractKey[contractKey(row)].days_to_er,3);
});
