---
title: 02-wheel-backtest-results
updated: 2026-12-12
owner: opus
tags: [options-lab, research]
base: 3b6d096
---

# Wheel Monte Carlo backtest v3 (calibrated): gates, repair and sleeves (10 × 1,000,000 cycles)
[[00-Home]] · [[03-Wheel-Invariants]] · [[research/04-strategy-expansion-memo]] · raw metrics: `data/backtest-summary.json`

> **Superseded for the gate (2026-12-22).** These markets are simulated, with assumed volatility. On real SPY, QQQ and IWM quotes the IVR 30–70 gate did not help, so it is now a warning: [[research/11-ivr-gate-real-quotes-results]].

**Question:** After calibrating four artifacts (T-bill interest on cash, an IVR 30–70 band gate, real assignment at 30–45 DTE, and holding the PMCC LEAPS), which gate and sleeve are net-profitable?
**Answer:** The **IVR 30–70 band** is the only trading gate that is clearly net-profitable: +2.19% median net CAGR with repair, Sharpe 0.34, ruin 3.7%. Adding **Core ETF at 20%** lifts it to +3.36% net. **No trading combination beats the 4.5% T-bill hurdle after friction.** The top-ranked rows are on the full-grid yield gate, whose median account rarely trades and simply earns T-bill interest. Under these **assumed** regimes, the Wheel earns less than cash. This is a model result, not a market backtest.

## What changed since v2
| Artifact (v2) | v3 calibration |
|---|---|
| Idle and reserved cash earned 0% | Put collateral and idle slots earn **RF = 4.5%** per year; shares held earn nothing. Spread collateral and naked margin deposits earn RF, and so does an idle spread sleeve. Friction is not applied to interest. |
| B1: no gate excluded crisis | New gate **(b′) IVR 30–70**: skips both dead markets and crisis spikes. |
| B4: 21-DTE rule closed every 30–45 DTE put, so there were no assignments | At 21 DTE, **only out-of-the-money** puts and calls are closed. In-the-money options run to expiry and are assigned or called away. Rolling is not modeled. |
| B2 repair studied separately | Every gate runs with and without repair. **Sleeves now run on the repaired Wheel.** |
| PMCC rebuilt every 30 days | The 0.80 Δ LEAPS is bought at 180 DTE and **held to 60 DTE**, or rebuilt early if it falls below 0.50 Δ. Monthly 0.25 Δ short calls run against it, and the bid-ask spread is paid only on rebuild. |

## How it runs
`python scripts/backtest/wheel_sim.py` (seed 20261212, ~305 s). `--self-test` checks parity, strike-for-delta, IV rank, every gate (including the IVR band), assignment at 30–45 DTE, the T-bill carry on idle slots, CRN regime identity, the −100% ruin clamp, the sleeve overlay, and bounded sleeve returns.
- 10 Wheel runs × 1,000,000 cycles (4,000 accounts × 250 cycles; 5 gates × repair off/on). Each run uses a fresh `np.random.default_rng(seed)` and draws shocks for every row on every leg (Common Random Numbers). Each sleeve also gets a fresh `default_rng(seed)`, so all sleeves share identical index paths.
- Regimes, pricing, fees, sleeve definitions and metrics are as in v2: regime IV 30/50/75/110%, Black-Scholes with jumps, $0.65 per leg, 50% TP, and 12 covered calls at most. **Net** = 20% off winning trading returns (not interest; none on the ETF). **Ruin** = equity ≤ 10% of start. $/day assumes a $100,000 start.

## B1 · Gate comparison (repair on; median account)
| Gate | Eligible | Win | Assigned | CAGR raw → net | p10 / p90 | Sharpe raw / net | Max DD | Ruin raw / net | $/day raw / net |
|---|---|---|---|---|---|---|---|---|---|
| (a) 5–10% yield, full grid | 9.8% | 89.5% | 18.7% | +4.59% → +4.59% | −9.2% / +7.1% | 0.09 / 0.03 | 21.2% | 5.0% / 5.7% | $16.49 / $15.40 |
| (a′) 5–10% yield, 0.25–0.30 Δ, 30–45 DTE | 7.9% | 74.7% | 17.1% | +1.51% → +1.03% | −7.6% / +6.1% | 0.23 / 0.19 | 60.5% | 12.1% / 13.0% | $4.93 / $3.20 |
| (b) IVR ≥ 30 | 55.7% | 79.3% | 11.9% | −2.09% → −4.39% | −12.9% / +7.6% | 0.11 / 0.00 | 84.3% | 26.7% / 34.1% | −$4.44 / −$7.09 |
| **(b′) IVR 30–70** | 30.3% | 79.8% | 10.9% | **+3.26% → +2.19%** | **−3.4%** / +7.9% | **0.34 / 0.26** | 50.0% | **3.7% / 4.6%** | $13.25 / $7.74 |
| (c) 0.25 Δ only | 100% | 79.0% | 8.8% | −3.20% → −7.27% | −18.0% / +10.3% | 0.12 / −0.04 | 85.6% | 27.9% / 37.4% | −$6.50 / −$9.32 |

