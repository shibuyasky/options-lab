---
title: latest-change-report
updated: 2026-12-20
owner: Claude
tags: [options-lab, handoff]
---
# Paper layout, front nav and Payoff & Compare chart · 2026-12-20

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · branch `feat/astra-6-3-revamp`. Builds on the strike selector (`6662704`) and the UX scout release (`f7a735b`), which are not deployed yet either.

**Status:** live on Production `options-t7vh1ma1s` at https://options-lab-one.vercel.app (owner approved; undo target `options-hm8fkyec1`) and on Preview `options-d01jr16l3` with the fixed alias. Migration 013 was applied to Neon first. Production was checked in a real browser at 1440×900 and 390×844:
- Four front tabs, a one-row journal toolbar on desktop and "All strategies".
- No trapped scroll and 0 px sideways overflow.
- Strategy Builder on SPY: 20 of 49 strikes on desktop and 10 on a phone, with no $850.
- Compare chart: 11 labels at 12 px with no overlaps, and live A/B cards.
- 0 console errors.

`/api/health` reports `ok` and `strikes=20` returns 20 of 41 strikes. Preview was checked over authenticated HTTP only, because the stored Vercel OIDC token expired.

**Why Strategy Builder still showed $850 strikes:** the strike selector was never deployed. Neither live page contains it: `#lab-strike-window` is absent from both deployed HTML files. The code is correct locally. Strategy Builder draws an ATM-centered window in both the chain table and the Strike Ladder, while it still fetches the full chain, because Top Picks, leg pricing and the roll comparator score every strike. `?strikes=` on `/api/market/chain` trims the payload for display-only callers.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Trade Journal | Front tab bar (5th tab) | Paper Workspace → Trade Journal | Front bar is Paper Workspace · Options Scanner · Strategy Builder · Leaderboard (plus Users (Owner) for the owner). `#journal` and `#paper/journal` still open it, with Paper Workspace highlighted. |
| Paper account summary | 2-row $100,000 grid plus 4 risk cards above every Paper page | One slim strip above the desk tabs | Available cash · Realized Wheel P&L · Details ▾ · Needs Attention · Portfolio risk · Reset $100k. Details opens Net liquidity, Equity holdings, Open option P&L, Reserved cash, Shares / locked, Sweep-eligible profit. |
| Exposure cards | Above every Paper page | Paper → Positions & Risk → Exposure | Capital deployed, Unlocked share lots, Active short contracts, Top ticker / net, Released collateral. |
| Paper page scrolling | Inner scroll box sized to the space left (often a sliver) | Whole page scrolls | At 1440×900 the active page starts about 465 px down with 435 px visible. No sideways scrollbar under the summary. |
| Journal toolbar | 4 stacked full-width bars, "All strategys" | One row (wraps on phones) | Date: Newest · All tickers · All strategies · Export CSV. |
| Compare expiration P&L | Stretched 1080×240 canvas, oversized text, $0 and profit labels stacked | Same place: Strategy Builder → Payoff & Compare | SVG drawn 1:1 in pixels with 12 px Inter tabular labels. 18% headroom above max profit, Y labels at least 18 px apart, $0 on the dashed line, a separate **Max +$…** tag, 5 price ticks, a dashed crosshair with glowing dots, and a pill reading `price · % · A P&L · B P&L`. |
| A / B results | Raw text lines | Two cards (emerald A, cyan B; stacked on phones) | `A · Jan 19 $60.00 Call` with P&L at the slider price in green or red, then Bid / Limit, Credit, Breakeven, DTE · 30d pace. |
| Builder payoff chart | Text scaled with the chart width (≈16 px desktop, ≈9 px phone) | Same chart | Labels stay 12 px at any width. The "Underlying · USD" title is gone because it sat on the last price tick; the ticks already show $. |
| Chart card (watchlist ticker) | Closed on pointer-down outside it | Closes on click outside it | Clicking a button below the open card no longer misses because the page jumped first. |

## 2. How Kevin Can Personally Test It (Step-by-Step)

1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper. The front tabs read Paper Workspace · Options Scanner · Strategy Builder · Leaderboard, with no Trade Journal.
2. Under the Paper heading, one strip shows Available cash $100,000.00, Realized Wheel P&L, **Details**, Needs Attention · 0, Portfolio risk 0.0% and Reset $100k. Click **Details** to see the other six numbers.
3. Click **Trade Journal** in the Paper desk tabs. Date: Newest, All tickers, **All strategies** and Export CSV sit on one row, and the journal fills the rest of the screen. Scroll: the whole page moves, with no small inner box.
4. Click **Positions & Risk**. The Exposure card with the four tiles is at the top.
5. Open `#journal` directly. You land on the same Paper journal page.
6. Click **Strategy Builder**, load SPY and open **Payoff & Compare**. Axis labels are small and sharp, `$0` sits alone on the dashed line, and a green **Max +$…** tag marks the profit plateau. Drag **Stock at expiration**: the crosshair, dots, top pill and A/B cards update together.
7. On a phone (390 wide), the A and B cards stack and nothing scrolls sideways.
8. Strike trim: in Strategy Builder the chain table and the Strike Ladder show **Strikes: 10 20 30 40 All** with 20 rows on desktop and 10 on a phone. $850 appears only after **All**.

## 3. AI Agent Trading Verification

Rerun: `npm run agent:paper-trade -- --local`, `npm run qa:full`, `npm run agent:ux-scout`.

- PASS · typecheck and build.
- PASS · `npm test`: 481 passed, 5 skipped (database-gated). New `contract-compare.test.ts`: 18% headroom, $0 always labelled, max profit never an axis label, labels at least 18 px apart, flat and all-profit charts.
- PASS · `audit:site` (1440) and `audit:mobile` (390), 0 errors. New checks:
  - Front tabs are exactly the four.
  - `#paper/journal` toolbar is one row on desktop, reads "All strategies", has no inner scroll box, the strip doesn't scroll sideways, the exposure cards sit on Positions & Risk, and at least 320 px of journal shows at 1440×900.
  - Compare chart at slider 0, −30% and +30%: no overlapping labels (axis, Max tag and pill), 10–14 px text, SVG width equal to its box, labels inside the plot, no canvas or SVG text, and the cards change with the slider.
  - Builder payoff chart labels don't overlap and render 10–18 px tall.
  - The existing SPY strike-count step still checks 20 rows on desktop, 10 on phones and no $850 by default.
- PASS · `qa:full`: 75 checks at 1920, 1440, 1280, 1024 and 390; 337 account checks.
- PASS · paper agent at 1440 and 390: stock, covered call, cash-secured put, both quote sources, winning close, spread, journal and CSV, reconciled to the cent.
- PASS · UX scout: 0 P0, 0 P1, 0 P2.
- Test fixes, no change to what they verify:
  - The agents read Paper numbers with `textContent`, since they now sit in the closed Details panel.
  - The paper agent may GET `/api/leaderboard`, because the tab-key wrap check now lands on Leaderboard.
  - `qa:full` measures SVG text at drawn size.
  - The owner QA opens the journal by `#journal`.
- Fixtures and skips: audits use fixture chains; SPY uses a 141-strike fixture. Nothing ran against a broker or in market hours. Production was walked in a browser, and Preview was checked over HTTP only.

## 4. Data Source / Sign-In Requirements

- **Signed out:** everything above works on modeled or delayed quotes. Paper fills are simulated and never reach a broker.
- **Signed in:** the same layout; Paper trades are saved to the account.
- **Broker keys:** none needed. The compare chart and cards are estimates before fees, not orders.
