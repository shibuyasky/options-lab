---
title: latest-change-report
updated: 2026-12-22
owner: Claude
tags: [options-lab, handoff]
---
# Options Lab 6.3 revamp · 2026-12-22

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[6.3-Revamp-Master-Plan]] · branch `feat/astra-6-3-revamp`

**Status:** Preview only. `options-1ztbpntry` (`9571a50`) is on https://optionslab-preview.vercel.app. Production is unchanged (`options-t7vh1ma1s`) and waits for Kevin's visual sign-off.

The previous report (release checklist) is in git history at `9571a50`.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Paper account figures | Stacked blocks above every Paper page | One strip at the top of Paper Workspace | Alerts, cash, realized P&L and one risk bar in a row. **Details** holds the rest. |
| Paper sub-tabs on phones | Wrapped over several rows | One row that scrolls sideways | Content starts higher on the screen. |
| Leaderboard sync | Automatic only, no controls | Leaderboard, This Week | **Auto-Sync**, **Sync Now** and the last sync time. It says when nothing was priced, when a sync failed and when it is paused. |
| Member results | Not available | Users (Owner), **Trades** button | A drawer with Paper results and trades. Live totals sit in their own section. |
| Payoff pickers | Long names, cut off | Strategy Builder, Payoff & Compare | Short names such as "Dec 24 · $725 Put". |
| Trade Desk ticker buttons | Old chain stayed while the new one loaded | Paper, Trade Desk, Options & Spreads | The old chain clears at once, so a picked expiry is no longer lost. |
| Company name on phones | Cut off with "…" | Strategy Builder header | Wraps to a second line. |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://optionslab-preview.vercel.app/#paper. One strip shows **Needs Attention · 0**, cash, realized P&L and the risk bar.
2. Click **Trade Desk**, **Options & Spreads**, then **NVDA**. The table empties, then fills. Pick another expiry straight away: it stays selected.
3. Click **Leaderboard**. Click **Sync Now**. With the market closed it says "No new prices · checked …". In market hours it says "Last sync …".
4. In market hours, turn **Auto-Sync** off. The badge changes to "Paused · Prices not updating".
5. Sort the table. The sync time returns to "Last sync —" because the rows are snapshot prices again.
6. Click **Strategy Builder**, **Payoff & Compare**. Both pickers show short contract names.
7. On a phone, swipe the Paper sub-tabs sideways and open a **Review** ticket. It slides up from the bottom.
8. Signed in as the owner, open **Users (Owner)** and click **Trades** on an account. Press Esc to close. Live totals read "unavailable" until migration 014 runs.

## 3. AI Agent Trading Verification
All on the code in `9571a50`, local browser with fixture data. Rerun with `npm run agent:paper-trade -- --local` and `npm run qa:full`.

- PASS `npm run typecheck`, `npm run build`
- PASS `npm test`: 519 pass, 0 fail, 1 skipped, with a local PostgreSQL
- PASS `npm run audit:site`; phone audit at 390 and 360 (the two halves of `npm run audit:mobile`)
- PASS `npm run agent:paper-trade -- --local` at 1440, 390 and 360: share buys, covered call and cash-secured put fills, atomic 2-leg roll with linked Journal rows, BTC close, roll drawer, four ways to close Market Snapshot
- PASS `npm run agent:ux-scout`: 0 P0, 0 P1, 0 P2
- PASS on rerun `npm run qa:full`: 0 errors at six widths and 475 account checks. The first run on this code timed out once on Sign Out at 1440, while the UX scout ran beside it. 41 targeted sign-out rounds then passed. The cause is not confirmed.
- PASS Preview: health, Leaderboard sorted ascending, SPY chain with 20 strikes, private routes refuse signed-out visitors
- PASS `npm run agent:gemini-brief`: 18 of 18 screens on Preview
- NOT TESTED: a real signed-in broker account, live quotes in market hours, migration 014 on the app database, a real phone

## 4. Data Source / Sign-In Requirements
- **Signed out:** Paper, Scanner, Builder and Leaderboard work. Prices are delayed (Yahoo) and practice chains are simulated.
- **Signed in:** Paper trades and the watchlist are saved. Users (Owner) needs the owner account.
- **Live brokerage:** needs a SnapTrade connection and is read-only. A Paper fill is simulated and is never a broker order.

## Live Market QA Scorecard

| # | Item | Result |
|---|---|---|
| 1 | Vault refresh and timestamps | NEEDS MARKET-HOURS CHECK: compare the balance with the broker. Scheduler and data shape PASS with fixtures. |
| 2 | Radar to chain to Paper | PASS |
| 3 | Needs Attention and 2-leg roll | FIXED & PASS |
| 4 | Portfolio Impact | PASS |
| 5 | Roll drawer opens on a held call | PASS |
| 6 | Phone sheet and Radar cards | PASS |
| 7 | Market Snapshot, four ways to close | PASS |
| 8 | Audit findings | FIXED & PASS. Lower-priority items are deferred in [[05-Handoff-Queue]]. |
| 9 | Paper agent automation | PASS |
| 10 | Full chain and release gate | PASS on Preview. Production waits for Kevin's sign-off. |