Benchmark: an idle account earns **+4.5%** (T-bills). The full-grid gate's median account barely trades (0.10–0.20 Δ buckets rarely pass), so its +4.59% is mostly interest. Its p10 and ruin columns show the risk in the buckets that do trade.

| Eligible (mean return per traded cycle, incl. interest) | Calm | Normal | Elevated | Crisis |
|---|---|---|---|---|
| (a′) yield, matched | 0% | 0.05% (+1.60%) | 15.5% (+0.09%) | **81.6%** (−3.26%) |
| (b) IVR ≥ 30 | 20.0% (+0.67%) | 60.5% (+0.53%) | 85.1% (+0.05%) | **98.3%** (−3.32%) |
| **(b′) IVR 30–70** | 15.3% (+0.66%) | 37.4% (+0.54%) | 40.1% (−0.00%) | **19.9%** (−2.93%) |
| (c) 0.25 Δ only | 100% (+0.55%) | 100% (+0.49%) | 100% (+0.06%) | 100% (−3.12%) |

The band gate cuts crisis exposure from 98% to 20% of crisis cycles; that is the whole difference between (b) and (b′). It still admits a fifth of crisis cycles, when IV ranks below 70 early in a spike.

## B2 + B4 · Assignment and covered-call repair
| Gate | Forced liquidation of assignments: base → repair | Net CAGR: base → repair |
|---|---|---|
| (a) yield, full grid | 77.4% → **47.2%** | +4.49% → +4.59% |
| (a′) yield, matched | 99.1% → **78.7%** | −3.38% → **+1.03%** |
| (b) IVR ≥ 30 | 74.5% → 67.7% | −5.08% → −4.39% |
| (b′) IVR 30–70 | 72.4% → 65.3% | +1.98% → +2.19% |
| (c) 0.25 Δ only | 74.0% → 68.6% | −7.76% → −7.27% |

With the 21-DTE change, 30–45 DTE puts are assigned 9–17% of the time, so B2 now applies to every gate. Repair helps on every gate, most where the yield gate blocks ordinary calls (a′: from 99% sold to 79%). Most assignments still end in a sale after 12 calls: a below-basis call at 0.25 Δ is rarely exercised in a falling market.

## Sleeves on the repaired (b′) IVR 30–70 Wheel (14.9 y horizon; median account)
| Sleeve | Alloc | CAGR raw → net | Sharpe raw / net | Max DD | Ruin raw / net | Sleeve win | $/day raw / net | Sleeve share of equity |
|---|---|---|---|---|---|---|---|---|
| 1 Pure Wheel | — | +3.85% → +2.77% | 0.39 / 0.31 | 37.1% | 1.40% / 1.65% | n/a | $13.90 / $9.22 | 0% |
| **2 Core ETF** | 10% | +4.09% → +3.06% | 0.43 / 0.35 | 35.1% | 0.43% / 0.68% | 55.6% | $15.03 / $10.42 | 14.5% |
| **2 Core ETF** | 20% | **+4.30% → +3.36%** | **0.45 / 0.37** | **33.7%** | **0.33% / 0.38%** | 55.6% | $16.05 / $11.69 | 26.8% |
| 3 Bull put spreads | 10% | +3.33% → +2.22% | 0.35 / 0.27 | 38.6% | 1.35% / 1.73% | 77.5% (stop 21.9%) | $11.58 / $7.10 | 3.2% |
| 3 Bull put spreads | 20% | +2.73% → +1.62% | 0.29 / 0.21 | 41.5% | 1.50% / 1.95% | 77.5% | $9.09 / $4.99 | 6.4% |
| 4 PMCC / LEAPS | 10% | +4.42% → +2.50% | 0.36 / 0.27 | 55.6% | 1.27% / 1.73% | 55.7% | $16.61 / $8.16 | 6.6% |
| 4 PMCC / LEAPS | 20% | +4.19% → +2.01% | 0.34 / 0.23 | 64.9% | 1.50% / 1.82% | 55.7% | $15.48 / $6.33 | 12.8% |
| 5 Naked puts (control) | 10% | +4.09% → +2.69% | 0.43 / 0.31 | 35.4% | 0.78% / 1.23% | 82.8% (margin call 14.3%) | $15.02 / $8.90 | 14.2% |
| 5 Naked puts (control) | 20% | +4.23% → +2.59% | 0.44 / 0.30 | 34.4% | 0.57% / 0.95% | 82.8% | $15.71 / $8.54 | 26.1% |

