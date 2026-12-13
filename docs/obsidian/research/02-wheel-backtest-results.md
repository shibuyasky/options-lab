---
title: 02-wheel-backtest-results
updated: 2026-12-12
owner: opus
tags: [options-lab, research]
base: 5c06bc3
---

# Wheel Monte Carlo backtest: 1,000,000 cycles
[[00-Home]] · [[03-Wheel-Invariants]] · raw metrics: `data/backtest-summary.json`

**Question:** Under the [[03-Wheel-Invariants]] rules, which delta/DTE bucket gives the best Wheel risk-adjusted return, and how often does the 5–10% 30-day yield target allow a trade?
**Answer:** Under these **assumed** regimes, none has a real edge. The yield gate admits 9.8% of cycles, mostly in elevated and crisis IV, where stock losses outweigh premium. The best Sharpe buckets either barely trade or have near-total drawdowns. This is a model result, not a market backtest.

## How it runs
`python scripts/backtest/wheel_sim.py` (seed 20261212, about 15 s for both runs; `--self-test` checks parity, strike-for-delta and the gates).
- 1,000 accounts (40 per bucket: 5 deltas × 5 DTEs), each running 1,000 sequential cycle slots, compounding at full put collateral.
- Each slot draws a regime (Markov chain per slot: calm IV 30%, normal 50%, elevated 75%, crisis 110%) and prices with Black-Scholes (r = 0). Paths are daily jump-diffusion at realized/implied vol of 0.85–1.10.
- Put entry uses the bid (mid minus half the spread; spread 4–12% of mid, min $0.05) and fees of $0.65 per leg. A cycle closes at a 50% take-profit (at the ask) or at 21 DTE. Otherwise it expires or is assigned.
- After assignment it sells covered calls at the same delta and DTE. Call strikes never go below the put strike (cost basis), and calls must also pass the yield gate on share value. Shares not called away after 12 calls are sold at market.
- A slot that fails the gate sits in cash for its DTE.

## Results (gated, invariants on)
| Metric | Value |
|---|---|
| Cycles · traded | 1,000,000 · 97,686 (9.8%) |
| Win rate (traded) | 85.4% |
| Put assignment rate | 16.4% |
| Exits | take-profit 73.1% · 21 DTE 7.8% · expired 2.7% · assigned 16.4% |
| After assignment | called away 4.2% · sold after 12 calls 12.2% (of traded) |
| Mean P&L per traded cycle | premium +$159.81 · stock −$194.50 · return −0.42% (5th pct −28.6%) |
| CAGR (median account, p10–p90) | −1.27% (−14.0% to +0.10%) |
| Max drawdown (median · p90) | 76.2% · 99.98% |
| Sharpe (median, rf = 0) | −0.01 |

| Regime | Eligible | Win rate | Mean return |
|---|---|---|---|
| calm (30%) | 0.03% | 87.5% | +0.22% |
| normal (50%) | 5.3% | 91.2% | +0.56% |
| elevated (75%) | 23.1% | 86.8% | +0.11% |
| crisis (110%) | 44.3% | 77.1% | −2.44% |

**Top buckets by median Sharpe:** 0.10Δ/7 DTE (0.31; only 0.3% eligible, about 118 trades, too thin) · 0.30Δ/7 DTE (0.16; 52% eligible, CAGR −1.1%, median DD 94%) · 0.15Δ/21 DTE (0.12; 0.6% eligible). Top bucket by CAGR: 0.15Δ/21 DTE at +0.12%.
**Eligibility rises with delta and falls with DTE:** 0.30Δ ranges from 52% (7 DTE) to 8% (45 DTE). At 0.10Δ, only 7 DTE trades at all.
**Without the yield gate (same seed):** win rate 85.4%, assignment 7.5%, median CAGR −5.5%, median DD 94.5%, Sharpe −0.02. The best bucket is 0.25Δ/14 DTE (Sharpe 0.14, CAGR −3.9%).

## Findings
| ID | Sev | file:line | Issue | Minimal fix |
|---|---|---|---|---|
| B1 | Med | `03-Wheel-Invariants` 30-day target | 5–10% per 30 days only passes when IV is ≳ 60–75%, so the gate concentrates trades in high-IV regimes and adverse selection. | Decide whether 5–10% is a target or a hard gate; re-run with `--no-yield-gate` and alternate bands. |
| B2 | Med | `wheel_sim.py` basis floor | Pairing the cost-basis call floor with the yield gate means 75% of assignments end in a forced sale, not a call-away. | Compare a "repair" rule (allow calls below basis by X%) as a separate study only; the invariant stands. |
| B3 | Low | `wheel_sim.py` `REGIMES` | Every number above follows from assumed regime parameters (crisis drift −20%/yr, negative jumps). | Fit regimes to real IV and price history when a data source is chosen. |

## Verified OK
- Self-test: put-call parity, strike solves for the target delta, every traded row has \|Δ\| ≤ 0.30, 1–45 DTE and a 30-day yield inside 5–10%, and every assignment ends called away or sold.
- No-edge check (realized = implied, no drift, jumps or costs): the mean simulated put payoff is $3.0291 ± 0.0177 vs BS $3.0277.

## Not checked
- Early assignment, IV changes within a cycle, dividends, interest on cash, strike grid, taxes, and drawdown inside a cycle (drawdown and Sharpe are measured between cycles).
- One underlying per account at full collateral; no portfolio diversification.
