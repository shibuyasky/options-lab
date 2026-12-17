---
title: Latest change report
updated: 2026-12-17
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report
Watchable FIGR agent and Options Scanner fixes · Preview only · [[../05-Handoff-Queue]]

## What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Watchable browser agent | None | `npm run agent:watch-figr` | Drives the Scanner in a visible Chrome window with a glowing cursor, click ripples and a live step and issue counter. |
| Max absolute delta | `Relax Filters` set it to 0.8 and it stayed | Same field | Starts at 0.4. Relaxing widens spread and liquidity only. The matching preset lights up as you type. |
| Account strip (4 columns) | Under the filters | One line under the filters | Account, unlocked lots and sync time. Adds Margin Debit and Available Cash when you owe margin. |
| Account total | Added up separately in the Scanner | Same server total as the header | All Synced Accounts always equals the header. The header says `all accounts`, or `partial` when one is left out. |
| Negative cash | `Cash -$…` | Scanner, Guardrails, Overview and Insights | Reads `Margin Debit $…`. |
| Account picker | Beside the delta field | Its own row, beside Advanced Filters | Wide enough to show the full balance text. |
| Holdings chips | Their own row | Beside Import & Scan My Portfolio | One line that scrolls. |
| Top Pick cards | Cut off at 1440×900 | Same place, higher up | Cards, buttons and the table header fit on the first screen. |
| Credit on a card | `Est. total credit` with 0 contracts | Same place | `Est. credit (1x)` when you cannot open any. The total appears from 1 contract up. |
| Notification bell | Small square | Same place | Larger icon in a round frame. Green edge and badge when alerts are active. |

## How Kevin Can Personally Test It (Step-by-Step)
**Watch the agent on Preview** (PowerShell). Use a checkout that has commit `1fb309e`, such as `C:\Users\user\projects\options-lab-scanner`, or run `git pull` first in `C:\Users\user\projects\options-lab`:
```powershell
npm run agent:watch-figr -- --url https://options-lab-phase2-kevinmontoya459-5762.vercel.app
```
1. Chrome opens with its own profile. Sign in to Vercel and Options Lab if asked. The agent waits up to 5 minutes and never reads what you type.
2. Choose **Live** if the workspace opens in Paper. The agent then takes over.
3. Watch the 11 steps. The pill at the bottom left shows the step, the action and the issue count.
4. To watch without signing in, run `npm run agent:watch-figr`. It uses real FIGR quotes and a made-up account.

**Check it by hand:**
1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper, choose **Live** and sign in.
2. Open **Options Scanner**. Max absolute delta reads `0.4` and **Income (≤ 0.40Δ)** is lit.
3. Select **All Synced Accounts**. Its Net matches Net liquidity in the header.
4. Type `figre`, pick FIGR, choose **Covered Calls**, and press **Scan contracts**.
5. At 1440×900 the cards, their buttons and the table header show without scrolling.
6. If you hold no free 100-share lot, the card reads `0 · needs 100 free shares` and `Est. credit (1x)`.

## AI Agent Trading Verification
| Check | Result |
|---|---|
| `npm run typecheck`, `npm run build` | PASS |
| `npm test` | PASS, 392 passed, 0 failed, 2 skipped (they need PostgreSQL) |
| `npm run audit:site`, `npm run audit:mobile` | PASS, 51 checks each, 0 errors |
| `npm run qa:full` (1920, 1440, 1024 and 390 px) | PASS, 52 checks at each width, 0 errors |
| `npm run agent:paper-trade -- --local` | PASS at 1440 and 390 px: stock, covered call, cash-secured put, winning close, spread, journal and CSV reconciled to the cent |
| `npm run agent:watch-figr:headless` before the fixes | 9 issues in 37 checks |
| `npm run agent:watch-figr:headless` after the fixes | PASS, 0 issues in 37 checks, real FIGR quotes |
| `npm run agent:watch-figr` (headed) | PASS, 0 issues in 37 checks, 49 seconds. Run before the last small fixes; the headless rerun covers those. |
| Top Pick fold at 1440×900 | PASS: cards end at 792 px (was 1033), table header at 877 px (was 1134) |

Rerun: `npm run agent:paper-trade -- --local` and `npm run qa:full`.

Deployment `dpl_7ALqqPHj7qNATBdxQXAdGy2JgHVZ` (commit `1fb309e`), target Preview, on the fixed alias. Eight changed browser files match the tested files, and the health probe returned 162 INTC contracts from Yahoo.

**Not tested:** the agent or the Scanner against the signed-in Preview with the real brokerage account. Google sometimes refuses sign-in in an automated browser; if it does, use the local command above. The site audits use fixture accounts and quotes. No physical phone was used.

## Data Source / Sign-In Requirements
- **Signed out:** Paper, Finder and Chain work. The Options Scanner needs sign-in.
- **Agent without `--url`:** no sign-in. Real delayed Yahoo quotes, a made-up margin account, and no broker connection.
- **Agent with `--url`:** your sign-in, kept in `%USERPROFILE%\.options-lab-agent`. Delete that folder to forget it. Balances stay out of the committed report. Screenshots can show them and stay in `dist/`, which is never committed.
- **Yahoo:** option quotes can lag about 15 minutes, and delta is estimated.
- The agent never submits a ticket. Tickets are paper drafts. No broker order is ever sent.
