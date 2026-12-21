---
title: latest-change-report
updated: 2026-12-21
owner: Claude
tags: [options-lab, handoff]
---
# Codex takeover + Early Profit Velocity & Price-Shock Exit Advisor · 2026-12-21

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]] · branch `feat/astra-6-3-revamp`

**Status:** Preview only. `options-esn13cy7t` is on https://optionslab-preview.vercel.app, and `/api/health` reports `ok`. Production is unchanged.

**Commit #1 · `6bd7b88` · Codex's unfinished UI, completed**
- **Kept as written:**
  - Mobile shell: bottom tab bar, menu and balance toggle.
  - Shared strategy classifier, with SELL TO OPEN / BUY TO CLOSE / ROLL headers on every ticket.
  - Single-slider price negotiator and sticky ticket footers.
  - Phone Leaderboard labels and filters.
  - Calls/Puts option-chain sheet.
- **Fixed:**
  - Scanner card layout kept the table header below the 900 px fold.
  - A 3 px sideways scroll on phones in Strategy Builder.
  - Strike pills and steppers smaller than 40 px.
  - Two audit selectors broken by the new chip.
  - A chart check that failed at 360 px.

**Commit #2 · `865b0be` · Early Exit Advisor, plus QA regressions from the takeover**
- **Advisor:** `public/lib/earlyExit.js` (shared with `src/services/earlyExitAdvisor.ts`) computes profit captured, velocity pace, entry 30-day pace and remaining 30-day pace.
- **Signals:** `PRICE_SHOCK_EXIT` and `EARLY_VELOCITY_EXIT`, only at ≥ 4 DTE. The recommendation is "Close", or "Roll or Close" when rolling can restore yield.
- **Regressions `qa:full` found after the takeover, all fixed:**
  - 567 cramped-cell errors at 390 px. Fixed-layout tables kept the hidden Calls/Puts columns' width.
  - Desktop scanner rows taller than 95 px. The chip now sits inline.
  - The balance summary overlapped its toggle by 4 px.
  - Portfolio chips clipped.
  - The password "Show" button wrapped.
  - A timing race in the payoff-label check.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Fast-profit alert | Paper → Needs Attention: "50% profit target reached" | Same queue, one richer card | Title "Price Shock · Close or Roll" or "Fast Profit · 2d". Shows remaining vs entry 30-day pace and the one-line reason. Buttons: **Preview Close (BTC)**, **Preview Roll**, **Snooze Today**, **Stats**. Replaces the plain 50% line for that contract and is never shown twice. |
| Position badge | — | Paper → Positions & Risk → open a position | A "⚡ 58% in 2d · Close/Roll" button appears when a signal fires. It opens Stats. |
| Early Exit & Profit Velocity card | — | Stats drawer (Paper and Live), under P&L | Velocity pace, Remaining 30d yield and Entry 30d pace on every open short. On a signal it adds the reason plus **Close Position (BTC)** and **Preview Roll**. Live shows "Review Only · Copy Order". |
| Strategy chip (scanner table) | Its own line under the contract | Inline after the contract name | Desktop rows are short again. |
| Phone option chain / strike ladder | Fixed table layout | Automatic layout | The visible Calls or Puts columns use the full width instead of 24 px slivers. |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://optionslab-preview.vercel.app/#paper and sign in to Vercel if asked.
2. In Paper → **Market Scanner**, click **Scan**. Pick a put and click **Confirm paper trade**.
3. Go to **Positions & Risk** and expand the new position. Click **Stats**.
   - You should see an **Early Exit & Profit Velocity** card with a Velocity pace of about 0.0×, a Remaining 30d yield and an Entry 30d pace.
   - A brand-new fill has no signal and no buttons in that card.
4. A signal needs real time to pass: ≥ 35% captured within 2 days, or ≥ 50% within 7 days, on a contract that had ≥ 14 DTE at entry.
   - Rescan on a later day after the stock has moved away from the strike.
   - When it fires, the card appears at the top of **Needs Attention**.
   - **Preview Close (BTC)** opens the BUY TO CLOSE review. **Preview Roll** opens the roll list.
5. On a phone (390 px), repeat steps 2–3. There should be no sideways scroll, and Calls/Puts in Strategy Builder → Option Chain should show readable columns.

## 3. AI Agent Trading Verification
- PASS `npm run typecheck`
- PASS `npm test`: 495 passed, 0 failed.
  - `tests/early-exit-advisor.test.ts` covers: a 30-DTE CSP with 55% in 2 days (8.25× pace, Roll or Close); a covered call with a 37% one-day drop; the velocity rule; slow decay with no alert; 2 DTE deferring to the expiration alert; and invalid or zero quotes with no NaN.
  - `tests/paper-management.test.ts` checks that one card replaces the 50% alert and that Snooze hides it.
- PASS `npm run build`
- PASS `npm run audit:site` and `npm run audit:mobile` (390 and 360). The new step "Paper Stats drawer shows the Early Exit & Profit Velocity card without overflow" runs at all three widths.
- PASS `npm run qa:full`: 0 errors at 1920, 1440, 1280, 1024, 390 and 360, plus 475 account checks.
- PASS `npm run agent:paper-trade -- --local` at 1440, 390 and 360: stock, CC, CSP, winning close, spread, journal and CSV reconciled to the cent. Each fill also opens Stats and checks the Early Exit card. 0 Critical or High findings.
- **Not covered in a browser:** a fired signal. The audits use fresh practice fills, which capture 0%. The firing path is covered by the unit tests above.
- **Fixtures:** practice (simulated) chains only.

## 4. Data Source / Sign-In Requirements
- **Signed out:** Paper works fully, with simulated practice fills. Nothing reaches a broker.
- **Live (Auth0 on Preview):** the Stats card shows Remaining 30d yield from a current-market ask only. Velocity and signals show "—", because brokers don't send the date a position was opened. Live never submits orders; it only copies a limit order to paste.
- **Known limits:**
  - Signals use the fresh **ask**, as the Wheel invariant requires, not the negotiated sweet spot.
  - No prior-day mark is stored, so the one-day-drop rule can't fire in Paper yet.
  - Snooze Today is in-memory, like Hold.
  - The 50% / 7-day thresholds are fixed defaults, with no settings UI yet.
  - Live Overview and Wheel Ledger rows get no badge.
- `/api/health` reports `leaderboardSettlement.status = missing_monday_freeze` for the week of 2026-12-21. This is unrelated to this change; the Monday freeze hasn't run yet.
