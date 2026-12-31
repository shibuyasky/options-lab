---
title: latest-change-report
updated: 2026-12-31
owner: Claude
tags: [options-lab, handoff]
---

# Higher-ROC and February contracts on Weekly Picks

On Preview only. Production and Neon were not changed. The report for the unsettled weeks and the Tradier token is the [previous version of this file](https://github.com/shibuyasky/options-lab/blob/c9752ae/docs/obsidian/research/latest-change-report.md).

Why Monthly showed 20 rows, all January 29, at most 5.00%: the scan already asked for dates up to 45 days. The ranking then kept one contract per ticker for 31–45 days, at |Δ| ≤ 0.30, and cut the whole list at 150 by Wheel Score. 27 monthly puts were left, all January 29. The 12% minimum yield hid seven of them. The highest left was MARA $4 at $0.20, which is 5.00%. There was no ROC limit. A second fault could also hide February: a ticker whose first four dates came back empty skipped all later ones. The stored board does not show whether that happened.

## What moved and where to find it

| Feature | Old location | New location | What changed |
|---|---|---|---|
| Weekly Picks list | Leaderboard → **This Week** | Same | Up to 300 per strategy, not 150: 100 each for 1–14, 15–30 and 31–45 days. In each range 60 by Wheel Score, then 40 others by cycle ROC, at most 3 per ticker. |
| Limits | \|Δ\| ≤ 0.30, OI ≥ 100, volume ≥ 10 | Same | \|Δ\| 0.10–0.45, OI ≥ 25, Wheel Score ≥ 40, no volume limit. Bid ≥ $0.05, ask above bid, spread ≤ 25% and no 0 DTE stay. A link cannot relax them. |
| **Strict Wheel** and **Expanded Yield** | Not there | Beside the DTE buttons | Sets the delta limit to 0.30 or 0.45. Expanded Yield is the default. |
| Hidden earnings contracts | Not shown | Beside **Exclude ER Inside DTE** | **(+N hidden)** counts contracts that only the earnings filter removes. |
| Wheel Score color | Green from 80, blue from 65 | Same badge | Green from 70, blue 55–69, orange 40–54. The score itself is unchanged. |
| Delta above 0.30 | Plain | Same column | Amber. The tooltip says "Higher assignment risk". |
| DTE | Filter used the snapshot's days, the table today's | Same | Both use days left today in New York, and a note says so. Older weeks show and filter by snapshot days. |

## How Kevin can personally test it

1. Open https://optionslab-preview.vercel.app/#paper and choose **Leaderboard**, then **This Week**.
2. **Expanded Yield (Δ ≤ 0.45)** is selected. Click **Strict Wheel (Δ ≤ 0.30)**: no row has a delta above 0.30.
3. Read **Exclude ER Inside DTE**: **(+N hidden)** stands beside it. Clear the box and those contracts appear.
4. The list is still the old one from December 29. To fill it, between 9:45 AM and 3:45 PM ET run `gh workflow run leaderboard-refresh.yml --ref feat/options-lab-6-4-overhaul`, wait for it to finish, and reload.
5. Choose **Monthly (31–45d)**. February expirations and orange or amber rows now appear.
6. Click the chart icon at the end of a row for its chart, or the score for its breakdown.
7. Open **Review** on an amber row and click **Check quote & stage Paper order**. Paper refuses it: Paper trades stay at |Δ| ≤ 0.30.

**Sync Now** only updates prices on visible rows. It cannot add contracts.

## AI agent trading verification

| Check | Result | Detail |
|---|---|---|
| `npm run typecheck`, `npm run build` | PASS | |
| `npm test` | PASS | App 730 passed, 0 failed, 35 skipped (need a database). Wheel engine 12 passed |
| `npm run test:db` on a disposable local PostgreSQL | PASS | 837 passed, 0 failed, 1 skipped (it covers running without a database) |
| `npm run audit:site` | PASS | 119 checks, 0 errors at 1440 |
| `npm run audit:mobile` | PASS | 125 checks each at 390 and 360, 0 errors |
| `npm run qa:full` | PASS | 119 checks on four desktop widths, 125 on two phones, 475 account checks, 0 errors |
| `npm run agent:paper-trade -- --local` | PASS | 1440, 390, 360: shares, covered call, put, winning close, spread, journal, CSV, reconciled to the cent |
| Preview `options-kaipl2k7q`, signed out | PASS | Health ok; audits at 1440 and 390, 9 checks each, 0 errors. The board still holds the December 29 rows |

Rerun: `npm run agent:paper-trade -- --local`, `npm run qa:full`.

**Score study:** the recorder, both scoring files and the study plan are unchanged. The request described the Week 1 pool as |Δ| ≤ 0.30. It was not: Week 1 was drawn with no delta limit, from each ticker's two expirations nearest 24 days. The owner chose to keep it that way, because a new limit would split the study.

**Not tested:** a real scan with the new limits (it needs market hours), a signed-in Live session, a real phone. The audits use fixture data.

## Data source and sign-in requirements

The Leaderboard works signed out, on delayed Yahoo quotes with modeled deltas (**Est. Δ**). A Wheel Score of 40–54 or a delta above 0.30 means more risk, and no test shows that these contracts earn more. Live holdings need SnapTrade. Every fill is a Paper simulation; no broker order is ever sent.
