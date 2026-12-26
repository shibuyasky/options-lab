---
title: 15-astra-next-sprint-brief
updated: 2026-12-25
owner: Claude (quant)
tags: [options-lab, handoff, astra]
base: c27c2f1
---

# Astra 6.3: next four sprints for Options Lab
[[00-Home]] · [[05-Handoff-Queue]] · [[03-Wheel-Invariants]]

**Roles:** Gemini researches, Claude owns the math and checks it, Astra builds backend and UI, Kevin decides.
Run one sprint per Astra session. Sprint 1 comes first, because later screens depend on its data.

## Paste this into Astra
```text
You are Astra 6.3, backend and UI developer for Options Lab.
Read this brief first:
C:/Users/user/projects/options-lab/docs/obsidian/research/15-astra-next-sprint-brief.md

Do SPRINT 1 only, then stop and report.

Setup
1. Start from origin/feat/options-lab-6-4-overhaul (c27c2f1 or newer). Not feat/oss-readiness: it is 81 commits behind.
2. Check that no other agent has uncommitted work in C:/Users/user/projects/options-lab-v64. If there is any, stop and tell Kevin.
3. Make your own worktree and branch: feat/astra-truthful-data. Copy the brief into its docs/obsidian/research/.
4. Read CLAUDE.md, 00-Home, 05-Handoff-Queue, then 03-Wheel-Invariants. Set the "Code owner" line to Astra and commit that first.

Rules
- Paper trading only. Never enable live orders.
- Preview only. Never use --prod, promote, or merge into the default branch.
- Do not run migrations. Never print or commit secrets.
- Keep SnapTrade stale-credential recovery and the live sync indicators.
- Do not edit the frozen files listed in the brief.
- Use the formulas and test numbers in the brief as written. If one looks wrong, stop and ask. Do not adjust it.
- Every item needs a test that fails before the change and passes after it.
- Keep the current design system. No new dependencies.

Finish
- npm run typecheck && npm test && npm run build
- npm run audit:site ; npm run audit:mobile ; npm run agent:paper-trade -- --local ; npm run agent:ux-scout
- If all pass: commit only your files, push the branch, deploy to Preview, assign the fixed alias.
- Save the four-section report to docs/obsidian/research/latest-change-report.md, run the compound checklist, and print the report.
```
For the next sprints, change the sprint number and the branch name.

## Audit result, 2026-12-25
| Check | Result |
|---|---|
| Typecheck, build | Pass |
| Unit tests | 709 of 744 pass, 0 fail, 35 skipped (they need a database). Wheel engine 12 of 12 |
| `audit:site`, `audit:mobile` | 0 errors, on test data |
| UX scout | 0 P0, 1 P1 (item 1.7), 0 P2 |
| Production, signed out, 1440 and 375 px | No console errors, no sideways scroll. The data problems below |
| Neon, read-only | `journal_source_shape` is valid. Migrations 022 and 023 are not applied |

**Not checked:** signed-in screens on Preview or Production, real quotes during market hours, a physical phone. The market was closed for Christmas.

## Frozen files: do not edit
The Wheel Score study starts its Week 1 on Monday 2026-12-28 ([[research/14-weekly-recorder-analysis-plan]]). A formula change splits the study.
- `public/lib/wheelScoreV2.js`
- `src/services/leaderboardEngine.ts`, `src/services/wheelScore.ts`, `src/services/scoreSamples.ts`
- anything those files import, including `blackScholes.ts`

---

# Sprint 1 · Truthful data (do first)

### 1.1 Production shows made-up prices and volatility · P0 · S
**Seen:** `/api/market/overview?includeClosed=true` on Production returned `simulated` on every try.

| | Shown | Real |
|---|---|---|
| SPY price | $607.79 | $740.23 |
| NVDA price | $155.25 | $141.83 |
| NVDA IV Rank | 54 | unknown |
| NVDA 30-day realized volatility | 26.5% | 69.0% |

**Effect:** the scanner scored the NVDA $138 put 12/31 with that data and gave no warning. It said "IV Rank 54 · IV 1.62× realized". The real ratio is 0.62×, so rich premium was reported where it was cheap. The score was 70 instead of 60 (73 on screen, where an account is included).
**Cause:** with Cboe and Nasdaq blocked, I get the same numbers locally. Tickers in the built-in `profiles` list then skip Yahoo and go straight to the simulator (`marketDataEngine.ts:257`).
**Fix:** the diff below. Yahoo's quote is normally in the cache already, because the volatility lookup loads it.

