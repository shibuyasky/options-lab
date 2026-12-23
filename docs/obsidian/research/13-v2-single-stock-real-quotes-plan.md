---
title: 13-v2-single-stock-real-quotes-plan
updated: 2026-12-23
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: e5a1fc0
---

# Locked plan: does Wheel Score v2 rank single-stock puts better, on real quotes?
[[00-Home]] · [[03-Wheel-Invariants]] · [[research/09-wheel-score-v2-validation]] · [[research/12-exit-rules-real-quotes-results]]

**Locked before Step 1.** Research only: no app code, no push, no deploy, no Neon. **[settled]** marks points the brief left open or that needed a fix.

**Seen before writing this:** table layouts, one week of quotes for all tickers, the expiries stored for KO on 17 dates, and which price series exist. No scores and no trade results. 2020 onward is not blind for the older, modelled v2 study.

## Data
- **Quotes:** DoltHub `post-no-preference/options`, table `option_chain`, by web query and cached in the ignored folder. No volume or open interest. Its origin is undocumented, so quotes stay private.
- **Tickers:** the Dow 30 of January 2019: MMM AXP AAPL BA CAT CVX CSCO KO DWDP XOM GS HD IBM INTC JNJ JPM MCD MRK MSFT NKE PFE PG TRV UNH UTX VZ V WBA WMT DIS. **[settled]** DWDP continues as DD and UTX as RTX, so each stays one ticker.
- **Prices:** Yahoo closes with splits undone. **[settled]** Yahoo no longer has WBA, a large loser, so its closes come from DoltHub `stocks.ohlcv`; dropping it would flatter every result.
- **Earnings dates:** DoltHub `earnings.earnings_calendar`. **[settled]** These are final dates, not what was known at entry.
- **Weeks:** January 2020 to the last week whose puts have expired. Entry on the first session of the week with quotes. 2019 is looked at only for coverage.
- **[settled]** A split whose ratio needs a number above 20 (1046:1000, for example) is a spin-off. Trades across one are dropped. Real splits adjust the strike. A trade without a closing price at expiry is dropped.

## Eligible put
21 to 35 days to expiry, |delta| 0.10 to 0.30, bid ≥ 0.05, ask > bid, (ask − bid)/mid ≤ 0.25, IV in (0.01, 5). Expiry nearest 28 days among those with an eligible put (tie: longer).

## Step 1: data check
By ticker and year: weeks with an eligible put, rejected quotes, splits, spin-offs, earnings coverage; also missing Mondays and put–call parity against the closing price.

**Stop** if either holds:
1. Fewer than 24 of 30 tickers have a run of 260 consecutive entry weeks in which at least 85% have an eligible put.
2. Fewer than 15 tickers are eligible on more than 10% of entry weeks.

## Step 2: blind power check
- Four cohorts, one entering each week in turn, a quarter of capital each, five stocks at equal collateral, one put per stock, held to expiry. The calendar fixes the entry, so cohorts cannot merge. **[settled]** If an expiry falls after the cohort's next entry, both are held for those few days; this affects every basket alike and is counted.
- Result of a put = (bid − $0.0065 − max(0, strike − close at expiry)) / strike. Collateral interest is the same for every basket and is left out. An empty slot earns 0 above T-bills.
- **[settled]** The source has no daily quotes for a held put, so the Sharpe ratio uses settled results: x(w) is the mean result of the week-w basket, and the portfolio over four weeks is the mean of four consecutive x. Sharpe = √13 × mean ÷ standard deviation of that rolling series. Drops are measured on settled results and understate daily ones.
- 200 pairs of random baskets: five random eligible tickers, one random eligible put each. **No score or yield is computed.** For each pair, the SE of the Sharpe difference from 8-week circular blocks, B = 1,000; the median over the pairs counts.
- MDE = (2.241 + 0.842) × SE.

**Stop** if SE > 0.20.

## Step 3: ranking test, only if both checks pass
Its code is committed before it runs.
- **v2:** `public/lib/wheelScoreV2.js` as it is, with the spread part of Liquidity (40 points) stretched to 100, so the factor keeps its 20% weight. Reject cap 44 kept. No portfolio. IV Rank and realized volatility from `volatility_history` on the entry date; chain median from the stored puts of that expiry; skew against the put nearest the price. No gamma or theta.
- **Old score:** `public/components/wheelScore.js`, with its spread part (10 points) stretched to 20.
- **Plain yield:** bid ÷ strike ÷ days.
- Each picks its best put per ticker, then its five best tickers (ties: higher yield).
- Also T-bills, 200 random baskets, v2 shifted by 4 to 200 weeks, v2 without Liquidity, doubled spreads, without the best and worst four entry weeks of v2, and with and without weeks where earnings fall before expiry.
- **Main measure:** Sharpe(v2) − Sharpe(baseline), 97.5% intervals, 8-week blocks, B = 5,000.
- **BETTER:** both intervals above 0, and still above 0 at doubled spreads and without the two events, above the median shifted v2, and Sharpe above 0. **WORSE:** either interval below 0. Otherwise **NOT ENOUGH EVIDENCE.**
- The rank correlation of score and result is never used.

## Power, worked out before any data
About 6.9 years gives one basket's Sharpe ratio a standard error near 0.38. The error of a difference depends on how closely two baskets move together:

| Correlation | SE | MDE | Chance to pass one comparison if the true gain is 0 / 0.15 / 0.25 / 0.40 |
|---|---|---|---|
| 0.70 | 0.29 | 0.91 | 1% / 4% / 8% / 19% |
| 0.80 | 0.24 | 0.74 | 1% / 5% / 11% / 28% |
| 0.86 | 0.20 | 0.62 | 1% / 7% / 16% / 40% |
| 0.95 | 0.12 | 0.37 | 1% / 16% / 43% / 86% |

**The Step 2 gate needs a correlation of about 0.86 or more.** Two random sets of five Dow stocks may well fall short, so a stop there is a likely outcome.

## Amendments
1. **During the download.** The week of 24 March 2025 failed after all retries and was fetched again. A check that had already started without it gave the same verdict and the same two counts.
2. **Correction.** DoltHub publishes the quotes under CC BY-SA 4.0, so they may be shared with credit and under the same licence. Where they were first collected is still not documented. The raw files stay out of this repository.
