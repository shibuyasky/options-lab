---
title: Rapid-click safety report (archived 2026-12-20)
updated: 2026-12-20
owner: codex
tags: [options-lab, report, leaderboard]
---
# Rapid-click safety and rollout

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Weekly Leaderboard | Paper and Live | Same tabs | Rows stay visible with a spinner. Filters wait 200 ms. Repeat queries use a 60-second active or 10-minute settled cache. |
| Options Scanner and Strategy Builder | Scanner and Builder | Same tabs | New selections supersede pending scans and expiration reads. |
| Overview, Wheel Ledger and Journal | Live workspace | Same tabs | Late reads cannot overwrite newer results. Saves and imports remain serialized. |

**Root cause.** In 100 recent Vercel Leaderboard logs, 13 reads hit `429 rate_limited:public-tape` (11 Preview, 2 Production). Each click requested the page and its included weeks separately against a shared 120/minute budget. The generic error handler erased rows on non-200 responses. It already checked its abort signal but lacked a sequence guard and separate `AbortError` handling. `replaceState` did not trigger a hash loop. The sample had no 5xx. Sorting runs in memory. No Neon concurrency failure was reproduced.

Scanner also skipped strategy changes while its previous scan was pending. The two public reads now share a separate 600/minute per-IP limit. The server shares pending database reads and caches snapshots by week and strategy. One transient retry waits 250 ms. Rate limiting has its own message and honors `Retry-After`.

## 2. How Kevin Can Personally Test It (Step-by-Step)

1. Start at [Paper Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) and open **Leaderboard**.
2. Quickly choose **Dec 14–18 → Dec 7–11 → Nov 30–Dec 4 → Dec 7–11**. Alternate **Covered Calls → Short Puts** twice.
3. Click **Profit / Contract**, reverse direction five times, then choose **Under $50 → $50–$150 → All**. Expect Dec 7 short-put winners in ascending profit order, with no empty flash or error. Select **50** under **Per page** to see all 50.
4. In **Options Scanner**, scan AAPL and rapidly switch calls and puts, ending on puts. In **Strategy Builder**, change expiration while refreshing. Check that rows match the last choice. In Live, switch **Overview → Wheel Ledger → Journal** and toggle **Manual → Auto-tracked → All**. The last selection should remain visible.

## 3. AI Agent Trading Verification

- **PASS** — Typecheck, 465 tests with zero skips, build, desktop and mobile audits (70 each), `npm run qa:full` (71 at each of five widths, 337 account checks), and `npm run agent:paper-trade -- --local`. Both initial audits failed when the new test left the payoff chart hidden. Both passed after the test reopened it. The suite used Chromium fixtures and disposable PostgreSQL 18, including both directions for every Leaderboard sort.
- **PASS** — At 1440 and 390 px, each run simulated a Dec 24 NVDA $154 put ($118 credit) and $163 call ($133 credit). Four fills, four management pairs and four journal entries reconciled. Each run ended with $101,151 cash after assignment and call-away. Four timing observations remain. No broker orders were sent.
- **PASS** — [Preview query](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/api/leaderboard?page=1&week=2026-12-07&sortBy=realized_profit_per_contract&sortDir=asc) and [Production query](https://options-lab-one.vercel.app/api/leaderboard?page=1&week=2026-12-07&sortBy=realized_profit_per_contract&sortDir=asc) both returned HTTP 200 with 50 winners, $7 to $2,027 ascending. The Production browser burst ended on Dec 7 with 20 sorted puts on page 1 and zero console or HTTP errors.
- **Release** — [`8900a96`](https://github.com/shibuyasky/options-lab/commit/8900a969219848fc8fc22e314863b82a4520a111) shipped to Preview `options-eapllckfz` and Production `options-5t12yrm46`. The feature branch is the default and no `main` exists. Codex ran the work because Astra Medium was unavailable. Windows blocked browser workers and CLI networking, so verification used Vercel Sandbox and publication used the GitHub and Vercel connectors. Separate covered-call edits stayed outside this release.

## 4. Data Source / Sign-In Requirements

Leaderboard and Paper work signed out. Preview may require Vercel access. December backfills use real closing prices and estimated entries. Signed-in accounts retain Paper activity. Live portfolio, Ledger and Journal require an account, and brokerage data needs a working SnapTrade connection. Reported chains require configured provider access. Real broker sync, the Robinhood bridge and live intraday refresh were not tested.
