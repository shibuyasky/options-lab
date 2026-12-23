// Does a higher Wheel Score v2 go with better risk-adjusted outcomes than the old score and than plain yield?
//   node scripts/backtest/score_v2_study.mjs <cache folder> [out.json]
// Daily prices come from Yahoo's public chart endpoint, split-adjusted, as in leaderboardSettlement.ts. A symbol already in the
// folder is not downloaded again: bars_SYMBOL.json holds [[date, open, close], ...] and an index ^X is bars__X.json.
//
// Protocol, fixed before the first run:
// - Entry at the close of each week's first session, expiry the last session on or before Monday + 25 days (the scanner aims at 24 DTE).
//   Puts at 0.10, 0.15, 0.20, 0.25 and 0.30 delta, sold at the bid and held to expiry. Result = (bid - intrinsic) / strike.
// - Each score picks its best strike per ticker (ties: higher yield), then the ten best tickers, equal weight.
// - Primary measure: annualized Sharpe ratio of that weekly basket, v2 minus the other score, on 2020-2026 only.
//   2012-2019 is for choosing. "Better" needs a 97.5% interval above zero (two comparisons). Weeks share prices and contracts
//   overlap about four weeks, so whole weeks are resampled together in blocks of eight.
// - Secondary: mean within-week rank correlation of the score with the result per unit of volatility; mean; worst 5% of weeks.
// - Study A: the Leaderboard universe, premium modelled by Black-Scholes at 20-day realized volatility. It cannot test IV edge.
// - Study B: eleven names with a real Cboe 30-day implied volatility index. Tests IV edge; the strike's own skew is unknown.
// - Added after the first run, because it exposed a flaw in study A: 20-day volatility reverts, real premiums know that, so a
//   ranking by modelled yield was paid for the model's own error. `calibrated` prices on a volatility fitted to the real indices of
//   2012-2019 (ln IV on ln 20-day and ln 252-day volatility) with a put skew of 0.35 per 1.00 delta, the median of 25 real chains
//   in the public Leaderboard on 2026-12-22. Both versions are reported; neither replaces the primary measure.
// - Never tested here: liquidity (spread, open interest and volume are one constant), earnings, gamma, theta and portfolio fit.
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {universe} from '../../src/config/leaderboardUniverse.ts';
import {marketDate} from '../../src/market-date.ts';
import {normalCdf} from '../../src/services/blackScholes.ts';
import {wheelScore} from '../../src/services/wheelScore.ts';
import {scoreContract} from '../../src/services/wheelScoreV2.ts';

const [folder,out] = process.argv.slice(2);
if (!folder) throw Error('Usage: node scripts/backtest/score_v2_study.mjs <cache folder> [out.json]');
const DAY = 86400000, SPREAD = .05, TOP = 10, BLOCK = 8, REPS = 2000, CHECK_FROM = '2020-01-01';
const IV_INDEX = {SPY:'_VIX',QQQ:'_VXN',DIA:'_VXD',GLD:'_GVZ',USO:'_OVX',TLT:'_VXTLT',AAPL:'_VXAPL',AMZN:'_VXAZN',GOOGL:'_VXGOG',GS:'_VXGS',IBM:'_VXIBM'};
for (const name of [...new Set([...Object.keys(universe),...Object.keys(IV_INDEX),...Object.values(IV_INDEX),'_IRX'])]) {
  const file = join(folder,`bars_${name}.json`);
  if (existsSync(file)) continue;
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(name.replace('_','^'))+
    '?interval=1d&events=split&period1=1293840000&period2='+Math.floor(Date.now()/1000);
  const answer = await fetch(url,{headers:{'User-Agent':'Mozilla/5.0'},signal:AbortSignal.timeout(20000)});
  if (!answer.ok) throw Error(name+': Yahoo answered '+answer.status);
  const chart = (await answer.json()).chart.result[0], q = chart.indicators.quote[0];
  writeFileSync(file,JSON.stringify(chart.timestamp.flatMap((t,i)=>q.open[i] > 0 && q.close[i] > 0 ? [[marketDate(t*1000),q.open[i],q.close[i]]] : [])));
  await delay(600); // The feed allows 120 requests a minute.
}
const load = s => { const f = join(folder,`bars_${s}.json`); return existsSync(f) ? JSON.parse(readFileSync(f,'utf8')) : []; };
const mean = xs => xs.reduce((a,b)=>a+b,0)/xs.length;
const sd = xs => { const m = mean(xs); return Math.sqrt(xs.reduce((a,x)=>a+(x-m)**2,0)/(xs.length-1)); };
let seed = 20261222;
const random = () => { seed = seed+0x6D2B79F5|0; let t = Math.imul(seed^seed>>>15,1|seed); t = t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; };

