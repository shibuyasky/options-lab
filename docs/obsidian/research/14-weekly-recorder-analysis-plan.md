---
title: 14-weekly-recorder-analysis-plan
updated: 2026-12-23
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: c56c4b1
---

# Locked plan: does Wheel Score v2 pick better puts, on our own recorded quotes?
[[00-Home]] · [[03-Wheel-Invariants]] · [[research/09-wheel-score-v2-validation]] · [[research/13-v2-single-stock-real-quotes-results]]

**Locked before Week 1.** The recorder has not started and no result exists. Docs only: no app code, no migration, no backtest, no push, no deploy, no Neon.

Sections 1 to 10 are the locked rules. The last section lists what a read-only look at the recorder found. It changes no rule.

## 1. Main question and measure
**Question:** on recorded weekly puts, does picking the top 20% by Wheel Score v2 deliver higher risk-adjusted excess return than picking the top 20% by old score or by plain annualized bid yield?

- **Primary measure:** the paired, equal-capital, annualized Sharpe difference above 13-week T-bills (`^IRX`), `Delta_SR = SR(v2) - SR(baseline)`, against each of the two baselines: old score and plain yield.
- **Calls:** secondary and descriptive only. They never decide BETTER or WORSE.

## 2. Weighted top-20% estimator
Each week holds 25 random puts, 5 from each fifth (quintile) of the v2 scores.

- Stored stratum weights: `w_i = N_q / 5`, with `sum(w_i) = N_t`. `N_q` is the number of scored puts in the quintile and `N_t` the number in week `t`.
- Each week `t`, for each method `m` in `{v2, old, yield}`: sort the 25 puts descending by `m` and add up weights from the top until the cumulative weight equals `0.20 * N_t`. The boundary row gets a fractional weight `w_i*`. Ties are split proportionally.
- Hájek weighted return, on collateral-normalized net put P&L: `r_m,t = sum(w_m,i * r_i,t) / sum(w_m,i)`.
- v2 has exact quintile-5 boundaries. Old score and yield have a small extra variance, because their cutoffs are estimated from the sample.

## 3. Unit of evidence and cohorts
- **The unit of evidence is the week.** The 25 puts collapse to one weekly return per method. The 25 rows are never treated as independent.
- **Four fixed, staggered, equal-capital cohorts** (`week mod 4`, 25% of equity each). All cash earns daily `^IRX / 100 / 252`. Capital in use stays constant and slots never collapse.
- **Standard errors:** 8-week moving-block bootstrap (`B = 5,000`) on paired weekly excess returns.

## 4. Power, worked out before any data
Assumptions:
- Study A's 5-stock `SE_1yr = 0.293`, inflated by about 1.35 for real earnings gaps and 5-put sampling, gives `SE_1yr = 0.40` and `SE(W) = 0.40 / sqrt(W / 52)`.
- Bonferroni across the 2 baselines, plus Lan-DeMets O'Brien-Fleming (OBF) alpha spending: `<= 5.0%` two-sided family-wise error rate (FWER).

MDE is the smallest true gain found 80% of the time. `P(x)` is the chance of passing at that look, against one baseline, if the true Sharpe gain is `x`.

| Weeks | SE | OBF z | Min Delta_SR | 80% MDE | P(0.00) | P(+0.30) | P(+0.50) | P(+0.80) |
|---|---|---|---|---|---|---|---|---|
| 26 | 0.57 | 5.49 | 3.11 | 3.58 | 0.0% | 0.0% | 0.0% | 0.0% |
| 52 | 0.40 | 3.88 | 1.55 | 1.89 | 0.0% | 0.1% | 0.4% | 3.0% |
| 104 | 0.28 | 2.75 | 0.78 | 1.02 | 0.3% | 4.6% | 16.4% | 53.2% |
| 156 | 0.23 | 2.28 | 0.53 | 0.72 | 1.1% | 16.4% | 45.5% | 88.5% |

**Year 1 (52 weeks) cannot detect any realistic Sharpe edge (`+0.20` to `+0.50`).** It only audits data integrity, fill rates, spread drag and bugs.

