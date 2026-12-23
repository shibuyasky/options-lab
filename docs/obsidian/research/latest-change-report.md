---
title: latest-change-report
updated: 2026-12-22
owner: Claude
tags: [options-lab, handoff]
---
# 6.4 Quant engine, terminal UI and Ranked Paper · 2026-12-22

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]] · [[06-v64-Swarm-Contracts]] · branch `feat/options-lab-6-4-overhaul`

**Status:** Preview only: `options-dea68a7th` (`7561531`) on https://optionslab-preview.vercel.app. Production is unchanged. Undo: `options-99mbl7gnh` (`e5a6f98`), or 6.3 `dcb5474`. **Migrations 014, 015, 017 and 018 are on Neon; 016, 019 and 020 are not.** 019 and 020 need the owner's approval; the site works without them. 018 ran on 2026-12-22 with the owner's approval and changed no row; both sites stayed healthy. The previous report is in git history at `9735275`.

## 1. What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Practice balance and watchlist | Two stacked bands under the header | One row under the header | Net Liq, Free BP, Daily P&L and ticker pills. The arrow opens the full balance and the watchlist editor. On Paper at 1440 the content starts 153 px higher than before 6.4 (header and tabs alone: 113 px). Phones: 39 to 59 px. |
| Wheel Score | A plain badge | Same places, now a button | Opens the five factors: yield, IV edge, safety, liquidity, portfolio fit, plus earnings and disqualifying faults. Also in the Paper scanner, Wheel Radar, covered-call alerts and the copied plan. The old score is the pass or fail check there and reads **Strict gate**. |
| Options Scanner order | Spread and other tie-breakers after the target | Same | Inside your monthly target, the higher Wheel Score comes first. |
| Wheel Lifecycle | Not there | Paper → Positions & Risk; Live → Wheel | CSP Open → Assigned → CC Active → Closed, with premium, original cost, net breakeven and unrealized P&L. An expired quote now turns the P&L into “—”. |
| Close part of a position | All contracts or none | Paper → Positions & Risk → **Close** → Contracts to close | The part bought back becomes its own journal line. The rest stays open. |
| Top 3 rolls | Only the long list | Compare rolls, above that list | Defend, more time, repair. **Open roll ticket** fills in the two-leg paper roll. Live has no order button. |
| Market drop and expirations | Stress simulator only (kept) | Paper → Positions & Risk; Live → Portfolio | −5, −10, −15 and −20%: account change, assignment cash, surplus or deficit, and what expires when. |
| Autopilot score | Only the strict gate | Insights → Autopilot, on each Wheel card | The Wheel Score button opens the five factors. **Strict gate** stays beside it. The highest Wheel Score comes first. |
| Execution edge | Compared with today's quote | Live → Stats → Negotiation & Execution Edge | A sale synced on the same day shows **Quote near your fill** with its time. Older sales still use the quote now. |
| Live fills on the chart | Paper only | Live → ticker chart, 1D | Journal and Wheel ledger fills are markers. A fill without a time says “time not recorded”. |
| One-day price shock | Never fired in Practice | Paper → Positions & Risk alerts | Practice keeps the last ask of the day before, so a 35% one-day drop with 40% kept is flagged. |
| Uneven and reverse splits in Ranked Paper | Paused the account for good | Top 10 Traders → Dividends and splits | The ticker is settled in cash at the last close before the split, and the account goes on. |
| Top 10 Traders and Ranked Paper | Not there | Leaderboard → **Top 10 Traders** | Public ranking, own progress, join or leave, and a permanent $100,000 account separate from Practice. Positions can be rolled. Dividends and splits are listed. |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://optionslab-preview.vercel.app/#paper. The balance and tickers sit in one row. Click the arrow at its right end, then **Done**.
2. Open **Options Scanner**, type `SPY`, click **Scan contracts**. Click a green score number: the five factors open.
3. Open **Strategy Builder**, review a cash-secured put and confirm the paper trade.
4. Go back to **Paper Workspace → Positions & Risk**. The ticker shows **CSP Open**. Scroll to **Value at expiration after the drop** and the expirations beside it.
5. On that position click **Compare rolls**. Three cards show at the top. **Open roll ticket** opens the filled ticket. A card with no valid roll says why.
6. With 2 or more contracts open, click **Close**, set **Contracts to close** to 1 and confirm. The rest stays open and the journal gets a new line.
7. Open **Leaderboard → Top 10 Traders**. It says **0 of 10** eligible traders. **Weekly Contract Picks** still works.
8. Signed in with a synced broker, open **Insights**, click **Harvest 30-DTE Wheel Premium**, then click a Wheel Score. The five factors open and name the strict gate.
9. Signed in on **Live**, sell an option at your broker, sync the same day and open **Stats**. If the broker already reports the fill, it says **Quote near your fill**.
10. Repeat steps 1, 4 and 7 on a phone. Nothing scrolls sideways.

