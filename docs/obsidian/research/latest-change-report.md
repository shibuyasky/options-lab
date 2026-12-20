---
title: Latest change report
updated: 2026-12-19
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report
Released to Preview from `50cf53c` on 2026-12-19. Production is unchanged.

Why the Leaderboard was invisible: it existed only as uncommitted local code. It had never been pushed or deployed.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Weekly Leaderboard | Not deployed | Live sidebar, Paper tabs, Ctrl+K | Ranked puts and covered calls, with sorting, filters and pages |
| AI Autopilot | Overview and Scanner | AI Portfolio Insights | One copy |
| Manual CSV import | Scanner | Wheel Ledger → Import / Sync | Moved |
| Needs Attention | None | Top of Overview, and Paper → Positions & Risk | Expiry, strike and 50% profit alerts |
| Earnings warning | Scanner Status column | Under the contract name | Status shows one pill |
| Sweep-eligible profit | Grew when a covered call was bought back | Same place | Grows only after the covered shares are sold or called away |

## 2. How Kevin Can Personally Test It (Step-by-Step)

1. Open [Paper Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) and sign in to Vercel if asked.
2. Click **Leaderboard**. Expect S&P 500, Nasdaq and VIX values, a **Yahoo Delayed** label and ranked puts. The first load can take several seconds.
3. Click **Covered Calls**, then page **2**. Click **Wheel Score** twice and check that the order reverses.
4. Click **Review** on a row. Expect the price slider and **Portfolio Impact & Stress**. Close it and click the chart icon.
5. Sign in, switch to **Live**, and click **Leaderboard** in the sidebar. **Review** there says review only.

## 3. AI Agent Trading Verification

- **PASS** · Typecheck and build. 434 tests, 0 failures, 3 PostgreSQL skips. The Leaderboard database test passed separately on a disposable PostgreSQL 16 with the restricted role.
- **PASS** · Desktop and mobile audits, 59 checks each. `npm run qa:full`, 60 checks at 1920, 1440, 1280, 1024 and 390 px. No errors. These use fixture accounts.
- **PASS** · `npm run agent:paper-trade -- --local` at 1440 and 390 px. Simulated share, covered call, put, roll, close, spread and share sale reconciled to the cent.
- **PASS** · Live-trade agent 118 checks and FIGR agent 37 checks, 0 issues, with real delayed quotes and a made-up account.
- **PASS** · Deployed Preview API: 60 symbols, 200 puts and 200 calls. A refresh without credentials returned 401.
- **NOT TESTED** · The deployed page in a browser, a signed-in brokerage account, a physical phone, and the scheduled GitHub refresh.

## 4. Data Source / Sign-In Requirements

- Signed out: Paper and the Leaderboard work. Rankings use Yahoo Delayed quotes and estimated delta.
- The Leaderboard archive is not set up. Preview scans the market on demand, may miss a few symbols, and keeps no past weeks until the owner creates the tables.
- Live balances, positions and alerts need a signed-in, synced brokerage account.
- Every fill is simulated. No broker order was or can be placed.
