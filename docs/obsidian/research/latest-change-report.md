---
title: latest-change-report
updated: 2026-12-20
owner: Claude
tags: [options-lab, handoff]
---
# Strike count selector · UX scout and productivity tweaks · 2026-12-20

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[ux-scout-backlog]] · branch `feat/astra-6-3-revamp` (pushed). Previous report: the audit fix plan (waves 1–3), now in the changelog.

**Status:** checked locally; not deployed yet. Every deploy of this branch needs migration 013 on Neon first (handoff item Migrate-013), because the branch also carries the Wheel Ledger break-even fix. Production is unchanged (`options-hm8fkyec1`).

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Strikes: 10 20 30 40 All | — | Strategy Builder → "Pick legs from the chain" header, and Strike Ladder tab bar | Shows only the strikes nearest the money: half at or below the ATM strike, half above. Default 20 on desktop and 10 on phones. 10–40 is remembered; All lasts until reload. Counter reads "20 of 141 · ATM $727.5". |
| Center on spot | Chain panel header | Same button, now "Jump to ATM" | Label only. The chain still opens centered on the spot line. |
| Chain API | `GET /api/market/chain` | Same, plus `?strikes=10\|20\|30\|40\|all` | Returns only the window and a `strikeWindow` counter; a bad value gets a 400. Without the parameter the full chain comes back as before. |
| Copy limit order | — | Review ticket → price negotiator | Copies e.g. `STO 1x FIGR Dec 24 2026 $29.00 Call @ $0.45 Limit (Mid)` at your current limit; the button reads "Copied ✓". It is text for you to paste; nothing is sent. |
| Builder memory | — | Strategy Builder | Remembers ticker, Cash-secured puts / Covered calls, Pricing (Target/Bid) and the DTE horizon, per signed-in account or guest, on this device. |
| Session pill | — | Header, next to the quote-source badge | Shows Market Open, Pre-Market, After-Hours, Weekend Closed, Holiday Closed or Market Closed, in New York time with holidays and half days. Hover for why off-hours spreads are wider. On phones only the dot shows. |
| `/` shortcut | — | Anywhere outside a text field | Opens the ticker and command search. Esc closes the search, then the chart or dialog. |
| Watchlist quick actions | — | Chart card opened from a header ticker | Scan CCs, Scan CSPs and Option Chain buttons. |
| Empty filtered views | Text only | Same views | A way back: Clear search and Show all entries (Live journal), Clear filters (Paper journal), Reset filters (Paper contracts, Overview holdings). |
| Phone tap targets | 23–31 px | Same controls | At least 32 px: header Option Chain, Paper/Live, Auto, Sign In, Create Account, sign-in ✕, Review Ticket, strike pills. |
| UX scout | — | `npm run agent:ux-scout` (`--local`) and `npm run agent:ux-scout:preview` | Crawls every surface at 1440×900 and 390×844 and writes [[ux-scout-backlog]] with screenshots in `dist/audit/ux-scout/`. |

## 2. How Kevin Can Personally Test It (Step-by-Step)

After Migrate-013 and the Preview deploy:

1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper. The header shows the session pill. On a Sunday it reads **Weekend Closed**; hover it for the spread note.
2. Press `/` (not in a text box). The command search opens. Press Esc to close it.
3. Click **Option Chain** in the header and load SPY. "Pick legs from the chain" shows **Strikes: 10 20 30 40 All** and a counter such as "20 of N · ATM $…". The table has 20 rows centered on the Spot line. On a phone it has 10.
4. Click 40, then All, then 10. Rows change at once with no loading flash. Reload: your last 10–40 choice stays, while All resets to the default.
5. Open the **Strike Ladder** tab. It uses the same count. **Jump to ATM** scrolls to the spot line.
6. Back on **Top Picks**, click **Review Ticket**. In the price negotiator click **Copy limit order**. It reads "Copied ✓", and pasting gives one order line at your limit. Press Esc to close the ticket.
7. Switch to Covered calls and Pricing Bid, pick a 90-day horizon, then reload. All three choices and the ticker come back.
8. Click a ticker in the header watchlist. The chart card shows **Scan CCs · Scan CSPs · Option Chain**. Option Chain opens the chain for that ticker.

## 3. AI Agent Trading Verification

Rerun: `npm run agent:paper-trade -- --local`, `npm run qa:full` and `npm run agent:ux-scout`.

- PASS · typecheck and build.
- PASS · `npm test`: 479 passed, 5 skipped (database-gated). New: `strike-window.test.ts` (SPY at $728.41 with 20 strikes centered on $727.50, without $500 or $850; every count; edge clamping; empty and single-strike chains), `ux-productivity.test.ts` (ET session incl. holidays and half days, order text, preferences per account), and an API check for `?strikes=`.
- PASS · `audit:site` and `audit:mobile`, 0 errors. A new step loads a 141-strike SPY fixture and checks the defaults (20 on desktop, 10 on phones). It clicks 10/20/30/40/All with centered counts, confirms All is not saved, checks the Strike Ladder count and the opening scroll position, and finds 0 px page overflow.
- PASS · `qa:full`: 73 checks at 1920, 1440, 1280, 1024 and 390; 337 account checks.
- PASS · paper agent at 1440 and 390, reconciled to the cent.
- PASS · UX scout: 0 P0, 0 P1, 0 P2. It also checks the new features in the browser: session pill, `/`, Esc, watchlist → Option Chain, and Copy limit order text and confirmation.
- Fixtures and skips: the audits use fixture quotes. The scout runs the real API locally, signed out with no keys, so Live-only views (Live journal, Overview holdings) were fixed by reading the code, not crawled. Nothing ran against a live broker or in market hours.

## 4. Data Source / Sign-In Requirements

- **Signed out:** everything above works on modeled or delayed quotes. Paper fills are simulated and never reach a broker. Copy limit order only copies text.
- **Signed in:** Builder memory is kept per account on this device. The Live journal and Overview holdings reset buttons need synced data to appear.
- **Broker keys:** none needed for these changes.

## Remaining micro-ideas from the scout
1. Remember the last expiration per ticker.
2. "Copy all" qualified Top Picks as limit-order lines.
3. Net credit after fees beside the 30-day yield in the Strike Ladder.
4. An "Earnings in window" filter chip on the Strike Ladder.
5. Shortcut hints (/, Esc, Ctrl+K) in the command palette.
