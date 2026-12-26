**Sprint 1 · Preview only.** Kevin requested a Preview deployment after reviewing the Windows browser startup failure. Branch `feat/astra-truthful-data` starts from `c27c2f1`. The GitHub workflow checks the desktop and two mobile widths independently. No production changes, migrations or live orders.---
title: latest-change-report
updated: 2026-12-25
owner: Astra
tags: [options-lab, handoff]
---

# Sprint 1 · Truthful data

**Implemented locally. Release blocked by browser startup.** The shared worktree was clean. Windows denied Git’s branch lock there, and the sandbox disallowed escalation. I created `feat/astra-truthful-data` from `c27c2f1` in a separate local repository at `%TEMP%\options-lab-astra\truthful-data`. Only the required ownership commit `5dcbb33` was made. The implementation remains uncommitted. No push, deployment, alias change, migration or live order occurred.

## What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| 1.1 Quotes | Market overview | Same | Delayed Yahoo prices take priority over simulation when primary feeds fail. |
| 1.2 Scoring | Score breakdown | Same | Real contracts ignore simulated IV Rank and realized volatility. |
| 1.3 Earnings | Scanner event details | Same | A single Yahoo earnings date fills a missing estimate. |
| 1.4 Yield | Scanner cards | Cards, table and review | When pricing crosses the target band, both yields appear. Qualification stays on the bid. |
| 1.5 Sizing | Max contracts | Same | The maximum remains visible beside a 20% guide that deducts existing ticker exposure. Incomplete accounts omit the guide. |
| 1.6 Fees | Practice Trade Journal | Same | The journal explains that Practice excludes fees. Balances are unchanged. |
| 1.7 Requests | Leaderboard filters | Same | Repeated clicks leave an identical pending request running. |
| 1.8 Expiration | Leaderboard DTE | Table, review and chart | New York days remaining appear by default. Hover for snapshot DTE, even after a live update. |

## How Kevin Can Personally Test It (Step-by-Step)

Use the fixed alias below once it points to this sprint.

1. Open [Paper Workspace](https://optionslab-preview.vercel.app/#paper) and click **Trade Journal**. Under **Commissions / fees**, look for “Not simulated · about $0.65 per contract”.
2. Choose **Options Scanner → Cash-Secured Puts → Target (Mid)**. Enter SOFI and click **Scan contracts**. On a fresh $100,000 account, a $13 strike should show 76 maximum and a 20% guide of 15. With six days left, a $0.13 target and $0.12 bid should show “5.00% at target · 4.62% at the bid” and **Below Target**. Open **Review Ticket** to compare. Available contracts vary.
3. Open **Leaderboard**, filter the browser’s Network panel to `/api/leaderboard?`, then double-click **Covered Calls (CCs)**. Expect one pending request for that query. Compare DTE with **Strategy Builder** for the same expiration and hover over the count to see the original.
4. Compare SPY and NVDA in [overview](https://optionslab-preview.vercel.app/api/market/overview?symbols=SPY,NVDA&includeClosed=true) and [tape](https://optionslab-preview.vercel.app/api/market/tape?symbols=SPY,NVDA). Each overview price should be within 2% of tape. Check the earnings status and open a Scanner score badge to inspect the volatility inputs.

## AI Agent Trading Verification

- **PASS** — `npm run typecheck`, `npm test` and `npm run build`. App tests had 717 passes, 0 failures and 35 database skips. Wheel engine passed 12/12. All eight sprint regressions failed before implementation and passed afterward. An existing bot test now ignores unused process output because Windows denied its pipe. All four exit-status assertions remain.
- **PASS with fixtures** — Local HTTP overview and tape matched exactly at SPY $740.23 and NVDA $141.83. NVDA earnings showed February 24, 2027 as estimated. Unit tests also covered KO, total feed failure, Nasdaq priority and mixed real and simulated rows.
- **BLOCKED** — `npm run audit:site`, `npm run audit:mobile`, `npm run qa:full`, `npm run agent:paper-trade -- --local` and `npm run agent:ux-scout` each exited 1. Windows denied browser startup. Nine viewport reports recorded zero checks and one startup error each. **Zero paper fills, management rules or journal entries were verified by the agent.**
- **Unchecked** — Preview price agreement, signed-in flows, market-hours quotes and physical phones. The compound checklist updated the architecture, invariants, changelog and queue. Three existing notes and the identical 62-line agent guides still exceed the checklist limits. The brief was copied byte for byte, including one diff context line flagged by Git for whitespace.

## Data Source / Sign-In Requirements

Signed-out visitors can scan delayed quotes, view the Leaderboard and practice locally. Guest trades reset on reload. Sign in to save Practice trades. Broker balances require a linked account, and authenticated market feeds require configured provider credentials. Practice fills are simulations.

The frozen Leaderboard imports `marketDataEngine.ts`, so I used a separate API overview service. All 27 frozen modules remain unchanged. The service has its own Yahoo cache, which can add requests and latency. Direct engine callers retain their existing behavior. SnapTrade recovery and sync indicators remain intact.