### 1.2 Never score a real quote with simulated volatility · P0 · S
`scoreRow` already ignores simulated earnings dates, but not simulated IV Rank or realized volatility. The same diff adds that guard.

### 1.3 Earnings dates are downloaded but never shown · P1 · S
The site says "Earnings date unknown" although Yahoo's reply has the date (NVDA 2027-02-24, KO 2027-02-09). The diff uses it when Nasdaq gives none. Keep the label "estimated".

**Diff for 1.1 to 1.3.** Tried in a throwaway copy of `c27c2f1`: typecheck passes, and the unit tests give the same 709 passes and 0 failures.
```diff
diff --git a/public/components/scoreBreakdown.js b/public/components/scoreBreakdown.js
index 1046a25..1504d9c 100644
--- a/public/components/scoreBreakdown.js
+++ b/public/components/scoreBreakdown.js
@@ -22,7 +22,9 @@ export function accountFit(account, {ticker, kind, spot}) {
 }
 
 /** v2 score of a site contract row. `context` holds what the row itself cannot know: volatility, earnings, dividend, account. */
-export function scoreRow(row, {side = row.kind, medianIv = null, atmIv = null, volatility, earnings = row.calendar, exDividend = row.exDividend, account, now = Date.now()} = {}) {
+export function scoreRow(row, {side = row.kind, medianIv = null, atmIv = null, volatility: reported, earnings = row.calendar, exDividend = row.exDividend, account, now = Date.now()} = {}) {
+  // Simulated volatility says nothing about a real quote.
+  const volatility = reported?.analyticsSource === 'simulated' && row.source !== 'simulated' ? null : reported;
   return scoreContract({kind: side, strike: row.strike, spot: row.spot, dte: calendarDays(row.expiration, now), bid: row.bid, ask: row.ask,
     delta: row.delta, gamma: row.gamma, theta: row.theta, iv: row.iv > 0 ? row.iv : null, openInterest: row.openInterest, volume: row.volume,
     ivRank: volatility?.ivRank, hv: volatility?.hv30 > 0 ? volatility.hv30 / 100 : null, chainMedianIv: medianIv,
diff --git a/src/services/marketDataEngine.ts b/src/services/marketDataEngine.ts
index fddfaae..9da6b25 100644
--- a/src/services/marketDataEngine.ts
+++ b/src/services/marketDataEngine.ts
@@ -247,18 +247,20 @@ export function createMarketDataEngine({env = process.env, fetcher = fetch, now
           feeds.intraday(symbol), feeds.daily(symbol), feeds.ivRange(symbol), fromBrokerage]);
       const asOf = cboe?.ivAsOf;
       const iv = asOf && marketDate(Date.parse(asOf)) === date ? cboe?.iv30 ?? null : null;
-      return {symbol,etf,tradier,cboe,nasdaq,intraday,daily,range,broker,iv};
+      // Cboe and Nasdaq often refuse cloud servers. Yahoo's quote is already cached by publicQuote's IV lookup.
+      const yahoo = state === 'closed' && !includeClosed ? null : await feeds.yahooChain(symbol, null);
+      return {symbol,etf,tradier,cboe,nasdaq,intraday,daily,range,broker,iv,yahoo};
     }));
     const local = inputs.map(({symbol,iv,cboe}) => observeIv(symbol,date,iv,cboe?.ivAsOf));
     const histories = inputs.some(input=>input.cboe?.iv30 != null) ? await ivHistory(env,date,inputs.map(({symbol,iv,cboe})=>({symbol,iv,asOf:cboe?.ivAsOf ?? null}))) : null;
-    const primaryOf = ({symbol,tradier,cboe,nasdaq,broker}: typeof inputs[number]) => tradier ?? broker?.find(item => item.symbol === symbol) ??
-      (nasdaq?.quote?.dataSource === 'live' ? nasdaq.quote : cboe?.quote ?? nasdaq?.quote);
+    const primaryOf = ({symbol,tradier,cboe,nasdaq,broker,yahoo}: typeof inputs[number]) => tradier ?? broker?.find(item => item.symbol === symbol) ??
+      (nasdaq?.quote?.dataSource === 'live' ? nasdaq.quote : cboe?.quote ?? nasdaq?.quote ?? yahoo?.quote);
     // Unlisted in the seed profiles and no feed answered: anchor the simulation to Yahoo's delayed price, or report nothing.
     const anchors = await Promise.all(inputs.map(input => !profiles.has(input.symbol) && !primaryOf(input) ? feeds.yahooSpot(input.symbol) : null));
-    const rows = inputs.map(({symbol,etf,tradier,cboe,nasdaq,intraday,daily,range,broker},index) => {
-      const snaptrade = broker?.find(item => item.symbol === symbol);
+    const rows = inputs.map((input,index) => {
+      const {symbol,etf,cboe,nasdaq,intraday,daily,range,yahoo} = input;
       const publicQuote = nasdaq?.quote?.dataSource === 'live' ? nasdaq.quote : cboe?.quote ?? nasdaq?.quote;
-      const primary = tradier ?? snaptrade ?? publicQuote;
+      const primary = primaryOf(input);
       if (!primary) {
         if (!profiles.has(symbol) && !anchors[index]) return null;
         const tape = simulatedTape(symbol, time, state, anchors[index]);
@@ -274,7 +276,7 @@ export function createMarketDataEngine({env = process.env, fetcher = fetch, now
       const pctChange = previousClose === null ? primary.pctChange ?? null : cents((primary.price / previousClose - 1) * 100);
       const iv30 = cboe?.iv30 ?? null;
       const history = histories?.[index] ?? local[index];
-      const earningsDate = nasdaq?.earningsDate;
+      const earningsDate = nasdaq?.earningsDate ?? yahoo?.earningsDate;
       const earnings: EarningsBadge = etf ? {date: null, status: 'not-applicable'} :
         earningsDate && earningsDate >= date ? {date: earningsDate, status: 'estimated'} : {date: null, status: 'unavailable'};
       let chart = sparkline([...intraday]);
```
**Accept when**
- With Cboe and Nasdaq answering 403 and a Yahoo fixture, the overview is `delayed`, from `Yahoo`, at the fixture's price and earnings date.
- With Yahoo down too, the quote stays `simulated`, and the score of a real row equals its score with no volatility data.
- On Preview, SPY and NVDA in the overview are within 2% of `/api/market/tape`.

