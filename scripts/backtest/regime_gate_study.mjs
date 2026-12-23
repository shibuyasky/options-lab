// Does pausing new cash-secured puts help while credit weakens but stocks still look strong ("credit divergence")?
//   node scripts/backtest/regime_gate_study.mjs <cache folder> [out.json]
//
// Protocol, fixed before the first run:
// - Account: half SPY, half QQQ, rebalanced daily. In each, the first session of a week sells a 0.25-delta put with a quarter of
//   the equity as collateral, expiring the last session on or before Monday + 25 days, held to expiry and settled in cash. So up to
//   four puts are open. All cash earns the 13-week T-bill rate. Balances are marked every day.
// - Premium: Black-Scholes on the real Cboe index (VIX for SPY, VXN for QQQ) with a put skew of 0.35 per 1.00 delta, the figure from
//   score_v2_study.mjs. Sold at the bid: 5% spread, repeated at 10%. No commission.
// - Gate: at the PREVIOUS close, HYG/IEF (total return) is below its N-day average while SPY is above its own. Gated weeks open no
//   new put; open puts run on. N is chosen from 20, 50, 100 on 2012-2019 by Sharpe ratio, then tested once on 2020 onward.
// - PASS needs all of these on 2020 onward, at both spreads:
//   1. Sharpe ratio over T-bills minus the ungated account's: 95% interval above zero (days resampled in blocks of 40).
//   2. Smaller maximum drawdown than the ungated account.
//   3. Against the same pauses moved to other weeks (every circular shift of 8 weeks or more): Sharpe above 95% of them and a
//      drawdown smaller than their median. This separates timing from simply trading less.
// - Context only, never a pass: credit weak on its own, SPY below its 200-day average, VIX above VIX3M.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {marketDate} from '../../src/market-date.ts';
import {normalCdf} from '../../src/services/blackScholes.ts';

const DAY = 86400000, DELTA = .25, SKEW = .35, BLOCK = 40, REPS = 2000, MIN_SHIFT = 8, SPLIT = '2020-01-01';
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = xs => { const m = mean(xs); return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1)); };

export function putPrice(spot, strike, iv, years, rate) {
  if (years <= 0) return Math.max(0, strike - spot);
  const root = iv * Math.sqrt(years), d1 = (Math.log(spot / strike) + (rate + iv * iv / 2) * years) / root;
  return strike * Math.exp(-rate * years) * normalCdf(root - d1) - spot * normalCdf(-d1);
}
export function strikeAt(delta, spot, iv, years, rate) {
  let lo = -8, hi = 8; // d1 with N(d1) - 1 = -delta
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (1 - normalCdf(mid) > delta) lo = mid; else hi = mid; }
  return spot * Math.exp((rate + iv * iv / 2) * years - lo * iv * Math.sqrt(years));
}
/** True where the value sits below (or, with `above`, over) its own n-day average, both ending at that day's close. */
export const versusAverage = (xs, n, above = false) => xs.map((x, i) => i >= n - 1 && (above ? x > mean(xs.slice(i - n + 1, i + 1)) : x < mean(xs.slice(i - n + 1, i + 1))));
const both = (a, b) => a.map((x, i) => x && b[i]);

/** Index of the first session of each week, and of the session each of its puts expires on. */
export function weekly(dates) {
  const time = dates.map(d => Date.parse(d)), monday = time.map(t => t - (new Date(t).getUTCDay() + 6) % 7 * DAY), weeks = [];
  for (let i = 1; i < dates.length; i++) {
    if (monday[i] === monday[i - 1]) continue;
    const end = monday[i] + 25 * DAY;
    if (time.at(-1) < end) break;
    let j = i; while (j + 1 < dates.length && time[j + 1] <= end) j++;
    weeks.push({entry: i, expiry: j});
  }
  return weeks;
}

