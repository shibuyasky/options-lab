---
title: FIGR visual agent audit
updated: 2026-12-20
owner: shared
tags: [options-lab, qa, agent]
---

# FIGR visual agent audit
[[../05-Handoff-Queue]] · Written by `scripts/agents/watch-figr-cc-agent.mjs`. Screenshots stay in `dist/`, which is not committed.

## Baseline (2337a56)

See [[figr-visual-agent-baseline]] for the original checks, defects and screenshot paths.

## Defect found outside the mission

The mission never presses `Relax Filters`, so the baseline run could not show why `Max absolute delta` read 0.8.

- **Cause:** `Relax Filters` wrote 0.80 into the field, and it stayed there for every later scan until `Restore my filters`. That let calls near 50% OTM reach the Top Picks. A fresh load was already 0.4.
- **Fix:** relaxing now widens spread and liquidity only. When delta is the only blocker, the message says to raise the cap and offers no button.
- **Guard:** `tests/options-scanner.test.ts` and `scripts/audit-site.mjs` fail if relaxing changes the delta field.

## Latest run

- **Run:** 2026-12-17T21:03:00.342Z · 15 s · headless · slow motion 0 ms
- **Target:** this checkout on localhost, real FIGR quotes, made-up margin account
- **Result:** 0 issues in 35 checks
- **Scan result:** 0 matches of 130
- **Scanner:** Skipped steps 6–10 (picks, table, review, chart and comparison). No contract matched the default filters.
- **covered calls:** No default match. Tested the relaxed liquidity view.
- **Strategy Builder covered calls:** 5 matches of 130 strikes shown
- **Strategy Builder cash-secured puts:** 1 matches of 145 strikes shown

### Checks

