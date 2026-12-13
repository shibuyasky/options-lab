---
title: 01-Market-Benchmark-Roadmap
tags: [options-lab, research, roadmap, wheel]
updated: 2026-12-12
owner: opus
status: proposal
related: ["[[00-Home]]", "[[03-Wheel-Invariants]]", "[[02-Astra-Shadow-Audit]]"]
---

# Best-in-class Wheel platform: what to build next
[[00-Home]] · [[03-Wheel-Invariants]] · [[02-Astra-Shadow-Audit]]

**Scope.** Every feature here must keep the [[03-Wheel-Invariants]]:
- 5–10% 30-day gross yield, |Δ| ≤ 0.30, 0–45 DTE.
- No normalized yield for 0 DTE.
- The original share cost basis is protected.
- Live ranking needs quotes no older than 2 minutes.
- Paper-only, with Vanilla ESM, a Vercel API and Neon.

**Key finding.** Several "new" features are already half-built on the server:
- `marketDataEngine.ts:34` computes `expectedMove()`.
- `marketDataEngine.ts:114-115` computes `ivRank` and `ivPercentile`.
- `alerts.ts:7-8` has `expiration` and `itm` alert rules.
- `wheelLedger.ts` reconciles the broker's Wheel cycles.

The cheapest wins surface these pieces in the Wheel workflow instead of adding new data.

## Top 8, ranked by trading value ÷ build cost

| # | Feature | Benchmark | Data source | New paid API? | Cost |
|---|---|---|---|---|---|
| 1 ✅ | Expected move (1σ) band on the ranked strike table (shipped 2026-12-12) | Barchart CSP screener "Expected Move" tab; Market Chameleon implied move | Existing `expectedMove(spot, iv30)`; chain IV from Robinhood local quotes | No | S |
| 2 ✅ | Profit-take and management alerts (50% of max profit, 21 DTE) (shipped 2026-12-12) | tastylive "manage winners" studies | SnapTrade short positions + 2-minute live marks (`portfolioMarks.js`) | No | M |
| 3 ✅ | IV Rank / IV Percentile + term-structure strip in the Wheel header (shipped 2026-12-12) | Market Chameleon IV30 % Rank and 30/60/90/120 term structure; Barchart IVR/IVP | `ivRank`/`ivPercentile` already computed. Term structure = ATM IV per expiry from the chains `scanWheelDates` already loads (0–45 DTE) | No | S |
| 4 ✅ | Multi-ticker Wheel Radar (10–20 tickers, top in-target CSPs) (shipped 2026-12-12) | Barchart naked-put / covered-call screeners; QuantWheel "Find Deals" | Robinhood local quotes per ticker; reuse `wheelDecision` | No (rate limits apply) | M |
| 5 | Ex-dividend early-assignment guardrail for covered calls | Fidelity, Schwab, Cboe: ITM call + dividend > remaining extrinsic | Extrinsic = bid − intrinsic (already in `cspWorkspace.js:103`). **The ex-div date and amount need a source**: past dividends from SnapTrade activities, or manual entry. Robinhood fundamentals are unverified | No (manual or SnapTrade); unverified otherwise | M |
| 6 | Wash-sale 30-day warning on Wheel cycles | tastytrade help: assignment within 30 days can wash; QuantWheel: wait to day 31 | `wheelLedger.ts` events (stock sale at a loss → new put or assignment on the same ticker within ±30 days) | No | S–M |
| 7 | Capital allocation and concentration | Broker risk tabs | `portfolioAnalytics.ts` already totals put collateral and reserved cash. **Sector needs a ticker → sector map**: static JSON, or show per-ticker concentration only | No | S (ticker) / M (sector) |
| 8 | P&L-over-time heatmap (price × date) | OptionStrat profit table | `payoffEngine.ts` (European, zero-dividend model already documented) | No | L |

### Details and files touched

1. **Expected move band.** Shade strikes inside ±1σ of spot. Tag each row "inside/outside 1σ" and show 1σ for that row's DTE: `expectedMove(spot, iv30, row.dte)`.
   - Files: `public/components/wheelTerminal.js`, `optionChainTable.js` (row class) and `optionStrategyLab.css`; `chainData.js` already carries `expectedMove`.
   - Rule: display only, with no score change. 0 DTE shows "—".
2. **Management alerts.**
   - Add rule kinds `profit` (bid/ask mark ≤ 50% of the opening credit) and `dte` (≤ 21).
   - Fire only on a live mark inside the 2-minute window. A stale mark gives "unknown", never a trigger.
   - Files: `src/services/alerts.ts`, `src/api-input.ts`, `database/migrate_all.sql` (kind CHECK), `public/marketAlerts.js`, `public/workspaceTabs.js` (alerts UI), `tests/alerts.test.ts`.
   - The opening credit can come from the journal (`journal.trade_snapshot`).
3. **IV context strip.** Show IVR, IVP and IV30 against HV30. Add a 4–6 point term-structure sparkline. Flag inversion (front IV > back IV, which Market Chameleon reads as an expected event).
   - Files: `public/components/wheelTerminal.js`, `wheelSearch.js` (expose per-expiry ATM IV), `optionStrategyLab.css`.
   - Show `ivHistoryDays`, so IVR with fewer than 252 days is labelled.