## 3. AI Agent Trading Verification
Rerun with `npm run agent:paper-trade -- --local` and `npm run qa:full`.
- PASS `npm audit`: 0 vulnerabilities; `npm run typecheck`; `npm run build`, wheel engine included
- PASS `npm run test:db` on a local PostgreSQL: 689 pass, 0 fail, 0 skipped. `npm test` without a database: 613 pass, 25 skipped for that reason, plus 12 in the wheel engine
- PASS `npm run audit:site`: 103 checks, 0 errors. An earlier run beside two other suites failed one chart-marker click; the rerun passed
- PASS `npm run audit:mobile`: 105 checks at 390 and 105 at 360, 0 errors
- PASS `npm run qa:full`: 622 checks at six widths and 475 account checks, 0 errors
- PASS `npm run agent:paper-trade -- --local`: 1440, 390 and 360: shares, covered call, cash-secured put, roll, winning close, spread, journal, CSV
- PASS Production's own code (`966ce46`) on a database with 019 and 020: health and sign-in unchanged
- PASS Preview: health ok, Top 10 says 0 of 10, private routes refuse signed-out visitors, Gemini brief 18 steps, 0 failed, 0 warnings
- PASS Ranked Paper roll in a browser on the real server code and a local database, with test quotes
- NOT TESTED: signed-in pages and joining on Preview itself, a real same-day broker fill, real broker data, Yahoo's data around a real split or special dividend, Safari and Firefox

## 4. Data Source & Sign-In Requirements
- **No sign-in:** Scanner, Builder, Practice, Weekly Contract Picks and the public Top 10. Quotes are delayed Yahoo or Cboe. The This Week board no longer uses the owner's Tradier token for visitors, so it may show delayed prices.
- **Options Lab account:** joining the ranking and Ranked Paper. **Broker sign-in:** Live lifecycle and stress (read-only, no orders).
- **Ranked orders need a quote with its own time, at most 60 seconds old.** The free feeds have none, so every member order is refused. The owner's own orders also need `TRADIER_API_TOKEN` on Preview.
- **Database:** Preview and Production share data.
- **Weekly Contract Picks still show 6.3 scores.** The GitHub job that writes them runs the default branch (`feat/astra-6-3-revamp`). Their badge says the five factors are not available. A row repriced live can show a new score beside old ones.
- **Known limits:** **the Wheel Score is not proven.** A test on 2012–2026 prices with modelled premiums showed no advantage over the old score or plain yield ([[09-wheel-score-v2-validation]]). Brokers send average cost, not lots, so Live call rolls are unavailable. The quote near a fill needs a broker that reports it the same day. The price-shock check uses the last ask Practice loaded the day before, not the close. Ranked results count from the day of joining, with at most 60 days to expiration, 20 tickers and 100 orders a day. Live ranking is a closed switch with no data behind it.