| Time (UTC) | Step | Check | Result | Detail |
|---|---|---|---|---|
| 21:03:03 | 1 · Open Options Lab and the Options Scanner | Viewport is 1440×900 | PASS | 1440×900 |
| 21:03:03 | 1 · Open Options Lab and the Options Scanner | No sideways page scroll | PASS | 0 px |
| 21:03:03 | 1 · Open Options Lab and the Options Scanner | Scanner heading is clear of the sticky header | PASS |  |
| 21:03:04 | 2 · Compare header and Scanner balances, and the notification bell | Header and Scanner total show the same net liquidity | PASS | 4 account choices, one excluded from totals |
| 21:03:04 | 2 · Compare header and Scanner balances, and the notification bell | Negative cash is never shown as "Cash -$…" | PASS |  |
| 21:03:04 | 2 · Compare header and Scanner balances, and the notification bell | A margin account shows Margin Debit and Available Cash | PASS |  |
| 21:03:04 | 2 · Compare header and Scanner balances, and the notification bell | Net liquidity and cash are not repeated in a Scanner strip | PASS | 0 repeated metrics |
| 21:03:04 | 2 · Compare header and Scanner balances, and the notification bell | Notification bell is a framed pill of readable size | PASS | button 45×38, icon 20×20, radius 999px |
| 21:03:06 | 3 · Search "figre" and pick Figure | "figre" suggests FIGR, Figure Technology Solutions | PASS | FIGRFigure Technology Solutions Inc.Stock |
| 21:03:06 | 3 · Search "figre" and pick Figure | FIGR chip added | PASS |  |
| 21:03:07 | 4 · Choose Covered Calls and check the default filters | Max absolute delta defaults to 0.4 | PASS | 0.4 |
| 21:03:07 | 4 · Choose Covered Calls and check the default filters | Income (≤ 0.40Δ) is highlighted | PASS | Income (≤ 0.40Δ), Monthly 0–45d |
| 21:03:07 | 4 · Choose Covered Calls and check the default filters | An expiration preset is highlighted | PASS | Income (≤ 0.40Δ), Monthly 0–45d |
| 21:03:09 | 5 · Scan real FIGR contracts | FIGR contracts loaded | PASS | Scan complete. Gross returns before fees. 0 matches of 130 |
| 21:03:09 | 5 · Scan real FIGR contracts | No default matches explained with filters intact | PASS | Found 130 contracts for FIGR, but 0 matched your filters (Delta ≤ 0.40, OI ≥ 10, Volume ≥ 1, Spread ≤ 20%). Click 'Relax Filters' to view them. Relax Filters |
| 21:03:11 | 11 · Strategy Builder: FIGR covered calls | Builder explains why the default filters returned no matches | PASS |  |
| 21:03:12 | 11 · Strategy Builder: FIGR covered calls | Relaxed research cannot copy a trade plan | PASS |  |
| 21:03:12 | 11 · Strategy Builder: FIGR covered calls | Reviewable FIGR covered call | PASS |  |
| 21:03:12 | 11 · Strategy Builder: FIGR covered calls | Review has a quote source | PASS | Market Closed · Last Close · Dec 17, 4:00 PM ET Research only Est. Δ |
| 21:03:12 | 11 · Strategy Builder: FIGR covered calls | Yahoo estimates are review only | PASS |  |
| 21:03:12 | 11 · Strategy Builder: FIGR covered calls | Best contract, runner-ups and trap fit the screen | PASS | cards end at 873 px of 900 |
| 21:03:12 | 11 · Strategy Builder: FIGR covered calls | Live review cannot confirm | PASS |  |
| 21:03:12 | 11 · Strategy Builder: FIGR covered calls | 40 simulated shares cannot cover a call | PASS |  |
| 21:03:13 | 11 · Strategy Builder: FIGR covered calls | Strike Ladder has no sideways scroll and fits the screen | PASS | 130 strikes, 0 px overflow, ends at 882 px |
| 21:03:13 | 11 · Strategy Builder: FIGR covered calls | Spot divider is shown | PASS | ↑ ITMSpot $26.80↓ OTM |
| 21:03:13 | 11 · Strategy Builder: FIGR covered calls | Delta signs match the side | PASS | 130 deltas |
| 21:03:13 | 12 · Strategy Builder: FIGR cash-secured puts | Reviewable FIGR cash-secured put | PASS |  |
| 21:03:13 | 12 · Strategy Builder: FIGR cash-secured puts | Review has a quote source | PASS | Market Closed · Last Close · Dec 17, 4:00 PM ET Research only Est. Δ |
| 21:03:13 | 12 · Strategy Builder: FIGR cash-secured puts | Yahoo estimates are review only | PASS |  |
| 21:03:13 | 12 · Strategy Builder: FIGR cash-secured puts | Best contract, runner-ups and trap fit the screen | PASS | cards end at 849 px of 900 |
| 21:03:14 | 12 · Strategy Builder: FIGR cash-secured puts | Live review cannot confirm | PASS |  |
| 21:03:14 | 12 · Strategy Builder: FIGR cash-secured puts | Strike Ladder has no sideways scroll and fits the screen | PASS | 145 strikes, 0 px overflow, ends at 879 px |
| 21:03:14 | 12 · Strategy Builder: FIGR cash-secured puts | Spot divider is shown | PASS | ↑ OTMSpot $26.80↓ ITM |
| 21:03:14 | 12 · Strategy Builder: FIGR cash-secured puts | Delta signs match the side | PASS | 132 deltas |
| 21:03:14 | 13 · Write the audit report | No console errors during the mission | PASS |  |

### Screenshots

- `dist/audit/figr-agent/latest-run/01-scanner.png`
- `dist/audit/figr-agent/latest-run/03-autocomplete.png`
- `dist/audit/figr-agent/latest-run/05-no-match.png`
- `dist/audit/figr-agent/latest-run/11-builder-cc-picks.png`
- `dist/audit/figr-agent/latest-run/11-builder-cc-ladder.png`
- `dist/audit/figr-agent/latest-run/12-builder-csp-picks.png`
- `dist/audit/figr-agent/latest-run/12-builder-csp-ladder.png`