### 1.4 A scanner card contradicts itself · P1 · S
SOFI $13 put showed "30-day yield 5.00%" and "Below Target" together. The yield uses the target price ($0.13) and the status uses the bid ($0.12, which is 4.62%).
**Fix:** when the two fall on different sides of the target, show both: "5.00% at target · 4.62% at the bid". Do not change which contracts qualify. `cspWorkspace.js:298`, `scannerReview.js:18`.

### 1.5 "Max contracts" has no concentration warning · P1 · S
SOFI showed 76 contracts: $98,800 of a $100,000 account in one stock. Wheel Score already warns above 20% per ticker.
**Fix:** keep the maximum and add "20% guide: 15".
`guide = floor((0.20 × account value − current exposure to the ticker) / collateral per contract)`, never below 0.
**Accept when:** $100,000 and $1,300 give 15; $13,800 gives 1; unknown account value shows no guide. `cspWorkspace.js:259-297`, reuse `accountFit`.

### 1.6 Practice trades look free · P1 · S
Practice Paper says "Commissions / fees $0.00" (`paperDesk.js:354`), while Ranked Paper charges $0.65 per contract. On the SOFI trade, 76 contracts cost $49.40, or 5.4% of the credit.
**Fix:** show "Not simulated · about $0.65 per contract". Do not change stored Practice balances.

### 1.7 The Leaderboard sends the same request twice · P2 · S
The scout saw `/api/leaderboard?…strategy=cc` twice within 300 ms. In `load()` (`leaderboardView.js:572`), skip a request whose key is already loading.

### 1.8 Days to expiration differ between tabs · P2 · S
For 12/31 the Leaderboard says 7 days and the Builder says 6. Show today's count in the Leaderboard and keep the snapshot's count in the tooltip. Do not change stored rows.

---

# Sprint 2 · Risk numbers on screen

### 2.1 Average result and worst 5% · M
**Why:** the Builder showed "Annualized ROC 1,556%" for a condor with a 58% chance of profit. That is the best case only.
**Build:** add the helper below, and show both numbers beside POP in the Builder and in the review ticket. Call it with `analyzeStrategy(...).expiration`.
- **Model average**, at the market's implied volatility, after opening fees ($0.65 × contracts × legs).
- **Average of the worst 5%**, same inputs.
- **Model average at recent volatility** (`hv30`), only when `analyticsSource` is not `simulated`.

