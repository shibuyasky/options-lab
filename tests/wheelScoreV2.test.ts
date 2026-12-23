import test from 'node:test';
import assert from 'node:assert/strict';
import {explainLeaderboardRow,FACTOR_WEIGHTS,scoreContract} from '../src/services/wheelScoreV2.ts';
import type {FactorKey,ScoreInput,WheelScoreV2} from '../src/services/wheelScoreV2.ts';
import {evaluateContract} from '../src/services/leaderboardEngine.ts';
import {scanPortfolio} from '../src/services/strategyScanner.ts';

// Expected values come from docs/obsidian/06-v64-Swarm-Contracts.md, section 1.
const put:ScoreInput = {kind:'PUT',strike:95,spot:100,dte:30,bid:1.5,ask:1.53,delta:-.25,iv:.3,
  openInterest:5000,volume:2000,today:'2026-12-16'};
const call:ScoreInput = {...put,kind:'CALL',strike:105,delta:.25};
const roomy = {equity:500_000,tickerExposure:0,freeCash:300_000,openPutCollateral:0};
const score = (input:ScoreInput) => scoreContract(input).wheelScore;
const keys:FactorKey[] = ['yield','ivEdge','safetyPop','liquidity','portfolioFit'];
const near = (actual:number|null, expected:number, tolerance = 1e-6) =>
  assert.ok(actual !== null && Math.abs(actual-expected) <= tolerance, `${actual} is not ${expected}`);

/** Every number anywhere in the result is finite. */
function clean(value:unknown, path = 'result'):void {
  if (typeof value === 'number') assert.ok(Number.isFinite(value), path+' is '+value);
  else if (typeof value === 'string') assert.doesNotMatch(value, /NaN|Infinity|undefined/, path);
  else if (value && typeof value === 'object') for (const [key,entry] of Object.entries(value)) clean(entry,path+'.'+key);
}
function valid(result:WheelScoreV2) {
  clean(result);
  assert.equal(result.version, 2);
  assert.ok(Number.isInteger(result.wheelScore) && result.wheelScore >= 0 && result.wheelScore <= 100, 'score '+result.wheelScore);
  for (const key of keys) assert.ok(result.factorBreakdown[key].score >= 0 && result.factorBreakdown[key].score <= 100, key);
}

const grid:ScoreInput[] = [];
for (const kind of ['PUT','CALL'] as const) for (const distance of [.01,.05,.12]) for (const dte of [1,7,30,45,90])
  for (const iv of [.12,.35,.9]) for (const bid of [.1,.8,2.5]) for (const portfolio of [null,roomy])
    grid.push({kind,strike:kind === 'PUT' ? 100*(1-distance) : 100*(1+distance),spot:100,dte,bid,ask:bid*1.02,
      delta:kind === 'PUT' ? -.2 : .2,iv,openInterest:800,volume:200,portfolio,today:'2026-12-16'});

test('weights are 25/20/25/20/10 and the score is their weighted mean', () => {
  assert.deepEqual({...FACTOR_WEIGHTS}, {yield:.25,ivEdge:.2,safetyPop:.25,liquidity:.2,portfolioFit:.1});
  for (const input of grid) {
    const r = scoreContract(input), f = r.factorBreakdown;
    valid(r);
    if (r.disqualified.length) continue;
    const base = .25*f.yield.score+.2*f.ivEdge.score+.25*f.safetyPop.score+.2*f.liquidity.score;
    // Without a portfolio the other four weights are renormalised over 0.90.
    const mean = input.portfolio ? base+.1*f.portfolioFit.score : base/.9;
    assert.equal(f.portfolioFit.known, !!input.portfolio);
    assert.ok(Math.abs(r.wheelScore-mean) <= 1, `${r.wheelScore} against ${mean}`);
  }
});

test('unknown IV context is a counted neutral 50, and missing liquidity earns nothing', () => {
  const r = scoreContract(put);
  assert.deepEqual([r.factorBreakdown.ivEdge.score,r.factorBreakdown.ivEdge.known], [50,false]);
  assert.equal(scoreContract({...put,ivRank:50}).factorBreakdown.ivEdge.known, true);
  const none = scoreContract({...put,bid:null,ask:null,openInterest:null,volume:null});
  assert.equal(none.factorBreakdown.liquidity.score, 0);
  const full = r.factorBreakdown.liquidity.score;
  for (const change of [{openInterest:null},{volume:null}]) assert.ok(scoreContract({...put,...change}).factorBreakdown.liquidity.score < full);
});

