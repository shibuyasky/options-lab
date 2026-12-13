---
title: 03-Wheel-Invariants
updated: 2026-12-12
owner: shared
tags: [options-lab, wheel, invariants]
---

# Wheel invariants (hard rules)
[[00-Home]] · [[01-Architecture]] · roadmap: [[research/01-market-benchmark-roadmap]]

| Rule | Definition | Enforced at |
|---|---|---|
| Yield | Bid credit before fees ÷ collateral = term yield. Puts reserve strike × 100. Covered calls use the current value of the 100 covering shares. Keep stock P&L separate. | `wheelScore.js:20`, `csp.js:40` |
| 30-day target | Term yield × 30 / DTE, target **5–10%**. Annualized figures elsewhere must be labelled "annualized". | `wheelSearch.js` `termTarget` |
| DTE window | Scan **0–45 DTE**. DTE is whole New York calendar days. | `wheelSearch.js:16,49`, `csp.js:48` |
| 0 DTE | **Never normalize or annualize.** Show "Expires today" and do not rank. | `csp.js:53`, `wheelSearch.js:49` (`dte > 0`) |
| Delta | Reported \|Δ\| ≤ **0.30**. Mark modeled delta as modeled. | `csp.js`, `wheelScore.js` |
| Quality | Score ≥ 65 by default. A row with any reason is capped at 44. Spread and liquidity checks apply. | `wheelScore.js:173` |
| Cost basis | Never rank or offer a call strike below the original share cost basis. Show the adjusted break-even separately. | `wheelSearch.js:43-47`, `wheelTerminal.js:152-154`, `wheelLadder.js` |
| Freshness | Live ranking needs stock and option times **≤ 2 minutes** old. A failed refresh never extends that. | `optionMath.js:11`, `optionChainProvider.ts:190`, `robinhoodChain.ts:28`, `tradeGuardrails.ts:11` |
| Feeds | Never promote simulated, stale, mixed-feed or historical-close data to live picks. Close reviews stay separate. | `wheelSearch.js` `sameFeed`, `closingComparison` |
| Paper only | Tickets are paper. There is no live order path. | `tradeTicket.js`, `tradeGuardrails.ts` |
| Practice exercises | Modeled prices and delta may exercise the local simulator only. Show model generation times explicitly. Count these separately from reported-delta picks. Apply the same numeric gates and collateral checks at click time. | `paperDesk.js`, `paper-trader-agent.mjs` |
| Expected move | "Move (1σ)" = strike distance from spot ÷ (spot × ATM IV × √(DTE/365)). **Display only**: never in the score, pick or eligibility. 0 DTE or no IV shows "—". | `wheelSearch.js` `moveSigma`, `wheelTerminal.js` `moveCol` |
| IV context | IV Rank/Percentile, IV30 vs HV30 (overview analytics, labelled by source) and ATM term structure (1–45 DTE scanned chains). **Display only**; inverted = front IV > back × 1.05. | `wheelSearch.js` `termStructure`, `wheelTerminal.js` `ivContext` |
| Wheel Radar | Reuses `scanWheelDates` + `wheelDecision` per ticker (puts, 0–45 DTE). A pick needs the Wheel match from a `live` row with `freshUntil > now`; otherwise "not ranked". The table re-ranks when the earliest pick's quote expires. Analysis only. | `wheelRadar.js` `radarVerdict` |
| Management alerts | Take-profit (short: ask to buy back vs entry credit) reads only a live chain and contract quote within the 2-minute window; otherwise "unavailable", never a trigger. 21 DTE uses the server `expiration` rule. Alerts never trade. | `marketAlerts.js` `checkMarketRules`, `alerts.ts` |
| Balances | Every broker money figure shows its source and as-of time. Stale values are never shown as current. | `portfolioOverview.js:53`, `app.js` header |

`optionStrategyLab.js` refreshes the visible chain every 60 seconds. `optionMath.js` requires valid asOf and retrievedAt timestamps for live feeds, no more than `CLOCK_SKEW_MS` (5 s) in the future, because server stamps meet the browser clock. `csp.js` checks quoteAt with the same skew rule. `wheelTerminal.js` expires picks and ceiling quotes on the oldest timestamp even when a refresh stalls. Preserve sort, scroll, disclosure and keyboard state.

`coveredCallPlaybook.js` supplies ceilings and rolls. `wheelLadder.js` shows basis. `tradePlan.js` exports Markdown. Keep browser and server Wheel scoring in parity. Server feed clock-skew handling remains a separate review.

Options Scanner and Research use `cspWorkspace.js`. Preserve stock, retrieval and option times in `chainContract` from `csp.js`. Rerank on expiry, including when idle. Show broker snapshot time next to account capacity.
