---
title: 12-exit-rules-real-quotes-results
updated: 2026-12-22
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: a806631
---

# Results: exit rules on real quotes
[[00-Home]] · [[research/12-exit-rules-real-quotes-plan]] · [[research/11-ivr-gate-real-quotes-results]]

**Verdict: NOT ENOUGH EVIDENCE.** No early exit was shown to beat holding to expiry, and none was shown to be worse. By the locked rule, the advice should be called optional and unproven on ETF puts. No app code changed.

- **Closing at 50% profit** has the best estimate, but its interval includes zero in 2020–2025, and most of the gain disappears when every rule uses the same capital each day.
- **Closing at 21 days** gave no better return. It softened the 2020–2025 worst drop by about 3 points, but not that of 2013–2019.
- **Both together**, the combination closest to the app's advice, changes sign with the weekday of entry.

2020–2025 was not blind: a related check on the same years had been seen (see the plan).

## Main test: return per unit of capital in use, same 1,993 entries
Percentage points a year. Change is against Hold, with a 98.33% interval.

| Period | Rule | Return | Change | Interval | At doubled spreads | Without best and worst 4 weeks | Beats shifted exits | Losing trades | Days held |
|---|---|---|---|---|---|---|---|---|---|
| **2020–2025** | Hold | 3.83 | | | | | | 10% | 40 |
| | 50% profit | 5.67 | **+1.84** | −2.49 to +6.00 | +1.62 | +2.87 | 98% | 5% | 15 |
| | 21 days | 2.96 | **−0.87** | −3.93 to +2.12 | −1.15 | −1.48 | 98% | 23% | 19 |
| | Either | 2.80 | **−1.03** | −6.24 to +3.47 | −1.51 | −1.19 | 52% | 19% | 12 |
| 2013–2019 | Hold | 4.51 | | | | | | 7% | 39 |
| | 50% profit | 8.06 | +3.55 | +1.47 to +5.49 | +3.12 | +4.06 | 100% | 3% | 14 |
| | 21 days | 3.43 | −1.09 | −3.72 to +0.94 | −1.48 | −1.30 | 56% | 19% | 18 |
| | Either | 4.31 | −0.20 | −3.89 to +2.69 | −0.91 | −0.23 | 92% | 15% | 11 |

Holding the highest-bid put of the band returned 4.87 in 2020–2025 and 5.53 in 2013–2019, with more losing trades (15% and 11%).

**Weekday of entry, change against Hold, 2020–2025**

| Rule | First session | Tue | Wed | Thu | Fri |
|---|---|---|---|---|---|
| 50% profit | +1.84 | +1.50 | +0.45 | +2.00 | +1.98 |
| 21 days | −0.87 | +0.59 | +0.85 | +0.41 | +0.31 |
| Either | −1.03 | +1.81 | +1.91 | +1.49 | +1.69 |

The locked entry day is the only one on which "21 days" and "either" trail Hold in this period. Their negative estimates should not be read as harm.

**By fund, 2020–2025** (SPY / QQQ / IWM): 50% profit +1.05 / +2.48 / +2.51; 21 days −0.41 / −1.10 / −1.51; either −0.76 / −1.04 / −1.61. All nine intervals include zero.

**Power.** On 2020–2025 the standard errors were 1.79, 1.28 and 2.00 points, and the correlations with Hold 0.97, 0.86 and 0.85. The test could reliably detect only gains of 5.8, 4.1 and 6.5 points. A rule truly worth +2 points would have cleared zero 10%, 20% and 8% of the time.

## Portfolio test
### As locked, but it did not work as designed
| 2020–2025, normal costs | Above T-bills, a year | Sharpe | Worst drop | Worst five sessions | Capital in use | Round trips per place a year | Trading cost a year |
|---|---|---|---|---|---|---|---|
| Hold | 1.68% | 0.19 | 24.6% | −15.2% | 95% | 8 | 0.11% |
| 50% profit | 3.88% | 0.39 | 30.3% | −17.4% | 91% | 19 | 0.36% |
| 21 days | 3.37% | 0.52 | 18.2% | −15.2% | 92% | 16 | 0.45% |
| Either | 3.46% | 0.46 | 21.7% | −15.2% | 89% | 24 | 0.67% |

