---
title: 09-wheel-score-v2-validation
updated: 2026-12-22
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: 9735275
---

# Does Wheel Score v2 rank better?
[[00-Home]] · [[03-Wheel-Invariants]] · [[06-v64-Swarm-Contracts]] · [[research/02-wheel-backtest-results]]

> **Added 2026-12-22.** On real SPY, QQQ and IWM quotes, study A's way of pricing came out about 60% too low, so do not use study A as evidence for or against v2: [[research/10-real-quote-calibration-results]]. The question stays open.

**Answer: not shown.** Nothing here shows that a higher v2 score led to better risk-adjusted results than the old score or plain yield. The planned test came out against v2, but its modelled premiums favor yield. With more realistic premiums the difference is indistinguishable from zero. No cut-off was changed.

Run: `node scripts/backtest/score_v2_study.mjs <cache folder> data/score-v2-study.json` (about 11 s once prices are cached). Full numbers: `data/score-v2-study.json`.

## Fixed before the first run
- **Trade:** sell a put at the close of each week's first session, expiring by Monday + 25 days, at 0.10 to 0.30 delta. Sell at the bid (5% spread) and hold to expiry. No fees.
- **Basket:** each score picks its best strike per ticker, then its ten best tickers (three in study B, five among gate passers).
- **Measure:** the basket's annualized Sharpe ratio, v2 minus the other score.
- **Periods:** 2012–2019 for choosing, 2020 to November 2026 for checking.
- **Uncertainty:** blocks of eight whole weeks are resampled, because contracts overlap about four weeks and all share the same market. "Better" needs a 97.5% interval above zero, since there are two comparisons.

## Results, checking period
360 weekly entries, about 90 periods that do not overlap. Each cell is the Sharpe difference and its 97.5% interval.

| Test | Premium | v2 − old score | v2 − plain yield |
|---|---|---|---|
| A, planned: 62 Leaderboard tickers, 103,538 contracts | Black–Scholes at 20-day realized volatility | **−0.40** (−0.58 to −0.23) | **−0.52** (−0.75 to −0.29) |
| B, planned: 11 names, 19,800 contracts | Black–Scholes at the real Cboe 30-day index | −0.36 (−0.60 to 0.08) | −0.36 (−0.62 to 0.11) |
| A, repriced (added later): 100,200 contracts | Fitted volatility plus put skew | 0.04 (−0.10 to 0.24) | 0.04 (−0.11 to 0.23) |
| B, with put skew (added later) | Real index plus skew | −0.30 (−0.60 to 0.66) | −0.28 (−0.57 to 0.69) |
| A, only contracts at old score ≥ 65: 18,103 | As A, planned | −0.70 (−1.05 to −0.38) | −0.91 (−1.35 to −0.49) |
| The same, repriced (added later): 17,089 | Fitted volatility plus skew | −0.01 (−0.23 to 0.23) | −0.02 (−0.27 to 0.23) |

**Why study A cannot settle it.** Realized volatility falls back after a spike, and real option prices allow for that. The model does not, so it overpays whoever ranks by yield. Flat volatility also underprices far strikes, which v2 prefers. The repricing was added after seeing the first result, so it shows that the answer depends on the pricing. It is not proof for v2.

These numbers use the corrected touch probability (see below). The first run, before that fix, gave −0.43 and −0.55 for study A and the same conclusion. Before 2020 too few contracts reached the old score of 65 to compare.

**What the baskets looked like** (A, repriced): v2 earned 0.29% per trade with a 75% win rate, plain yield 0.32% with 68%. The worst 5% of weeks lost 15.6% against 18.7%. v2 took less risk for slightly less income.

**A planned measure that failed.** The rank correlation of score and result strongly favors yield (0.48 against 0.13 in A). Most puts expire worthless, so this mostly measures the size of the premium and hardly sees rare large losses. Do not use it.