/** Daily returns of one underlying's put ladder. `paused[k]` skips week k. */
export function ladder({dates, spot, vol, rate}, weeks, paused, spread) {
  const opens = new Map(weeks.map((w, k) => [w.entry, k])), returns = [0];
  let cash = 1, equity = 1, puts = [];
  for (let i = 1; i < dates.length; i++) {
    const days = (Date.parse(dates[i]) - Date.parse(dates[i - 1])) / DAY;
    cash *= 1 + rate[i - 1] * days / 365;
    const worth = p => p.size * putPrice(spot[i], p.strike, vol[i] * p.skew, (Date.parse(dates[p.expiry]) - Date.parse(dates[i])) / DAY / 365, rate[i]);
    for (const p of puts) if (p.expiry === i) cash -= worth(p);
    puts = puts.filter(p => p.expiry > i);
    const k = opens.get(i);
    if (k !== undefined && !paused[k]) {
      const years = (Date.parse(dates[weeks[k].expiry]) - Date.parse(dates[i])) / DAY / 365, skew = 1 + SKEW * (.5 - DELTA);
      const strike = strikeAt(DELTA, spot[i], vol[i] * skew, years, rate[i]);
      const size = (cash - puts.reduce((n, p) => n + worth(p), 0)) / 4 / strike;
      cash += size * putPrice(spot[i], strike, vol[i] * skew, years, rate[i]) * (1 - spread / 2);
      puts.push({strike, size, skew, expiry: weeks[k].expiry});
    }
    const now = cash - puts.reduce((n, p) => n + worth(p), 0);
    returns.push(now / equity - 1);
    equity = now;
  }
  return returns;
}

export function maxDrawdown(returns) {
  let value = 1, peak = 1, worst = 0;
  for (const r of returns) { value *= 1 + r; peak = Math.max(peak, value); worst = Math.max(worst, 1 - value / peak); }
  return worst;
}
const sharpe = excess => mean(excess) / sd(excess) * Math.sqrt(252);

