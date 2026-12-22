---
title: latest-change-report
updated: 2026-12-22
owner: Claude
tags: [options-lab, handoff]
---
# 6.3 Phase 4 accuracy fixes · 2026-12-22

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]] · branch `feat/astra-6-3-revamp`

**Status:** Preview only. `options-czj3fse8m` (`2798ee6`) is on https://optionslab-preview.vercel.app. Production is unchanged and waits for Kevin's sign-off. The previous report is in git history at `7d83bbb`.

## 1. What Moved & Where to Find It
No screens moved. These numbers and rules changed.

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Assigned put value | Paper, Settle Expiration | Same | Shares are valued at the expiration close, unless a newer quote exists. |
| Covered call rolls | Paper, Preview Roll | Same | A roll below the highest original share cost is refused. |
| Call strike floor | Paper, Positions & Risk | Same | Covers a full 100 shares across mixed-cost lots. |
| Wheel ledger | Live, Wheel | Same | Overlapping puts reserve full cash. Only rolls the broker links count as rolls. |
| Trade Journal | Live, Journal | Same | Partial closes say what remains. Broker corrections update the entry and keep notes. |
| Portfolio scanner | Live, Scanner | Same | Missing or old broker data gives no contracts, not a guess. |
| Leaderboard live prices | Leaderboard, This Week | Same | Live needs quotes under 2 minutes old. Metrics clear when a contract goes in the money. |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://optionslab-preview.vercel.app/#paper, then **Trade Desk**. Buy 50 shares of a ticker twice. One covered call becomes available.
2. Open **Positions & Risk** and pick that ticker. The call strike floor shows the higher of the two costs.
3. Open **Leaderboard**, **This Week**, in market hours. After the first ranking of the day the badge reads Live Est.; before it, Delayed.
4. Signed in with a broker, open the Live scanner. With a sync under 30 minutes old it lists contracts; with an older one it lists none.
5. Click **Sync**, then **Journal**. Your own notes are unchanged.

## 3. AI Agent Trading Verification
Rerun with `npm run agent:paper-trade -- --local` and `npm run qa:full`.
- PASS `npm run typecheck`, `npm run build`
- PASS `npm test`: 538 pass, 0 fail, 2 skipped. Both skipped tests, and `user-auth`, pass on their own local PostgreSQL.
- PASS `npm run audit:site`, `npm run audit:mobile`: 0 errors
- PASS `npm run qa:full`: 0 errors at six widths, 475 account checks
- PASS on rerun `npm run agent:paper-trade -- --local` at 1440, 390 and 360: shares, covered call, cash-secured put, winning close, spread, journal, CSV. The first run failed because its Live badge fixture used a ranking from another day; the fixture was corrected, not the app.
- PASS migrations 015 and 016 on local PostgreSQL, repeated, and the app without 014 to 016
- PASS Preview: health, Leaderboard sort, SPY chain with 20 strikes (simulated: the free feed gave no chain at the time), private routes 401
- PASS Gemini brief: 18 of 18 screens
- NOT TESTED: a real broker account, live quotes in market hours, a real broker correction or linked roll, the migrations on the app database, a real phone

## 4. Data Source / Sign-In Requirements
- **Signed out:** Paper, Scanner, Builder and Leaderboard work. Prices are delayed; practice chains are simulated.
- **Signed in:** Paper trades are saved. Users (Owner) needs the owner account.
- **Live brokerage:** needs SnapTrade and is read-only. A Paper fill is simulated and is never a broker order.
