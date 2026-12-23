---
title: latest-change-report
updated: 2026-12-22
owner: Claude
tags: [options-lab, handoff]
---
# 6.4 Quant engine, terminal UI and Ranked Paper · 2026-12-22

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]] · [[06-v64-Swarm-Contracts]] · branch `feat/options-lab-6-4-overhaul`

**Status:** Preview only: `options-cb6731grb` (`4d582f9`) on https://optionslab-preview.vercel.app. Production is unchanged, and `dcb5474` (6.3) is still the rollback. **Migrations 014, 015 and 017 ran on Neon on 2026-12-22** with the owner's approval; 016 did not. **Side effect:** 014 added two `owner_summary` policies, and the health check in 6.3 and earlier then reports `rls: failed` and closes Live. No data was exposed. Both policies were dropped the same day and Live is open again. The previous report is in git history at `c235c62`.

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
| Top 10 Traders and Ranked Paper | Not there | Leaderboard → **Top 10 Traders** | Public ranking, own progress, join or leave, and a permanent $100,000 account separate from Practice. Positions can be rolled. Dividends and splits are listed. |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://optionslab-preview.vercel.app/#paper. The balance and tickers sit in one row. Click the arrow at its right end, then **Done**.
2. Open **Options Scanner**, type `SPY`, click **Scan contracts**. Click a green score number: the five factors open.
3. Open **Strategy Builder**, review a cash-secured put and confirm the paper trade.
4. Go back to **Paper Workspace → Positions & Risk**. The ticker shows **CSP Open**. Scroll to **Value at expiration after the drop** and the expirations beside it.
5. On that position click **Compare rolls**. Three cards show at the top. **Open roll ticket** opens the filled ticket. A card with no valid roll says why.
6. With 2 or more contracts open, click **Close**, set **Contracts to close** to 1 and confirm. The rest stays open and the journal gets a new line.
7. Open **Leaderboard → Top 10 Traders**. It says **0 of 10** eligible traders. **Weekly Contract Picks** still works.
8. Repeat steps 1, 4 and 7 on a phone. Nothing scrolls sideways.

## 3. AI Agent Trading Verification
Rerun with `npm run agent:paper-trade -- --local` and `npm run qa:full`.
- PASS `npm run typecheck`, `npm run build`
- PASS `npm test` with a local PostgreSQL: 600 pass, 0 fail, 6 skipped. Those 6 pass on their own local databases.
- PASS Preview: health ok, ranking said unavailable before 017 and 0 of 10 after, private routes 401, Gemini brief 18 steps, 0 failed, 1 warning (a label hidden on phones counts as tiny text)
- PASS `npm run audit:site` 101 checks; `npm run audit:mobile` 103 at 390 and 103 at 360; 0 errors
- PASS `npm run qa:full`: 0 errors at six widths, plus 475 account checks. The first run found a Live balance figure broken over two lines; fixed.
- PASS `npm run agent:paper-trade -- --local` at 1440, 390 and 360: shares, covered call, cash-secured put, roll, winning close, spread, journal, CSV
- PASS Ranked Paper in a browser on the real server code and a local database: join, leave, 7-day wait, refused order, filled order. The fill used a test quote.

## 4. Data Source & Sign-In Requirements
- **No sign-in:** Scanner, Builder, Practice, Weekly Contract Picks and the public Top 10. Quotes are delayed Yahoo or Cboe. The This Week board no longer uses the owner's Tradier token for visitors, so it may show delayed prices.
- **Options Lab account:** joining the ranking and Ranked Paper. **Broker sign-in:** Live lifecycle and stress (read-only, no orders).
- **Ranked orders need a quote with its own time, at most 60 seconds old.** The free feeds have none, so every member order is refused. The owner's own orders also need `TRADIER_API_TOKEN` on Preview.
- **Database:** Preview and Production share data.
- **Weekly Contract Picks still show 6.3 scores.** The GitHub job that writes them runs the default branch (`feat/astra-6-3-revamp`). Their badge says the five factors are not available. A row repriced live can show a new score beside old ones.
- **Known limits:** **the Wheel Score is not proven.** A test on 2012–2026 prices with modelled premiums showed no advantage over the old score or plain yield ([[09-wheel-score-v2-validation]]). Research Autopilot shows only the old score. Brokers send average cost, not lots, so Live call rolls are unavailable. **Top 10 Traders cannot be joined until migration 018 has run on Neon.** Until then dividends wait and a split pauses the account; after it, only uneven or reverse splits do, for good. Ranked results count from the day of joining, with at most 60 days to expiration, 20 tickers and 100 orders a day. Live ranking is a closed switch with no data behind it.

---

# Merged from the default branch: Open source readiness · 2026-12-22

Local branch `feat/oss-readiness` from `c235c62`. No deployment or publication.

## What moved and where to find it

| Feature | Old location | New location | What changed |
| --- | --- | --- | --- |
| Replay, calendar and pricing | `src/services/` and `src/market-date.ts` | `packages/wheel-engine/src/` | App adapters preserve existing imports. The package adds validated replay and payoff utilities. |
| Contributor setup | README | README, CONTRIBUTING, `.github/`, [tickets](../../GOOD-FIRST-ISSUES.md) | Setup, governance, CI, Scorecard and ten drafts. |

## How Kevin can personally test it

1. Open [Paper Preview](https://optionslab-preview.vercel.app/#paper) signed out. This is the existing deployment, so it can only show the prior behavior.
2. Choose a practice ticker in Paper, select a simulated put and open its review. Verify the simulation label and reserved collateral. Close the review without submitting.
3. In the local checkout run `npm test -w options-wheel-engine` for the new package. The two-strike test expects 100 remaining shares and an adjusted basis of 81.50.

## AI agent trading verification

- PASS on Node 26.15.0 for `npm run typecheck`, `npm test` and `npm run build`. 547 passed, 0 failed, 6 database skips. CI targets Node 22.
- BLOCKED at browser startup for `npm run audit:site`, `npm run audit:mobile`, `npm run qa:full` and `npm run agent:paper-trade -- --local`. Playwright reported spawn EPERM. No browser checks completed and no trades were verified.
- The packed module passed its 12 tests and the README examples in a fresh local consumer. Those repeat checks are excluded from the total.

## Data source and sign-in requirements

Package tests use synthetic inputs. Signed-out Paper resets on reload. Saved state needs sign-in. Reported chains and read-only broker sync require configured providers and authorization. No live order path exists. No authenticated sessions or external providers were tested.

[Review and release commands](../../OSS-RELEASE.md) · [Previous report at the base commit](https://github.com/shibuyasky/options-lab/blob/c235c62c32d993a25d1e6fc767e3c0d962851507/docs/obsidian/research/latest-change-report.md)