## Latest run

- **Run:** 2026-12-17T21:56:31.023Z · 7 s · headless · slow motion 0 ms
- **Target:** this checkout on localhost, real FIGR quotes, made-up margin account
- **Result:** 0 issues in 55 checks
- **Scan result:** 1 match of 130 · Yahoo last close · 4:00 PM ET
- **Top pick #1:** FIGR · Jan 15 · $30C · Est. credit (1x) $105.00 · OTM 67%
- **Comparison:** Skipped comparison because only one contract met the filters.
- **Strategy Builder covered calls:** 0 matches of 130 strikes shown
- **cash-secured puts:** No default match. Tested the relaxed liquidity view.
- **Strategy Builder cash-secured puts:** 10 matches of 145 strikes shown

### Checks

| Time (UTC) | Step | Check | Result | Detail |
|---|---|---|---|---|
| 21:56:32 | 1 · Open Options Lab and the Options Scanner | Viewport is 1440×900 | PASS | 1440×900 |
| 21:56:32 | 1 · Open Options Lab and the Options Scanner | No sideways page scroll | PASS | 0 px |
| 21:56:32 | 1 · Open Options Lab and the Options Scanner | Scanner heading is clear of the sticky header | PASS |  |
| 21:56:32 | 2 · Compare header and Scanner balances, and the notification bell | Header and Scanner total show the same net liquidity | PASS | 4 account choices, one excluded from totals |
| 21:56:32 | 2 · Compare header and Scanner balances, and the notification bell | Negative cash is never shown as "Cash -$…" | PASS |  |
| 21:56:32 | 2 · Compare header and Scanner balances, and the notification bell | A margin account shows Margin Debit and Available Cash | PASS |  |
| 21:56:32 | 2 · Compare header and Scanner balances, and the notification bell | Net liquidity and cash are not repeated in a Scanner strip | PASS | 0 repeated metrics |
| 21:56:32 | 2 · Compare header and Scanner balances, and the notification bell | Notification bell is a framed pill of readable size | PASS | button 45×38, icon 20×20, radius 999px |
| 21:56:33 | 3 · Search "figre" and pick Figure | "figre" suggests FIGR, Figure Technology Solutions | PASS | FIGRFigure Technology Solutions Inc.Stock |
| 21:56:33 | 3 · Search "figre" and pick Figure | FIGR chip added | PASS |  |
| 21:56:33 | 4 · Choose Covered Calls and check the default filters | Max absolute delta defaults to 0.4 | PASS | 0.4 |
| 21:56:33 | 4 · Choose Covered Calls and check the default filters | Income (≤ 0.40Δ) is highlighted | PASS | Income (≤ 0.40Δ), Monthly 0–45d |
| 21:56:33 | 4 · Choose Covered Calls and check the default filters | An expiration preset is highlighted | PASS | Income (≤ 0.40Δ), Monthly 0–45d |
| 21:56:34 | 5 · Scan real FIGR contracts | FIGR contracts loaded | PASS | Scan complete. Gross returns before fees. 1 match of 130 · Yahoo last close · 4:00 PM ET |
| 21:56:34 | 6 · Inspect the Top Pick cards | Top Pick cards fit above the fold at 1440×900 | PASS | cards end at 792 px of 900 |
| 21:56:34 | 6 · Inspect the Top Pick cards | The contract table starts above the fold at 1440×900 | PASS | table header ends at 877 px of 900 |
| 21:56:34 | 6 · Inspect the Top Pick cards | Every card respects the 0.40 delta cap (OTM at least 60%) | PASS | 67% |
| 21:56:34 | 6 · Inspect the Top Pick cards | "Max contracts" never contradicts the credit | PASS | 0 of 1 cards contradictory |
| 21:56:34 | 6 · Inspect the Top Pick cards | Scanner text meets WCAG AA contrast | PASS |  |
| 21:56:34 | 6 · Inspect the Top Pick cards | Cards and table start fit above the fold at 1920×1080 | PASS | cards 794, table 879 of 1080 |
| 21:56:34 | 7 · Read the 7-column contract table | Table has 7 columns and no sideways scroll | PASS | 7 columns, 0 px overflow |
| 21:56:34 | 7 · Read the 7-column contract table | No "Avg cost unknown" pills | PASS |  |
| 21:56:34 | 7 · Read the 7-column contract table | No "Delayed · Yahoo" pill per row | PASS |  |
| 21:56:34 | 7 · Read the 7-column contract table | No ranking jargon | PASS |  |
| 21:56:34 | 7 · Read the 7-column contract table | Every listed contract is within 0.40Δ | PASS | 1 rows, highest 0.33 |
| 21:56:35 | 8 · Review the #1 FIGR covered call | Drawer shows Your Profit Upfront | PASS |  |
| 21:56:35 | 8 · Review the #1 FIGR covered call | Drawer shows Your Holdings & Total Upside | PASS |  |
| 21:56:35 | 8 · Review the #1 FIGR covered call | Drawer shows Simple Takeaway | PASS |  |
| 21:56:35 | 8 · Review the #1 FIGR covered call | Drawer shows Market & Liquidity Check | PASS |  |
| 21:56:35 | 8 · Review the #1 FIGR covered call | Drawer shows max profit and breakeven | PASS |  |
| 21:56:35 | 8 · Review the #1 FIGR covered call | Drawer does not overflow | PASS |  |
| 21:56:35 | 8 · Review the #1 FIGR covered call | Drawer closes cleanly | PASS |  |
| 21:56:35 | 9 · Open the chart for the #1 FIGR covered call | FIGR chart renders candles and S&R levels | PASS | FIGR, type candles, 6 levels |
| 21:56:35 | 9 · Open the chart for the #1 FIGR covered call | Chart opens without console errors | PASS |  |
| 21:56:35 | 9 · Open the chart for the #1 FIGR covered call | Chart closes and the scan is kept | PASS |  |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | Reviewable FIGR covered call | PASS |  |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | Review has a quote source | PASS | Market Closed · Last Close · Dec 17, 4:00 PM ET Research only Est. Δ |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | Yahoo estimates are review only | PASS |  |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | Best contract, runner-ups and trap fit the screen | PASS | cards end at 858 px of 900 |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | Live review cannot confirm | PASS |  |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | 40 simulated shares cannot cover a call | PASS |  |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | Strike Ladder has no sideways scroll and fits the screen | PASS | 130 strikes, 0 px overflow, ends at 888 px |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | Spot divider is shown | PASS | ↑ ITMSpot $26.80↓ OTM |
| 21:56:36 | 11 · Strategy Builder: FIGR covered calls | Delta signs match the side | PASS | 130 deltas |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Builder explains why the default filters returned no matches | PASS |  |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Relaxed research cannot copy a trade plan | PASS |  |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Reviewable FIGR cash-secured put | PASS |  |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Review has a quote source | PASS | Market Closed · Last Close · Dec 17, 4:00 PM ET Research only Est. Δ |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Yahoo estimates are review only | PASS |  |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Best contract, runner-ups and trap fit the screen | PASS | cards end at 879 px of 900 |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Live review cannot confirm | PASS |  |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Strike Ladder has no sideways scroll and fits the screen | PASS | 145 strikes, 0 px overflow, ends at 888 px |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Spot divider is shown | PASS | ↑ OTMSpot $26.80↓ ITM |
| 21:56:37 | 12 · Strategy Builder: FIGR cash-secured puts | Delta signs match the side | PASS | 132 deltas |
| 21:56:37 | 13 · Write the audit report | No console errors during the mission | PASS |  |