| 2013–2019, normal costs | Above T-bills, a year | Sharpe | Worst drop | Worst five sessions |
|---|---|---|---|---|
| Hold | 4.15% | 0.85 | 8.0% | −6.9% |
| 50% profit | 5.80% | 1.02 | 12.6% | −7.8% |
| 21 days | 3.84% | 0.79 | 11.5% | −6.7% |
| Either | 3.86% | 0.79 | 11.5% | −6.3% |

At doubled spreads the 2020–2025 returns were 1.59%, 3.61%, 2.99% and 2.91%, with nearly the same drops.

**The flaw:** once two places of a fund close on the same day, they sell the same put and never separate again. From 2020 on, all six held one identical trade. The table therefore describes three positions, not eighteen, and depends heavily on where a few expiries fell.

### Added after seeing this: places that cannot merge
All weekly entries side by side, scaled each day to full use of capital. Description only. Ranges cover the five entry weekdays.

| | Rule | Above T-bills, a year | Sharpe | Worst drop | Worst five sessions |
|---|---|---|---|---|---|
| **2020–2025** | Hold | 3.4 to 4.0% | 0.42 to 0.49 | 24.3 to 25.8% | −14.6 to −15.5% |
| | 50% profit | 3.3 to 4.2% | 0.37 to 0.46 | 24.9 to 27.3% | −14.1 to −15.1% |
| | 21 days | 3.1 to 4.2% | 0.42 to 0.57 | 20.7 to 23.1% | −12.4 to −13.5% |
| | Either | 2.9 to 3.9% | 0.38 to 0.51 | 21.3 to 24.7% | −12.4 to −14.1% |
| 2013–2019 | Hold | 4.5 to 4.8% | 1.04 to 1.15 | 9.4 to 10.4% | −6.2 to −6.8% |
| | 50% profit | 4.7 to 5.4% | 0.94 to 1.15 | 9.6 to 12.5% | −6.5 to −7.3% |
| | 21 days | 4.1 to 4.5% | 0.98 to 1.14 | 8.5 to 10.1% | −6.0 to −7.0% |
| | Either | 3.8 to 4.8% | 0.85 to 1.14 | 8.0 to 11.2% | −6.0 to −7.0% |

Here the 50% rule beats Hold by only −0.1 to +0.6 points in 2020–2025, with a Sharpe ratio between 0.06 lower and 0.01 higher. A likely reason, not tested: the main measure adds up all capital over time, so it rewards a rule for having more trades open after a fall, when puts recover. An account that is always fully invested cannot do that.

## Decision
| Rule | By return | By risk |
|---|---|---|
| 50% profit | Fails: interval includes 0; worst drop 5.7 points larger | Fails all three marks |
| 21 days | Fails: interval includes 0; negative at doubled spreads and without the events | Fails all three marks |
| Either | Fails: the same three marks as 21 days | Fails all three marks |

"Change to Hold" also fails, because no interval lies fully below zero. The intervals alone rule out both KEEP and CHANGE, so the portfolio flaw does not affect the verdict.

## Data
- 1,993 of 2,025 fund-weeks were filled (98.4%). Skipped: 15 because the put expired after the data ends, 7 no chain, 7 failed put–call parity, 3 no put in the delta band.
- Entry filters rejected 32% to 34% of rows.
- Held contracts had no usable quote on 0.1% (SPY), 0.6% (QQQ) and 0.3% (IWM) of days. No splits.
- Whole contracts: with $1,000,000, 2.4% of entries do not fit in one place, and on average 80% of a place is used. With $2,000,000 all fit.
- Separate code that shares nothing with the study rebuilt all 1,993 trades from the raw files: every strike, exit date and result matched.

## Limits
Three index funds, puts only, end-of-day quotes. The app suggests **rolling** at 21 days; this test **closed** the put. Single stocks, rolls, assignment and covered calls were not tested. The source of the quote files is undocumented, so they stay private.

Reproduce: `python scripts/backtest/exit_rules_study.py data/free-options-cache data/exit-rules-real-quotes.json`
