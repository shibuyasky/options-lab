---
title: latest-change-report
updated: 2026-12-22
owner: Claude
tags: [options-lab, handoff]
---
# 6.3 Gemini sign-off fixes · 2026-12-22

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]] · branch `feat/astra-6-3-revamp`

**Status:** Preview only. `options-imxqaksyj` (`dcb5474`) is on https://optionslab-preview.vercel.app. Production is unchanged. **Still open:** the Monday freeze for 2026-12-21 (0 rows) needs a run in market hours. The previous report is in git history at `985e76c`.

## 1. What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Full chain from a ticket | Strategy Builder, Chain & Payoff | Same | Opens the ticket's own expiry and outlines its strike. Opening the tab by hand does the same. |
| Balance and watchlist (phone) | Two bars on every screen | One line on Scanner, Builder and Leaderboard | Tap **Watchlist** to open both. Paper keeps the full bars. |
| Pricing and quote sign-in (phone) | Above the option chain | Wheel Picks only | The chain starts higher. Full chain scrolls straight to the strikes. |
| Strike Ladder and Payoff & Compare (phone) | Below the finder controls | Same tabs | Picking a tab scrolls its results to the top. The ladder fills the screen. |
| Leaderboard method note (phone) | Always shown | Under **Filters** | The first contract shows without scrolling. |
| Bid / Ask, Credit, Collateral | Twice in the Review Ticket | Once, in the price panel | The repeated lower figures are gone. |
| Strategy builder rail (desktop) | Fixed width | Same | Narrower while nothing is staged. |
| Paper heading and sub-tabs | Paper Workspace | Same | No focus box on the heading. Phone sub-tabs fade at the right edge. |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://optionslab-preview.vercel.app/#paper, then **Strategy Builder**. On the top pick click **Review**, then **Full chain**. The highlighted date matches the ticket and its strike is outlined in green.
2. Click **Clear strategy**. The right-hand builder gets narrower and the chain wider.
3. Click **Paper Workspace**, then **Return to live workspace or sign-in**. A **Switch to Live Account** drawer opens; **Sign in** goes to the Auth0 login page.
4. On a phone open **Leaders**. The first contract shows without scrolling. Tap **Watchlist** at the top to open the balance and tickers.
5. On a phone repeat step 1. You land on the strike rows.
6. On a phone open **Builder**, then **Strike Ladder**, then **Payoff & Compare**. The rows and the whole chart show at once.

## 3. AI Agent Trading Verification
Rerun with `npm run agent:paper-trade -- --local` and `npm run qa:full`.
- PASS `npm run typecheck`, `npm run build`
- PASS `npm test`: 534 pass, 0 fail, 6 skipped (they need PostgreSQL; no database code changed)
- PASS `npm run audit:site`, `npm run audit:mobile`: 0 errors, including the new ticket expiry and strike check
- PASS `npm run agent:paper-trade -- --local`: shares, covered call, cash-secured put, winning close, spread, journal, CSV
- PASS on rerun `npm run qa:full`: 0 errors at six widths, 475 account checks. The first run found wrapped labels in a builder rail made too narrow; fixed.
- PASS Preview: health answers, Leaderboard sort, SPY chain with 20 strikes, owner route 401, Gemini brief 18 of 18
- FAIL (open) `/api/health` still reports `missing_monday_freeze`. Preview shares its data with Production, and no Monday in-session option quotes exist to backfill from.
- NOT TESTED: a completed Auth0 login, a real broker account, market-hours quotes, a real phone

## 4. Data Source / Sign-In Requirements
- **Signed out:** Paper, Scanner, Builder and Leaderboard work. Prices are delayed; practice chains are simulated.
- **Signed in:** On Preview, sign-in is Auth0 only. The Sign In / Create Account form exists only on the public site. Users (Owner) needs the owner account.
- **Live brokerage:** needs SnapTrade and is read-only. A Paper fill is simulated and is never a broker order.
