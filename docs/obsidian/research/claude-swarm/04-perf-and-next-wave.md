---
title: 04-perf-and-next-wave
updated: 2026-12-19
owner: claude
tags: [options-lab, performance, roadmap, research]
---

# Frontend performance audit and next-wave roadmap

[[00-Home]] · [[05-Handoff-Queue]] · [[03-Wheel-Invariants]]

**HEAD:** `4966f685a0cf76ffc178b60e430aafa8c943f7b1` (2026-12-17 17:00:25 -0500).
**Read:** 2026-12-19, 11:32 to 11:38 ET, from the **working tree**. Codex was editing it during the read: `app.js`, `portfolioOverview.js`, `terminal.js`, `wheelTracker.js`, `cspWorkspace.js` and others are modified, and `accountAttention.js`, `accountState.js` and `eventGuard.js` are new. Line numbers are from the working tree and may move, so search for the quoted code.

**Counts: P0 0 · P1 5 · P2 6**

**Method:** source analysis only. Nothing was run, measured or opened in a browser. Every impact is potential and estimated from code.

| Metric | Value | Source |
|---|---|---|
| LCP, INP, CLS, Lighthouse | not measured | none |

Stack: vanilla ES modules with no bundler, Lightweight Charts, one Vercel catch-all API.

## Requests per minute

`Auto 5s` is one loop, but signed in with synced equity holdings a second 5-second loop (`portfolioMarks.js`) runs beside it, and the `Auto 5s` button does not pause it.

Rates are upper bounds for one visible browser tab. `E` = distinct USD equity tickers held, `O` = option contracts held, `N` = expirations in the Strategy Builder horizon.

| Source | Requests/min | Bucket without Alpaca | Bucket with Alpaca |
|---|---|---|---|
| `Auto 5s` tape (`terminal.js`) | 12 | public tape, 120/min per IP | signed-in, 60/min per user |
| Holdings marks, tape | 12 × ceil(E/10) | public tape | signed-in |
| Holdings marks, option quotes | 12 × ceil(O/100) | not sent | signed-in |
| Paper stock ticket auto quote | 12, only while that ticket is open | public tape | signed-in |
| Strategy Builder visible, live | about N + 1 to N + 2 | signed-in | signed-in |
| Needs Attention, Overview visible (uncommitted) | one per distinct held ticker and expiration | signed-in | signed-in |
| Covered-call scan, every 100 s | 0 when quiet, budgeted to about 48 per scan | signed-in | signed-in |

- **Without Alpaca, E ≤ 10:** 24/min, well inside the 120 limit. The server caches Yahoo tape for 15 s (`equityTape.ts:32`, `cache.get(s,15000,...)`), so about two of three polls return the same data. On a warm instance, polling does not multiply Yahoo calls.
- **With Alpaca:** the two loops alone use 24 to 36/min for E ≤ 10, and 60/min once E is 21 to 30 with options held. That is the whole signed-in budget before any chain loads.
- **Hobby usage:** 24/min is 1,440 function calls an hour, about 9,400 per 6.5-hour session and about 197,000 over 21 sessions, per visible tab. The current Hobby allowance was not confirmed, so compare this with the project's Usage page.

## Timers, observers and global listeners

