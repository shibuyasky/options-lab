---
title: Latest change report
updated: 2026-12-20
owner: claude
tags: [options-lab, report, leaderboard]
---
# Leaderboard: finished weeks with verified winners
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · [[01-Architecture]] · [[03-Wheel-Invariants]]

- **Production:** https://options-lab-one.vercel.app/#leaderboard · `options-czhljv8yw` (undo: `options-52qmbzozr`)
- **Preview:** https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#leaderboard · `options-kyyrao67z`

Both run `a626776` and share the Neon archive on `ep-hidden-boat`.

**One step for you:** add the owner `DATABASE_URL` as a GitHub Actions secret (repository → Settings → Secrets and variables → Actions). Until then the workflow skips, so the week of Dec 21 gets no Monday entry prices and no Thursday settlement. Earlier fixes (SnapTrade production keys, owner variables) are still open in [[05-Handoff-Queue]].

**December results** (real closes; Monday entries estimated)
| Week | Short puts win rate | Covered calls win rate | Rows kept |
|---|---|---|---|
| Nov 30 – Dec 4 | 77% (194 of 251) | 94% (248 of 264) | 50 + 50 |
| Dec 7 – Dec 11 | 61% (141 of 230) | 89% (218 of 245) | 50 + 50 |
| Dec 14 – Dec 18 | 95% (220 of 232) | 53% (131 of 246) | 50 + 50 |

## 1. What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Week switcher | Week list only | Pills at the top of Leaderboard, list kept | `This Week · Live Picks` (green dot) and one `Winners ✓` pill for each of the last 3 weeks. Older weeks stay in the list |
| This week | Week of Dec 14 | Week of Dec 21–24 | Live picks move to the next week at the last close. Saturday's capture is now Dec 21. Table and filters unchanged |
| Finished week scorecard | None | Above the table on past weeks | Win rate, winning contracts, average decay captured, top realized ROC. Hover for the definitions |
| Outcome table | Forward-looking columns | Past weeks | Mon → Fri close, contract, entry → exit, Time Decay, Profit / Contract, Realized ROC, Ann. Yield, OTM Cushion, Entry Δ, Outcome, `Chart` and `Scan Current`. Every column sorts both ways; IV, OI and Wheel Score sort from **Sort by** |
| Source badge | None | Past week header | `Dec Backfill · Real Market Close (Est. Mon Entry)`. Live-settled weeks will show `Verified Live Settlement` |
| Settlement | None | `leaderboard-refresh.yml` 21:30 UTC Thu/Fri, POST `/api/leaderboard/settle` | Scores the week's first in-session picks on the real close, keeps the top 50 winners per strategy, and stores totals for all of them |
| API | Active week only | `/api/leaderboard/weeks`, `/api/leaderboard?week=…` | Weeks have `label`, `snapshot_mode`, `settlement_source` and `summary_stats`. Past weeks default to winners only, sorted by realized ROC (`winnersOnly=false` lists every stored row) |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper and choose **Leaderboard**. Expect `This Week · Live Picks` selected and the usual table.
2. Choose **Dec 14–18 · Winners ✓**. Expect the 4-card scorecard (Short puts: 94.8%, 220 of 232 tracked), the cyan backfill badge and green `Expired OTM · Won` pills only.
3. Click **Realized ROC** twice, then **Profit / Contract** and **Mon → Fri Close**. Each flips high ↔ low.
4. Choose **Covered Calls (CCs)**. Expect 53.3%, because the market rallied that week and many calls finished in the money.
5. Choose **Under $50**, then **Page 2** (with All). Both work as on the live week.
6. On any row choose **Chart**: the price chart with the strike line. Choose **Scan Current**: the Options Scanner scans that ticker now.
7. Repeat steps 2–3 for **Dec 7–11** and **Nov 30–Dec 4**, then go back to **This Week · Live Picks** and check that your old sort returned.
8. Repeat on https://options-lab-one.vercel.app/#leaderboard and on a phone.

## 3. AI Agent Trading Verification
| Check | Result |
|---|---|
| `npm run typecheck`, `npm test`, `npm run build` | PASS · 454 passed, 5 skipped (PostgreSQL) |
| Leaderboard tests on local PostgreSQL 16 | PASS · 20 of 20, including the upgrade from today's schema, frozen Monday rows and idempotent backfill |
| Settlement unit tests | PASS · put win/loss, call win/called away, 25% theta rule, top-50 pruning with exact totals, Thursday holiday close, late-capture refile, missing closes leave the week open, settle route 401 |
| `npm run audit:site`, `npm run audit:mobile` | PASS · 0 errors, including all 3 finished weeks in signed-out Paper and the Live sidebar |
| `npm run qa:full` | PASS · 67 checks at each of 1920, 1440, 1280, 1024 and 390, 337 account checks, 0 errors |
| `npm run agent:paper-trade -- --local` | PASS · 2 simulated fills per size reconciled to the cent. This change touches no Paper code |
| Neon backfill | PASS · 300 rows in 6 settled weeks, 544 kB table. A second run changed nothing |
| Production and Preview API | PASS · weeks and `?week=2026-12-14` return 200 with 50 winners; settle without or with a wrong key returns 401 |
| Production browser, 1280/1440/1920/390 | PASS · active week unchanged, 3 finished weeks show only `· Won` rows, ROC/Profit/Stock/Decay sort both ways, Page 2, 0 px overflow, 0 console errors, Scan Current completes. One run timed out at 390 px after many fast requests and passed when rerun alone |

Not tested: a live-tracked week (none exists yet; covered by fixtures and a real-Yahoo dry run in a scratch file), the GitHub workflow itself, signed-in owner settlement, and `Theta Decay · Won` on real data.

## 4. Data Source / Sign-In Requirements
- **Signed out:** the whole Leaderboard, including finished weeks, works without an account.
- **December weeks:** stock prices are real Yahoo daily closes. Monday premiums are **estimates** (Black–Scholes, 20-day realized volatility, standard strikes from 0.10 to 0.35Δ), because no option quotes were recorded then. No order or fill happened.
- **Weeks from Dec 21:** entries are the first in-session Tradier, Alpaca or Yahoo capture. Contracts still open at week end use the closing option quote, or a labelled Black–Scholes mark at the real close. This needs the GitHub `DATABASE_URL` secret.
- **Manual settlement:** POST `/api/leaderboard/settle` with `Authorization: Bearer $CRON_SECRET` or an owner session. No brokerage key is involved, and nothing here places an order.
