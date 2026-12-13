---
title: 05-Handoff-Queue
updated: 2026-12-13
owner: shared
tags: [options-lab, handoff]
---

# Handoff queue
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · rules in `CLAUDE.md` / `AGENTS.md`

**Code owner (only this agent edits app source, tests, config or `database/`):** `Astra` · 2026-12-13 · User requested Wheel Finder expiration and Radar upgrade.

**Tonight's final state (2026-12-13):** branch `feat/astra-6-3-revamp` at `9032e55`. The fixed Preview alias points to `options-37c10i8zb-kevinmontoya459-5762.vercel.app`, which has roll tools (`cb64998`), 3 tabs (`77cde7b`), the sticky tab bar (`4e3c1e5`, phone fix `95a5265`) and the dismissible Market Snapshot (`ac935ad`, id fix `9032e55`). Typecheck, tests (274 pass, 1 skip), build, audit:site and audit:mobile all pass. The paper-trade agent passes at 1440 and 390 px, 0 bugs, including the new tab-pin and scroll-to-top checks. Astra took over for the Finder upgrade.

The other agent writes only to `docs/obsidian/research/` and this note. To hand over, change the owner line, commit, then start.

Item format: `- [ ] ID · task · files · source note · acceptance`

## Ready for Astra (implementation / QA)
- [x] Finder · Move Radar and expiration controls above the cards. Keep 45 days by default, offer custom horizons through 365 days, and scope both verdicts to a single week. See [[03-Wheel-Invariants]].
- [ ] M-qa · Market Snapshot on a real device: the card opens from a ticker; it closes with ×, a tap on the active ticker, a double-click, and Esc (Esc must not fire while the command palette or a ticker suggestion list is open) · `public/app.js` `hideMarket`
- [ ] T-qa · Click through the 3 tabs on Preview, signed out and signed in: hash restore on refresh (#paper/#finder/#chain), Option Chain to #chain, Inspect payoff to #chain, Review paper trade to #paper, keyboard arrows on the tab bar · `public/app.js`, `public/styles.css`
- [ ] C-live · Signed in, after hours: confirm a Tradier/public chain shows "Market Closed · Last Close" and can fill a Paper Put Ticket. Only fixture-tested so far · `wheelSearch.js` `closingComparison`
- [ ] R-qa · Roll tools with a real held short call (synced or paper) on one ticker: the accordion opens and the dropdown defaults to that call · `wheelTerminal.js` `defaultRollSource`
- [ ] A8-apply · Run `npm run db:migrate` (owner, direct URL, `ep-hidden-boat`), then confirm `journal.created_at` is NOT NULL · [[02-Auth-and-Preview]]
- [ ] A8-fix · Neon `ep-hidden-boat` read: run `ALTER TABLE journal VALIDATE CONSTRAINT journal_source_shape;` after `db:migrate`.
- [ ] R5 · Ex-dividend early-assignment guardrail for short calls · `coveredCallPlaybook.js`, `wheelTerminal.js` + test · [[research/01-market-benchmark-roadmap]]

## Ready for Opus (math / backend / research)
- [ ] B-decide · **User decision:** adopt "ITM runs to assignment at 21 DTE" (alerts still say "Review at 21 DTE")? IVR 30–70 gate and repair call were adopted 2026-12-13 · [[research/02-wheel-backtest-results]]
- [ ] P-assign · Paper has no assignment simulation, so covered-call practice needs shares the account never gains. Add lots on put assignment · `public/paperWorkspace.js`
- [ ] B3 · Fit `REGIMES` to real IV/price history once a data source is chosen · `scripts/backtest/wheel_sim.py`
- [ ] **Vault Audit:** Verify automatic live refresh during market hours on Preview. Compare USD net value, balance and position times to a signed-in broker account. See [[04-Known-Issues-and-Changelog]].

## Done
- [x] 2026-12-12 · Paper Wheel ledger: Radar and Builder feed session-only paper fills with reserved collateral, per-trade 21-DTE / 50% alerts and a Trade Journal; verified at both widths on Preview (Astra)
- [x] 2026-12-13 · Signed-out stack split into Paper / Finder / Chain tabs with hash state; Guide/Chain & Greeks toggle removed (Opus)
- [x] 2026-12-13 · Roll tools simplified for newcomers: one accordion (opens for held short calls), a takeaway sentence, 5 columns plus advanced numbers, red badge only for the selected call (Opus)
- [x] 2026-12-13 · Paper starts at $100,000 cash, 0 positions; last-close chains pick after hours ("Market Closed · Last Close"); simulated Paper rows are practice picks; unknown IV Rank warns instead of blocking (Opus)
- [x] 2026-12-13 · Adopted IV Rank 30–70 as the Wheel pick gate (Builder, Radar, server autopilot; unknown = no pick with reason) and the repair call (under water, strike ≥ basis − net premium). Paper practice keeps the 5–10% gate; CSP scanner unchanged (Opus)
- [x] 2026-12-12 · Backtest v3 (calibrated): 4.5% T-bill carry, IVR 30–70 band gate, ITM options run to assignment at 21 DTE, repair on every gate, PMCC LEAPS held 180→60 DTE; 10 × 1M cycles. IVR 30–70 + Core ETF 20% = +3.36% net, nothing beats T-bills. Committed `d7dd616` (Opus)
- [x] 2026-12-12 · Backtest v2: gates (a/a′/b/c) × B2 repair × 5 sleeves, 8 × 1M cycles, CRN, ruin + 20% friction; nothing net-profitable, IVR gate does not exclude crisis, Core ETF best sleeve (Opus)
- [x] 2026-12-12 · **Strategy Expansion Memo:** Evaluated multi-sleeve reinvestment; identified B1 "Crisis Magnet" as a critical quant flaw (Opus/Head-of-Quant)
- [x] 2026-12-12 · Paper starting cash $100,000 in Paper Mode and Autopilot; 1M-cycle Wheel Monte Carlo (`scripts/backtest/wheel_sim.py`); Preview sign-in pipeline probed: alias config, Auth0 callback and web origin, session exchange and DB all OK, no code change (Opus)
- [x] 2026-12-12 · Paper discovery agent, strict quote and order identity checks, signed-out market lookup fixes (Astra)
- [x] 2026-12-12 · R4 · Wheel Radar: a watchlist of up to 20 tickers ranked by in-target put (same `wheelDecision`); only live quotes under 2 minutes old rank, and a pick is re-ranked when its quote expires (Opus)
- [x] 2026-12-12 · R2 · Manage action on short options prefills a 50% take-profit + 21 DTE pair; take-profit fires only on live quotes under 2 minutes old (Opus)
- [x] 2026-12-12 · R3 · Wheel IV context strip: IV Rank/Percentile, IV30 vs HV30, ATM term structure with inversion flag, display only (Opus)
- [x] 2026-12-12 · R1 · Wheel ranked table "Move (1σ)" column + inside-move marker, display only (Opus)
- [x] 2026-12-12 · A2 server `liveTime` (±5 s skew), A5 keep loaded journal pages, A6 summary on first page only, A7 Load more disabled while busy, A8 migration written (Opus)
- [x] 2026-12-12 · Astra's sprint committed; client skew tolerance, header broker as-of, null-safe `syncedUsd`, `vercel` 69.1.0, Tier-1 rule restored (Opus)
- [x] 2026-12-12 · A1(a), A2 browser checks · Broker timestamps and expiry of stock and option quotes across Wheel, Scanner and Research (Astra)
- [x] 2026-12-12 · A3 · `qa_hunter` agent exists at `.codex/agents/qa_hunter.toml` (Astra)
- [x] 2026-12-12 · Vault and tiered agent files (Opus)
- [x] 2026-12-12 · Narrow SnapTrade reset, journal paging, constraint validated (`c8971ad`, `45e8aee`) (Opus)
- [x] 2026-12-12 · Market roadmap and shadow audit (Opus)
