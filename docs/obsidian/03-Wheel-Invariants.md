---
title: 03-Wheel-Invariants
updated: 2026-12-13
owner: shared
tags: [options-lab, wheel, invariants]
---

# Wheel invariants (hard rules)
[[00-Home]] · [[01-Architecture]] · roadmap: [[research/01-market-benchmark-roadmap]]

| Rule | Definition | Enforced at |
|---|---|---|
| Yield | Bid credit before fees ÷ collateral = term yield. Puts reserve strike × 100. Covered calls use the current value of the 100 covering shares. Keep stock P&L separate. | `wheelScore.js:20`, `csp.js:40` |
| Pick gate | **IV Rank 30–70** (overview analytics, inclusive) for the ticker; a known value outside the band means **no pick**, with the reason shown; an unknown IV Rank shows the warning "IV Rank unavailable (regime unverified)" and still picks the top score. Adopted 2026-12-13 from [[research/02-wheel-backtest-results]] (gate b′). Applies to Wheel Builder, Radar and server autopilot Wheel proposals. | `wheelScore.js`/`wheelScore.ts` `IVR_BAND`, `wheelSearch.js` `wheelDecision`, `autopilot.ts` |
| 30-day yield | Term yield × 30 / DTE, scored toward **5–10%** but **no longer a pick gate** (except Paper practice). Annualized figures elsewhere must be labelled "annualized". | `wheelSearch.js` `termTarget`, `wheelScore.js` |
| DTE window | **0–45 DTE** by default. Finder analysis alone can expand to 90, 180 or 365 days. A selected week scopes both verdicts. Radar, Paper eligibility and the 21–45 day call ceilings retain their standard limits. DTE uses New York calendar days. | `wheelSearch.js`, `optionStrategyLab.js`, `csp.js` |
| 0 DTE | **Never normalize or annualize.** Show "Expires today" and do not rank. | `csp.js:53`, `wheelSearch.js:49` (`dte > 0`) |
| Delta | Reported \|Δ\| ≤ **0.30**. Mark modeled delta as modeled. | `csp.js`, `wheelScore.js` |
| Quality | Score ≥ 65 by default. A row with any reason is capped at 44. Spread and liquidity checks apply. | `wheelScore.js:173` |
| Cost basis | Never rank or offer a call strike below the original share cost basis, **except a repair call**: shares under water (spot < basis) and strike ≥ adjusted break-even (basis − net premium collected per share, entered in the Builder). Labelled "Repair call". Adopted 2026-12-13. Ceilings and rolls still use the original basis. | `wheelSearch.js` `wheelDecision`, `wheelTerminal.js`, `wheelLadder.js` |
| Freshness | Live ranking needs stock and option times **≤ 2 minutes** old. A failed refresh never extends that. | `optionMath.js:11`, `optionChainProvider.ts:190`, `robinhoodChain.ts:28`, `tradeGuardrails.ts:11` |
| Feeds | Never promote simulated, stale or mixed-feed data to **live** picks; the 2-minute freshness gate applies to Live Mode only. **Market closed:** a real-feed chain (Robinhood close, or Tradier/public with `marketState: closed`) is scored on its last-close clock and its match is the pick, badged "Market Closed · Last Close · time". Never a simulated chain. Broker staging stays blocked on close quotes. | `wheelSearch.js` `sameFeed`, `isLastClose`, `closingComparison` |
| Paper only | Tickets are paper. There is no live order path. | `tradeTicket.js`, `tradeGuardrails.ts` |
| R5 | For an ITM short call, compare per-share time value with the next cash dividend when the ex-date is after today and through expiration. Warn if the dividend exceeds time value. Missing data prompts a check. | `coveredCallPlaybook.js`, `wheelTerminal.js` |
| Practice exercises | A fresh paper account is **$100,000 cash and no positions** (practice puts on any ticker; covered calls need shares). Simulated chains skip the reported-quote checks but keep |Δ| ≤ 0.30 and 1–45 DTE, badged "Practice · Simulated Quote". Paper Put Tickets may fill from last-close reported quotes after hours. Modeled prices and delta may exercise the local simulator only. Show model generation times explicitly. Count these separately from reported-delta picks. Apply the same numeric gates and collateral checks at click time. Signed-out practice cannot read IV Rank, so it keeps the **5–10% yield practice gate**, labelled as such. | `paperDesk.js`, `paper-trader-agent.mjs` |
| Expected move | "Move (1σ)" = strike distance from spot ÷ (spot × ATM IV × √(DTE/365)). **Display only**: never in the score, pick or eligibility. 0 DTE or no IV shows "—". | `wheelSearch.js` `moveSigma`, `wheelTerminal.js` `moveCol` |
| IV context | IV Rank/Percentile, IV30 vs HV30 (overview analytics, labelled by source) and ATM term structure (1–45 DTE scanned chains). Display only, except IV Rank, which is the pick gate above; inverted = front IV > back × 1.05. | `wheelSearch.js` `termStructure`, `wheelTerminal.js` `ivContext` |
| Wheel Radar | Reuses `scanWheelDates` + `wheelDecision` per ticker (puts, 0–45 DTE), with IV Rank from one overview call; outside 30–70 or unknown shows "No pick · reason". A pick needs the Wheel match from a `live` row with `freshUntil > now`; otherwise "not ranked". The table re-ranks when the earliest pick's quote expires. Analysis only. | `wheelRadar.js` `radarVerdict` |
| Management alerts | Take-profit (short: ask to buy back vs entry credit) reads only a live chain and contract quote within the 2-minute window; otherwise "unavailable", never a trigger. 21 DTE uses the server `expiration` rule. Alerts never trade. | `marketAlerts.js` `checkMarketRules`, `alerts.ts` |
| Balances | Every broker money figure shows its source and as-of time. Stale values are never shown as current. | `portfolioOverview.js:53`, `app.js` header |

`optionStrategyLab.js` refreshes the visible chain every 60 seconds. `optionMath.js` requires valid asOf and retrievedAt timestamps for live feeds, no more than `CLOCK_SKEW_MS` (5 s) in the future, because server stamps meet the browser clock. `csp.js` checks quoteAt with the same skew rule. `wheelTerminal.js` expires picks and ceiling quotes on the oldest timestamp even when a refresh stalls. Preserve sort, scroll, disclosure and keyboard state.

`coveredCallPlaybook.js` supplies ceilings and rolls. Roll tools live in one accordion, "Already holding a short call? Compare roll options". It is collapsed unless the user holds a short call on the ticker (synced brokerage or open paper call). The default is that call, else the highest strike at or below spot. It opens with a one-sentence takeaway and has 5 columns (New Call, Net Credit / Cost, New Strike Change, Max Profit Price = strike + premium, Status); bid/ask, upside and annualized are behind "Show advanced numbers". The red guardrail badge appears only for the selected call; other ITM rows get one info tip, never a per-row warning. `wheelLadder.js` shows basis. `tradePlan.js` exports Markdown. Keep browser and server Wheel scoring in parity. Server feed clock-skew handling remains a separate review.

Options Scanner and Research use `cspWorkspace.js` and keep the 5–10% "Best target match" as a research ranking (not a Wheel pick). Preserve stock, retrieval and option times in `chainContract` from `csp.js`. Rerank on expiry, including when idle. Show broker snapshot time next to account capacity.
