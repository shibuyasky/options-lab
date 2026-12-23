---
title: 11-ivr-gate-real-quotes-results
updated: 2026-12-22
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: 6de39fa
---

# The IV Rank 30–70 gate on real quotes: results
[[00-Home]] · [[research/11-ivr-gate-real-quotes-plan]] · [[research/02-wheel-backtest-results]] · [[research/10-real-quote-calibration-results]]

**Verdict by the locked rule: REMOVE.** On real SPY, QQQ and IWM puts, neither gate improved results. In 2020–2025 the 30–70 gate failed five of its six tests, and so did IV Rank ≥ 30.

**How sure:** no benefit was found, and most settings point the other way. Harm is not proven either: the main interval runs from −1.05 to +0.22. The test was also too weak to confirm a modest benefit (see Power).

The rules and script were committed before the first run (`6de39fa`). One run, no changes afterwards.

## Main result: weekly entries held to expiry, normal spreads
Sharpe ratios are measured above T-bills, so T-bills score 0. "Taken" is the share of trades the gate allowed.

| 2020–2025 (decides) | Sharpe | Change | 97.5% interval | Above T-bills, % a year | Worst drop | Taken |
|---|---|---|---|---|---|---|
| No gate | 0.43 | | | 2.42 | 15.9% | 100% |
| IV Rank ≥ 30 | 0.15 | −0.28 | −0.85 to 0.17 | 0.64 | 13.0% | 38% |
| IV Rank 30–70 | 0.20 | −0.23 | −1.05 to 0.22 | 0.60 | 7.1% | 29% |

| 2013–2019 | Sharpe | Change | 97.5% interval | Above T-bills, % a year | Worst drop | Taken |
|---|---|---|---|---|---|---|
| No gate | 1.06 | | | 3.37 | 6.3% | 100% |
| IV Rank ≥ 30 | 0.94 | −0.11 | −0.67 to 0.75 | 1.98 | 3.8% | 40% |
| IV Rank 30–70 | 0.92 | −0.14 | −0.65 to 0.72 | 1.60 | 3.4% | 35% |

Over all years: no gate 0.66, ≥ 30 0.41, 30–70 0.48.

**The smaller drop comes from trading less.** Without a gate, but at 29% of the size, 2020–2025 gives about 0.70% a year with a 4.6% worst drop. The 30–70 gate gave 0.60% with 7.1%.

## Decision tests, 2020–2025
| Test | ≥ 30 | 30–70 |
|---|---|---|
| Change ≥ +0.15 | Fail | Fail |
| Lower end of interval > −0.15 | Fail | Fail |
| Sharpe above 0 | Pass | Pass |
| Beats the median time-shifted gate (+0.07, +0.08) | Fail (better than 24%) | Fail (better than 34%) |
| Positive at doubled spreads | Fail (−0.28) | Fail (−0.23) |
| Positive without the best and worst four weeks | Fail (−0.33) | Fail (−0.54) |

30–70 beat ≥ 30 by +0.05 in 2020–2025 but trailed it by 0.02 in 2013–2019, so it also fails that condition.

## Sensitivity: change in Sharpe for the 30–70 gate
| Setting | 2013–2019 | 2020–2025 |
|---|---|---|
| Tuesday / Wednesday entries | −0.28 / −0.24 | 0.00 / −0.36 |
| Thursday / Friday entries | −0.41 / −0.34 | −0.28 / −0.43 |
| Close at 50% profit or 7 days | −0.01 | −0.28 |
| Same, doubled spreads | +0.02 | −0.25 |
| Rank from VIX and VXN, SPY and QQQ | −0.25 | −0.37 |
| Whole contracts, $1,000,000 | −0.11 | −0.18 |
| SPY / QQQ / IWM | −0.22 / −0.26 / −0.08 | −0.35 / −0.57 / **+0.19** |

IWM in 2020–2025 is the one clear exception (interval −0.68 to +0.68). It is one fund in one period, so not a reason to keep the gate for IWM.

The events removed in 2020–2025 start on 2020-03-16 (best) and 2020-02-10 (worst). In 2013–2019: 2018-12-17 and 2018-09-17.

## Power
- Standard error of the change in 2020–2025: 0.28. The smallest effect detectable with 80% power is 0.87, which is far larger than anything plausible.
- The interval condition was the hard part. By a normal approximation, a gate that truly added +0.30 would have met both the +0.15 mark and the interval condition about **10%** of the time, and one that added nothing about 1%.
- So the REMOVE label alone says little. What carries weight is the direction: no gain in either period, almost none in the sensitivity runs, and no better than the same gate at shifted dates.

## Data quality
| | SPY | QQQ | IWM |
|---|---|---|---|
| Entry weeks / trades | 678 / 668 | 678 / 669 | 678 / 665 |
| Weeks without an IV Rank | 4 | 3 | 7 |
| Days without a chain, of about 3,530 | 3 | 6 | 9 |
| Held days without a quote, of about 11,500 | 15 | 36 | 31 |
| IV30 from the fallback expiry, days | 23 | 23 | 23 |

- About a third of all listed rows failed the quote filters (SPY 32%, QQQ 33%, IWM 35%).
- Entries dropped for failed parity: 2015-08-24 (SPY), 2018-02-05 (QQQ, IWM), 2020-03-16 (QQQ), 2020-03-23 (IWM). SPY had no put in the delta range on 2014-02-03 and 2018-02-05. These include very stressed days, and they are missing from every version alike.
- The last entries of 2025 are missing because they expire after the data ends. No splits, no price mismatches.
- Correlation of our IV30 with VIX and VXN is in the JSON.

**Independent check:** separate code recomputed all 2,002 trades and found one difference of 0.10% of strike (SPY, expiry 2015-08-21), where the file's closing price and Yahoo's differ. It rebuilt IV Rank for 19 IWM weeks to within 0.005 points. Trade-level Sharpe ratios also put the 30–70 gate below no gate in both periods.

## Limits
- Three index funds. **The app applies the gate to single stocks, which this did not test.** Nor did it test covered calls, rolls or assignment.
- The app's IV Rank comes from another provider and may differ from this one.
- The file's origin is undocumented. Average results on this file had been seen before the rules were locked (see the plan).

## Recommendation, for the owner to decide
Show IV Rank as information or a warning instead of blocking the pick. The gate was adopted on simulated markets, and the first test on real quotes does not support it. Single stocks remain untested, so this rests on missing support, not on proof of harm. `03-Wheel-Invariants.md` and the app are unchanged.

Rerun: `python scripts/backtest/ivr_gate_study.py <folder> data/ivr-gate-real-quotes.json`
