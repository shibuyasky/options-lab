---
title: 10-real-quote-calibration-plan
updated: 2026-12-22
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: 7ab6dbf
---

# Locked plan: real quotes against our models
[[00-Home]] · [[research/09-wheel-score-v2-validation]] · [[research/10-credit-gate-study]]

**Locked before any option quote was requested and before any run.** Later changes go under "Amendments" with a reason, and never change a mark. Before locking, only the provider's documentation, our own code and Yahoo's list of split dates were read.

Two questions: how wrong are our modelled premiums (Stage 1), and does Wheel Score v2 rank better on real quotes (Stage 2)? Research only: no app code, no push, no deploy, no Neon.

Items marked **[added]** were not in the owner's brief. They settle something the brief left open.

## Data
- **Quotes:** Market Data API, `/v1/options/chain/{symbol}/?date=D&side=put&dte=25`, token in `MARKETDATA_API_TOKEN`. End of day, 16:00 ET. Open interest is the figure from before the open; volume is the full day.
- **[added] `dte=25`.** Without an expiration filter the provider returns only the next monthly expiry, so the brief's URL would usually miss the one nearest 25 days. The 14 to 35 day rule is checked again on the answer.
- **Cache:** the raw answer in `data/marketdata-cache/{symbol}/{D}.json`, written once and never edited. A "no data" answer is cached too. That folder ignores itself in git. The provider's licence is for internal use, so no raw quotes are committed; results hold only statistics.
- **Fetching:** resumes from the cache, at most 5 requests at once, waits and retries on 429 and 5xx, and stops on 401, 402 or 403.
- **Universe (22):** SPY, QQQ, AAPL, MSFT, XOM, IBM, GE, JNJ, CVX, PG, JPM, WFC, KO, PFE, T, WMT, INTC, CSCO, BAC, AMZN, GOOGL, GS. **[added]** GOOGL is requested as GOOG before 2014-04-03.
- **Entries:** close of the first session of each week, 2012-01-01 to 2026-11-30: 779 weeks, 17,138 requests. A missing day is counted, never replaced by another day.
- **[added]** An entry is used only if its expiry is a completed session on the day of the run. The week of 2026-11-30 may drop out for that reason.
- **Stock prices:** Yahoo daily closes, converted back to unadjusted with Yahoo's split events. T-bill: `^IRX`. VIX: `^VIX`.

## Checks before a contract counts
- 14 ≤ calendar DTE ≤ 35, one expiry per ticker and week: the closest to 25 days (tie: the shorter).
- 0.10 ≤ |delta| ≤ 0.30, bid ≥ 0.05, (ask − bid) / mid ≤ 0.25, ask ≥ bid. Delta and IV are the provider's. A missing delta or IV is counted as missing, not filled in.
- **[added] Split check:** the provider's stock price must be within 1% of Yahoo's unadjusted close. Otherwise the ticker's week is dropped and listed.
- **[added] Splits during a trade:** the expiry close is expressed in shares as they were at entry. Trades that span a spin-off style event (IBM 2021, GE 2019, 2023 and 2024, PFE 2020, T 2022, GOOGL 2014) are dropped and listed, because the contract then delivers something else.

## Stage 1: premium error
On the same date, ticker, expiry and strike:
- **Model A:** Black–Scholes at 20-day realized volatility, as in `score_v2_study.mjs`: 13-week T-bill rate, no dividends, bid = price × 0.975.
- **Model A2:** the same with that script's fitted volatility (20-day and 252-day, fitted before 2020) and put skew 0.35. **[added]** The skew depends on the model's own delta, so delta is solved to give exactly the real strike.
- `rel_bid_err = (model_bid − real_bid) / real_bid`
- `spread_err = (real_ask − real_bid) / real_mid − 0.05`
- `real_roc = (real_bid − max(0, strike − expiry_close)) / strike`; `model_roc` uses `model_bid`
- `pnl_bias = model_roc − real_roc`

Report per model, for 2012–2019 and 2020–2026, all weeks, calm (VIX ≤ 25) and stressed (VIX > 25) at entry: missing share, median and quartiles of `rel_bid_err`, MedAPE (median of |rel_bid_err|), median real spread, and mean `pnl_bias` with a 95% interval (8-week blocks, B = 5,000).

**Mark, per model, on all weeks together:** materially wrong if MedAPE > 15%, **or** |mean `pnl_bias`| > 0.15% of strike per trade with a 95% interval that excludes 0.

## Stage 2: Wheel Score v2 on real quotes
**Basket:** each week, each score picks its best eligible put per ticker (tie: higher bid yield), then the best 5 tickers at 20% collateral each. Empty places stay in T-bills. Held to expiry.

