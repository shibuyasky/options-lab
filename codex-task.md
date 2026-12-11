## 1. Wheel Strategy Terminal (CSP & Covered Calls)
- Strategy switcher: Cash-Secured Puts (CSP) vs. Covered Calls (CC).
- Wheel scoring (0–100% Quality Score):
  - Safety Delta Band: favor |Δ| <= 0.30 (sweet spot 0.15–0.30); penalize |Δ| > 0.30.
  - Capital & Time Efficiency: target 5%–10% gross premium per 30 calendar days: `return30dPct = (Credit / Collateral) * (30 / DTE) * 100`. Display both raw contract return % and 30-day equivalent return %.
  - Liquidity check: penalize wide bid-ask spreads and low OI/volume.
  - Default filter: Good Contracts Only (>= 65% score), with a toggle to show All Contracts (% rated).
- Guided Outcome-First UI:
  - Surface #1 Best Contract & Why (2-sentence plain-English rationale) side-by-side with #1 Worst Contract to Avoid & Why (e.g., wide spread, low liquidity, poor 30d yield, or high assignment risk).
  - Add a Plain English Guide vs. Full Chain & Greeks toggle, plus a 3-scenario dollar-outcome preview (flat/favorable, assigned at strike, sharp adverse move).

## 2. Covered
