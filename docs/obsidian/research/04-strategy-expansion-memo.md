---
title: 04-Strategy-Expansion-Memo
updated: 2026-12-12
owner: head-of-quant
tags: [options-lab, strategy, research]
---

# Multi-Sleeve Reinvestment Strategy R&D
[[00-Home]] · [[03-Wheel-Invariants]] · [[research/02-wheel-backtest-results]]

**Executive Summary:** The "Pure Wheel" under hard [[03-Wheel-Invariants]] (5–10% 30-day yield) is a net-negative strategy in the current Monte Carlo regime (CAGR −1.27%, Sharpe −0.01). This is due to **Adverse Selection (B1)**: the yield gate only admits trades during high-IV "Crisis" or "Elevated" regimes where stock drift is negative and jumps are frequent. To achieve net-positive performance, the system must support alternative profit-reinvestment sleeves or relax the yield gate.

## Sleeve Evaluation

| Sleeve | Description | Backtest Status | Recommendation |
|---|---|---|---|
| **Pure Wheel** | Compound all premium into more CSP collateral. | **Evaluated.** Median CAGR −1.27%. | **Warning.** Only for high-conviction tickers or high-IV environments. |
| **Wheel → Core** | Reinvest premium into a separate long-only ETF/Stock basket (SPY/VOO). | **Pending.** Likely to improve CAGR by decoupling profit from Wheel risk. | **Promote.** High priority for capital efficiency. |
| **Wheel → Spreads** | Reinvest premium into Bull Put Credit Spreads (same ticker). | **Not Evaluated.** High leverage; prone to blow-up in "Crisis" regimes. | **Reject** until stress-tested with a 10% max allocation. |
| **Wheel → LEAPS** | Reinvest premium into PMCC (Poor Man's Covered Call) or long LEAPS. | **Not Evaluated.** Good for bull regimes; expensive in high IV. | **Promote** as a user option for "Recovering" regimes. |
| **Wheel → Naked** | Reduce collateral requirement (Margin). | **Out of Scope.** Violates "Cash-Secured" invariant. | **Reject.** Keep project focused on "Safe" income. |

## Promotion Rules & Quant Flaws

### 1. The "Crisis Magnet" (B1)
The 5–10% yield gate is the single largest risk factor. 
- **Finding:** It admits only 9.8% of cycles. 44% of "Crisis" cycles are admitted vs 0.03% of "Calm" cycles.
- **Fix:** Propose a **Dynamic Yield Target** (e.g., 1.5x ATM IV / 365) rather than a hard percentage. This keeps the strategy active in "Normal" regimes where it actually makes money.

### 2. The Basis Trap (B2)
Forcing covered calls to be above the put strike AND meet the 5–10% yield target is a mathematical impossibility in most cases after a sharp drop.
- **Finding:** 75% of assignments result in forced liquidation rather than being called away.
- **Fix:** Allow a "Repair Sleeve" where calls can be sold below basis if paired with a long wing (Spread) to cap loss, or simply allow a lower yield for the "Roll" phase.

## Strategy Roadmap (Q1 2027)

1.  **Sleeve: Compounding VOO.** Add a UI toggle to "Reinvest Premium to Core". Calculate the "Opportunity Cost" of not compounding the Wheel.
2.  **Sleeve: PMCC/LEAPS.** Backtest the "Wheel into LEAPS" transition for tickers that have just exited a "Crisis" regime.
3.  **Dynamic Guardrails.** Replace the hard 5–10% gate with an **IV-Adjusted Yield Target** to capture "Normal" regime returns.

---
*Signed,*
Head of Quantitative Research
