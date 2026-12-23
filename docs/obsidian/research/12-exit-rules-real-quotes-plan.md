---
title: 12-exit-rules-real-quotes-plan
updated: 2026-12-22
owner: Claude (quant)
tags: [options-lab, research, wheel]
base: 1b8e6cf
---

# Locked plan: exit rules on real quotes
[[00-Home]] · [[03-Wheel-Invariants]] · [[research/11-ivr-gate-real-quotes-results]]

**Locked before any simulation of these rules.** Research only: no app code, no push, no deploy, no Neon. **[settled]** marks points the brief left open or that needed a fix.

**Not blind.** The IV Rank study closed every ungated trade at 50% profit or 7 days, with 14–35 day entries and freed cash left idle. That gave a lower Sharpe ratio (0.73 against 1.06 in 2013–2019, 0.23 against 0.43 in 2020–2025) and a smaller worst drop (8.5% against 15.9% in 2020–2025). Those figures come from the same quotes and years. Nothing has been computed for 30–45 day entries, 21-day exits or re-entry.

## Data and guards
As in [[research/11-ivr-gate-real-quotes-plan]]: SPY, QQQ and IWM daily chains, Yahoo unadjusted closes, `^IRX`.
- Entry rows need bid ≥ 0.05, ask > bid, (ask − bid)/mid ≤ 0.25, |delta| in (0, 1), IV in (0.01, 5). Share rejected is reported.
- **[settled]** Later marks and buybacks need only ask > 0 and ask ≥ bid ≥ 0, because a nearly worthless put often has no bid.
- **[settled]** An entry is dropped if the file's close is over 1% from Yahoo's, or put–call parity is off by over 1%.
- No split occurred in the period. The script stops if Yahoo reports one.
- A day without a quote carries the last mark and never triggers an exit.

## Entry, the same for all rules
- Put expiring in 30 to 45 days, nearest 42 (tie: longer). |delta| 0.10 to 0.30, nearest 0.20 (tie: lower strike). Sold at the close.
- Primary: first session of each week from 2013-01-07. Tuesday to Friday versions as in the IV Rank study. A week without a valid contract is skipped for every rule; fill rate is reported by fund and year.
- The expiry must fall inside the data, so entries end in autumn 2025.
- Extra baseline: hold the put with the highest bid in the 0.10–0.30 band.

## Four rules, checked at each close after entry
| Rule | Closes on the first quoted day with |
|---|---|
| Hold | Never. Pays max(0, strike − close) at expiry, no closing fee |
| TP50 | Real ask ≤ half the real entry bid |
| DTE21 | 21 calendar days or fewer left |
| TP50_DTE21 | Either |

An unclosed trade runs to expiry. Costs: normal = sell at bid, buy at ask, $0.65 per contract each way. Doubled = sell at max(0, mid − (ask − bid)), buy at mid + (ask − bid), same fee. **[settled]** Triggers use real quotes in both, so exit days match.

## A. Main test: result per unit of capital per day, same entries
- AER(rule) = 365 × Σ option result ÷ Σ (strike × calendar days held), all funds and entries in the period pooled by entry week. Collateral interest is the same for every rule and is left out.
- **Main measure:** ΔAER = AER(rule) − AER(Hold), in percentage points a year.
- Interval: 8-week circular blocks of whole entry weeks, B = 5,000, 98.33% each (three rules). SE and the correlation of rule and Hold come from the same draws.
- Shifted exits: each rule's holding days, moved by 4, 8, … 200 entries within a fund (circular over all years), close each trade on the first quoted day at or after that many days. **[settled]** A trade the rule held to expiry passes on "hold to expiry", not a day count. For DTE21 the holding time is nearly constant, so this check says little about it.
- **What A assumes:** freed capital earns the same rate at once. B tests that.

## B. Risk test: equal exposure with re-entry
- Three funds, six places each, 1/18 of capital per place, fully secured. Places open in weeks 1 to 6. After a close or expiry, the same place sells a new put on the **next session**, by the same entry rule. **[settled]** If no contract qualifies, it tries again each session.
- **[settled]** Position size stays at 1/18 of starting capital and does not compound, so results add up. All cash earns `^IRX`/100/252 a day; results are shown above T-bills and include interest on premium held.
- Reported by period, at both costs: share of capital in use, yearly result, Sharpe ratio (weekly, × √52), worst drop, worst five sessions in a row, average days held, round trips and trading cost a year.
- **[settled]** One start date is one path. As a description only, the start is also moved by 1 to 4 sessions and the range of the worst drop is shown.
- Whole contracts: how many entries fit in 1/18 of $1,000,000 and $2,000,000.

## Sensitivity
Doubled spreads; each fund; Tuesday to Friday entries; and without the best and worst four consecutive entry weeks **[settled]** of the Hold result in that period, removed from every rule.

## Decision, on 2020–2025
A rule **passes by return** if all hold: interval above 0; ΔAER > 0 at doubled spreads; ΔAER > 0 without the two events; ΔAER above the median shifted exit; worst drop in B no more than 2 points above Hold's.
A rule **passes by risk** if the lower end is ≥ −0.50, and in **both** periods its worst drop is at least 4 points and its worst five sessions at least 2 points smaller than Hold's.
1. **KEEP TP50_DTE21** if it passes either way.
2. Otherwise **CHANGE** to TP50 or DTE21 if one passes. **[settled]** If both do, the higher ΔAER.
3. **CHANGE TO HOLD** if all three intervals lie below 0 and no rule cuts the worst drop by 3 points or more.
4. Otherwise **NOT ENOUGH EVIDENCE**: call the advice optional and unproven on ETF puts.

The app is changed only if the owner decides so.

## Power, worked out before the run
From published figures only: the ungated portfolio in the IV Rank study made 2.42% a year at a Sharpe ratio of 0.43, so its volatility was about 5.6%, or 7.8% per unit of capital in use (assuming 71% use). Over six years, one AER then has a standard error near 3.2 points. The error of ΔAER depends on how closely a rule moves with Hold:

| Correlation | SE of ΔAER | Detectable at 80% | Interval above 0 if the true gain is 0 / +1 / +2 / +4 | Lower end ≥ −0.5 if the true gain is 0 / +2 |
|---|---|---|---|---|
| 0.50 | 3.2 | 10.4 | 1% / 2% / 4% / 13% | 1% / 5% |
| 0.70 | 2.5 | 8.0 | 1% / 2% / 6% / 22% | 1% / 8% |
| 0.85 | 1.8 | 5.7 | 1% / 3% / 11% / 46% | 2% / 17% |
| 0.95 | 1.0 | 3.3 | 1% / 8% / 34% / 94% | 3% / 53% |

**So the likeliest outcome is NOT ENOUGH EVIDENCE, even if a rule truly helps by 2 points a year.** The estimate, its interval and the risk table matter more than the label.

## Limits known in advance
Three index funds, puts only. No rolls, covered calls or early assignment. End-of-day checks: a real order at half price could fill during the day.

## Amendments
1. **After the first run, results seen.** Test B did not work as designed: the six places of a fund merged into the same trade, so moving the start changed nothing. A second portfolio was added in which places cannot merge (all weekly entries side by side, scaled each day to full use of capital). It is description only. The locked tests, numbers and verdict did not change.