test('a wider spread never raises the score', () => {
  for (const input of grid) {
    let last = Infinity;
    for (const spread of [0,.01,.03,.05,.1,.15,.2,.24,.26,.4,1]) {
      // Spread as a share of mid with the bid held: ask = bid * (2 + s) / (2 - s).
      const now = score({...input,ask:input.bid!*(2+spread)/(2-spread)});
      assert.ok(now <= last, JSON.stringify({input,spread,last,now}));
      last = now;
    }
  }
});

test('an earnings date inside the contract never raises the score', () => {
  for (const input of grid.filter(i => i.dte >= 7)) {
    const inside = scoreContract({...input,earningsDate:'2026-12-18'}), after = scoreContract({...input,earningsDate:'2027-06-18'});
    assert.equal(inside.earningsWarning.status, 'overlap');
    assert.equal(inside.earningsWarning.daysTo, 2);
    assert.equal(after.earningsWarning.status, 'clear');
    assert.ok(inside.wheelScore <= after.wheelScore && inside.wheelScore <= score(input), JSON.stringify(input));
  }
  // Same calendar: expiry day itself still overlaps (30 DTE from 16 December is 15 January); the day after is clear.
  assert.equal(scoreContract({...put,earningsDate:'2027-01-15'}).earningsWarning.status, 'overlap');
  assert.equal(scoreContract({...put,earningsDate:'2027-01-16'}).earningsWarning.status, 'clear');
  assert.equal(scoreContract(put).earningsWarning.status, 'unknown');
  assert.equal(scoreContract({...put,earningsExempt:true}).earningsWarning.status, 'exempt');
  assert.ok(score({...put,earningsDate:'2027-01-08'}) < score({...put,earningsDate:'2027-06-18'}), 'the trap costs points on a good contract');
});

test('a zero or missing bid never raises the score', () => {
  for (const input of grid) for (const bid of [0,null]) assert.ok(score({...input,bid}) <= score(input), JSON.stringify(input));
});

test('a better probability of profit never lowers the score', () => {
  for (const input of grid) {
    let last = -1, pop = -1;
    // No IV, so the probability can only come from delta.
    for (const delta of [.6,.5,.4,.3,.25,.2,.15,.1,.05]) {
      const r = scoreContract({...input,iv:null,delta:input.kind === 'PUT' ? -delta : delta});
      assert.ok(r.metrics.pop! > pop, 'POP follows delta');
      assert.ok(r.wheelScore >= last, JSON.stringify({input,delta,last,now:r.wheelScore}));
      last = r.wheelScore; pop = r.metrics.pop!;
    }
  }
});

test('a better IV edge never lowers the score', () => {
  for (const input of grid) {
    let last = -1;
    for (const hv of [1.5,1.1,1,.9,.7,.4]) {        // Falling realised volatility, same implied: a growing edge.
      const now = score({...input,hv:input.iv!*hv});
      assert.ok(now >= last, JSON.stringify({input,hv,last,now}));
      last = now;
    }
    last = -1;
    for (const ivRank of [0,10,20,30,40,50,60,70]) {
      const now = score({...input,ivRank});
      assert.ok(now >= last, JSON.stringify({input,ivRank,last,now}));
      last = now;
    }
  }
  assert.ok(score({...put,hv:.2}) > score({...put,hv:.45}), 'the edge is visible on a good contract');
});

test('every disqualifier caps the score at 44, and the limits themselves pass', () => {
  assert.ok(score(put) > 60 && score(call) > 60, 'the base contracts are good enough for the cap to matter');
  assert.deepEqual(scoreContract(put).disqualified, []);
  const floor = {...roomy,strikeFloor:106,coverable:true};
  const cases:[string,ScoreInput][] = [
    ['0 DTE',{...put,dte:0}],
    ['no bid',{...put,bid:null}],
    ['zero bid',{...put,bid:0}],
    ['bid under 0.05',{...put,bid:.04,ask:.04}],
    ['spread over 25%',{...put,bid:1.5,ask:1.94}],            // 0.44 / 1.72 = 25.6%
    ['crossed',{...put,bid:1.5,ask:1.4}],
    ['no ask',{...put,ask:null}],                            // Or an unknown ask would beat a 26% spread
    ['put in the money',{...put,strike:101,delta:-.3}],
    ['call in the money',{...call,strike:99,delta:.3}],
    ['call under the FIFO floor',{...call,portfolio:floor}],
    ['not coverable',{...call,portfolio:{...roomy,coverable:false}}],
  ];
  for (const [name,input] of cases) {
    const r = scoreContract(input);
    valid(r);
    assert.ok(r.disqualified.length, name+' is named');
    assert.ok(r.wheelScore <= 44, name+' scored '+r.wheelScore);
  }
  for (const [name,input] of [
    ['bid of exactly 0.05',{...put,bid:.05,ask:.05}],
    ['spread of exactly 25%',{...put,bid:1.75,ask:2.25}],      // 0.50 / 2.00
    ['25% that rounds up in binary',{...put,bid:.35,ask:.45}], // 0.10 / 0.40
    ['call on the FIFO floor',{...call,strike:106,portfolio:floor}],
  ] as [string,ScoreInput][]) assert.deepEqual(scoreContract(input).disqualified, [], name);
});