Help text: "At the market's own volatility the average is close to zero minus costs. It is not a forecast." Rename "Annualized ROC" to "Best case, annualized". Never use these numbers to rank or to allow a trade.
```js
// Average model result of a payoff at expiration, and the average of its worst 5% of results.
import {normalCdf, rate} from './optionMath.js';

const COUNT = 4000;
let quantiles;
/** Midpoints of COUNT equal slices of the normal curve. Built once, on first use. */
const grid = () => quantiles ??= Array.from({length: COUNT}, (_, i) => {
  let low = -6, high = 6;
  for (let step = 0; step < 40; step++) {
    const z = (low + high) / 2;
    if (normalCdf(z) < (i + .5) / COUNT) low = z; else high = z;
  }
  return (low + high) / 2;
});
const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length;

/** `payoff(price)` is the dollar result at expiration. Same lognormal model as POP. Null when an input is missing. */
export function expectedOutcome(payoff, spot, vol, days) {
  if (!(spot > 0 && vol > 0 && days > 0)) return null;
  const years = days / 365, drift = (rate - vol ** 2 / 2) * years, width = vol * Math.sqrt(years);
  const results = grid().map(z => payoff(spot * Math.exp(drift + width * z))).sort((a, b) => a - b);
  return {expected: mean(results), worst5: mean(results.slice(0, COUNT / 20))};
}
```
**Test numbers** (rate 4%, before fees, tolerance $0.05):

| Case | Average | Worst 5% | POP |
|---|---|---|---|
| Short put: stock 100, strike 95, credit 1.20, 30 days, 30% volatility | −13.75 | −1,004.61 | 77.0% |
| Same put at 22% volatility | +54.16 | −585.92 | 85.0% |
| Covered call: cost 100, strike 105, credit 1.10, 30 days, 30% | −23.80 | −1,514.61 | 54.9% |
| Condor 715/725/760/770: stock 739.84, credit 3.71, 14 days, 18.3% | −30.35 | −629.00 | 57.4% |

All four averages match the exact Black–Scholes values within $0.01.

### 2.2 Profit table by price and date · M
Rows: stock price from −10% to +10%. Columns: today, 25%, 50%, 75% of the time, expiration. `analyzeStrategy(...).theoretical(price, daysElapsed)` already returns each value. Label it "Model values, volatility unchanged".
**Test numbers** for the first put above: price 100 on day 0 = −13.32; price 95 on day 15 = −102.55; price 90 on day 30 = −380.00.

### 2.3 Left to earn on open short options · S
Build feature 2 in [[research/claude-swarm/04-perf-and-next-wave]] as written.

### 2.4 Estimated ex-dividend window · M
**Why:** the app reads `exDividend` in many places, but no server code ever sets it. The dividend rule only works when typed by hand.
**Source:** Yahoo chart with `range=2y&events=div`, cached for a day. It lists past ex-dates.
**Trap:** Yahoo's `dividendDate` is the **payment** date. For KO it says 2026-12-15, but the ex-date was 2026-12-01. Do not use it.
```ts
import {DAY_MS} from '../market-date.ts';

export type ExDividendEstimate = {from: string; date: string; to: string; amount: number; status: 'estimated'};

/** Next ex-dividend window from past ex-dates. Null when the history is too short, too irregular or has stopped. */
export function nextExDividend(history: readonly {date: string; amount: number}[], today: string): ExDividendEstimate | null {
  const rows = [...history].sort((a, b) => a.date.localeCompare(b.date)).slice(-8);
  if (rows.length < 5) return null;
  const gaps = rows.slice(1).map((row, i) => (Date.parse(row.date) - Date.parse(rows[i].date)) / DAY_MS);
  const typical = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
  const margin = Math.max(...gaps.map(gap => Math.abs(gap - typical)));
  const last = rows.at(-1)!, day = (offset: number) => new Date(Date.parse(last.date) + offset * DAY_MS).toISOString().slice(0, 10);
  if (margin > 30 || day(typical + margin) < today) return null;
  return {from: day(typical - margin), date: day(typical), to: day(typical + margin), amount: last.amount, status: 'estimated'};
}
```
**Send it as a new field, `exDividendEstimate`.** Do not fill `exDividend`: the dividend rule and the score treat that as fact.
**Show** on calls whose life overlaps the window: "Ex-dividend likely Feb 16 – Mar 18 (estimated). Check the date."
**Test numbers:** KO ex-dates 2025-03-14, 06-13, 09-15, 12-01, 2026-03-13, 06-15, 09-15, 12-01 give 2027-02-16 to 2027-03-18, centered on 2027-03-03. Fewer than 5 dates give null.

---

# Sprint 3 · First impression and backtester