This sleeve run uses a common 14.9-year horizon (the shortest account), so the Pure Wheel CAGR differs from the gate table, which uses each account's own horizon. Before friction, PMCC has the best raw CAGR. Its 3.6% mean monthly return is leveraged long-call exposure to IV regime jumps, and the 20% haircut on its large winning months removes most of it.

### Ranking: net-profitable combinations (median net CAGR > 0, repaired Wheel)
| # | Gate | Sleeve | Alloc | Net CAGR | Raw CAGR | Ruin | Beats 4.5% T-bills? |
|---|---|---|---|---|---|---|---|
| — | (a) full grid | all 9 rows | — | +4.13% to +4.62% | +4.25% to +4.72% | 0.3–0.7% | ≈ cash: median account rarely trades |
| 1 | **(b′) IVR 30–70** | **Core ETF** | **20%** | **+3.36%** | +4.30% | 0.33% | No |
| 2 | (b′) IVR 30–70 | Core ETF | 10% | +3.06% | +4.09% | 0.43% | No |
| 3 | (b′) IVR 30–70 | Pure Wheel | — | +2.77% | +3.85% | 1.40% | No |
| 4 | (b′) IVR 30–70 | Naked (control) | 10% | +2.69% | +4.09% | 0.78% | No |
| 5 | (b′) IVR 30–70 | Naked (control) | 20% | +2.59% | +4.23% | 0.57% | No |
| 6 | (a′) yield, matched | Core ETF | 20% | +2.52% | +2.98% | 4.13% | No |
| 7 | (b′) IVR 30–70 | PMCC | 10% | +2.50% | +4.42% | 1.27% | No |
| 8 | (b′) IVR 30–70 | Bull put spreads | 10% | +2.22% | +3.33% | 1.35% | No |
| 9 | (a′) yield, matched | Core ETF | 10% | +2.17% | +2.61% | 5.12% | No |
| 10 | (b′) IVR 30–70 | PMCC | 20% | +2.01% | +4.19% | 1.50% | No |
| 11 | (a′) yield, matched | Pure Wheel | — | +1.77% | +2.24% | 7.55% | No |
| 12 | (a′) yield, matched | Naked (control) | 10% | +1.77% | +2.62% | 5.92% | No |
| 13 | (a′) yield, matched | Naked (control) | 20% | +1.70% | +2.90% | 5.05% | No |
| 14 | (b′) IVR 30–70 | Bull put spreads | 20% | +1.62% | +2.73% | 1.50% | No |
| 15 | (a′) yield, matched | PMCC | 10% | +1.49% | +2.93% | 7.60% | No |
| 16 | (a′) yield, matched | Bull put spreads | 10% | +1.31% | +1.83% | 7.65% | No |
| 17 | (a′) yield, matched | PMCC | 20% | +1.14% | +2.82% | 7.85% | No |
| 18 | (a′) yield, matched | Bull put spreads | 20% | +0.83% | +1.42% | 8.03% | No |

Gates (b) and (c) are not net-profitable with any sleeve; their best is Core ETF at 20%, at −0.81% and −2.70%. Across every gate the sleeve order holds: **Core ETF > Pure ≈ Naked > PMCC > Bull put spreads**. Spreads lose about 2.1–2.7% per traded period despite a 77% win rate, because 22% of trades hit the 200% stop.

## Findings
| ID | Sev | Where | Issue | Next step |
|---|---|---|---|---|
| B1 | Med→Low | entry gate | IVR 30–70 fixes most of the crisis magnet (20% of crisis slots vs 98%) and is the only trading gate that is net-profitable. | Adopt IVR 30–70 as the candidate gate in [[03-Wheel-Invariants]] (user decision); an R3-strip term-inversion skip may close the remaining 20%. |
| B6 | Med | whole strategy | No trading combination beats the 4.5% T-bill hurdle after friction under these regimes. | Do not market the Wheel as beating cash; fit real regimes (B3) before any conclusion. |
| B2 | Med | repair | Repair lowers forced liquidation on every gate (−5 to −30 pts) and never hurts net CAGR. | User decision: allow the adjusted-basis call; it breaks the written basis rule. |
| B4 | Fixed (model) | 21-DTE rule | In-the-money options now run to assignment. | Mirror the rule in the app's 21-DTE manage alert only if the user accepts it. |
| B5 | Low | sleeves | Core ETF is the only sleeve that improves net CAGR, Sharpe and ruin on every gate. | "Reinvest to Core" at 20% ([[research/04-strategy-expansion-memo]] roadmap #1). |
| B3 | Low | `REGIMES` | Every number follows from assumed regimes. | Fit to real IV and price history. |

## Not checked
- Rolling in-the-money puts (the model takes assignment), early assignment, IV changes within a cycle (except PMCC marks between periods), dividends, strike grid and taxes.
- Interest on sleeve transfers waiting for the next period. Correlation between index and Wheel comes only through the shared regime.
- The 20% friction haircut falls hardest on strategies with large winning months, such as the PMCC.