| Where | What | Starts | Cleaned up | Pauses when hidden | Can overlap itself |
|---|---|---|---|---|---|
| `terminal.js:203-251` | `Auto 5s` tape poll, 12 s abort, honours Retry-After | setup | `stopPolling()` | yes | no, one `inFlight` |
| `portfolioMarks.js:57-128` | 5 s marks poll, rescheduled after it finishes | each `overview.render` | returned stop function | skips the fetch | no |
| `app.js:615` | 1 s "Synced … ago" text | `scheduleLiveSyncLoop` | `stopLiveSyncLoop` | no, text only | no |
| `app.js:617` | 10 min broker sync, backoff to 60 min | same | same | yes | no, `brokerageSyncing` |
| `app.js:626` | `visibilitychange` broker sync | once | page lifetime | n/a | guarded, see PERF-02 |
| `accountAttention.js:66-71` (new) | 60 s held-option chain reads | each sync | `clear()` | skips the fetch | yes, see PERF-07 |
| `notificationCenter.js:475` | 10 s tick, scan every 100 s | setup | page lifetime | yes, unless browser alerts are on (5 min) | no, `scanning` |
| `notificationCenter.js:334,350` | quote expiry, queued scan | per scan | cleared | local only | no |
| `notificationCenter.js:472,478` | `close`, `visibilitychange` | once | page lifetime | n/a | no |
| `optionStrategyLab.js:736-737` | 60 s chain refresh and `visibilitychange` | setup | page lifetime | yes | no, `dataset.loading` |
| `optionStrategyLab.js` `radarTimer` | Radar re-rank at quote expiry | per render | cleared | local only | no |
| `wheelTerminal.js`, `cspWorkspace.js`, `paperManagement.js` expiry timers | re-rank or refresh at quote expiry | per render | cleared | local only, or yes | no |
| `paperPanels.js:179` | 5 s stock quote | setup | page lifetime, gated | yes | aborts itself, see PERF-10 |
| `contractReview.js:133`, `tickerSuggest.js`, `terminal.js:292` | one-shot timers, 120-130 ms debounces | per use | cleared | n/a | no |
| `app.js:1172`, `terminal.js:70,139`, `paperPanels.js:28` | Resize and Mutation observers | once | page lifetime, singletons | n/a | no |
| `tradingChart.js` `autoSize` | the chart library's internal resize observer | per chart | `destroy()`, never called | n/a | see PERF-08 |
| `app.js` (`hashchange`, `keydown`, new `pointerdown`), `terminal.js:421`, `paperPanels.js` (`resize`, `hashchange`), `workspaceTabs.js:686`, `wheelTerminal.js` (`strikelevel`) | global listeners | once | page lifetime | n/a | no |

No duplicate registration of a global listener was found.

## Findings

### P1

#### PERF-01 · A background sync deletes unsaved journal notes
- **Where:** `public/workspaceTabs.js:389`, reached from `public/app.js:626-628` and `:786`.
- **Code:** `entriesData = page.entries;` The draft lives on the old object: `area.addEventListener('input', () => { entry.draft = area.value; });`, under the comment "Keep unsaved text when filters or a refresh rebuild the cards."
- **Trigger:** with a synced brokerage, open Journal, type in "My note" without saving, switch to another browser tab, come back. The return runs `syncBrokerage()`, then `journalChanged()`, then `load()`. New objects have no `draft`, so the text is gone. The 10-minute sync does the same while you type. Changing the filter or sort, or deleting another entry, also loses it.
- **Disproof tried:** the `draft` field is meant to prevent this, but only the ticker search re-renders the same objects.
- **Fix:** replace line 389, and have `load` keep the loaded page size.
  ```js
  const drafts = new Map(entriesData.filter(e => e.draft !== undefined).map(e => [e.id, e.draft]));
  entriesData = page.entries;
  for (const e of entriesData) if (drafts.has(e.id)) e.draft = drafts.get(e.id);
  ```
  In `load`, call `await refresh(signal, view, keptLimit())`. Focus and caret still reset. To avoid that too, skip `journalChanged()` while a journal textarea has focus.
- **Limit:** a draft is still lost if its entry is not in the newly loaded page (another filter, or past 100 entries).
- **Verify:** type a draft, dispatch `visibilitychange`, wait for the journal request, and check that the textarea value is unchanged.
- **Confidence:** high.