## 5. Fixed look dates and alpha spending
- Looks are permitted **only** after settled Weeks **26** (data audit), **52**, **104** and **156** (final).
- Lan-DeMets O'Brien-Fleming spending at `{26, 52, 104, 156} / 156`, Bonferroni-split across the 2 baselines: `alpha = 0.025` two-sided per baseline, so `<= 5.0%` FWER.
- Exact boundaries: `c_k = {5.49, 3.88, 2.75, 2.28}`.

## 6. Edge cases and formula freeze
- **Unsettled rows** (splits, missing closes): exclude from the primary settled cohort, log the % unsettled per method, and run a worst-case sensitivity at `-100%` of strike minus credit.
- **Missed weeks:** leave the cohort in T-bills (`0` excess return). Never backfill modeled quotes.
- **Earnings weeks:** include in the primary. Report `earnings-excluded` and `earnings-only` as secondary cuts.
- **Delisted stocks:** settle at the documented final or liquidation price. Without one, treat as unsettled.
- **Formula changes:** v2 is frozen during the study. If it is changed anyway, split the cohorts at the change week and never pool them.

## 7. Costs and spreads
Report **both**:
- **(a) Normal:** sell at `real_bid - $0.65/contract`, `$0` expiry close.
- **(b) Doubled spread:** sell at `max(0, mid - (ask - bid)) - $0.65/contract`.

## 8. Three-way decision rule
`z_k = Delta_SR / SE_k`, at the fixed looks only.

- **BETTER:** all of these hold:
  - `z_k >= +c_k` (`+2.28` at W156) against **both** old score and plain yield at normal spreads.
  - `Delta_SR > 0` at doubled spreads, and with the best and worst 4-week window removed.
  - `SR(v2) > 0`.
- **WORSE:** `z_k <= -c_k` (`-2.28` at W156) against **either** old score or plain yield at normal spreads.
- **NOT ENOUGH EVIDENCE:** anything else. v2 stays labeled unproven.

## 9. Recommended extra fields before Week 1
**Owner decision. Not implemented here.** Checked by reading `database/020_score_samples.sql`, `src/services/scoreSamples.ts` and `src/services/leaderboardEngine.ts`:

| Field | Meant to hold | In the recorder today |
|---|---|---|
| `score_version` | Git SHA or formula tag | **Missing.** No column and nothing written. A formula change could only be dated from git history and the weekly job's runs. **Pending owner approval.** |
| `quote_source` | `tradier_live`, `yahoo_delayed` etc. | **Captured under another name.** Every row has a required `source`: `Tradier`, `Alpaca` or `Yahoo Delayed`. Sample data is refused. The label does not say whether Tradier was its live or its sandbox service. A finer label is **pending owner approval.** |

## 10. Strongest argument against this plan
**Even at 156 weeks, detecting a `+0.30` Sharpe gain has only 16% power.** The causes are the sampling noise of 5 puts a week and a fixed 60-ticker universe of popular names. The likeliest outcome after three years is NOT ENOUGH EVIDENCE, even if v2 is modestly better. A result would also say nothing about stocks outside that universe.

## Found in the recorder, not part of the rules
**Three points the rules leave open.** Settle them in a dated amendment before Week 1, or at the latest before any result is read:

1. **Puts can outlast their cohort.** The recorder takes 1 to 45 days to expiry, from the two expirations nearest 24 days. A cohort comes round every 28 days, so a longer put is still open at its cohort's next entry. Section 3 does not say what happens then.
2. **When a result is booked.** The recorder stores the entry quote and the settled result, with no prices in between. Section 3 needs weekly returns but does not say which week or weeks a put's result falls in.
3. **How missed weeks count.** Section 6 gives them 0 excess return, but does not say whether they count toward Weeks 26, 52, 104 and 156.

