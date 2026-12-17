---
title: FIGR visual agent audit
updated: 2026-12-17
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