#### PERF-02 · Every return to the tab runs a full brokerage sync
- **Where:** `public/app.js:626-630`.
- **Code:** `if (!document.hidden && portfolioSyncAvailable && !liveSyncPaused) { void syncBrokerage(); }`
- **Trigger:** switch between the app and a broker tab. Each return syncs, even seconds after the last one, and ignores `liveBackoffMs` after failures.
- **Cost per return:** one `brokers/sync`, which makes one SnapTrade account-list call, two calls per investment account and a transaction import per account. Then `portfolio/telemetry`, `wheel`, up to two sets of `market/overview`, Needs Attention chains, and the journal if it is open.
- **Disproof tried:** `brokerageSyncing` only stops simultaneous syncs. No server cooldown was found in `syncBroker` or the route. `lockBrokerSync` serializes but does not skip.
- **Fix:** record attempts and reuse the existing interval. Keep the sync indicators and reconnect handling unchanged.
  ```js
  let lastSyncAttemptMs = 0;                 // set in syncBrokerage() beside brokerageSyncing = true; zero in resetBrokerage()
  const syncDue = () => Date.now() - lastSyncAttemptMs >= liveBackoffMs;
  // visibilitychange: add "&& syncDue()"
  // scheduleLiveSyncLoop: delay = lastSyncAttemptMs ? Math.max(1000, lastSyncAttemptMs + liveBackoffMs - Date.now()) : liveBackoffMs
  ```
  The delay change matters: today every return restarts the full 10-minute timer, so the guard alone could postpone a due sync.
- **Verify:** two returns within a minute send no second `brokers/sync`. A return after 10 minutes sends one. "Sync now" always works.
- **Confidence:** high on the behaviour. Whether SnapTrade throttles it is unverified.

#### PERF-03 · A background sync wipes the AI report and Autopilot work
- **Where:** `public/app.js:782-783`.
- **Code:** `portfolioInsights.reset(); insightsAutopilot.reset();` inside `syncBrokerage()`.
- **Trigger:** open AI Portfolio Insights, run an analysis or type an Autopilot prompt, check something in another tab, return. The sync aborts a running analysis, replaces a finished report with "No portfolio report yet", clears the prompt and proposals, removes the staged ticket and closes an open dialog (`portfolioInsights.js:72-79`, `autopilot.js` `reset()`).
- **Fix:** move both resets out of the background path: run them only for an explicit user sync. After a background sync, keep the output and show "Based on the broker snapshot from HH:MM. Run again for current holdings." Keep the resets in `resetWorkspace()`, which protects against showing one session's data to another.
- **Do not** keep results without that label, because holdings may have changed. Reuse the proposals' existing expiry check before staging.
- **Verify:** start an analysis, hide and show the tab, and confirm the report still arrives. Sign out and confirm it clears.
- **Confidence:** high.

#### PERF-04 · Polling and full rescans share one 60/min budget
- **Where:** `public/components/optionStrategyLab.js:272,305,736`; `api/[...route].ts:177`; `src/rate-limit.ts`.
- **Code:** `result = await scanWheelDates(first, date => date === snapshot.expiration ? snapshot : getChain(date, !resize), ...)` inside a discovery that restarts when older than `quoteTtl` (30 s), driven by `window.setInterval(refreshVisibleChain, 60_000)`.
- **Trigger A, any feed:** leave the live Strategy Builder visible. Each minute refetches the selected chain, the nearest chain, the overview and every expiration in the horizon. Tickers with daily expirations, or a 90 to 365-day horizon, raise N. A covered-call scan in the same minute can add up to about 48.
- **Trigger B, Alpaca configured:** tape, chart and option-quote polls also count toward the 60 (see the table), so opening the Builder can return 429 in ordinary use.
- **Effect:** "Not ranked · rate limited" and missing expirations. It fails closed, so no wrong prices were found. That is why this is P1. **Treat it as P0 before enabling Alpaca for an account with more than 20 equity tickers.**
- **Disproof tried:** `inFlight`, the 30 s cache and the 48-request scan budget all work, but each caps one feature, not the total.
- **Fix:**
  1. On a silent refresh of a delayed chain, restart discovery every 5 minutes instead of every minute. The selected expiration still refreshes each minute through `withFreshChain`, and delayed quotes have a 20-minute limit. Leave live feeds at 60 s because picks expire after 2 minutes.
     ```js
     const rescanAfter = silent && snapshot.dataSource === 'delayed' ? 300_000 : quoteTtl;
     ```
     Use `rescanAfter` in place of `quoteTtl` on line 272 only.
  2. Before Alpaca is enabled, count `market/tape`, `market/chart` and `market/option-quotes` in a separate signed-in limiter (`createTenantLimiter({max: 120, scope: 'quotes'})`). Agree this with the security audit.
