---
title: FIGR visual agent baseline
updated: 2026-12-17
tags: [options-lab, archive]
---
[[figr-visual-agent-audit]]

## Baseline (2337a56)

- **Run:** 2026-12-17T18:17:53.498Z · 5 s · headless · slow motion 0 ms
- **Target:** this checkout on localhost, real FIGR quotes, made-up margin account
- **Result:** 9 issues in 37 checks
- **Scan result:** 2 matches of 130 · Yahoo delayed · 1:17 PM ET
- **Top pick #1:** FIGR · Jan 15 · $30C · Est. total credit $125.00 · OTM 63%
- **Top pick #2:** FIGR · Jan 15 · $35C · Est. total credit $30.00 · OTM 87%

### Defects

- Step 2 · Header and Scanner total show the same net liquidity · 4 account choices, one excluded from totals
- Step 2 · Negative cash is never shown as "Cash -$…"
- Step 2 · A margin account shows Margin Debit and Available Cash
- Step 2 · Net liquidity and cash are not repeated in a Scanner strip · 2 repeated metrics
- Step 2 · Notification bell is a framed pill of readable size · button 35×34, icon 18×18, radius 7.28px
- Step 6 · Top Pick cards fit above the fold at 1440×900 · cards end at 1033 px of 900
- Step 6 · The contract table starts above the fold at 1440×900 · table header ends at 1134 px of 900
- Step 6 · "Max contracts" never contradicts the credit · 2 of 2 cards contradictory
- Step 6 · Cards and table start fit above the fold at 1920×1080 · cards 1034, table 1135 of 1080

### Checks

| Time (UTC) | Step | Check | Result | Detail |
|---|---|---|---|---|
| 18:17:54 | 1 · Open Options Lab and the Options Scanner | Viewport is 1440×900 | PASS | 1440×900 |
| 18:17:54 | 1 · Open Options Lab and the Options Scanner | No sideways page scroll | PASS | 0 px |
| 18:17:54 | 1 · Open Options Lab and the Options Scanner | Scanner heading is clear of the sticky header | PASS |  |
| 18:17:55 | 2 · Compare header and Scanner balances, and the notification bell | Header and Scanner total show the same net liquidity | FAIL | 4 account choices, one excluded from totals |
| 18:17:55 | 2 · Compare header and Scanner balances, and the notification bell | Negative cash is never shown as "Cash -$…" | FAIL |  |
| 18:17:55 | 2 · Compare header and Scanner balances, and the notification bell | A margin account shows Margin Debit and Available Cash | FAIL |  |
| 18:17:55 | 2 · Compare header and Scanner balances, and the notification bell | Net liquidity and cash are not repeated in a Scanner strip | FAIL | 2 repeated metrics |
| 18:17:55 | 2 · Compare header and Scanner balances, and the notification bell | Notification bell is a framed pill of readable size | FAIL | button 35×34, icon 18×18, radius 7.28px |
| 18:17:55 | 3 · Search "figre" and pick Figure | "figre" suggests FIGR, Figure Technology Solutions | PASS | FIGRFigure Technology Solutions Inc.Stock |
| 18:17:56 | 3 · Search "figre" and pick Figure | FIGR chip added | PASS |  |
| 18:17:56 | 4 · Choose Covered Calls and check the default filters | Max absolute delta defaults to 0.4 | PASS | 0.4 |
| 18:17:56 | 4 · Choose Covered Calls and check the default filters | Income (≤ 0.40Δ) is highlighted | PASS | Income (≤ 0.40Δ), Monthly 0–45d |
| 18:17:56 | 4 · Choose Covered Calls and check the default filters | An expiration preset is highlighted | PASS | Income (≤ 0.40Δ), Monthly 0–45d |
| 18:17:56 | 5 · Scan real FIGR contracts | FIGR contracts loaded | PASS | Scan complete. Gross returns before fees. 2 matches of 130 · Yahoo delayed · 1:17 PM ET |
| 18:17:56 | 6 · Inspect the Top Pick cards | Top Pick cards fit above the fold at 1440×900 | FAIL | cards end at 1033 px of 900 |
| 18:17:56 | 6 · Inspect the Top Pick cards | The contract table starts above the fold at 1440×900 | FAIL | table header ends at 1134 px of 900 |
| 18:17:56 | 6 · Inspect the Top Pick cards | Every card respects the 0.40 delta cap (OTM at least 60%) | PASS | 63%, 87% |
| 18:17:56 | 6 · Inspect the Top Pick cards | "Max contracts" never contradicts the credit | FAIL | 2 of 2 cards contradictory |
| 18:17:56 | 6 · Inspect the Top Pick cards | Scanner text meets WCAG AA contrast | PASS |  |
| 18:17:56 | 6 · Inspect the Top Pick cards | Cards and table start fit above the fold at 1920×1080 | FAIL | cards 1034, table 1135 of 1080 |
| 18:17:57 | 7 · Read the 7-column contract table | Table has 7 columns and no sideways scroll | PASS | 7 columns, 0 px overflow |
| 18:17:57 | 7 · Read the 7-column contract table | No "Avg cost unknown" pills | PASS |  |
| 18:17:57 | 7 · Read the 7-column contract table | No "Delayed · Yahoo" pill per row | PASS |  |
| 18:17:57 | 7 · Read the 7-column contract table | No ranking jargon | PASS |  |
| 18:17:57 | 7 · Read the 7-column contract table | Every listed contract is within 0.40Δ | PASS | 2 rows, highest 0.37 |
| 18:17:57 | 8 · Review the #1 FIGR covered call | Drawer shows Your Profit Upfront | PASS |  |
| 18:17:57 | 8 · Review the #1 FIGR covered call | Drawer shows Your Holdings & Total Upside | PASS |  |
| 18:17:57 | 8 · Review the #1 FIGR covered call | Drawer shows Simple Takeaway | PASS |  |
| 18:17:57 | 8 · Review the #1 FIGR covered call | Drawer shows Market & Liquidity Check | PASS |  |
| 18:17:57 | 8 · Review the #1 FIGR covered call | Drawer shows max profit and breakeven | PASS |  |
| 18:17:57 | 8 · Review the #1 FIGR covered call | Drawer does not overflow | PASS |  |
| 18:17:57 | 8 · Review the #1 FIGR covered call | Drawer closes cleanly | PASS |  |
| 18:17:57 | 9 · Open the chart for the #1 FIGR covered call | FIGR chart renders candles and S&R levels | PASS | FIGR, type candles, 5 levels |
| 18:17:57 | 9 · Open the chart for the #1 FIGR covered call | Chart opens without console errors | PASS |  |
| 18:17:57 | 9 · Open the chart for the #1 FIGR covered call | Chart closes and the scan is kept | PASS |  |
| 18:17:57 | 10 · Compare two FIGR contracts side by side | Side-by-side comparison renders cleanly | PASS | 9 metrics |
| 18:17:57 | 11 · Write the audit report | No console errors during the mission | PASS |  |

### Screenshots

- `dist/audit/figr-agent/baseline-2337a56-/01-scanner.png`
- `dist/audit/figr-agent/baseline-2337a56-/03-autocomplete.png`
- `dist/audit/figr-agent/baseline-2337a56-/06-top-picks.png`
- `dist/audit/figr-agent/baseline-2337a56-/07-table.png`
- `dist/audit/figr-agent/baseline-2337a56-/08-review-drawer.png`
- `dist/audit/figr-agent/baseline-2337a56-/09-chart.png`
- `dist/audit/figr-agent/baseline-2337a56-/10-compare.png`