**Facts for whoever runs the analysis:**
- The stored `profit_per_contract` and `roc_pct` are at the bid **without** the $0.65 fee. Compute both cost cases from the stored bid, ask, strike and exit price.
- `stratum` and `weight` are stored as section 2 needs them, and so are both scores and the yield.
- The job stops trying to settle a row 30 days after expiration. Later fixes, such as a delisting price, must be made by hand.
- A scan that covers under 80% of the tickers records nothing, so that week can be missed.
- The universe is 62 tickers today, 8 of them funds. Section 10 rounds this to 60.
- The table in section 4 is per baseline and at normal spreads. BETTER must beat both baselines and pass the other checks, so its real chance is lower.
- Section 4 replaces the "about 130 weeks" for a 0.3 gap in [[research/09-wheel-score-v2-validation]] and [[research/13-v2-single-stock-real-quotes-results]]. That was too hopeful.

## Amendments
1. **2026-12-23, before Week 1, approved by the owner.** The recorder now stores `score_version`, so section 9's "Missing" describes the state before this change. It holds the Git commit the weekly job ran (`GITHUB_SHA`), or `local` for a run by hand. `021_score_sample_version.sql` makes it required. It ran on Neon the same day, on the empty table. No rule, look date, boundary or threshold changed.
   - The commit changes with every release, not only with the formula. To find a formula change, compare the commits of two weeks: `git diff <old> <new> -- public/lib/wheelScoreV2.js src/services/leaderboardEngine.ts src/services/wheelScore.ts`, and follow anything those files import.
   - A `local` row cannot be traced to a commit.
   - `quote_source` was not changed.