### Screenshots

- `dist/audit/figr-agent/latest-run/01-scanner.png`
- `dist/audit/figr-agent/latest-run/03-autocomplete.png`
- `dist/audit/figr-agent/latest-run/06-top-picks.png`
- `dist/audit/figr-agent/latest-run/07-table.png`
- `dist/audit/figr-agent/latest-run/08-review-drawer.png`
- `dist/audit/figr-agent/latest-run/09-chart.png`
- `dist/audit/figr-agent/latest-run/11-builder-cc-picks.png`
- `dist/audit/figr-agent/latest-run/11-builder-cc-ladder.png`
- `dist/audit/figr-agent/latest-run/12-builder-csp-picks.png`
- `dist/audit/figr-agent/latest-run/12-builder-csp-ladder.png`

## Latest run

- **Run:** 2026-12-20T02:22:56.829Z · 4 s · headless · slow motion 0 ms
- **Target:** this checkout on localhost, real FIGR quotes, made-up margin account
- **Result:** 0 issues in 37 checks · **stopped at step 8 of 13**
- **Scan result:** 0 matches of 117
- **Scanner:** Skipped steps 6–10 (picks, table, review, chart and comparison). No contract matched the default filters.
- **covered calls:** No default match. Tested the relaxed liquidity view.
- **Strategy Builder covered calls:** 3 matches of 117 strikes shown
- **cash-secured puts:** No default match. Tested the relaxed liquidity view.
- **Strategy Builder cash-secured puts:** 5 matches of 136 strikes shown

