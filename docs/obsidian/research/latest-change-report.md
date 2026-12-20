---
title: latest-change-report
updated: 2026-12-20
owner: Claude
tags: [options-lab, handoff]
---
# Audit fix plan, waves 1–3 · 2026-12-20

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[claude-swarm/00-MASTER-ACTION-PLAN]] · commits `04b4af2` to `ff10d09` on `feat/astra-6-3-revamp` (pushed).

**Status:** checked locally; not deployed. Preview stays on `28da9a2` until migration 013 is applied to Neon (handoff item Migrate-013). Production is unchanged (`options-hm8fkyec1`).

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Wheel Ledger adjusted break-even | Live → Wheel Ledger, cycle row | Same | Counts the stock gain or loss on shares already called away (200 sh at $50, $500 premium, 100 called at $45: break-even $50.00, was $45.00). Stored in `wheel_ledger.realized_stock`. MATH-08 |
| Annualized yield | Wheel Ledger | Same | Shows — for a cycle under one day (was 365% for a same-day $50 gain). MATH-14 |
| Trade ticket "Mid" price | Trade ticket price buttons | Same | Rounds down to a tradable tick (3.05/3.20 → $3.10, was $3.13). MATH-12 |
| Background checks line | Notifications | Same | Says "off (needs … an option feed with Greeks)" when only Yahoo is configured; the watch reports `no_greeks_feed` instead of a quiet `ok`. SEC-03 |
| Holdings marks | Overview, live marks | Same | No requests while the panel is hidden; honours a quote Retry-After. PERF-05 |
| Strategy Builder background rescan | Builder, delayed chains | Same | Every 5 min for delayed quotes (was each minute). PERF-04 |
| Below-basis Paper calls | `03-Wheel-Invariants` | Same note, Cost basis row | Owner decision: Paper and journal may sell down to the cycle break-even. Code unchanged. MATH-10 |
| Server limits | API | Same | Separate 120/min quote budget; brokerage sync fails fast if one is running; health `?probe=market` needs the cron secret; Autopilot needs the market-data entitlement when Alpaca is on; 200 alerts per user; 20,000-row history import cap; 200 s CC-watch chain budget. |

## 2. How Kevin Can Personally Test It (Step-by-Step)

After Migrate-013 and the Preview deploy:

1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper. The Paper desk loads with the Practice badge.
2. Click **Wheel Picks**, pick a put, then **Open ticket**. Under Portfolio Impact, Holding-period return equals bid ÷ strike.
3. On a phone width, the review opens as a full-width bottom sheet with no sideways scroll; **Confirm paper trade** fills it.
4. Press Ctrl+K with a ticker chart open, then Esc: the palette closes and the chart stays. A second Esc closes the chart.
5. Focus the tab bar and press the arrow keys: selection moves and wraps. Reload: the same tab is still open.
6. Signed in with a broker: Live → Wheel Ledger. A cycle with shares called away below cost shows a higher adjusted break-even than before.
7. `/api/health?probe=market` without the cron secret returns plain diagnostics with no `marketProbe`.

## 3. AI Agent Trading Verification

Rerun: `npm run agent:paper-trade -- --local` and `npm run qa:full`.

- PASS · typecheck, build.
- PASS · `npm test`: 472 passed, 5 skipped (database-gated).
- PASS 476 / FAIL 1 · with PostgreSQL 16 on fresh local databases. The failure is `user-auth` (409 on sign-up) because it shares one audit database with `multi-tenant-broker` when run in parallel. It passes alone (3/3). Not caused by this work; queued as Test-db.
- PASS · migration 013 on a fresh database, re-run idempotent; `realized_stock numeric DEFAULT 0`.
- PASS · `audit:site` (1440) and `audit:mobile` (390): 0 errors.
- PASS · `qa:full`: 72 checks at 1920, 1440, 1280, 1024 and 390; 337 account checks.
- PASS · paper agent at 1440 and 390: stock, CC, CSP, both sources, winning close, spread, journal, CSV, reconciled to the cent.
- New checks inside those runs: header net equals account rows (QA-03); exposure bar and meter (QA-01); Radar → chain → Paper keeps the contract (QA-02); auto-sync, stale marker, pause and resume (QA-04); Needs Attention order (QA-05); Portfolio Impact numbers (QA-06); roll drawer on a held call (QA-07); sheet position and live badge (QA-08); Esc order (QA-10); tab reload and arrows (QA-11); copy and empty-row assertions (QA-14).
- The agent now exits 1 on any recorded bug of level 0–2 (QA-09). Pinning its clock to a weekday was tried and dropped: the agent's own yield math runs on the real date.
- Fixtures: every browser check uses fixture or simulated quotes; no live chain, broker or market-hours run. Not tested: QA-12 (last-close Paper fill in the browser).

## 4. Data Source / Sign-In Requirements

- **Signed out:** Paper desk, Wheel Picks, Builder and Leaderboard work on modeled or delayed quotes. Paper fills are simulated and never reach a broker.
- **Signed in, no broker:** same, plus saved Paper state.
- **Broker linked (SnapTrade):** the Wheel Ledger break-even change needs synced option fills; each stored cycle picks up `realized_stock` on its next sync (no re-journal, per your MATH-02 choice).
- **Greeks feed:** background covered-call alerts need Tradier or Alpaca; Yahoo alone now reports `no_greeks_feed`.
- **Owner actions:** approve migration 013 (Migrate-013); add the Firewall rate rule (WAF-rate) for SEC-04/05/06.