async function main() {
  const [folder, out] = process.argv.slice(2);
  if (!folder) throw Error('Usage: node scripts/backtest/regime_gate_study.mjs <cache folder> [out.json]');
  const names = ['SPY', 'QQQ', 'HYG', 'IEF', '_VIX', '_VXN', '_VIX3M', '_IRX'], raw = {};
  for (const name of names) {
    const file = join(folder, `gate_${name}.json`);
    if (!existsSync(file)) {
      const answer = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(name.replace('_', '^')) +
        '?interval=1d&events=div,splits&period1=1262304000&period2=' + Math.floor(Date.now() / 1000), {headers: {'User-Agent': 'Mozilla/5.0'}, signal: AbortSignal.timeout(20000)});
      if (!answer.ok) throw Error(name + ': Yahoo answered ' + answer.status);
      const chart = (await answer.json()).chart.result[0], close = chart.indicators.quote[0].close, adjusted = chart.indicators.adjclose[0].adjclose;
      // Today's bar may still be moving, so it is left out.
      writeFileSync(file, JSON.stringify(chart.timestamp.flatMap((t, i) => close[i] > 0 && marketDate(t * 1000) < marketDate(Date.now()) ? [[marketDate(t * 1000), [close[i], adjusted[i]]]] : [])));
    }
    raw[name] = new Map(JSON.parse(readFileSync(file, 'utf8')));
  }
  const dates = [...raw.SPY.keys()].filter(d => ['QQQ', 'HYG', 'IEF'].every(s => raw[s].has(d)));
  // An index with no value for a session keeps the last one known.
  const series = (name, field) => { let last = null; return dates.map(d => last = raw[name].get(d)?.[field] ?? last); };
  const spy = series('SPY', 0), ief = series('IEF', 1), credit = series('HYG', 1).map((x, i) => x / ief[i]);
  const vix = series('_VIX', 0), vix3m = series('_VIX3M', 0), rate = series('_IRX', 0).map(x => x / 100);
  const markets = [['SPY', '_VIX'], ['QQQ', '_VXN']].map(([s, v]) => ({dates, spot: series(s, 0), vol: series(v, 0).map(x => x / 100), rate}));

  const gates = {...Object.fromEntries([20, 50, 100].map(n => ['divergence' + n, both(versusAverage(credit, n), versusAverage(spy, n, true))])),
    creditWeak50: versusAverage(credit, 50), belowTrend200: versusAverage(spy, 200), vixInverted: vix.map((x, i) => x > vix3m[i])};
  const cut = (from, to) => { const a = dates.findIndex(d => d >= from), b = to ? dates.findIndex(d => d >= to) : dates.length; return [a, b]; };
  const periods = {choosing: cut('2012-01-01', SPLIT), checking: cut(SPLIT)};

  /** The account over one period, started fresh, with the gate read at the close before each entry. */
  function account([a, b], spread) {
    const part = markets.map(m => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.slice(a, b)]))), weeks = weekly(part[0].dates);
    const cashReturn = part[0].dates.map((d, i, ds) => i ? part[0].rate[i - 1] * (Date.parse(d) - Date.parse(ds[i - 1])) / DAY / 365 : 0);
    const play = paused => { const [x, y] = part.map(m => ladder(m, weeks, paused, spread)); return x.map((r, i) => (r + y[i]) / 2); };
    const flags = gate => weeks.map(w => gate[a + w.entry - 1]);
    const excess = returns => returns.map((r, i) => r - cashReturn[i]);
    const summary = returns => ({sharpe: +sharpe(excess(returns)).toFixed(3), maxDrawdownPct: +(100 * maxDrawdown(returns)).toFixed(2),
      annualPct: +(100 * (returns.reduce((v, r) => v * (1 + r), 1) ** (365 * DAY / (Date.parse(part[0].dates.at(-1)) - Date.parse(part[0].dates[0]))) - 1)).toFixed(2)});
    return {weeks, play, flags, excess, summary, from: part[0].dates[0], to: part[0].dates.at(-1), tbill: summaryOf(cashReturn, part[0].dates)};
  }
  const summaryOf = (returns, ds) => +(100 * (returns.reduce((v, r) => v * (1 + r), 1) ** (365 * DAY / (Date.parse(ds.at(-1)) - Date.parse(ds[0]))) - 1)).toFixed(2);

  const choosing = account(periods.choosing, .05);
  const table = acc => ({from: acc.from, to: acc.to, weeks: acc.weeks.length, tbillPct: acc.tbill, ungated: acc.summary(acc.play(acc.weeks.map(() => false))),
    gates: Object.fromEntries(Object.entries(gates).map(([name, gate]) => { const f = acc.flags(gate); return [name, {pausedWeeks: f.filter(Boolean).length, ...acc.summary(acc.play(f))}]; }))});
  const chosenTable = table(choosing);
  const chosen = ['divergence20', 'divergence50', 'divergence100'].sort((x, y) => chosenTable.gates[y].sharpe - chosenTable.gates[x].sharpe)[0];

  let seed = 20261222;
  const random = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  function check(spread) {
    const acc = account(periods.checking, spread), f = acc.flags(gates[chosen]), open = acc.play(f.map(() => false)), gated = acc.play(f);
    const a = acc.excess(gated), b = acc.excess(open), n = a.length;
    const differences = Array.from({length: REPS}, () => {
      const pick = [];
      while (pick.length < n) { const s = Math.floor(random() * n); for (let k = 0; k < BLOCK && pick.length < n; k++) pick.push((s + k) % n); }
      return sharpe(pick.map(i => a[i])) - sharpe(pick.map(i => b[i]));
    }).sort((x, y) => x - y);
    const shifts = [];
    for (let s = MIN_SHIFT; s <= f.length - MIN_SHIFT; s++) shifts.push(acc.summary(acc.play(f.map((_, k) => f[(k + s) % f.length]))));
    const mine = acc.summary(gated), none = acc.summary(open), drawdowns = shifts.map(x => x.maxDrawdownPct).sort((x, y) => x - y);
    const interval = [differences[Math.floor(REPS * .025)], differences[Math.ceil(REPS * .975) - 1]].map(x => +x.toFixed(3));
    const beaten = shifts.filter(x => x.sharpe < mine.sharpe).length / shifts.length, median = drawdowns[Math.floor(drawdowns.length / 2)];
    const passes = {sharpeInterval: interval[0] > 0, drawdown: mine.maxDrawdownPct < none.maxDrawdownPct, timing: beaten > .95 && mine.maxDrawdownPct < median};
    return {spread, sharpeDifference: +(mine.sharpe - none.sharpe).toFixed(3), interval95: interval, shifts: shifts.length, shiftsBeatenPct: +(100 * beaten).toFixed(1),
      medianShiftDrawdownPct: median, passes, pass: Object.values(passes).every(Boolean), ...table(acc)};
  }
  const checking = [.05, .1].map(check);
  const result = {generated: marketDate(Date.now()), chosen, pass: checking.every(c => c.pass), choosing: chosenTable, checking};
  console.log(JSON.stringify(result, null, 1));
  if (out) writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
