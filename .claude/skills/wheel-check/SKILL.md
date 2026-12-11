---
name: wheel-check
description: Verifies Wheel Strategy (CSP/CC) scoring, Covered Call Ceiling Playbook formulas, and multi-method hedging rules. Use when editing or auditing options scoring, autopilot, or terminal UI.
---
# Wheel & Covered Call Strategy Verification

Check that any modified options logic preserves these exact rules:
1. **Wheel Scoring (CSP & CC):** Favor `|Δ| <= 0.30` (sweet spot 0.15–0.30) and `5%–10%` gross premium per 30 calendar days (`(Credit / Collateral) * (30 / DTE) * 100`). Penalize wide bid-ask spreads and low liquidity. Default filter: Good Contracts Only (`>= 65%`).
2. **Covered Call Ceilings (21–45 DTE):** Low (`|Δ| ≈ 0.45`), Medium (`|Δ| ≈ 0.28`), High (`|Δ| ≈ 0.16`).
3. **Payoff & IV Rules:** `Effective Break-Even = Cost Basis - Premium`, `FOMO Point = Strike + Premium`. Flag IV < 20% as Low/Skip, 20–65% as Prime, > 65% as Caution.
4. **ITM Roll Guardrails:** Flag high early assignment risk if ITM with `DTE <= 2` or `Extrinsic < $0.15/sh`. If ITM and `DTE > 45`, advise waiting rather than rolling early for a debit.
5. **Hedging:** Never return empty solely due to incomplete beta-weighted SPY delta; evaluate multi-method hedges per position.