- **Verify:** with a delayed feed, count `market/chain` calls over five idle minutes: one full scan, then one call per minute. With a fake Alpaca feed, polling must not produce a 429 on `market/chain`.
- **Confidence:** high on the mechanism, medium on frequency. N per ticker and Preview's Alpaca setting were not checked.

#### PERF-05 · Holdings marks poll for a hidden panel and ignore rate limits
- **Where:** `public/portfolioMarks.js:68-70` and `:123`.
- **Code:** `if (document.hidden) { timer = setTimeout(poll, 15000); return; }` and, in `finally`, `if (!stopped) timer = setTimeout(poll, 5000);`
- **Trigger:** sync a brokerage, then work in Scanner, Journal or Backtester. The table nobody can see is refetched and rebuilt every 5 s, doubling tape traffic. After a tape 429 it retries in 5 s, unlike `terminal.js`, which honours Retry-After. On Overview, `table.replaceChildren(dataTable(...))` also drops any text selection and horizontal scroll inside that table every 5 s.
- **Disproof tried:** the stop function runs on re-render and sign-out, not on a workspace tab change. Option-quote 429s do back off; tape 429s do not.
- **Fix:** skip while the panel is hidden, clear the estimate so an old one is never shown as current, and back off.
  ```js
  if (document.hidden || !root.getClientRects().length) { onRows?.(null); timer = setTimeout(poll, document.hidden ? 15000 : 5000); return; }
  // tape: on 429 set delay = Math.max(5000, (Number(response.headers.get('Retry-After')) || 60) * 1000) before throwing; use delay in finally
  ```
- **Side effect checked:** `onRows` also feeds the `live-net-liq` estimate. That strip (`#live-sync-telemetry`) is inside `#panel-portfolio`, so it is hidden whenever polling is skipped.
- **Verify:** on Journal for 30 s, only the terminal's tape calls appear. Returning to Overview restores marks within about 5 s.
- **Confidence:** high.

### P2

#### PERF-06 · Each sync rebuilds Overview and the Wheel Ledger from scratch
- **Where:** `public/portfolioOverview.js:339`, `root.replaceChildren(holdingsTable(...), stress.panel, marks, accountsDetails)`; `public/wheelTracker.js:168`, `results.replaceChildren(...)`.
- **Trigger:** filter holdings, choose the 20% shock, or expand "Closed cycles", then let a sync finish. The filter, sort, shock, focus and open sections all reset. PERF-02 makes this frequent.
- **Fix:** hold `{search, type, sort, shock, accountsOpen}` in the `setupPortfolioOverview` closure and pass it in. In the ledger, record open `<details>` summaries before the rebuild and reopen them, as `notificationCenter.js` already does with `data-cc`.
- **Verify:** set each control, sync, and confirm it is unchanged. **Confidence:** high.

#### PERF-07 · Needs Attention polls chains that cannot raise an alert (uncommitted code)
- **Where:** `public/accountAttention.js:42-71`.
- **Code:** `if (!document.hidden && root.offsetWidth) void read(); timer = setTimeout(poll,60000);` and `catch { chains.delete(key(t)); }`
- **Trigger:** hold several short options on a delayed feed with Overview open. `attentionReasons` ignores anything but a fresh `live` chain, so each minute spends one request per ticker and expiration with no possible result. A 429 moves straight to the next request. If one pass takes over 60 s, a second starts beside it. `render()` replaces every button after each chain, so a focused alert loses focus.
- **Fix:** `await read()` before scheduling the next poll. Stop the pass on `error.status === 429`. When a chain is not `live`, stop reading until the next sync. Call `queue.replaceChildren` only when the alert text changed.
- **Verify:** with a delayed fixture, only one chain call per sync. Tab to an alert and confirm focus survives a pass. **Confidence:** high. No test names this module yet.