test('in the money: yield and OTM distance are null, never zero or negative', () => {
  for (const input of [{...put,strike:110},{...call,strike:90},{...put,strike:100.01}]) {
    const {metrics} = scoreContract(input);
    assert.deepEqual([metrics.otmPct,metrics.annualizedPct,metrics.termPct], [null,null,null]);
  }
});

test('metrics match hand-worked numbers', () => {
  const {metrics:m} = scoreContract(put);
  near(m.termPct, 100*1.5/95);                             // 1.5789% of the reserved strike
  near(m.annualizedPct, 100*1.5/95*365/30, .02);           // 19.21%
  near(m.breakeven, 93.5);
  near(m.cushionPct, 6.5);                                 // (100 - 93.5) / 100
  near(m.otmPct, 5);
  near(m.spreadPct, 100*.03/1.515);                        // 1.9802%
  near(scoreContract(call).metrics.termPct, 1.5);          // A call uses the $100 share value
  near(scoreContract(call).metrics.otmPct, 5);
  // ln(100/95) = .051293, sigma*sqrt(30/365) = .086007. Finishing over the strike: N(.5534) = .710; over break-even 93.5: N(.7385) = .770.
  // A rate up to 5% adds under .015. Whichever definition is used, POP has to land in this band.
  const unit = m.pop! > 1 ? 100 : 1;
  assert.ok(m.pop!/unit > .70 && m.pop!/unit < .79, 'POP '+m.pop);
  // Reflection: touching the strike is about twice as likely as finishing past it (2 * .29 = .58).
  assert.ok(m.probTouch!/unit > .50 && m.probTouch!/unit < .62, 'touch '+m.probTouch);
  const fallback = scoreContract({...put,iv:null}).metrics;
  near(fallback.pop!/unit, .75);                           // 1 - |delta|
  near(fallback.probTouch!/unit, .5);                      // 2 * |delta|
  assert.match(JSON.stringify(scoreContract(put)), /est/i, 'probabilities are labelled as estimates');
});

test('POP and touch agree with simulated prices, also for high volatility and one day left', () => {
  let seed = 64;
  const random = () => (seed = seed*16807%2147483647)/2147483647;
  for (const [kind,strike,dte,iv] of [['PUT',95,30,.3],['CALL',105,30,.3],['PUT',98,1,.4],['CALL',110,45,3],['PUT',99,180,.05],['CALL',103,180,.05]] as const) {
    const side = kind === 'PUT' ? 1 : -1, years = dte/365, root = iv*Math.sqrt(years), drift = (.04-iv*iv/2)*years, gap = Math.log(strike/100), paths = 60_000;
    let kept = 0, touched = 0;
    for (let i=0;i<paths;i++) {
      const move = drift+root*Math.sqrt(-2*Math.log(random()))*Math.cos(2*Math.PI*random());
      kept += Number(side*(100*Math.exp(move)-(strike-side)) > 0); // Break-even with a $1 bid.
      // Ended past the strike, or crossed it on the way (Brownian bridge between the two ends).
      touched += side*(move-gap) <= 0 ? 1 : Math.exp(-2*gap*(gap-move)/root**2);
    }
    const {metrics} = scoreContract({...put,kind,strike,dte,iv,bid:1,ask:1.02});
    near(metrics.pop, kept/paths, .01);
    near(metrics.probTouch, touched/paths, .01);
  }
});

test('hostile input never throws or leaks NaN', () => {
  const bad = [NaN,Infinity,-Infinity,-1,0,null,undefined,'','x','1e999',{},[]] as unknown[];
  for (const key of Object.keys({...put,gamma:0,theta:0,collateral:0,ivRank:0,hv:0,chainMedianIv:0,putSkew:0,earningsDate:'',exDividendDate:'',dividend:0,contracts:1})) {
    for (const value of bad) for (const base of [put,call]) valid(scoreContract({...base,[key]:value} as ScoreInput));
  }
  for (const value of bad) valid(scoreContract({...call,portfolio:{equity:value,tickerExposure:value,freeCash:value,openPutCollateral:value,strikeFloor:value,coverable:value}} as ScoreInput));
  valid(scoreContract({} as ScoreInput));
});