/** The strike and price of a put at this delta, for a stock at 100. */
function putAt(delta, iv, years, rate) {
  const root = iv*Math.sqrt(years);
  let lo = -8, hi = 8; // d1 with N(d1) - 1 = -delta
  for (let i=0;i<60;i++) { const mid = (lo+hi)/2; if (1-normalCdf(mid) > delta) lo = mid; else hi = mid; }
  const d1 = (lo+hi)/2, strike = 100*Math.exp((rate+iv*iv/2)*years-d1*root);
  return {strike,price:strike*Math.exp(-rate*years)*normalCdf(root-d1)-100*normalCdf(-d1)};
}

/** Coefficients of ln IV = a + b ln HV20 + c ln HV252 on the names with a real index, before the checking period. */
function fitVolatility() {
  const xs = [], ys = [];
  for (const rows of contracts(Object.keys(IV_INDEX),{realIv:true}).filter(w=>w[0]<CHECK_FROM).map(w=>w[1]))
    for (const r of rows) if (r.delta === .2) { xs.push([1,Math.log(r.hv),Math.log(r.slow)]); ys.push(Math.log(r.iv)); }
  const m = [0,1,2].map(i=>[...[0,1,2].map(j=>xs.reduce((n,x)=>n+x[i]*x[j],0)),xs.reduce((n,x,k)=>n+x[i]*ys[k],0)]);
  for (let i=0;i<3;i++) for (let j=0;j<3;j++) if (j !== i) { const f = m[j][i]/m[i][i]; for (let k=i;k<4;k++) m[j][k] -= f*m[i][k]; }
  return m.map((row,i)=>row[3]/row[i]);
}

