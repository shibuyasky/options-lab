---
title: latest-change-report
updated: 2026-12-23
owner: Codex
tags: [options-lab, handoff]
---

# Live Overview and Weekly Contract Picks

**Local only** on `feat/options-lab-6-4-overhaul` at base `9262b3f`. Windows blocked Chromium startup. The release gate failed. No commit, push, deployment, alias change, production action or Neon write occurred.

## What moved and where to find it

| Feature | Old location | New location | What changed |
|---|---|---|---|
| Positions | Live → Overview, flat list | Position & Option Holdings | One parent per ticker and currency, masked account labels and lot counts calculated separately per account. Expanded contracts show calendar DTE, signed quantity, entry, broker mark and P&L. Use the chevron to collapse. |
| Small balances and actions | Main rows and repeated buttons | Crypto & Small Balances and the ··· menu | Crypto and standalone USD positions below $25 start collapsed without Hedge or Sell CC. Short options lead with Roll. Free lots expose Sell CC. Stats, Manage, Close, Hedge and Inspect remain available where applicable. |
| Estimates | Overview quote table | Market-Priced Holding Estimates | Four cards show broker-based estimated value and change, day move, signed option value and estimated P&L, plus source freshness and ET time. Details & quote sources contains individual marks, missing prices and methodology. |
| Contracts | Leaderboard → This Week | Weekly Contract Picks → This Week | All, Weekly, Mid and Monthly controls plus exact expiry. Each scored row opens its Wheel Score explanation. Older scores retain their historical explanation limits. |

### Why January 15 dominated

Tradier and Yahoo first filtered to 1–45 DTE, sorted by distance from 24 DTE, then kept one expiration in fast scans or two in the worker. On December 23, January 15 was 23 DTE. Multiple strikes on that date could take many ranks. Alpaca already fetched a wider chain. This is the code path that favored January 15. No live archive query was made.

Both scan modes now request every distinct eligible date within their time and rate budgets. New picks require |Δ| ≤ 0.30, a standard contract, bid ≥ $0.05, spread ≤ 25%, open interest ≥ 100 and volume ≥ 10. Keep the best bid-based v2 score per strategy and ticker for 1–7, 8–14, 15–30 and 31–45 days. Rank those winners by score, up to 150 per strategy. Display filters, including 12% minimum annualized yield and earnings, still apply. No horizon has a guaranteed slot. A partial fast scan cannot replace an in-session ranking. Display ticks leave snapshot ranks fixed.

**Neon needs a new successful in-session refresh** to populate missing dates. Preview alone cannot add contracts to stored rankings. After approval, run the full worker on the updated ref or sync the change to the default branch for its next scheduled run. No migration is required. Preserve frozen opening rows and previous weeks. At week-end the worker uses a midweek contract’s own expiration close. Later contracts stay `carried_over` until their own closing price is available and settle into the original week. No same-day annualization.

## How Kevin can personally test it after deployment

1. Start at [Paper Preview](https://optionslab-preview.vercel.app/#paper). Choose Leaderboard → Weekly Contract Picks → This Week → All (1–45d). Confirm descending scores and open a score to check the five factors on a new v2 row.
2. Choose Weekly, Mid and Monthly in turn. Expect 1–14, 15–30 and 31–45 days. Select an expiration and confirm all rows share it. An empty bucket can reflect the stored ranking or other active filters. Open a finished week and check Show All Tracked.
3. Sign in with a broker-linked account. Select Live → Overview. Check the Synced and Broker timestamps, then expand a ticker with a short call. Check covered and free lots against that account. Press Enter on ··· and Escape to dismiss it. Reopen it and select Stats. Inspect the collapsed small balances using Holding type.
4. Compare the four cards with the header and expand Details & quote sources. An incomplete underlying keeps its broker value. Missing estimates read —. If option closes are missing, the day card identifies a shares-only calculation.

## AI agent trading verification

| Command | Exit | Fresh evidence |
|---|---:|---|
| `npm run typecheck` | 0 | App and wheel engine passed |
| `npm test` | 0 | App 621 passed, 0 failed, 25 skipped. Wheel engine 12 passed, 0 failed. Total 633 passed, 0 failed, 25 database skips |
| `npm run build` | 0 | TypeScript, public asset checks and engine build passed |
| `npm run audit:site` | 1 | 0 checks, 1 browser startup error at 1440 |
| `npm run audit:mobile` | 1 | 0 checks, 2 startup errors at 390 and 360 |
| `npm run qa:full` | 1 | 0 checks, 6 viewport startup errors at 1920, 1440, 1280, 1024, 390 and 360 plus 1 account runner startup failure |
| `npm run agent:paper-trade -- --local` | 1 | 1 startup failure, 0 verified fills, 0 management pairs and 0 journal entries |

Windows returned `spawn EPERM` for Playwright. Chrome also reported denied IPC access. Sandbox policy rejected elevated launch. Rerun all seven commands in order in a browser-capable environment before shipping. Raw logs are under `dist/audit/verify-*.log`. Browser layout, zero overflow, native popover keyboard handling, live broker sync and authenticated feeds remain unverified.

Local DOM fixtures exercised grouping, 19/50 coverage, short and long options, collapse state, dust filtering, action callbacks, idle stale-price expiry and header reset, DTE and exact date filtering, and the five factors. Mock Tradier and Yahoo scans exercised multiple dates. File-backed settlement tests distinguished a Wednesday close from Friday and verified later carry-over. These checks used synthetic inputs.

## Data source and sign-in requirements

Signed-out visitors can inspect the public archive and use Paper. Sample Snapshot is simulated. Yahoo is delayed and modeled deltas are labeled. Live holdings require an authenticated account and a connected brokerage. Market marks depend on provider coverage and option quote access. Live execution stays disabled. No trades were submitted.

[Preview](https://optionslab-preview.vercel.app) remains unchanged. No post-deploy health check or Gemini run was performed. The files below are older December 22 artifacts and do not show this change.

- `dist/gemini-brief/01-desktop-views.png`
- `dist/gemini-brief/02-desktop-modals.png`
- `dist/gemini-brief/03-mobile-tour.png`
- `dist/gemini-brief/GEMINI-BRIEF.md`
