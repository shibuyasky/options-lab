---
title: 10-credit-gate-study
updated: 2026-12-22
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: 2d68b55
---

# Does pausing new puts when credit weakens help?
[[00-Home]] · [[03-Wheel-Invariants]] · [[research/09-wheel-score-v2-validation]] · [[research/02-wheel-backtest-results]]

**Answer: not shown. The gate failed its test, so nothing was added to the app.** It cut the worst loss from 17.8% to 11.3%, but the gain in risk-adjusted return may be chance, and all of it came from March 2020.

The idea came from a TikTok video on trading bots, whose screen showed "Credit divergence · blocking long breakouts". The video gives no rule, so this definition is ours.

Run: `node scripts/backtest/regime_gate_study.mjs <cache folder> data/regime-gate-study.json` (about 5 s). The rules were committed in `04efc2e` before the first run and are in the script header.

## What was tested
- **Trade:** each week sell a 0.25-delta put on SPY and QQQ, about 25 days, a quarter of the account each, held to expiry. Idle cash earns T-bills.
- **Gate:** no new put when, at the previous close, HYG/IEF is below its average while SPY is above its own. The 20-day average was the best of 20, 50 and 100 on 2012–2019.
- **Pass mark:** better Sharpe ratio with a 95% interval above zero, a smaller worst loss, and better than 95% of the same pauses moved to other weeks. All at 5% and 10% spreads.

## Result, 2020 to 2026-12-21, 360 weeks, 5% spread
| Account | Weeks paused | Yearly return | Sharpe | Worst loss |
|---|---|---|---|---|
| No gate | 0 | 7.89% | 0.51 | 17.8% |
| Credit divergence, 20 days | 56 | 8.13% | 0.62 | 11.3% |

- **Sharpe difference:** +0.11, interval −0.16 to +0.29. **Fail.**
- **Worst loss:** smaller. **Pass.**
- **Timing:** better than 84.3% of moved pauses; 95% was needed. **Fail.**
- At a 10% spread the outcome is the same (+0.11, −0.15 to +0.27, 84.9%).
- **2012–2019:** the gate lowered the Sharpe ratio at all three lengths (0.99 without, 0.86 to 0.94 with).

**Added after the run:** without 15 February to 30 April 2020 the gate is worse, 0.78 against 0.86. A separate Python version, written contract by contract, gave the same Sharpe ratios and worst losses.

## Other gates, context only
On 2020 onward "credit weak" alone (HYG/IEF below its 50-day average) looked best, at 0.83. It was worse than no gate on 2012–2019 (0.91 against 0.99) and was not the planned test. Picking it now would be choosing the winner after the race.

## Limits
- **Modelled:** every option price and spread. Real: ETF prices, VIX, VXN and T-bill rates.
- Two highly correlated index funds, no single stocks, no early exits, rolls or covered calls, no commission.
- One crash dominates the checking period. More data of the same kind will not settle it soon.
