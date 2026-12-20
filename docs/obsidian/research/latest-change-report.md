---
title: Latest change report
updated: 2026-12-20
owner: claude
tags: [options-lab, report, leaderboard]
---
# Leaderboard settlement and accuracy
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · [[01-Architecture]] · [[03-Wheel-Invariants]]

Commit `afa7a64` on `feat/astra-6-3-revamp` (production also gets the migration lock `9a04f29`). Production `options-7c0tlxl7c`, Preview `options-p51clyt6q` on the fixed alias.

## 1. What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Settlement status | Workflow logs only (never ran) | `GET /api/health` → `leaderboardSettlement`; refresh and settle script output | `activeWeek`, `frozenMondayRows`, `lastSettledWeek`, `unsettledWeeks`, `status` = `ok`, `missing_monday_freeze` or `week_not_settled`. Logs print `[leaderboard] week= frozen_rows= status=`. Dec 24 holiday Thursday settles that evening (tested). |
| Win rate | Winners ÷ every tracked contract | Leaderboard scorecard, `summary_stats_json` | Winners ÷ settled. Contracts expiring after the week are `carried_over` with a week-end mark, never pruned, and settle at expiration into their original week (`settled_in_week`). |
| Covered call outcome (LB-calls) | Called away = not a win | Outcome column | Assigned at or above the Monday entry price: **Called Away · Max Profit** (premium + share gain), a win. Below entry: **Assigned / Loss**. |
| Archive pruning | Top 50 winners only | `weekly_leaderboard_entries` | Every row kept while any is carried over; then top 50 winners + largest losses, at most 75 per strategy and week. |
| December backfill | HV20 only | `scripts/backfill-december-leaderboard.mjs --force` | Nasdaq earnings weeks get raised volatility (noted in the row's reason). Rerun on Neon; replaces only `december_ohlc_backfill`, never `live_tracked`. |
| Past-week list | Winners only | Leaderboard toolbar (finished weeks) | **Winners Only** / **Show All Tracked** toggle; red **Assigned / Loss**, amber **Carried Over · Open** badges; scorecard "222/234 settled · N carried over". |
| Contract chart | Strike + breakeven | Chart dialog on finished rows | Dashed **Week high** / **Week low** lines (`week_high_price`, `week_low_price`). |

| Week | CSP win rate | CC win rate |
|---|---|---|
| Nov 30 | 78.2% (197/252) | 100% (266/266, 14 called away) |
| Dec 7 | 60.8% (141/232) | 100% (249/249, 24 called away) |
| Dec 14 | 94.9% (222/234) | 100% (248/248, 114 called away) |

Covered calls show 100% because every backfilled call was entered above the Monday price, so the new rule cannot score one as a loss. See LB-cc-rate in [[05-Handoff-Queue]].

## 2. How Kevin Can Personally Test It
1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper, then the **Leaderboard** tab (or https://options-lab-one.vercel.app/#leaderboard).
2. Click **Dec 14–18 · Winners ✓**. The scorecard reads 94.9% · 222/234 settled. Click **Show All Tracked**, then the sort arrow to ascend: red **Assigned / Loss** rows appear first.
3. Switch to **Covered Calls (CCs)**: teal **Called Away · Max Profit** rows show the premium plus share gain.
4. Click **Chart** on any row: dashed **Week high** and **Week low** lines sit beside the strike and breakeven.
5. Open https://options-lab-one.vercel.app/api/health and read `leaderboardSettlement`. Monday after 16:30 UTC it should show `frozenMondayRows` above 0. If it says `missing_monday_freeze`, the GitHub secret is still missing.

## 3. AI Agent Trading Verification
- `npm run typecheck` · `npm test` (457 passed, 5 database-gated skips) · `npm run build` · `npm run audit:site` · `npm run audit:mobile` · `npm run qa:full` (67 checks at 1280/1440/1920/1024/390, 337 account checks) · `npm run agent:paper-trade -- --local` (PASS at 1440 and 390, reconciled cents). All 0 errors.
- Leaderboard on PostgreSQL 16: `LEADERBOARD_TEST_DATABASE_URL=postgres://… node --experimental-strip-types --test tests/leaderboard*.test.ts` (23 of 23). The upgrade from production's schema was replayed through a Dec 24 settle and a Jan 8 carried-over settle.
- Production browser at 1280, 1440, 1920 and 390: Show All Tracked lists losses, CC badges, 4 chart lines, 0 overflow, 0 console errors. The first 1280 and 1440 runs timed out waiting for the table and passed when rerun alone (likely the 120/min limit; not confirmed).
- Rerun the backfill: `DATABASE_URL=<owner url> node --experimental-strip-types scripts/backfill-december-leaderboard.mjs --force`.

## 4. Data Source / Sign-In Requirements
- Finished weeks use real Yahoo daily closes, highs and lows. December entries are Black–Scholes estimates at the Monday open, labelled "Dec Backfill · Real Market Close (Est. Mon Entry)". Live weeks use the frozen Monday ranking, with week-end marks from closing quotes (or Black–Scholes at the real close). Earnings dates come from Nasdaq's public calendar.
- Nothing here is a broker order or a fill. Leaderboard results are research records; Paper fills are simulated.
- No sign-in needed to view. `POST /api/leaderboard/settle` needs `CRON_SECRET` or the owner session (401 otherwise).
- **Still blocked:** the GitHub Actions secret `DATABASE_URL` is unset, so Monday's freeze and Thursday's settlement skip until it is added.
