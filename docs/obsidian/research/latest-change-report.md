---
title: Latest change report
updated: 2026-12-17
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report
Options Scanner table simplified to fit one screen · Preview only · [[../05-Handoff-Queue]]

## What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Results table | 16 columns with sideways scrolling | Same place, 7 columns | Contract, Profit, Return, Prob. OTM / Δ, Your Position, Status, Action. |
| Quote source and time | A pill on every row | Once, above the table | Shows the oldest quote time. Only a row from another feed names its own. |
| Cost and breakeven pill | `Vs cost / breakeven` column | `Your Position` column | Shows your shares and max profit, shares needed, or whether your cash covers it. |
| Verdict text | Expanding text in the row | Status pill and Contract Details drawer | One pill: Top Pick, In Target, Above Target, Below Target or Filtered Out. |
| Contract details | None | Click a row or `Review` | Four cards: profit, holdings and upside, takeaway, market check. |
| Spread, open interest, volume, IV, breakeven | Table columns or row text | Contract Details drawer | No longer sortable in the table. |
| Compare | Its own column | Checkbox beside the contract | Works as before. |
| Phone layout | Table with sideways scrolling | One card per contract | No sideways scrolling. |

## How Kevin Can Personally Test It (Step-by-Step)
1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper, choose **Live** and sign in.
2. Open **Options Scanner**, type `FIGR`, and press **Scan contracts**.
3. Check the line above the table. It shows matches, the feed and the time once, for example `3 matches of 133 · Yahoo delayed · 1:01 PM ET`.
4. Check that the table has seven columns and no sideways scrollbar.
5. Click a row, or press **Review**. The drawer shows four cards. Press **×** or Esc to close it.
6. Press **Show … filtered out** and review one of those rows. The drawer says why it was filtered, and **Review Ticket** is disabled.
7. Tick two checkboxes. The comparison opens below the table.

## AI Agent Trading Verification
| Check | Result |
|---|---|
| `npm run typecheck`, `npm run build` | PASS |
| `npm test` | PASS, 391 passed, 0 failed, 2 skipped (they need PostgreSQL) |
| `npm run audit:site`, `npm run audit:mobile` | PASS, 51 checks each, 0 errors |
| `npm run qa:full` (1920, 1440, 1024 and 390 px) | PASS, 52 checks at each width, 0 errors |
| Scanner table at 1280×800, 1440×900, 1920×1080 and 390×844 | PASS: 7 columns, no sideways scroll on the page or table, no repeated feed pills, no ranking jargon, no clipped pills |
| `npm run agent:paper-trade -- --local` | PASS at 1440 and 390 px: stock, covered call, cash-secured put, winning close, spread, journal and CSV reconciled to the cent |
| Deployed Preview | PASS: the 5 changed browser files match the tested files, and the health probe returned 162 INTC contracts from Yahoo |

The first full run failed at 1920 px. Closing the drawer and quickly opening another contract could leave it blank. That was fixed and every check was rerun.

Deployment `dpl_GNRapSMqRvePfxJ2zuRoV4Vh7ARB` (commit `0d82c4a`), target Preview.

Rerun: `npm run agent:paper-trade -- --local` and `npm run qa:full`.

**Not tested:** a signed-in scan on Preview with the real brokerage account, a hosted browser audit (the Preview requires a Vercel login), and a physical phone. The browser audits use fixture accounts and quotes.

## Data Source / Sign-In Requirements
- **Signed out:** Paper, Finder and Chain work. The Options Scanner needs sign-in.
- **Signed in:** ticker scans work without a broker. `Your Position` needs a synced brokerage, and profit needs a synced average cost.
- **Yahoo:** option quotes can lag about 15 minutes. Delta is estimated and marked `est.`, so the "safe" percentage is an estimate too. The time shown is the stock quote's.
- **Tradier or Robinhood:** live quotes when configured or connected.
- Tickets are paper drafts. No broker order is ever sent.
