---
title: 11-ivr-gate-real-quotes-plan
updated: 2026-12-22
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: e283fe5
---

# Locked plan: the IV Rank 30–70 entry gate on real quotes
[[00-Home]] · [[03-Wheel-Invariants]] · [[research/02-wheel-backtest-results]] · [[research/10-real-quote-calibration-results]]

**Locked before any gated result was computed.** Research only: no app code, no push, no deploy, no Neon. Points marked **[settled]** were open in the brief and are fixed here.

**Already seen, so not blind:** the calibration study reported the average result of all 0.10–0.30 delta puts on this file: +0.28% of strike in 2020–2025, higher when VIX was above 25 (+0.56%) than in calm weeks (+0.19%). That hints that skipping high volatility may cost return. No IV Rank, gated result or Sharpe ratio has been computed. The rules below come from the owner's brief, not from those figures.

## Data
SPY, QQQ and IWM daily chains (`data/free-options-cache`, hashes verified; origin undocumented), Yahoo unadjusted closes, `^VIX`, `^VXN`, `^IRX`.
- Stock price: the file's own close; the entry is dropped if it differs from Yahoo's by more than 1%.
- Rows rejected: bid < 0.05, ask ≤ bid, (ask − bid)/mid > 0.25, |delta| outside (0, 1), IV outside (0.01, 5). Contracts listed twice or under another root are dropped too.
- **[settled]** These filters apply to entries and IV30. A daily mark or a buyback needs only ask > 0 and ask ≥ bid ≥ 0: a put near expiry often has no bid, and rejecting it would freeze an old, too high mark.
- **[settled]** Entries that fail put–call parity by more than 1% are dropped, as in the calibration study. All drops hit every version alike.
- None of the three funds split in the period. The script stops if Yahoo reports a split.
- Saturday expiries count as the last session before.
- A day without a quote carries the last mark and cannot trigger an early exit.

## IV30 and IV Rank, the same for all three funds
- Expiries T1 (largest in 7 to 30 days) and T2 (smallest in 31 to 60). Each uses the call and the put with strike nearest the stock price, averaged, or one side if the other is missing.
- IV30 = √((w·T1·IV1² + (1 − w)·T2·IV2²)/30), w = (T2 − 30)/(T2 − T1). T1 = 30 is used alone. Fallback: the expiry nearest 30 days within 14 to 45, counted.
- IV Rank = 100·(IV30 − L)/(H − L), clamped, over the 252 sessions **before** the entry day; at least 200 valid days. **[settled]** Without a rank, gated versions stay idle.

## Trades
- Weeks from 2013-01-07. Primary entry: first session of the week. **[settled]** For the Tuesday to Friday versions, a holiday moves the entry to the next session of the same week, otherwise the week is idle.
- Expiry 14 to 35 days out, nearest 25 (tie: longer). Put with |delta| 0.10 to 0.30, nearest 0.20 (tie: lower strike).
- Three funds, five weekly places each, 1/15 of capital per trade, fully secured by cash. **[settled]** Position size does not compound, so weekly results add up. A second check rounds down to whole contracts at $1,000,000.
- All cash earns `^IRX`/100/252 a day. So the result above T-bills is the option result plus interest on the premium held, and an idle week scores exactly 0.
- Primary: hold to expiry, pay max(0, strike − close).
- Sensitivity: buy back at the ask on the first quoted day with ask ≤ half the entry bid, or 7 days or fewer left. **[settled]** The place then stays empty until its expiry.
- Costs: normal = sell at bid, buy at ask, $0.65 per contract each way. Doubled = sell at max(0, mid − (ask − bid)), buy at mid + (ask − bid), same fee.
- Early assignment is ignored.

## Comparison
- Versions: no gate, IV Rank ≥ 30, IV Rank 30–70, T-bills (0 by construction), and each gate's pattern shifted by 4, 8, … 200 weeks, circular over the whole period, all funds together.
- **Main measure:** Sharpe ratio of weekly results above T-bills, daily marks at mid, × √52. ΔSR = gate minus no gate.
- Periods by calendar week: 2013–2019, 2020–2025 (computed once, nothing chosen), and all.
- Interval: 8-week circular blocks, B = 5,000, 97.5% each. SE(ΔSR) from the same draws; smallest detectable effect at 80% power = 3.08 × SE.
- Also reported: doubled spreads, weekday versions, early exit, rank from VIX and VXN (SPY, QQQ), each fund alone, whole contracts.
- **[settled]** Event check: the four consecutive entry weeks with the best and with the worst total result **of the ungated basket** in that period are left out of every version.

## Decision, on 2020–2025
A gate **passes** if all hold: ΔSR ≥ +0.15; lower end of the 97.5% interval > −0.15; its Sharpe ratio > 0; ΔSR above the median of its shifted versions; ΔSR > 0 at doubled spreads; ΔSR > 0 in the event check.
- **KEEP 30–70:** it passes and beats IV Rank ≥ 30 by at least +0.05 **[settled]** in both 2013–2019 and 2020–2025. PROVISIONAL if the interval includes 0.
- **SIMPLIFY to ≥ 30:** that version passes and KEEP does not apply.
- **REMOVE:** anything else. It means recommending that the pick gate becomes display only. The change itself is the owner's decision.

**Read the verdict with its power.** REMOVE is the default, so a weak test ends there too. The report will state the smallest detectable effect and how often a useless gate and a truly helpful one would clear the +0.15 mark.

## Amendments
None.
