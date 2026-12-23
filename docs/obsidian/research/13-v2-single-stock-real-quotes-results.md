---
title: 13-v2-single-stock-real-quotes-results
updated: 2026-12-23
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: 684f230
---

# Results: Wheel Score v2 on real single-stock quotes
[[00-Home]] · [[research/13-v2-single-stock-real-quotes-plan]] · [[research/09-wheel-score-v2-validation]]

**Verdict: STOPPED AT STEP 1 (INSUFFICIENT FREE DATA).** Only 22 of 30 stocks had good enough weekly quotes; the locked rule needs 24. The power check and the ranking test were not run and no score was computed. **This says nothing about whether v2 ranks better or worse.** No app code changed.

## The two stop rules
| Rule | Needed | Found | |
|---|---|---|---|
| Stocks with an eligible put in 85% of weeks, over 260 weeks in a row | 24 of 30 | **22** | **Fail** |
| Weeks with fewer than 15 eligible stocks | At most 10% | 6.4% | Pass |

It was close, but the mark was fixed in advance and was not relaxed.

## The eight stocks that failed
Share of weeks with an eligible put. "Best" is the best run of 260 weeks.

| Stock | Best | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|
| MRK | 83% | 33% | 69% | 92% | 96% | 66% | 87% | 35% |
| MMM | 82% | 46% | 75% | 85% | 88% | 77% | 83% | 35% |
| WBA | 78% | 44% | 62% | 87% | 94% | 92% | 17% | 0% |
| JNJ | 77% | 63% | 62% | 87% | 87% | 70% | 75% | 63% |
| UTX/RTX | 76% | 38% | 40% | 75% | 98% | 66% | 83% | 59% |
| PG | 74% | 35% | 69% | 88% | 87% | 62% | 56% | 54% |
| DWDP/DD | 50% | 52% | 27% | 60% | 67% | 43% | 31% | 7% |
| TRV | 38% | 33% | 42% | 38% | 42% | 28% | 19% | 22% |

WBA was bought out in August 2025. All 30 stocks by year are in `data/v2-single-stock-real-quotes.json`.

## Why quotes failed
Of 33,664 stored puts between 0.10 and 0.30 delta, 62.6% were usable. **29.0% had a spread over 25% of the mid**, 5.0% had no bid and 3.4% a bid under $0.05.

| | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|
| Usable | 48% | 70% | 82% | 90% | 55% | 59% | 42% |
| Weeks with fewer than 15 stocks | 12 | 2 | 0 | 0 | 0 | 1 | 7 |

Quality rises to 2023 and then falls. Such wide spreads are unusual for large stocks, so the source may record quotes at a poor moment, such as after the close. That was not checked.

## Data
- 359 entry weeks, 6 January 2020 to 16 November 2026. One had no quotes at all: **5 August 2024, a week of sharply higher volatility**. Losing such a week would have mattered.
- 40 weeks started after Monday, five of them although Monday was a trading day.
- Put–call parity against the closing price (10,159 checks): median gap 0.3%, 95% within 0.9%, 0.7% over 2%. The dates and prices fit together.
- Yahoo closes with splits undone matched DoltHub's raw closes for KO, WMT, MMM and UTX.
- Two real splits before 2026 (AAPL, WMT) and one reverse split (DD). Trades across a spin-off, to be dropped: 14 stock-weeks (PFE 4, IBM 4, MMM 3, MRK 2, UTX 1).
- Earnings dates: three or four a year for almost every stock; one is missing for many stocks in 2022.
- On average only 2.4 eligible puts per stock and week, so a score would have had little choice of strike.
- 13.5% of expiries fell after the cohort's next entry.
- 2019: the source holds Saturday dates from March to June; the other lookups failed and were given up. 2019 does not count toward the rules.
- The service failed 151 times during the download. One week needed a second run (plan, amendment 1).
- Separate code recounted both rules from the raw files: 22 stocks and 6.4%, the same eight failures.

## Recording our own quotes
**The app already has this, so nothing new is needed.** `src/services/scoreSamples.ts` and migration 020, built on 2026-12-22, store 25 puts and 25 calls a week, drawn at random from five bands of the v2 score. Each row keeps bid, ask, IV, delta, volume, open interest, days to earnings, both scores and the yield, and is settled at expiry.

It has not started: the weekly job runs the default branch, which does not have it yet (queue item Samples-start).

What a later test should know:
- 25 puts a week allow comparing high and low scores. Comparing five-stock baskets picked by v2 and by yield would be noisier than with every scored put.
- Rows need their `weight`, and unsettled rows must be counted.
- The earlier estimate still holds: about 130 weeks to see a Sharpe gap of 0.3.
- Lock the test and its pass mark before the first results are read.

## Next
Do not loosen the 25% spread limit or swap stocks to get past the check: both would be choices made after seeing the data. Start the recorder instead.

Reproduce: `python scripts/backtest/v2_stock_study.py fetch data/free-options-cache/dolthub`, then `check` with the same folder and an output file.

Quotes: DoltHub `post-no-preference/options`, CC BY-SA 4.0.