2. **2026-12-23, final wording before Week 1, set by the owner after an outside review.** It settles the three open points and corrects the test. The first wording, with a four-week rolling mean and 8-week blocks, is in commit `9262b3f`. Sections 1 to 10 keep their text; where they differ, this amendment counts. The look dates, the error budget (`<= 5%` for both baselines together, spent the O'Brien-Fleming way) and the three-way decision are unchanged. **It is locked once the first Week 1 sample is stored.** No result had been read when it was written.

   **Timing**
   - **Week 1 is the week of 28 December 2026.** The sample from the week of 21 December only tests the recorder. Its results are never used.
   - **When a result is booked.** All of a put's profit or loss belongs to the week it was sold, so `r_m,t` in section 2 is the return of the cohort that enters in week `t`. It is already a return above T-bills, because the collateral earns the same T-bill rate for every method.
   - **Missed weeks count.** Weeks are calendar weeks from Week 1, and a missed one has `r_m,t = 0` for every method. Look dates never move. Report the number of missed weeks at every look, and a secondary result without them.
   - **When a look may happen.** Only after every put sold up to that week has settled, or has been given up 30 days after expiration.

   **Sharpe ratio (clarifies section 1).** Taken from the raw weekly series, with no rolling mean:
   - `SR(m) = sqrt(52) * mean(r_m) / sqrt(LRV_m)`
   - `LRV_m = g_0 + 2 * sum over l = 1..8 of (1 - l/9) * g_l`, where `g_l` is the lag-`l` autocovariance of `r_m,t` with divisor `W`. This is the Newey-West long-run variance: Bartlett weights, `L = 8` weeks, enough for puts of up to 45 days.
   - Report the weighted mean days to expiry of each method at every look.

   **Standard error (replaces the 8-week blocks of section 3).** Moving-block bootstrap with **12-week blocks**, `B = 5,000`, drawn from the raw weekly series with the same weeks for all three methods. Each draw recomputes both Sharpe ratios as above. `SE_k` is the standard deviation of the 5,000 values of `Delta_SR`.

   **Cutoffs (replace the normal ones where sections 5 and 8 apply them).** `z_k = Delta_SR / SE_k` is compared with a t-distribution, `df = floor(W / 12) - 1`, at the same tail probability that `c_k` has under the normal. The t-distribution was chosen over a studentized bootstrap because 5,000 draws cannot resolve a probability as small as 0.0001.

| Look | Normal `c_k` | Two-sided probability | df | **Cutoff used** | Min Delta_SR | P(0.00) | P(+0.30) | P(+0.50) | P(+0.80) |
|---|---|---|---|---|---|---|---|---|---|
| 26 | 5.49 | 0.00000004 | 1 | about 16 million | none possible | 0.0% | 0.0% | 0.0% | 0.0% |
| 52 | 3.88 | 0.0001 | 3 | **27.6** | 11.0 | 0.0% | 0.0% | 0.0% | 0.1% |
| 104 | 2.75 | 0.006 | 7 | **3.892** | 1.10 | 0.3% | 2.6% | 7.9% | 26.2% |
| 156 | 2.28 | 0.023 | 12 | **2.615** | 0.60 | 1.1% | 13.2% | 36.5% | 78.9% |

   - The chances use section 4's assumed standard errors, are for one baseline, and replace section 4's. **In practice only Weeks 104 and 156 can give a verdict**, and in section 8 `+2.28` becomes `+2.615` and `-2.28` becomes `-2.615`.
   - **Checked on made-up data only:** 4,000 simulated studies of overlapping, fat-tailed put returns with no true difference. Per baseline the budget is 2.5%. Normal cutoffs gave a false verdict in 3.1%, these cutoffs in 1.15%.

   **Puts that outlast 28 days (clarifies section 3)**
   - **Primary:** held to expiration, and the next cohort still enters on time with its own 25%. For those days more than 100% of capital is in use. Report the share of such puts for each method. In the test sample it was 13 of 25, so this is common.
   - **Secondary, pro-rated collateral:** multiply each `r_i,t` by `28 / max(28, dte)`. No row is dropped and every weight stays.
   - **Secondary, five cohorts:** entry every 35 days with 20% each. Report capital in use, overlap and return on equity. **Its Sharpe ratio is the same as the primary one by construction:** results are booked by entry week, so 20% instead of 25% scales mean and deviation alike. It is not a second confirmation.
   - Neither secondary cut ever decides.

   **What the sample can and cannot show**
   - **The strata favour v2 slightly (clarifies section 2).** They are built from v2 only. The v2 top 20% is therefore exactly its fifth quintile, with a mean rank of about 90.0%. Old score and yield take about the top 5 of 25 sampled rows, a mean rank of about 88.5% if they are unrelated to v2. Part of a small v2 lead could come from this. State it next to every result.
   - **The quotes are delayed (clarifies section 7).** The job has only had `Yahoo Delayed` quotes. That feed reports no delta, so delta is modelled from its implied volatility. `real_bid` is then a delayed bid, not a price known to be available. The doubled-spread table is the main check of realism.
   - **If `source` changes during the study**, for example to `Tradier`, report the results for each source separately next to the primary one.

   **Dates**

| Look | Last entry week starts | Every row final by |
|---|---|---|
| 26 | 21 June 2027 | 8 September 2027 |
| 52 | 20 December 2027 | 8 March 2028 |
| 104 | 18 December 2028 | 7 March 2029 |
| 156 | 17 December 2029 | 6 March 2030 |

3. **2026-12-23, recorder changes before Week 1.** They correct statements above and change no rule.
   - A run without a Git commit now stores nothing. The `local` label of amendment 1 is no longer written, and no stored row has it.
   - Rows with the same v2 score are now split between the quintiles at random. Before, the order of the scan decided.
   - A sample needs at least 95% of the tickers (59 of 62), not 80%. The job is scheduled five times every weekday, so there is no lower bar late in the week. Every logged scan that saved a ranking so far covered all 62.
   - Two runs at the same time can no longer mix their rows in one week.

4. **2026-12-23, the pool the study draws from, before Week 1.** The site's weekly scan is being widened to every expiration from 1 to 45 days. The study does not follow it. `N_t` and `N_q` in section 2 count only each ticker's **two expirations nearest 24 days** (the earlier one on a tie), as in the test sample. Otherwise the yield baseline would drift toward very short puts, and the 28-day cohorts would no longer fit. Changing this pool during the study counts as a formula change under section 6: split at that week, never pool. The two dates come from the exchange's list. If either fails to load, the ticker is left out of that week's sample and no other date replaces it. The 95% minimum counts only tickers with a scored contract on their study dates.