## By factor
| Factor | Evidence |
|---|---|
| Yield 25 | Tested only on modelled premiums. No clean evidence on the 12%, 120% or 240% marks |
| IV edge 20 | Study B, same delta. Correlation with the result: 0.09 (0.05 to 0.14) in 2012–2019, 0.05 (0.00 to 0.11) after. Weak at best. Adding the factor did not improve the basket: −0.01, then −0.23 (−0.54 to −0.01). Chain median and skew parts untested |
| Safety and POP 25 | The probabilities are now correct as maths. Whether 85% POP, 30% touch and a 10% cushion are the right marks is unknown: it depends on the real price of far strikes |
| Liquidity 20 | **Not testable:** no past spreads, volume or open interest |
| Portfolio fit 10 | **Not testable:** no account history |
| Earnings, gamma, theta | Not tested |

## Real and modelled data
- **Real:** split-adjusted daily prices from Yahoo; Cboe volatility indices for SPY, QQQ, DIA, GLD, USO, TLT, AAPL, AMZN, GOOGL, GS and IBM; T-bill rates; the skew (0.35 of volatility per 1.00 delta, median of 25 chains, one day, already selected contracts).
- **Modelled:** every option premium and spread. No real option fill was used.
- **Hindsight:** the 62 tickers are today's popular names, which favors volatile winners and so plain yield. Removing each ticker's own trend shrank study A's gap to −0.30 and −0.41 but did not close it.
- Dividends, early assignment, rolls, early exits and covered calls are left out.

## Why the public Leaderboard cannot answer it
- The three finished weeks (30 November, 7 and 14 December) are backfilled estimates, not quotes.
- Each keeps at most the 50 best winners and the largest losses out of about 230 settled puts. Rows chosen **by result** cannot test a ranking.
- Three weeks are about three observations. Win rates ran from 61% to 95%.
- The week of 21 December has real quotes, but holds only the 150 top-ranked puts and has not settled.

## Defects found and fixed
| Defect | Effect | Fix |
|---|---|---|
| Touch probability was twice the chance of ending past the strike, ignoring drift | Off by up to 0.15 in the usual range (up to 45 days, IV up to 100%) and 0.38 beyond it. A 45-day call at 300% IV showed 44% instead of 69% | Exact first-passage formula, within 0.002 of simulation |
| A missing ask was not a fault | A contract capped at 44 for a 33% spread scored 83 once its ask was missing | "No ask" is now a fault, capped at 44 |
| A spread of exactly 25% could compute as 25.000000000000007% | $0.35 by $0.45 was rejected by the score and the roll optimizer | Tolerance of 1e-9 in both |

On 160 ordinary contracts the touch fix moved the score by at most one point, on 9 of them.

## Checked and sound
- POP is within 0.003 of simulation from 1 to 365 days and 5% to 300% IV.
- 60,000 random contracts: every factor moves the right way, with two explained exceptions. Yield falls when premium is above 120% a year, by design. For some long, very volatile calls POP really does rise with IV.
- 3,960 extreme inputs ($0.01 to $700,000, IV near 0 to 100,000%, 1 to 3,650 days) gave no invalid number. From $5 up, price level alone does not change the score.
- An unknown earnings date, ex-dividend date or IV can still score higher than a known bad one. That is the locked rule, and unknown earnings are tagged.
- Roll optimizer: 40,000 random chains matched a separate enumeration after the 25% fix. Portfolio stress: 80,000 scenarios matched.

## What would settle it
**Built 2026-12-22** (`scoreSamples.ts`, `020_score_samples.sql`). 020 is on Neon. It starts once 6.4 is on the default branch, which the weekly GitHub job runs. Weight each row by `weight`, and count rows that never settled (no close, or a split).

Store a random sample of **all** scored contracts each week with real bid, ask, IV, volume and open interest, not only the top 150, and settle all of them. At study A's noise, seeing a Sharpe gap of 0.3 needs about 130 weeks. Bought historical option quotes would be faster.
