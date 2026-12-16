---
title: Paper trading desk handoff
updated: 2026-12-16
owner: Codex
tags: [options-lab, research, handoff]
---

# Post-Change User Handoff Report
[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]]

## What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Holdings, management and shock | Stacked Paper cards | Positions & Risk | Share locks, sale and call shortcuts, position actions, collapsible stress test |
| Stock and options orders | Stock form and separate builder | Trade Desk | Size shares or dollars, inspect quotes, search six strategies and review payoff |
| Radar | Below account controls | Market Scanner | Changing source runs a scan or shows recovery actions |
| Profit allocation | Allocation form | Profit Reinvestment | Four presets, custom weights, sample budgets and staged orders |
| Ledger | Expandable journal | Trade Journal | Summary, linked rolls, filters, sort and CSV |

Each tab has a URL and remembers the last selection in this browser session. The account stays above a scrollable work area. Long lists still scroll inside the panel. The paper ledger is in memory. Reloading resets trades.

## How Kevin Can Personally Test It (Step-by-Step)

1. Open [Paper Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) signed out. Select **Positions & Risk**. Expect $100,000 in cash and empty holdings in a fresh session.
2. Click **Trade Desk → Stocks → NVDA**. Check the source and ET time. Click **View Chart**, dismiss the chart, then choose **100 sh · 1 CC lot → Buy shares** if affordable. Expect a fill confirmation, less cash and 100 shares in **Positions & Risk**.
3. Click **Sell Covered Call** on the holding. Select an expiration, click a strike, set one contract and review the payoff. Click **Execute Paper Trade** for an eligible contract. Verify 100 locked shares. Repeat under **Trade Desk → Options & Spreads → Cash-Secured Put** and check the reserve. Eligibility varies with quotes.
4. Click **Market Scanner → Scan Watchlist**. Choose **Reported quotes · read only**. Signed out, expect a sign-in explanation. Click **Switch to Practice Model** and expect a fresh scan.
5. Click **Profit Reinvestment → Preview with $2,500 sample profit → Wheel + Bull Call Upside**. Expect $1,000 cash, $750 ETF and $750 bull call. Turn off preview. Only eligible realized funds can stage orders. With enough profit from a winning close, click **Stage Trade →** on the bull call card and review max loss before executing.
6. Press **Ctrl+K**, open the journal and check **Trade Journal** is selected. Filter by ticker, sort by profit and date, then click **Export CSV**. Expect `paper-journal.csv` containing the filtered rows.

## AI Agent Trading Verification

- PASS `npm run typecheck` and `npm run build`. PASS `npm test` with 357 passes, zero failures and two PostgreSQL skips because TEST_DATABASE_URL was unset.
- PASS `npm run audit:site` and `npm run audit:mobile` by browser reports, 48 checks each and zero errors. The desktop process exit code was not captured.
- PASS `npm run qa:full` with 49 checks each at 1920×1080, 1440×900, 1024×768 and 390×844. Zero reported errors.
- PASS `npm run agent:paper-trade -- --local` at 1440×900 and 390×844. Both runs visited all five tabs, bought 100 NVDA shares, sold a covered call and cash-secured put, checked locked shares and reserve, scanned Practice, exercised the signed-out Reported fallback, closed the winning call, compared sample and eligible budgets, staged and filled a bull call spread, sorted the journal by date and profit, checked CSV contents and sold the shares. Cash checks reconciled to the cent.
- PASS separate Wheel sequence with assignment, call-away, put and call rolls, closes and rollback checks. Four Wheel entries reconciled across both runs. Zero failed steps or runtime errors. Browser coverage does not establish every provider or strategy combination.

## Data Source / Sign-In Requirements

Signed out, stock tickets depend on the underlying tape. Practice uses modeled option quotes. Reported chains need an authorized signed-in feed or configured local Robinhood access. Delayed chains are read only. Paper orders never reach a broker. The 4.39% cash assumption is illustrative.

Unverified items include signed-in market-hours data and provider failures against real accounts. The browser run uses controlled prices. Expiry availability depends on the feed. Wheel eligibility and profit guardrails still apply. There is no automatic expiry settlement for longs and spreads.