### Checks

| Time (UTC) | Step | Check | Result | Detail |
|---|---|---|---|---|
| 02:22:57 | 1 · Open Options Lab and the Options Scanner | Viewport is 1440×900 | PASS | 1440×900 |
| 02:22:57 | 1 · Open Options Lab and the Options Scanner | No sideways page scroll | PASS | 0 px |
| 02:22:57 | 1 · Open Options Lab and the Options Scanner | Scanner heading is clear of the sticky header | PASS |  |
| 02:22:58 | 2 · Compare header and Scanner balances, and the notification bell | Header and Scanner total show the same net liquidity | PASS | 4 account choices, one excluded from totals |
| 02:22:58 | 2 · Compare header and Scanner balances, and the notification bell | Negative cash is never shown as "Cash -$…" | PASS |  |
| 02:22:58 | 2 · Compare header and Scanner balances, and the notification bell | A margin account shows Margin Debit and Available Cash | PASS |  |
| 02:22:58 | 2 · Compare header and Scanner balances, and the notification bell | Net liquidity and cash are not repeated in a Scanner strip | PASS | 0 repeated metrics |
| 02:22:58 | 2 · Compare header and Scanner balances, and the notification bell | Notification bell is a framed pill of readable size | PASS | button 45×38, icon 20×20, radius 999px |
| 02:22:58 | 3 · Search "figre" and pick Figure | "figre" suggests FIGR, Figure Technology Solutions | PASS | FIGRFigure Technology Solutions Inc.Stock |
| 02:22:58 | 3 · Search "figre" and pick Figure | FIGR chip added | PASS |  |
| 02:22:59 | 4 · Choose Covered Calls and check the default filters | Max absolute delta defaults to 0.4 | PASS | 0.4 |
| 02:22:59 | 4 · Choose Covered Calls and check the default filters | Income (≤ 0.40Δ) is highlighted | PASS | Income (≤ 0.40Δ), Monthly 0–45d |
| 02:22:59 | 4 · Choose Covered Calls and check the default filters | An expiration preset is highlighted | PASS | Income (≤ 0.40Δ), Monthly 0–45d |
| 02:22:59 | 5 · Scan real FIGR contracts | FIGR contracts loaded | PASS | Scan complete. Gross returns before fees. 0 matches of 117 |
| 02:22:59 | 5 · Scan real FIGR contracts | No default matches explained with filters intact | PASS | Found 117 contracts for FIGR, but 0 matched your filters (Delta ≤ 0.40, OI ≥ 10, Volume ≥ 1, Spread ≤ 20%). Click 'Relax Filters' to view them. Relax Filters |
| 02:22:59 | 6 · Strategy Builder: FIGR covered calls | Builder explains why the default filters returned no matches | PASS |  |
| 02:22:59 | 6 · Strategy Builder: FIGR covered calls | Relaxed research cannot copy a trade plan | PASS |  |
| 02:22:59 | 6 · Strategy Builder: FIGR covered calls | Reviewable FIGR covered call | PASS |  |
| 02:22:59 | 6 · Strategy Builder: FIGR covered calls | Review has a quote source | PASS | Market Closed · Last Close · Dec 18, 4:00 PM ET Research only Est. Δ |
| 02:22:59 | 6 · Strategy Builder: FIGR covered calls | Yahoo estimates are review only | PASS |  |
| 02:22:59 | 6 · Strategy Builder: FIGR covered calls | Best contract, runner-ups and trap fit the screen | PASS | cards end at 869 px of 900 |
| 02:23:00 | 6 · Strategy Builder: FIGR covered calls | Live review cannot confirm | PASS |  |
| 02:23:00 | 6 · Strategy Builder: FIGR covered calls | 40 simulated shares cannot cover a call | PASS |  |
| 02:23:00 | 6 · Strategy Builder: FIGR covered calls | Strike Ladder has no sideways scroll and fits the screen | PASS | 117 strikes, 0 px overflow, ends at 888 px |
| 02:23:00 | 6 · Strategy Builder: FIGR covered calls | Spot divider is shown | PASS | ↑ ITMSpot $26.55↓ OTM |
| 02:23:00 | 6 · Strategy Builder: FIGR covered calls | Delta signs match the side | PASS | 117 deltas |
| 02:23:00 | 7 · Strategy Builder: FIGR cash-secured puts | Builder explains why the default filters returned no matches | PASS |  |
| 02:23:00 | 7 · Strategy Builder: FIGR cash-secured puts | Relaxed research cannot copy a trade plan | PASS |  |
| 02:23:00 | 7 · Strategy Builder: FIGR cash-secured puts | Reviewable FIGR cash-secured put | PASS |  |
| 02:23:00 | 7 · Strategy Builder: FIGR cash-secured puts | Review has a quote source | PASS | Market Closed · Last Close · Dec 18, 4:00 PM ET Research only Est. Δ |
| 02:23:00 | 7 · Strategy Builder: FIGR cash-secured puts | Yahoo estimates are review only | PASS |  |
| 02:23:00 | 7 · Strategy Builder: FIGR cash-secured puts | Best contract, runner-ups and trap fit the screen | PASS | cards end at 870 px of 900 |
| 02:23:00 | 7 · Strategy Builder: FIGR cash-secured puts | Live review cannot confirm | PASS |  |
| 02:23:01 | 7 · Strategy Builder: FIGR cash-secured puts | Strike Ladder has no sideways scroll and fits the screen | PASS | 136 strikes, 0 px overflow, ends at 888 px |
| 02:23:01 | 7 · Strategy Builder: FIGR cash-secured puts | Spot divider is shown | PASS | ↑ OTMSpot $26.55↓ ITM |
| 02:23:01 | 7 · Strategy Builder: FIGR cash-secured puts | Delta signs match the side | PASS | 123 deltas |
| 02:23:01 | 8 · Write the audit report | No console errors during the mission | PASS |  |

### Screenshots

- `dist/audit/figr-agent/latest-run/01-scanner.png`
- `dist/audit/figr-agent/latest-run/03-autocomplete.png`
- `dist/audit/figr-agent/latest-run/05-no-match.png`
- `dist/audit/figr-agent/latest-run/06-builder-cc-picks.png`
- `dist/audit/figr-agent/latest-run/06-builder-cc-ladder.png`
- `dist/audit/figr-agent/latest-run/07-builder-csp-picks.png`
- `dist/audit/figr-agent/latest-run/07-builder-csp-ladder.png`
