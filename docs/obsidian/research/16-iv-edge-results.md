---
title: 16-iv-edge-results
updated: 2026-12-29
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: 3331d25
---

# Do puts pay more when implied volatility is high against recent movement?
[[00-Home]] · [[research/13-v2-single-stock-real-quotes-results]] · [[research/10-real-quote-calibration-results]] · [[research/11-ivr-gate-real-quotes-results]]

**Verdict: NOT SHOWN.** On real quotes for 30 large stocks, the options that looked expensive did slightly better, but the gain may be chance. No app code changed.

Rules and pass mark are in the header of `scripts/backtest/iv_edge_study.py`. They were written before the first run but not committed first. One run, no changes afterwards. The self-test was corrected before that run (one unlucky random sample).

## Test
358 weeks, January 2020 to November 2026, 8,744 stock-weeks. Puts of 0.10 to 0.30 delta, about 28 days, sold at the bid less $0.65, held to expiry. Signal: IV divided by 20-session realized volatility before entry. "Without the stock's move" shorts |delta| shares at entry, so a rising market does not look like an option edge. All figures are % of strike per trade, with 95% intervals.

| Highest third minus lowest third, without the stock's move | Mean | Interval |
|---|---|---|
| **All weeks (decides)** | **+0.10** | −0.09 to +0.28 |
| 2020–2022 | −0.01 | −0.33 to +0.24 |
| 2023–2026 | +0.18 | −0.07 to +0.45 |
| Doubled spreads | +0.10 | −0.09 to +0.29 |

It fails two marks: the interval includes zero, and 2020–2022 is below zero.

## Described only
| | Mean | Interval |
|---|---|---|
| All puts, plain (82.9% expired out of the money) | +0.08 | −0.37 to +0.39 |
| All puts, without the stock's move | −0.10 | −0.41 to +0.11 |
| Same, doubled spreads | −0.17 | −0.50 to +0.04 |
| 0.10–0.20 delta / 0.20–0.30 delta | −0.08 / −0.12 | both include zero |
| Earnings before expiry / none | −0.03 / −0.09 | both include zero |

- The plain gain came from owning stock risk in a rising market, not from the option.
- Doubling the spread cost 0.07 per trade. That is the only sure effect here.
- Without entries from 10 February to 6 April 2020 (added after the run): signal +0.09, all puts +0.03.

## The 300 entries of 2026-12-28 (read-only)
- **Options are cheap against recent movement:** in 40 of 51 put tickers IV is below 20-session realized volatility. Median ratio 0.86, against 1.23 in the study. Holiday weeks can explain part of it.
- Highest: UBER 1.37, IWM 1.30, WMT 1.28, CRM 1.23, AMZN 1.21, SPY 1.19. Lowest: MU, TSM, TSLA, AMD, F, NVDA, 0.68 to 0.72.
- Costs (half the spread plus $0.65) take 3.7% of a typical premium, but at least 10% on 32 contracts, mostly those under about $0.20.

## Limits
- Smallest effect this test would reliably find: 0.27 per trade. A smaller real edge would be missed.
- Large stocks only. IV and quotes come from DoltHub, whose spreads are often too wide; those puts were left out. One week of high volatility (5 August 2024) is missing.
- The share hedge is set once and ignores dividends. Overlapping trades are handled by resampling blocks of eight weeks.
- Nothing from `score_samples` was read, so the plan in [[research/14-weekly-recorder-analysis-plan]] is unaffected.

Reproduce: `python scripts/backtest/iv_edge_study.py data/free-options-cache/dolthub data/iv-edge-study.json`
Quotes: DoltHub `post-no-preference/options`, CC BY-SA 4.0.