const time = Date.parse('2026-12-16T17:00Z');
test('a stored leaderboard row rebuilds its own score, and an older formula gives no explanation', () => {
  const base = {symbol:'X',kind:'PUT' as const,bid:1.8,ask:1.9,strike:90,expiration:'2027-01-15',multiplier:100,
    delta:-.21 as number|null,volume:310 as number|null,openInterest:600 as number|null,iv:.37 as number|null,gamma:.03,theta:-.04,vega:null,rho:null,last:null};
  for (const [ticker,change,earnings] of [['NVDA',{},null],['NVDA',{},'2027-01-08'],['NVDA',{},'2027-02-20'],['NVDA',{},'2027-01-15'],['SPY',{},null],['NVDA',{ask:3},null],
    ['NVDA',{kind:'CALL',strike:110,delta:.2},null],['NVDA',{iv:null},null],['NVDA',{openInterest:null,volume:null},null]] as const) {
    const row = evaluateContract(ticker,{price:100,previousClose:99},{...base,...change},earnings,time,'Tradier');
    assert.ok(row, JSON.stringify(change));
    // Through JSON, and with bigint and numeric columns as text, the way Postgres returns them.
    for (const stored of [JSON.parse(JSON.stringify(row)),{...row,open_interest:row.open_interest === null ? null : String(row.open_interest),strike:String(row.strike)}]) {
      const explained = explainLeaderboardRow(stored);
      assert.equal(explained?.wheelScore, row.wheel_score, ticker+JSON.stringify(change)+earnings);
      assert.deepEqual([explained!.factorBreakdown.ivEdge.known,explained!.factorBreakdown.ivEdge.score], [false,50], 'the row stores no IV context');
      assert.equal(explained!.earningsWarning.status, ticker === 'SPY' ? 'exempt' : earnings === null ? 'unknown' : earnings <= '2027-01-15' ? 'overlap' : 'clear');
    }
    assert.equal(explainLeaderboardRow({...row,wheel_score:row.wheel_score-1}), null);
  }
  for (const broken of [{},{wheel_score:50},{expiration_date:'nope',dte:3}]) assert.equal(explainLeaderboardRow(broken), null);
});

test('the scanner carries the v2 score and sorts by it for the wheel template only', () => {
  const option = (symbol:string, strike:number, bid:number, openInterest:number, expiration = '2027-01-15') => ({symbol,underlying:'XYZ',kind:'PUT' as const,strike,expiration,
    bid,ask:bid*1.02,last:null,quoteAt:'2026-12-16T17:00:00Z',impliedVolatility:.35,openInterest,volume:300,contractSize:100,
    greeks:{delta:-(strike-70)/100,gamma:.02,theta:-.03,vega:.1,rho:0,asOf:'2026-12-16T17:00:00Z'}});
  const contracts = [option('A',80,.4,500),option('B',85,.9,90),option('C',90,1.6,900),option('D',95,2.8,60),option('E',88,1.3,5000,'2027-01-08')];
  const chain = {available:true,source:'reported',symbol:'XYZ',underlying:{symbol:'XYZ',price:100},contracts} as unknown as Parameters<typeof scanPortfolio>[0];
  const synced = '2026-12-16T16:59:00Z';
  const accounts = [{account_id:'a',synced_at:synced,account:{name:'A',dataFreshness:{positionsAsOf:synced,balancesAsOf:synced}},positions:[],
    balances:[{currency:'USD',cash:'50000',buyingPower:'50000',netValue:'50000'}]}] as unknown as Parameters<typeof scanPortfolio>[1];
  const wheel = scanPortfolio(chain,accounts,'wheel','PUT',time).candidates;
  assert.ok(wheel.length >= 3, 'enough candidates to have an order: '+wheel.length);
  const scores = wheel.map(c => c.wheel.wheelScore);
  assert.deepEqual(scores, [...scores].sort((a,b) => b-a));
  const income = scanPortfolio(chain,accounts,'maximum-income','PUT',time).candidates;
  assert.deepEqual(income.map(c => c.score), income.map(c => c.score).sort((a,b) => b-a), 'another template keeps its own order');
  assert.ok(income.every(c => c.wheel.version === 2));
});
