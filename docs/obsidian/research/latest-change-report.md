---
title: Latest change report
updated: 2026-12-17
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report
Options Scanner repair and portfolio-first redesign · Preview only · [[../05-Handoff-Queue]]

**Why scans failed:** Preview has no Tradier key. Its only chain feed was Cboe, which now redirects every ticker to a host that answers 403. Every ticker failed, not only FIGR. Yahoo's delayed chain now answers first.

## What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Option quotes | Cboe only on Preview | Same scan, Yahoo first | Order is Tradier, Yahoo, Cboe. A connected local Robinhood connector goes first. Every row shows the feed and quote age. |
| No-result message | "No market option quotes available" for every case | Amber box under the form | Separates filters that hid contracts (`Relax Filters`) from a feed outage and from a ticker without options. |
| Tickers | Plain text field | Options Scanner, first row | Suggestions by ticker or company with typo tolerance. Each ticker is a removable chip, up to 10. |
| Maximum delta | 0.30 | Second row | Default 0.40, range 0.05 to 0.80, three presets. Wheel Builder, Radar, Paper and autopilot stay at 0.30. |
| Account | Name and masked number | Second row, plus a strip below | Net, cash and covered-call lots in each option, `All Synced Accounts`, last sync time. No internal ids. |
| Portfolio import | None | Top of Options Scanner | `Import & Scan My Portfolio`, plus a chip for each holding or affordable watchlist ticker. |
| Strategy | Dropdown | First row | Smart Wheel (Auto), Covered Calls, Cash-Secured Puts. |
| Other filters | Ten open inputs | `Advanced Filters (8)` | Collapsed. Changes refilter loaded contracts without a new scan. |
| Results | One table | Top Picks cards, then the table | Up to three cards with `Review Ticket` and `Open Chart`, a sortable table, and a two-contract comparison. |
| Ranking notes, trade history, manual import | Open on the page | Collapsed below the results | Same content. |

## How Kevin Can Personally Test It (Step-by-Step)
1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper, choose **Live** at the top and sign in.
2. Open **Options Scanner**. The account list should show dollar balances.
3. Type `figre`. Pick **FIGR · Figure Technology Solutions Inc.** A `FIGR ×` chip appears.
4. Press **Scan contracts**. Expect cards and rows badged `Delayed · Yahoo` with a time. After hours the badge reads `Last close`.
5. Press **Conservative (≤ 0.20Δ)**. If nothing matches, the amber box says how many contracts were found. Press **Relax Filters**, then **Restore my filters**.
6. Press **Import & Scan My Portfolio**. Holdings with 100 free shares get covered calls. Affordable tickers get puts.
7. Tick **Compare** on two rows. The comparison opens at the bottom.
8. Press **Review Ticket** on a card. The paper ticket opens with the contract filled in. Nothing is saved until you stage it.

## AI Agent Trading Verification
| Check | Result |
|---|---|
| `npm run typecheck`, `npm run build` | PASS |
| `npm test` | PASS, 389 passed, 0 failed, 2 skipped (they need PostgreSQL) |
| `npm run audit:site` (1440×900) and `npm run audit:mobile` (390×844) | PASS, 50 checks each, 0 errors |
| `npm run qa:full` (1920, 1440, 1024 and 390 px) | PASS, 51 checks at each width, 0 errors |
| Scanner flow in those audits: `figre` to FIGR, 0.40 default, dollar balances, Relax Filters, portfolio import, 3 cards, comparison, Review Ticket | PASS, 0 px overflow, fixture data |
| `npm run agent:paper-trade -- --local` | PASS at 1440 and 390 px: stock, covered call, cash-secured put, winning close, spread, journal and CSV reconciled to the cent. Two simulated Radar fills per width. |
| Real chains, run locally through the scanner's ranking code, market open | PASS, provider Yahoo (table below) |
| Preview health probe on the fixed alias | PASS, provider Yahoo, 162 INTC contracts |
| Hosted browser audit | NOT RUN. The Preview requires a Vercel login, so the browser only saw the login page. Deployed files were compared with the tested files instead. |

| Ticker (latest 4 expirations within 45 days) | Calls loaded / matched | Puts loaded / matched |
|---|---|---|
| FIGR | 65 / 2 | 68 / 1 |
| SPY | 792 / 225 | 637 / 283 |
| NVDA | 214 / 65 | 202 / 46 |
| BRK.B | 143 / 5 | 124 / 7 |

Deployment `dpl_HVZTTZQZsoaXz9Y12JDa6VtSeLWq` (commit `63ec5e2`), target Preview.

Rerun: `npm run agent:paper-trade -- --local` and `npm run qa:full`.

**Not tested:** a signed-in scan on Preview with the real brokerage account, a live Tradier chain (no key; covered by fixtures), the Robinhood fallback in a browser, and a physical phone. The browser audits use fixture accounts and quotes.

## Data Source / Sign-In Requirements
- **Signed out:** Paper, Finder and Chain work as before. The Options Scanner needs sign-in.
- **Signed in, no broker:** ticker scans work with delayed quotes. Portfolio import needs a synced brokerage.
- **Yahoo (no key):** option quotes can lag about 15 minutes. It sends no greeks and no time per option quote, so delta is estimated from its implied volatility (marked `est.`) and the badge time is the stock quote's.
- **Tradier:** add `TRADIER_API_TOKEN` to Vercel Preview for live quotes and reported greeks.
- **Robinhood:** quotes come from the local connector when connected.
- **Known gap:** Cboe also supplied IV Rank, IV30 and HV30. Those can show as unavailable until it is replaced.
- Tickets are paper drafts. No broker order is ever sent.