### 3.1 Paper start screen · M
A new visitor sees about seven empty cards. With no trade yet, show one card with three steps and one button: scan for a put, review the ticket, make a practice fill. Hide the empty cards until the first trade. `index.html:140-175`, `paperWorkspace.js`, `components/cockpit.js`.
**Accept when:** at 390 px the button is visible without scrolling, and all cards return after the first fill.

### 3.2 Scanner start screen · S
The Scanner opens empty. Add three example chips (KO, SOFI, NVDA) and "Scan examples". Do not scan before a click.

### 3.3 Real last-close chain for visitors · M
Visitors get a simulated chain in the Builder, though the public API returns real last-close chains (`includeClosed=true&marketOnly=true`, checked for SPY, NVDA, KO and SOFI). Offer it as the default view, labelled "Last close". Read [[03-Wheel-Invariants]] first: Paper fill rules stay as they are.

### 3.4 Backtester that can be trusted · M
1. **Load prices:** build feature 4 in [[research/claude-swarm/04-perf-and-next-wave]]. `market/chart?interval=1d&range=5y` returned 1,255 real KO bars from Production.
2. **Trade size:** it always trades one contract, so $25,000 on a $50 stock sits mostly idle. Use `floor(cash / collateral per contract)` when opening.
3. **Interest:** idle cash earns 4% a year: `cash × 0.04 × days / 365` between bars. Subtract the same rate from daily returns in the Sharpe ratio.
4. **Costs:** sell at `mid × (1 − spread / 2)`, with spread as an input (default 4%), and charge $0.65 per contract.
5. **Premium range:** premiums come from 20-day realized volatility. On real SPY, QQQ and IWM puts this was 61.8% too low (median, [[research/10-real-quote-calibration-results]]). Run it at 1.0× and 1.4× volatility and show both results as a range. The 1.4 is my estimate for 0.20-delta, 25-day puts on those funds. It is not measured for single stocks, so say that on the page.
6. **Benchmarks:** add buy-and-hold and cash at 4% to the chart.

**Accept when:** $1,000 on a $100 stock over 366 daily calendar bars makes no trade and ends at $1,040.81 (± $0.05); the old single-run tests are updated, not deleted.

### 3.5 Small workflow wins · S each
- "Earnings before expiration" filter chip on the Strike Ladder (needs 1.3).
- Credit after fees: `bid × 100 − 0.65`. SOFI $13 at $0.12 is $11.35.
- "Copy all" on Top Picks.
- Remember the last expiration per ticker.

---

# Sprint 4 · Signed-in portfolio
Features 1, 3 and 5 are already specified in [[research/claude-swarm/04-perf-and-next-wave]]. Build them as written.

1. **Assignment cash calendar · S** (feature 1)
2. **Premium return by ticker · S** (feature 3)
3. **Earnings warning on options you hold · M** (feature 5, needs 1.3 and 2.4)
4. **Did the wheel beat doing nothing? · M** · new

**Formula for 4,** over closed, tracked USD cycles:
- wheel = `netPremium + realizedStock`
- cash = `capital × 0.04 × days / 365`
- SPY = `capital × (SPY close at end / SPY close at start − 1)`

Show the three totals and the two differences. First check that the `wheel` response carries `realizedStock`; if not, add it.
**Test numbers:** capital 10,000, 36.5 days, premium 150, stock −50, SPY 700 to 714 gives wheel 100, cash 40, SPY 200, so +60 against cash and −100 against SPY.
**Label:** "Before dividends and fees. Capital is each cycle's peak." Under 10 cycles, say "Too few cycles to judge".

---

# Not for Astra
**Kevin decides**
- **Weekly puts at the top of the Scanner.** The 30-day pace assumes a 6-day trade can be repeated five times. All of the top 7 rows were 5 or 6 days out. A 7-day minimum, which Wheel Score already uses, moves the first pick from 5.40% to 4.63%, below the 5% target. It changes an owner rule.
- **Mig-016.** Row security for saved Paper accounts is still off on Neon. Production now runs 6.4, so it can go on once an undo to `966ce46` is no longer needed.
- **Already waiting in [[05-Handoff-Queue]]:** Snap-key, Accounts-setup, WAF-rate, Scan-feed, Bots-start.

**Gemini could research**
- Implied against realized volatility for single stocks, to replace the 1.4 estimate in 3.4.
- Whether 5 to 7 day puts beat 20 to 35 day puts after costs.

**Claude checks after each sprint**
- Every number in the tables above, on Preview.
- **Parked until the study ends:** "IV vs chain median" compares with every strike, including far ones with extreme volatility. NVDA reads 0.48× that way and 1.00× against strikes between 0.10 and 0.50 delta. The fix belongs in the frozen score.