4. **Wheel Radar.**
   - Loop over a watchlist with concurrency 2, reusing the worker pattern in `wheelSearch.js:15-32`.
   - Keep only `match` rows with quotes ≤ 2 minutes old. A ticker whose chain is stale shows "not ranked", never a pick.
   - Files: new `public/components/wheelRadar.js`, `public/index.html` tab, `styles.css`; optional saved watchlist table.
   - Also check overlap with `src/services/strategyScanner.ts`, which already ranks by annualized yield. Prefer the 30-day metric for consistency.
5. **Ex-div guardrail.**
   - Flag a short call when it is ITM, the ex-date ≤ expiration, and the dividend > bid − intrinsic.
   - Put-call parity shortcut (Schwab): compare the dividend with the extrinsic value of the same-strike put.
   - Files: `public/components/coveredCallPlaybook.js`, `wheelTerminal.js`, plus a `tests/` case.
   - Show "dividend data unknown" rather than assuming none.
6. **Wash-sale warning.** This is an informational banner, not tax advice.
   - Trigger: a closed Wheel cycle with a share loss, then an assignment or new short put on the same ticker within 30 days before or after the loss sale. The sources differ on short puts, so mark the put case as "possible".
   - Files: `src/services/wheelLedger.ts`, `public/wheelTracker.js`, `tests/wheelLedger.test.ts`.
7. **Allocation.** Show each ticker's put collateral plus share value as a % of net liquidity, with a configurable warning at 25%.
   - Files: `src/services/portfolioAnalytics.ts`, `public/portfolioOverview.js`.
   - Net liquidity must show its broker as-of time (see [[02-Astra-Shadow-Audit]] A1).
8. **Heatmap.** Show a price × date grid of P&L from `payoffEngine.ts`, as a pure CSS grid with no chart library.
   - Files: `public/components/payoffChart.js`, `strategyBuilder.js`.
   - The label must keep "European, no early assignment".

## UI/UX density patterns (Vanilla JS/CSS, 1440px and 390px)

- **Numbers.** Use `font-variant-numeric: tabular-nums` on every numeric cell. Right-align, and use a fixed number of decimals per column.
- **Sticky context.** Use `position: sticky` for the table header and first column (strike) inside a scroll container. Only the container scrolls, never the page; the audit already checks for page overflow.
- **Ladder banding.** Draw the ATM line and the ±1σ band as `background` on rows. Use a `color-mix()` tint for "in target 5–10%". Never use color alone: add a text badge such as "In target" or "1σ".
- **Status pills.** Keep the existing badge system: `Live · 12s`, `Stale`, `Simulated`, `Earnings in window`, `Ex-div risk`. One row should not show more than 3 pills; extra ones go into `<details>`.
- **Mobile (390px).** Use `@container` queries to switch a ranked row into a 2×2 metric card (30d yield · Δ · bid · DTE). Put the full detail in `<details>`, which is already used in `cspWorkspace.js:101`.
- **Progressive disclosure.** Keep the "Plain English / Full Chain" toggle. Add a "Compact / Comfortable" density toggle by switching a class on the root, persisted in `localStorage`.
- **Freshness everywhere.** Every money figure shows a source and an as-of time. A figure past its gate is struck or greyed with the reason, never silently shown.

## Sources
- OptionStrat optimizer: <https://optionstrat.com/tutorials/strategy-optimizer>
- Barchart CSP screener (Expected Move tab): <https://www.barchart.com/education/cash-secured-put-screener>
- Barchart naked puts / covered calls columns: <https://barchart.com/options/naked-puts>, <https://help.barchart.com/support/solutions/articles/244239-covered-calls-screener>
- Barchart IVR vs IVP: <https://www.barchart.com/education/iv_rank_vs_iv_percentile>
- Market Chameleon IV and term structure: <https://marketchameleon.com/Learn/stock-implied-volatility>
- Market Chameleon implied moves: <https://marketchameleon.com/Learn/stock-earnings-implied-moves>
- tastylive managing winners: <https://www.tastylive.com/concepts-strategies/managing-winners>
- tastylive 21 DTE: <https://www.tastylive.com/shows/best-practices/episodes/managing-21-days-early-02-25-2020>
- Dividend assignment risk: <https://fidelity.com/learning-center/investment-products/options/dividends-options-assignment-risk>, <https://www.schwab.com/learn/story/ex-dividend-dates-understanding-dividend-risk>, <https://www.cboe.com/insights/posts/dont-get-stuck-paying-the-dividend-on-your-short-trade>
- Wash sales with options: <https://tastyworks.freshdesk.com/support/solutions/articles/43000435251-wash-sales-disallowed-loss>, <https://quantwheel.com/learn/tax-loss-harvesting-with-options>
- QuantWheel screener (competitor): <https://quantwheel.com/how-to/use-find-deals-screener>

**Not verified:**
- Whether OptionStrat has a dedicated CSP/Wheel scanner.
- Whether Barchart shows an IV Rank column in its put screener.
- Thinkorswim, Unusual Whales and TradingView specifics; no searches were run on them.
- A Robinhood source for ex-dividend dates.
