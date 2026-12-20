---
title: Latest change report
updated: 2026-12-20
owner: claude
tags: [options-lab, report, leaderboard]
---
# Covered calls scored by realized ROC
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]] · previous release: [[2026-12-20-rapid-click-report]]

Commit `28da9a2` on `feat/astra-6-3-revamp`, on top of Codex's rapid-click release `8900a96`. Production `options-hm8fkyec1` (undo `options-5t12yrm46`), Preview `options-pmv7nf99p` on the fixed alias.

## 1. What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Covered call outcome | Leaderboard outcome column: any expiry or call-away at or above entry was a win | Same column, `settleRow` in `leaderboardSettlement.ts` | Scored as the whole position: premium + share move capped at the strike. Wins only if positive. A worthless call on a stock that fell more than the premium is **Assigned / Loss**. |
| CC win rates | Nov 30 / Dec 7 / Dec 14 all 100% | Scorecard on each finished week | 56.4% (150/266) · 35.3% (88/249) · 78.2% (194/248). Puts unchanged: 78.2% · 60.8% · 94.9%. |
| Profit tooltip | "Premium plus the shares' gain to the strike" on called-away rows | Every CC row's profit cell | "Premium plus the shares' move, capped at the strike". |
| Finished-week audit | Closed its chart and moved on | `scripts/audit-site.mjs` | Waits for the chart dialog to be removed; the next check had raced it under five-width QA load. |

## 2. How Kevin Can Personally Test It
1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper, then the **Leaderboard** tab.
2. Click **Dec 14–18 · Winners ✓**, then **Covered Calls (CCs)**. The scorecard reads 78.2% · 194/248 settled, 80 expired OTM · 114 called away.
3. Click **Show All Tracked**, then the sort arrow to ascend. Red **Assigned / Loss** NKE rows come first at about −7.9% realized ROC.
4. Hover a CC profit cell: the tooltip explains premium plus the share move, capped at the strike.
5. **Dec 7–11** covered calls read 35.3%; puts on every week are unchanged.

## 3. AI Agent Trading Verification
- PASS: `npm run typecheck`, `npm test` (460 passed, 5 database-gated skips), `npm run build`, `npm run audit:site`, `npm run audit:mobile`, `npm run qa:full` (71 checks at 1280/1440/1920/1024/390, twice; 337 account checks), `npm run agent:paper-trade -- --local` (PASS 1440 and 390, reconciled cents).
- Before the audit fix, `qa:full` failed 3 runs in a row with duplicate chart IDs at two to four widths; each width passed alone. Codex's commit alone passed, so the trigger was the larger fixture, and the cause the audit's missing wait.
- New unit cases: a call worthless on a $3 drop loses $100 per contract; a $1 drop is covered by the $2 premium; a call struck below entry that is called away loses.
- Production `options-hm8fkyec1`: health, weeks and `winnersOnly=false` (CSP and CC) return 200, settle without a key 401; browser at 1440 and 390 shows CC losses, 4 chart lines, 0 overflow, 0 console errors.
- Neon backup before the rerun: 8 snapshots, 662 rows, kept on this machine only.

## 4. Data Source / Sign-In Requirements
- Results use real Yahoo daily closes; December entries are Black–Scholes estimates at the Monday open, labelled as such.
- Nothing here is a broker order. Leaderboard results are research records; Paper fills are simulated.
- No sign-in needed to view. Settlement runs in GitHub Actions with the `DATABASE_URL` secret; `POST /api/leaderboard/settle` needs `CRON_SECRET` or the owner session.
