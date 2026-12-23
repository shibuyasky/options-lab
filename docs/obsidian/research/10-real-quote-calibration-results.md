---
title: 10-real-quote-calibration-results
updated: 2026-12-22
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: 4357f49
---

# Real quotes against our modelled premiums: results
[[00-Home]] · [[research/10-real-quote-calibration-plan]] · [[research/09-wheel-score-v2-validation]]

**Stage 1: both marked models are materially wrong.** Realized-volatility pricing is far too low. The fitted version is right on average but off by about a quarter on a single contract. Pricing from the fund's own volatility index is close.
**Stage 2: not run, so there is no PASS or DROP for Wheel Score v2.** Free data covers three funds, not 22 names.

Rules, marks and the script were committed before the first result (`58aabfb`, `76237bf`, `4357f49`).

## Data
Real end-of-day puts on SPY, QQQ and IWM, 2012 to 2025: 30,456 contracts over 716 weeks, 14 to 35 days out, 0.10 to 0.30 delta. File hashes match the published ones.

| Fund | Weeks | Used | No expiry in 14–35 days | No chain | Failed parity | Other |
|---|---|---|---|---|---|---|
| SPY | 728 | 713 | 10 | 1 | 1 | 3 |
| QQQ | 729 | 715 | 10 | 1 | 1 | 2 |
| IWM | 729 | 711 | 10 | 5 | 2 | 1 |

Also dropped: 37 puts with a spread over 25%, and 360 duplicated or foreign SPY rows. No price mismatches, crossed quotes or missing IV. The first attempt stopped without output because Yahoo no longer serves `^RVX`.

**Arithmetic check:** priced at the file's own IV, our formula is 0.02% from the real mid (median).

## Premium error, same contract, model bid against real bid
| Model | Median error | Middle half | MedAPE | Mean bias, % of strike (95%) | Mark |
|---|---|---|---|---|---|
| A: 20-day realized volatility | −61.8% | −84.3 to −31.2% | 64.8% | −0.279 (−0.339 to −0.205) | Wrong on both tests |
| A2: fitted volatility plus skew | +3.3% | −25.7 to +29.0% | 27.5% | −0.015 (−0.060 to +0.026) | Wrong on size of error only |
| B: VIX or VXN plus skew (SPY, QQQ; no mark set) | 0.0% | −11.5 to +9.9% | 10.6% | +0.003 (−0.008 to +0.013) | Descriptive |

| MedAPE / bias | 2012–2019 | 2020–2025 | Calm, VIX ≤ 25 | Stressed, VIX > 25 |
|---|---|---|---|---|
| A | 67.9% / −0.260 | 62.4% / −0.293 | 65.5% / −0.288 | 59.0% / −0.225 (includes 0) |
| A2 | 26.3% / −0.015 | 28.5% / −0.016 | 26.8% / +0.041 | 31.8% / −0.342 |
| B | 11.3% / −0.011 | 10.2% / +0.013 | 11.1% / +0.011 | 8.3% / −0.043 |

A2 looks unbiased only because its errors cancel: a little too high in calm markets, much too low in stressed ones. The stressed group is 82 weeks, all but nine of them from 2020 on.

**Spreads:** the median real spread is 1.96% (SPY 1.26%, QQQ 1.87%, IWM 2.94%), so our 5% assumption is too harsh for these funds.

**Real result, held to expiry:** +0.285% of strike per put on average, +0.277% at doubled spreads. This describes the sample. It is not evidence of an edge: trades overlap, and no comparison was set in advance.

## What it means for earlier work
- **Wheel Score v2, study A (realized volatility):** its premiums are unusable. Drop it as evidence for or against v2.
- **Study A repriced (A2):** contract errors of ±25% are large enough to reorder a ranking. Weak evidence.
- **Study B and the credit gate** ([[research/10-credit-gate-study]]) used index volatility. Those premiums hold up for SPY and QQQ, except that study B's main version had no skew. The credit gate's failure stands.
- **IV Rank 30–70** ([[research/02-wheel-backtest-results]]) was tested on simulated markets with assumed volatility, not on market history. It is the live pick gate, so it is the first thing to test on real quotes.

## Limits
- Three liquid funds. Nothing here shows how wrong the models are for single stocks, where earnings and wide spreads matter.
- The file's origin is undocumented and it states no quote time. Hashes prove it is the published copy, not that the quotes are right. Parity and price checks catch gross errors only.
- Models were compared at the real strike. The earlier studies chose strikes by their own model's delta, so their return error is not the same number.
- Every strike counts once, so recent years, with more strikes, weigh more.

## Free sources looked at
| Source | Use | Catch |
|---|---|---|
| `lambdaclass/options_portfolio_backtester` (MIT) | Data used here; careful notes on dirty chains | Three funds; the 100+ stock source it came from has shut down |
| DoltHub `post-no-preference/options` | Single stocks with bid, ask, IV and delta from February 2019 | No volume or open interest; the public service timed out on most requests, so it needs a full local copy |
| `goldspanlabs/optopsy` | Ideas for exits and slippage | AGPL: do not copy code into this MIT project |
| `Javier-Garzo/ern-wo-options-backtester` (Apache-2.0) | Shows how published results shrink when replicated | Needs a paid data plan |
| `alimuqeem/wheel-strategy-backtest` (MIT) | Plan only | Not built yet |

Rerun: `python scripts/backtest/real_quote_calibration.py <folder> data/real-quote-calibration.json`