const rates = new Map(load('_IRX').map(b=>[b[0],b[2]/100]));
function contracts(symbols, {realIv = false, fit = null, skew = 0} = {}) {
  const weeks = new Map();
  for (const ticker of symbols) {
    const bars = load(ticker);
    if (bars.length < 300) continue;
    const ivs = realIv ? load(IV_INDEX[ticker]) : null, ivAt = ivs && new Map(ivs.map((b,i)=>[b[0],i]));
    const logs = bars.map((b,i)=>i ? Math.log(b[2]/bars[i-1][2]) : 0), drift = mean(logs.slice(1))*252+sd(logs.slice(1))**2*126;
    for (let i=21;i<bars.length;i++) {
      const [date,,spot] = bars[i], time = Date.parse(date), monday = time-(new Date(time).getUTCDay()+6)%7*DAY;
      if (date < '2012-01-01' || Date.parse(bars[i-1][0]) >= monday) continue; // First session of the week only.
      const end = monday+25*DAY;
      let j = i; while (j+1 < bars.length && Date.parse(bars[j+1][0]) <= end) j++;
      if (Date.parse(bars.at(-1)[0]) < end || j === i) continue;
      const dte = (Date.parse(bars[j][0])-time)/DAY, years = dte/365, hv = sd(logs.slice(i-19,i+1))*Math.sqrt(252), slow = i >= 252 ? sd(logs.slice(i-251,i+1))*Math.sqrt(252) : null, rate = rates.get(date) ?? 0;
      if (fit && !slow) continue;
      let base = fit ? Math.exp(fit[0]+fit[1]*Math.log(hv)+fit[2]*Math.log(slow)) : hv, ivRank = null;
      if (realIv) {
        const at = ivAt.get(date);
        if (at === undefined || at < 252) continue;
        const past = ivs.slice(at-252,at).map(b=>b[2]), low = Math.min(...past), high = Math.max(...past);
        base = ivs[at][2]/100; ivRank = Math.min(100,Math.max(0,100*(ivs[at][2]-low)/(high-low)));
      }
      if (!(hv > .01) || !(base > .01)) continue;
      const stop = 100*bars[j][2]/spot, flat = stop*Math.exp((rate-drift)*years);
      for (const delta of [.1,.15,.2,.25,.3]) {
        const iv = base*(1+skew*(.5-delta)), {strike,price} = putAt(delta,iv,years,rate), bid = price*(1-SPREAD/2), ask = price*(1+SPREAD/2);
        if (bid < .05) continue;
        const input = {kind:'PUT',strike,spot:100,dte,bid,ask,delta:-delta,iv,openInterest:500,volume:100,earningsExempt:true,today:date};
        const v2 = scoreContract(input), full = realIv ? scoreContract({...input,ivRank,hv}) : v2;
        const old = wheelScore({absDelta:delta,return30dPct:100*bid/strike*30/dte,spreadPct:100*SPREAD,openInterest:500,volume:100}).score;
        const row = {ticker,delta,iv,hv,slow,yield:bid/strike/dte,v2:v2.wheelScore,full:full.wheelScore,old,ivEdge:full.factorBreakdown.ivEdge.score,
          yieldFactor:v2.factorBreakdown.yield.score,safety:v2.factorBreakdown.safetyPop.score,
          roc:100*(bid-Math.max(0,strike-stop))/strike,rocFlat:100*(bid-Math.max(0,strike-flat))/strike};
        row.unit = row.roc/(iv*Math.sqrt(years));
        const week = new Date(monday).toISOString().slice(0,10);
        weeks.has(week) ? weeks.get(week).push(row) : weeks.set(week,[row]);
      }
    }
  }
  return [...weeks].sort((a,b)=>a[0].localeCompare(b[0]));
}

function basket(rows, key, field, top) {
  const best = new Map(), beats = (a,b) => a[key]-b[key] || a.yield-b.yield;
  for (const r of rows) if (!best.has(r.ticker) || beats(r,best.get(r.ticker)) > 0) best.set(r.ticker,r);
  return mean([...best.values()].sort((a,b)=>beats(b,a)).slice(0,top).map(r=>r[field]));
}
function ranks(xs) {
  const order = xs.map((x,i)=>[x,i]).sort((a,b)=>a[0]-b[0]), result = [];
  for (let i=0;i<order.length;) { let j = i; while (j < order.length && order[j][0] === order[i][0]) j++; for (let k=i;k<j;k++) result[order[k][1]] = (i+j-1)/2; i = j; }
  return result;
}
function correlation(a, b) {
  const x = ranks(a), y = ranks(b), mx = mean(x), my = mean(y);
  let xy = 0, xx = 0, yy = 0;
  for (let i=0;i<x.length;i++) { xy += (x[i]-mx)*(y[i]-my); xx += (x[i]-mx)**2; yy += (y[i]-my)**2; }
  return xx && yy ? xy/Math.sqrt(xx*yy) : 0;
}
const sharpe = xs => mean(xs)/sd(xs)*Math.sqrt(365/25);
/** Interval of f over weeks, resampling blocks of whole weeks. `f` gets a list of week indices. */
function interval(n, f, level = .95) {
  const stats = Array.from({length:REPS},()=>{
    const pick = [];
    while (pick.length < n) { const start = Math.floor(random()*n); for (let k=0;k<BLOCK && pick.length<n;k++) pick.push((start+k)%n); }
    return f(pick);
  }).sort((a,b)=>a-b);
  return [stats[Math.floor(REPS*(1-level)/2)],stats[Math.ceil(REPS*(1+level)/2)-1]].map(x=>+x.toFixed(3));
}
const stat = (series, f, level) => ({value:+f(series).toFixed(3),interval:interval(series.length,p=>f(p.map(i=>series[i])),level)});

