---
title: Latest change report
updated: 2026-12-19
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report

## 1. What Moved & Where to Find It

**Local only on `feat/astra-6-3-revamp`.** The release checks failed. No commit, push, Preview deployment or alias change was made.

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Weekly rankings | No weekly view | Workspace → Leaderboard, or Paper → Leaderboard | Compare short puts and covered calls across 62 symbols. |
| Market Pulse and archive | No weekly history | Above the rankings | View index changes, refresh time, source and available weeks. |
| Contract research | Scanner and Builder | Leaderboard → Review or Chart | Inspect the spread, Portfolio Impact, strike and breakeven. Review cannot submit orders. |

## 2. How Kevin Can Personally Test It (Step-by-Step)

1. Start at [Paper Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper). The alias still serves the previous release. These steps apply after deployment or on a local build with the API running.
2. Click **Leaderboard** beside Market Scanner. Choose **This Week** and check S&P 500, Nasdaq, VIX, the ET timestamp and source.
3. Choose **Under $50**, then **Reset Filters**. Click **Stock Price**, **Ann. Yield**, **% OTM** and **Wheel Score** twice each. Check that the values reverse direction.
4. Select **Covered Calls**, then pages **2** and **3**. Reload and confirm the strategy, sort and page persist.
5. Open **Review** and expand **Portfolio Impact**. Close it and choose **Chart** to check the strike and breakeven lines.

## 3. AI Agent Trading Verification

- **PASS** — Typecheck, build and all 8 leaderboard tests, including a disposable PostgreSQL 16 round trip. The local HTTP and DOM checks used Yahoo Delayed rows. The Tradier parser test used a fixture.
- **FAIL** — The single-process full test run had 421 passes, 5 failures and 0 skips. After a URL fix, all 12 tests in the three affected files passed separately. The full suite was not repeated.
- **BLOCKED** — Windows returned `spawn EPERM` before Playwright started. Desktop, mobile and full-site audits ran zero browser checks. Layout, chart rendering, console and network errors remain unverified.
- **BLOCKED** — The paper agent stopped at startup and reported `spawnSync git EPERM`. Zero trades were verified. Rerun `npm run qa:full` and `npm run agent:paper-trade -- --local` with browser subprocess support.

## 4. Data Source / Sign-In Requirements

Signed-out Paper can read rankings. The Dec 14 week is cached locally with **200 puts and 200 calls** from Yahoo Delayed. Default filters show 195 puts and 181 calls. Earnings dates can be estimates. Missing dates display **—**. Midpoint results are research only.

Neon and scheduled writes require `DATABASE_URL` in Preview and GitHub Actions. Refresh requires the cron secret or a rate-limited admin session. Live brokerage access, authenticated feeds, Neon and scheduled runs were not verified. The existing single Vercel cron is unchanged.