**Two versions, compared on 2012–2019 only:**
- (a) v2 with the study's constants: open interest 500, volume 100, 5% spread around the real mid for the liquidity factor.
- (b) v2 with the real spread, open interest and volume.

Both use real bid, ask, IV and delta. As in the earlier study: earnings exempt, no portfolio, no IV Rank or realized volatility, so IV edge and portfolio fit stay neutral. The higher Sharpe ratio wins, tie to (a). **The winner is committed here before any Stage 2 number for 2020–2026 is computed.**

**Baselines, all on real quotes:** old score, bid yield (bid / strike / DTE), T-bills, random eligible put (100 seeds), v2 shifted four weeks. **[added]** The random figure is the mean Sharpe over the seeds. The shifted score gives each contract the v2 score its ticker's put nearest in delta had four weeks earlier.

**[added] Sharpe ratio:** mean over standard deviation of the weekly basket's return above T-bills, times √(365/25), as in the earlier study. Collateral earns T-bills in every basket, so the excess is the option result, and T-bills score exactly 0.

**Costs:** normal = real bid. Doubled = max(0, mid − (ask − bid)). **[added]** Doubling changes the fill, not the choice of contract.

**Intervals:** 8-week moving blocks, B = 5,000, whole weeks resampled together, 99% each (five comparisons, 95% together).

**Event check:** the best and the worst four consecutive entry weeks of the v2 basket are removed from every basket, and everything is computed again.

**PASS on 2020–2026 needs all of these:**
1. Sharpe(v2) − Sharpe(best baseline) > +0.20, with a 99% interval entirely above 0. Best baseline: the highest Sharpe of the five on the same data.
2. Sharpe(v2) > 0, the T-bill figure.
3. Both hold at normal spreads, at doubled spreads and with the best and worst events removed.

**Otherwise: DROP WHEEL SCORE V2 AS A RANKING EDGE.**

## What this can and cannot show
- **The bar is high.** In the earlier study a 97.5% interval was about ±0.17 wide, which implies roughly ±0.20 at 99%, before allowing for the smaller basket. Even a true gain of +0.20 would pass only about half the time. So DROP means "no edge shown at this standard", not "shown to be worse". The report will give the estimate and interval, not just the verdict.
- The 22 names are large survivors chosen today, so all baskets look better than they would have.
- Selling at the 16:00 bid is assumed. Early assignment, dividends in the model, rolls, early exits and covered calls are left out.
- Earnings are ignored for every score, so v2's earnings penalty is not tested.

## Order of work
1. Commit this plan. 2. Fetch into the cache. 3. Stage 1. 4. Stage 2 on 2012–2019, commit the winner. 5. Stage 2 on 2020–2026, once. 6. Report in `10-real-quote-calibration-results.md` and `data/real-quote-calibration.json`, failures included.

## Amendments
### 1. Free data only (2026-12-22, before any premium error or return was computed)
**Reason:** the owner chose not to pay for data. Seen before writing this: file hashes, column names and row counts, plus DoltHub's coverage and a few of its raw quotes (KO, one day). The marks do not change.

- **Source:** six files from the GitHub release `lambdaclass/options_portfolio_backtester` `data-v1`, checked against the SHA-256 values that repository pins. End-of-day chains with bid, ask, IV, delta, volume and open interest, to the end of 2025. **Their origin is undocumented** and no time of day is stated, so they are for private research only and are never committed or shown in the app.
- **Universe:** SPY, QQQ and IWM, the only names available. IWM was not in the locked list; all three are also reported separately.
- **Stage 1 runs** with the locked rules and marks. The mark is judged on the three ETFs together, 2012 to 2025.
- **Stage 2 does not run.** Three funds cannot fill a five-ticker basket. No PASS or DROP is issued for Wheel Score v2. That question stays open.
- **Single stocks are not tested.** DoltHub `post-no-preference/options` has them from February 2019, without volume or open interest, but its public service timed out on most requests.
- **Checks in place of the provider's stock price:** the file's own close must be within 1% of Yahoo's, and put-call parity at the strike nearest the stock price must give a stock price within 1% of Yahoo's. This catches stale or misdated chains.
- An expiry on a non-trading day (Saturday monthlies before 2015) counts as the last session before it, also for DTE. A contract listed twice for one expiry and strike is dropped, as are rows whose contract name does not start with the ticker.
- **Model A2** uses the coefficients stored in `data/score-v2-study.json`, not a new fit.
- **Descriptive only, no mark:** model B prices at the fund's own volatility index (VIX, VXN, RVX) with the same skew. Model Q prices at the file's own IV and must land near the real mid; it checks our arithmetic and the file, not a model.
- The interval resamples whole weeks, all funds together.

### 2. No volatility index for IWM (2026-12-22, before any result)
The first run stopped with no output because Yahoo answers 404 for `^RVX`. Model B, which has no mark, now covers SPY and QQQ only.