function report(weeks, keys, challenger, top) {
  const periods = {choosing:weeks.filter(w=>w[0]<CHECK_FROM),checking:weeks.filter(w=>w[0]>=CHECK_FROM)};
  return Object.fromEntries(Object.entries(periods).map(([name,list])=>{
    list = list.filter(w=>new Set(w[1].map(r=>r.ticker)).size >= top*1.5);
    if (list.length < 60) return [name,{weeks:list.length,note:'too few weeks'}];
    const measure = field => {
      const series = Object.fromEntries(keys.map(k=>[k,list.map(w=>basket(w[1],k,field,top))]));
      const against = Object.fromEntries(keys.filter(k=>k!==challenger).map(k=>[k,{difference:+(sharpe(series[challenger])-sharpe(series[k])).toFixed(3),
        interval975:interval(list.length,p=>sharpe(p.map(i=>series[challenger][i]))-sharpe(p.map(i=>series[k][i])),.975)}]));
      return {series,against};
    };
    const {series,against} = measure('roc');
    const tail = xs => { const s = [...xs].sort((a,b)=>a-b); return mean(s.slice(0,Math.ceil(s.length*.05))); };
    return [name,{from:list[0][0],to:list.at(-1)[0],weeks:list.length,contracts:list.reduce((n,w)=>n+w[1].length,0),independentPeriods:Math.floor(list.length/4),
      scores:Object.fromEntries(keys.map(k=>[k,{sharpe:stat(series[k],sharpe),meanRocPct:+mean(series[k]).toFixed(3),worst5Pct:+tail(series[k]).toFixed(2),
        winRatePct:+(100*mean(series[k].map(x=>+(x>0)))).toFixed(1),rankCorrelation:stat(list.map(w=>correlation(w[1].map(r=>r[k]),w[1].map(r=>r.unit))),mean)}])),
      sharpeDifference:against,sharpeDifferenceWithoutTrend:measure('rocFlat').against}];
  }));
}
const gated = weeks => weeks.map(([w,rows])=>[w,rows.filter(r=>r.old>=65)]).filter(w=>w[1].length);
/** Rank correlation of one factor with the result per unit of volatility, week by week. */
const factorCheck = (weeks, key, rows = r=>r) => Object.fromEntries([['choosing',w=>w[0]<CHECK_FROM],['checking',w=>w[0]>=CHECK_FROM]].map(([name,keep])=>
  [name,stat(weeks.filter(keep).map(w=>rows(w[1])).filter(r=>r.length>=5).map(r=>correlation(r.map(x=>x[key]),r.map(x=>x.unit))),mean)]));

const names = Object.keys(universe), indexed = Object.keys(IV_INDEX), SKEW = .35;
const a = contracts(names), b = contracts(indexed,{realIv:true}), fit = fitVolatility(), a2 = contracts(names,{fit,skew:SKEW});
const result = {generated:new Date().toISOString().slice(0,10),
  modelledPremium:{all:report(a,['v2','old','yield'],'v2',TOP),gatePassers:report(gated(a),['v2','old','yield'],'v2',5),
    factors:{yield:factorCheck(a,'yieldFactor'),safetyPop:factorCheck(a,'safety')}},
  calibrated:{fit,skew:SKEW,all:report(a2,['v2','old','yield'],'v2',TOP),gatePassers:report(gated(a2),['v2','old','yield'],'v2',5),
    realIndexIv:report(contracts(indexed,{realIv:true,skew:SKEW}),['full','v2','old','yield'],'full',3)},
  realIndexIv:{all:report(b,['full','v2','old','yield'],'full',3),
    // One strike per name, so only the volatility reading differs.
    factors:{ivEdge:factorCheck(b,'ivEdge',r=>r.filter(x=>x.delta===.2))}}};
console.log(JSON.stringify(result,null,1));
if (out) writeFileSync(out,JSON.stringify(result,null,1)+'\n');
