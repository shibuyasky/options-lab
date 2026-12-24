---
title: latest-change-report
updated: 2026-12-23
owner: Claude
tags: [options-lab, handoff]
---

# Live Overview and Weekly Contract Picks

Built by Codex, finished and released to Preview by Claude on `feat/options-lab-6-4-overhaul`. All eight checks below pass. Production was not deployed and nothing was written to Neon by hand. Deployment: `options-nj0vimbas` (`da1f034`)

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

**Neon needs a new successful in-session refresh** to populate missing dates. Preview alone cannot add contracts to stored rankings. The change is on the default branch since 2026-12-23, with the owner's approval, so its next in-session scheduled run does this. No migration is required. Preserve frozen opening rows and previous weeks. At week-end the worker uses a midweek contract’s own expiration close. Later contracts stay `carried_over` until their own closing price is available and settle into the original week. No same-day annualization.

## How Kevin can personally test it after deployment

1. Start at [Paper Preview](https://optionslab-preview.vercel.app/#paper). Choose Leaderboard → Weekly Contract Picks → This Week → All (1–45d). Confirm descending scores and open a score to check the five factors on a new v2 row. During market hours live prices can change a score without moving its row, so small order differences are normal.
2. Choose Weekly, Mid and Monthly in turn. Expect 1–14, 15–30 and 31–45 days. Select an expiration and confirm all rows share it. An empty bucket can reflect the stored ranking or other active filters. Open a finished week and check Show All Tracked. Until the new scan is published, Weekly (1–14d) should be empty and say "No matches".
3. Sign in with a broker-linked account. Select Live → Overview. Check the Synced and Broker timestamps, then expand a ticker with a short call. Check covered and free lots against that account. Press Enter on ··· and Escape to dismiss it. Reopen it and select Stats. Inspect the collapsed small balances using Holding type.
4. Compare the four cards with the header and expand Details & quote sources. An incomplete underlying keeps its broker value. Missing estimates read —. If option closes are missing, the day card identifies a shares-only calculation.

## AI agent trading verification

| Command | Result | Evidence |
|---|---|---|
| `npm run typecheck` | PASS | App and wheel engine |
| `npm test` | PASS | App 628 passed, 0 failed, 25 skipped (need a database). Wheel engine 12 passed |
| `npm run test:db` | PASS | The same suite on a throwaway local PostgreSQL: 704 passed, 0 failed, 0 skipped |
| `npm run build` | PASS | |
| `npm run audit:site` | PASS | 1440px, 0 errors |
| `npm run audit:mobile` | PASS | 390px and 360px, 0 errors |
| `npm run qa:full` | PASS | 1920, 1440, 1280 and 1024: 108 checks each. 390 and 360: 110 each. Accounts: 475. 0 errors |
| `npm run agent:paper-trade -- --local` | PASS | 1440, 390 and 360: stock, covered call, short put, close, spread, journal and CSV, reconciled to the cent |

Found and fixed after Codex stopped:

- **Expiration day:** Roll, Close, Stats and Manage disappeared on the day a contract expires. They now stay until the closing bell, 1 PM ET on Christmas Eve.
- **Phones:** the new filters pushed the first contract below the screen. They now take one row you can swipe.
- **1024px:** the new date and day badges made Weekly Picks rows too tall.
- **Expiration menu:** picking a date clears the day filter, which could leave an empty table.
- **Moved only:** a ticker held in several accounts left rows without a ticker name. The whole group now hides.
- **Row menu:** a click between two menu items opened Stats. It now does nothing.
- **Weekly scan:** a date that fails to load is tried once more. A scan missing over a fifth of its dates publishes nothing.
- **Score study:** a study date that failed to load was silently replaced by the next one. The ticker is now left out.
- **Audit only:** the holdings step used up NVDA's once-per-session alert before the covered call step looked for it. No assertion was changed.

A full live scan without saving (2026-12-23, 15:14 ET, Yahoo Delayed, no keys) took 3.1 minutes: 62 of 62 tickers, 488 requests, none failed. Short puts by days to expiration: 25 in 1–7, 43 in 8–14, 56 in 15–30, 26 in 31–45. The ten best were at 8, 16 and 23 days.

These checks use fixtures and simulated fills. Not checked: a signed-in broker account on Preview, and option quotes from Tradier.

## Data source and sign-in requirements

Signed-out visitors can inspect the public archive and use Paper. Sample Snapshot is simulated. Yahoo is delayed and modeled deltas are labeled. Live holdings require an authenticated account and a connected brokerage. Market marks depend on provider coverage and option quote access. Live execution stays disabled. No trades were submitted.

Contact sheets and brief, made from the deployed Preview, signed out:

- `dist/gemini-brief/01-desktop-views.png`
- `dist/gemini-brief/02-desktop-modals.png`
- `dist/gemini-brief/03-mobile-tour.png`
- `dist/gemini-brief/GEMINI-BRIEF.md`