#### PERF-08 · Backtest charts are never destroyed
- **Where:** `public/workspaceTabs.js:591`, `const chart = createTradingChart({...})`, and `:629`, `:648`, `:674`, which replace the results.
- **Trigger:** run the backtester repeatedly. Each run creates a chart, and `destroy()` (`tradingChart.js:401`) has no caller in `public/`.
- **Fix:** keep `let priceChart;` in `setupBacktest`. Call `priceChart?.destroy(); priceChart = null;` before the skeleton on submit and in `reset()`, then assign it in `underlyingView`.
- **Verify:** heap snapshot after 1 and 10 runs. **Confidence:** high that cleanup is missing, low on retained memory, because detached charts may still be garbage collected.

#### PERF-09 · One failed refresh blanks a good price chart
- **Where:** `public/components/tradingChart.js:384-389`.
- **Code:** `catch { /* shown as unavailable */ }`, then `loadedAt = Date.now(); setData(result?.bars?.length ? result : null);`
- **Trigger:** keep a daily chart open when one background refresh fails. The bars, pan and zoom disappear, and setting `loadedAt` delays the next automatic try by the full refresh window.
- **Fix:** if `data` already matches the same symbol, interval and range, keep it, show "Refresh failed · bars from HH:MM", and retry after 30 s. Never extend its displayed time.
- **Verify:** fail the second `market/chart` call and confirm the bars stay with the stale label. **Confidence:** high.

#### PERF-10 · The paper auto quote cancels its own slow request
- **Where:** `public/paperPanels.js:179` with `:141`, `request?.abort();`
- **Trigger:** Paper stock ticket with auto refresh on, and a quote that takes longer than 5 s. Each tick aborts the previous request, so no quote lands until the connection recovers. `quote.until` still blocks an expired fill.
- **Fix:** set `pending` around `lookup` and skip the tick while it is true.
- **Verify:** delay the tape response by 6 s and confirm the quote updates. **Confidence:** high on logic, low on frequency.

#### PERF-11 · Opening Live reads the session and portfolio twice
- **Where:** `public/liveMode.js` `open()`, then `activate()`, then `renderSession` in `public/app.js`.
- **Trigger:** click Live. Session and health load, then the portfolio, then the session and portfolio again, then telemetry, mostly in sequence.
- **Fix:** pass the session and portfolio already read into `activate()`. `loadBrokerage(snapshot)` accepts a snapshot, but passing one also shows "SnapTrade pull complete", so add a separate flag for that message.
- **Verify:** one `portfolio` request per Live click. **Confidence:** medium, because `renderSession` has since been edited.

## What is sound

- `terminal.js` polling: one request at a time, stale answers dropped by identity, 12 s timeout, hidden-tab pause.
- Out-of-order protection: `loadBrokerage` (`outdated()`), Strategy Builder (`request`, `context`, `inFlight`), Wheel Ledger, trade stats, chart loads and ticker lookups. No path was found where an older response overwrites newer prices.
- Switching workspace tabs does not refetch chains. The Builder opens once and reuses a 30 s cache.
- The chain ladder keeps scroll and focus on background refresh, and the covered-call panel keeps focus and open sections.
- The Options Scanner caps a scan at 48 requests, and Radar pauses on 429.
- Quote expiry timers run even when a refresh stalls, so old quotes lose "live" status on time.
- The server caches tape for 15 s and chains for 60 s, and caps each upstream host at 120 requests a minute per instance.

## Unverified

- No live timings, memory, frame rates or request counts.
- Whether Preview has Alpaca configured, which decides how urgent PERF-04 is.
- The current Hobby function allowance, SnapTrade's rate limits, and real expiration counts per ticker.
- Whether detached Lightweight Charts instances are retained.
- `marketAlerts.js` and parts of `wheelTerminal.js` (lines 1-499) were searched, not read in full.
- Codex may already have changed code quoted here.

---

# Next-wave roadmap

**This was not a live review.** It rests on the code and the existing research notes.

## Where each workspace stands

| Workspace | Already strong | Gap |
|---|---|---|
| Overview | Beta delta, Greeks, stress test, live marks, new Needs Attention queue | Does not show which week needs how much cash, or which account falls short |
| Options Scanner | Sizing, pricing, event badges | Enough for now; let the current Codex work settle |
| Strategy Builder | Ranking, rolls, payoff | Cost of background refresh (PERF-04) |
| AI Portfolio Insights | Risk flags, Autopilot proposals | Loses work on sync (PERF-03) |
| Wheel Ledger | Cycle cards, breakeven ladder, 30-day realized premium | No comparison between tickers |
| Journal | Automatic fills, advice, notes | Loses drafts (PERF-01) |
| Backtester | Three strategies, trade markers | Needs a CSV file even though the app already serves daily bars |

## Candidates replaced

| Candidate | Decision |
|---|---|
| Portfolio beta-weighted delta | **Exists:** `portfolioOverview.js` `riskPanels`, from `portfolio/telemetry`. Replaced by feature 1. |
| Broker sync health indicator | **Exists:** sync age, broker time, stale flag, "Reconnect needed" and excluded accounts. Replaced by feature 2. |
| Realized wheel ROC and yield | Kept as feature 3. Per-cycle yield exists; the ticker comparison does not. |
| Earnings and ex-dividend guard | Kept, narrowed to positions already held, as feature 5. Codex is adding candidate badges now (`eventGuard.js`). |
| Wash-sale warning (benchmark memo #6) | Left out. Calls below basis are already blocked except repairs, so it would rarely fire, and the ledger does not model manual share sales. |
| Live ticket concentration | Left out. Codex is passing the live account into the review drawer now. |

## 1. Assignment cash calendar · S

- **Decision:** can I sell another put for that week, and in which account?
- **Smallest version:** an Overview table by expiration week: puts that could assign, gross cash needed, calls that could be exercised, shares leaving. Under it, one line per account whose cumulative put cash exceeds its synced cash.
- **Files:** `public/accountState.js` (add a pure `assignmentCalendar(state)`), `public/portfolioOverview.js`, `public/app.js` (pass `accountState`), one test file.
- **Data:** already synced. No new request.
- **Reuse:** `accountState.shorts`, `cspCash`, `calendarDays`, `metricGrid`, `dataTable`. `portfolio/telemetry` also returns `expirationHeatmap`, which nothing in `public/` uses, but it has no strikes or cash.
- **Left out:** assignment probability, early assignment, drag and drop, calendar export.
- **Invariant risks:** put reserve stays strike × 100. Never net one account's debit against another's cash. Show "—" when `complete` is false.
- **Accept when:** two accounts with puts in the same week show separate shortfalls; a margin debit reads as no available cash; total put cash equals the header's put collateral; no sideways page scroll at 390 px.

## 2. Remaining yield on held short options · S

- **Decision:** keep this contract to expiration, or close it and redeploy the capital?
- **Smallest version:** two lines in the trade stats drawer: "Left to earn" (ask minus intrinsic value, in dollars) and "Remaining 30-day pace" on current capital, beside the original pace.
- **Files:** `public/components/tradeStatsDrawer.js`, its test.
- **Data:** the quote the drawer already loads.
- **Reuse:** `tradeStats`, `return30dPct` from `wheelScore.js`, `calendarDays`. Puts use the strike as capital and calls use spot, as in the Yield rule.
- **Left out:** automatic close advice and any cross-ticker "best replacement" search.
- **Invariant risks:** at 0 DTE show dollars only, never a 30-day pace. Use the ask, because that is the cost to close. Delayed quotes keep their label. Missing quotes show "—".
- **Accept when:** an option sold at $2.00 with a $0.20 ask, out of the money, shows $20 left per contract; an in-the-money call excludes intrinsic value; 0 DTE shows no pace; no quote shows "—".

## 3. Realized premium return by ticker · S

- **Decision:** which tickers deserve the next wheel, and which should I stop trading?
- **Smallest version:** a sortable Wheel Ledger table of closed, tracked USD cycles: ticker, cycles, net premium, average days, and annualized premium return on capital-days: `sum(netPremium) / sum(capital × days) × 365`.
- **Files:** `public/wheelTracker.js` (add a pure `tickerReturns(cycles)` beside `ledgerKpis`), one test.
- **Data:** already in the `wheel` response: `capital`, `netPremium`, `startedAt`, `closedAt`, `tracked`, `currency`.
- **Reuse:** `components/tableSort.js`, `dataTable`, and the day rule in `wheelMetrics` (minimum one day).
- **Left out:** stock gains and losses, dividends, taxes, open cycles, other currencies.
- **Invariant risks:** title it "Premium return", because stock P&L must stay separate. Label it "annualized". Capital is the cycle's peak, so the figure is conservative. Flag tickers with fewer than three cycles as a small sample.
- **Known gap:** a manual sale of assigned shares does not close a cycle, so those cycles are missing. Say so under the table.
- **Accept when:** a 10-day and a 100-day cycle are weighted by capital-days rather than averaged; excluded and open cycles do not count; table premium equals the sum of closed cycle cards.

## 4. Load price history into the backtester · S

- **Decision:** does this strategy suit this ticker, before I risk capital? Today that needs a CSV from elsewhere.
- **Smallest version:** a ticker field and a "Load 5 years" button that fills the existing CSV box. The user can still edit it, and upload still works.
- **Files:** `public/workspaceTabs.js` (`setupBacktest`), `public/index.html`, one test for bar-to-CSV conversion.
- **Data:** `GET market/chart?symbol=…&interval=1d&range=5y` already returns daily OHLCV, within the 5,000-row limit.
- **Reuse:** `setupRequests`, `parseBacktestCsv`, `tickerForm`.
- **Left out:** saved runs, multi-ticker comparison, real option history. Queue item B3 covers fitting to real IV.
- **Invariant risks:** none to live picks. Show the provider and date range, and keep the modeled-options disclosure. Use New York dates. Drop today's unfinished bar. Refuse to load when `ohlcAvailable` is false, and never invent highs, lows or volume.
- **Check first:** the form requires split-adjusted prices, so confirm both chart feeds return them.
- **Accept when:** loading a ticker and pressing Run works without a file; a close-only series shows a clear error; a failed request leaves the existing CSV untouched.

## 5. Event guard for held short options · M

- **Decision:** close or roll a position I already hold before earnings or a dividend?
- **Smallest version:** Needs Attention adds "Earnings before expiration · date · estimated" for each held short option, and "Ex-dividend date unverified" for in-the-money calls.
- **Files:** `public/accountAttention.js`, `public/eventGuard.js`, `public/app.js` only if the API function changes, one test.
- **Data:** earnings come from `market/overview` (10 tickers per call). **No server code supplies ex-dividend data:** `exDividend` is read in `public/`, but nothing under `src/` sets it. Version one can only prompt a manual check.
- **Reuse:** Codex's `earningsRisk` and `dividendGuardrail`. Build this after that work is committed and PERF-07 is fixed.
- **Left out:** a dividend provider, economic calendar, push alerts.
- **Invariant risks:** R5 needs an ex-date, dividend and time value, so never imply that it passed. Simulated earnings dates must not appear. The overview is one call per sync, not per poll.
- **Accept when:** earnings on the expiration date are flagged and the day after are not; a missing date does not read as safe; ETFs show no earnings flag; 12 tickers make two overview calls.

## Suggested order

1. PERF-01, PERF-02 and PERF-03. They share the sync path and protect the user's work.
2. PERF-05 and PERF-07, then PERF-04 step 1. Do PERF-04 step 2 before enabling Alpaca.
3. Features 2, 3 and 4, which are independent and mostly one file each.
4. Feature 1, then feature 5 once the event guard work is committed.
5. Remaining P2 items when their files are next open.
