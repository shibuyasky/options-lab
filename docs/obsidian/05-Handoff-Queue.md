---
title: 05-Handoff-Queue
updated: 2026-12-31
owner: shared
tags: [options-lab, handoff]
---

# Handoff queue
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · rules in `CLAUDE.md` / `AGENTS.md`

**Code owner:** Claude (2026-12-31), finished Codex's Weekly Leaderboard coverage. Start new work from this branch.

Start at [Paper Preview](https://optionslab-preview.vercel.app/#paper). See [[research/latest-change-report]] for check results and manual steps (6.3 sign-off: [`c235c62`](https://github.com/shibuyasky/options-lab/blob/c235c62/docs/obsidian/research/latest-change-report.md)). Earlier work is in [[research/08-astra-revamp-and-qa-report]].

Still unverified on production: signed-in reported chains, the local Robinhood bridge, PostgreSQL journal tests and Neon TLS. Expired Paper positions use **Settle Expiration**. Signed-in accounts keep Paper trades and the watchlist. Signed-out Paper resets on reload.

**Production** · [Public site](https://options-lab-one.vercel.app) is `options-44japr96q` (`32711ac`) since 2026-12-27, with the owner's approval. Undo: `options-bpffarjvg` (`3d1513f`), `options-hvpjb7j0w` (6.4, `a1e41d7`), then `options-t7vh1ma1s` (`966ce46`). Do not run Mig-016 while that last undo may be needed: the old code would show members empty Paper accounts. Signed-in Live is not yet checked: see Accounts-setup. There is no `main` branch; GitHub's default is `feat/astra-6-3-revamp`.

**Preview** · [Fixed alias](https://optionslab-preview.vercel.app/#paper) points to `options-kaipl2k7q` (`3dccbdb`). Undo: `options-f5pwyw1yx` (`4a9f1de`), `options-c3983nym1` (`c49a1e4`), `options-9365x1pcu` (`3d1513f`), `options-4csxbgvbx` (`54fdeaa`), `options-juuvnhtx4` (`9ccc578`), `options-5mqjc8578` (`5190bcb`), `options-nj0vimbas` (`da1f034`), `options-buwibqpca` (`b24c37a`), `options-dea68a7th` (`7561531`), or 6.3 `options-imxqaksyj` (`dcb5474`). Vercel uploads the working folder, so deploy from a clean checkout while another agent is editing.

The other agent writes only to `docs/obsidian/research/` and this note. To hand over, change the owner line, commit, then start.

Item format: `- [ ] ID · task · files · source note · acceptance`

## User decisions
- [ ] Expanded-board · 2026-12-31: on the default branch with the owner's approval, so the scheduled job builds the 300-contract board. Production still runs `32711ac` on the same database and hides |Δ| above 0.30 and OI under 100, so it can show fewer rows until its next release. **Remaining:** the first run in market hours; if GitHub starts it late, run `gh workflow run leaderboard-refresh.yml` between 9:45 AM and 3:45 PM ET · **Acceptance:** This Week shows February expirations.
- [x] Recorder-pool · 2026-12-31: the owner chose to leave the recorder as it was in Week 1, with no delta limit. A |Δ| ≤ 0.30 filter would split the study · [[research/14-weekly-recorder-analysis-plan]], amendment 4
- [x] Week1-freeze · 2026-12-29: a scheduled run froze the week of 2026-12-28 at 13:55 ET: 300 rows, 50 samples with commit `32711ac`. Monday was missed because GitHub started every job after the close, and that can happen again · `leaderboard-refresh.yml`
- [ ] Tradier-prod · **User decision:** `TRADIER_ACCESS_TOKEN` is set on Production, whose code still uses it for a member's `brokers/sync`. Release this branch, or remove the variable until then · `api/[...route].ts`
- [ ] Tradier-check · 2026-12-29 after the close: the token is Production, HTTP 200, limit 120 a minute, SPY quote 1 s old, all 60 options with Greeks. **Remaining:** run `node --experimental-strip-types scripts/check-tradier.mjs` in market hours · **Acceptance:** option quote age at most 60 s.
- [x] IV-edge · 2026-12-29: IV against recent movement does not reliably pick better puts, so no filter was added · [[research/16-iv-edge-results]]
- [ ] Bots-start · **User decision, in this order.** (1) Dry run in market hours, from 2026-12-28 09:45 ET: `node --experimental-strip-types scripts/run-strategy-bots.mjs --dry-run`. (2) Approve `023`: `npm run db:migrate` with the direct owner URL; it also runs Mig-022. (3) Seed: `node --experimental-strip-types scripts/seed-strategy-bots.mjs` with `BOT_ACCOUNT_PASSWORD` from a generator, e.g. `openssl rand -base64 24`, never in git. (4) Turn on the schedule in `paper-bots.yml` on the default branch (it is commented out since 2026-12-27): from then on it trades on paper by itself on market days. Until Production has this release, do not sign in as a bot there: that code lets a bot place orders or leave the board. After `023`, never migrate from an older checkout · [[07-Strategy-Bots-Contract]] · **Acceptance:** `/api/health` says `rls: ok`, six bots on Top 10 Traders, and a second run the same day opens nothing.
- [ ] Bots-tradier · **User decision:** `BOTS_TRADIER_TOKEN` would show bot results based on the owner's Tradier quotes on a public board, which the owner-only rule of 2026-12-29 excludes. Leave it unset unless the owner decides otherwise · `paper-bots.yml`
- [ ] Local-quotes · Try the row with the real connector: `npm run quotes:local`, connect once, then a new tab connects by itself · `docs/ROBINHOOD-QUOTES.md`
- [ ] Bots-rules · **User decision:** the request sets no limit for correlation, direction or earnings. On 2026-12-24 both wheel bots chose the same four tickers, all six debit spreads were bearish, and spreads and condors ignore earnings dates · `paperBots.ts`
- [x] IVR-warning · 2026-12-22: merged into 6.4 and deployed to Preview with the owner's approval. IV Rank outside 30–70 warns and no longer blocks a pick · [[research/latest-change-report]]
- [x] Audit-marker · 2026-12-22: the trade-marker step failed CI on `02fe721` and `b24c37a`. After one missed click the chart label was stale, so every retry clicked empty space. The step now waits for the label first: 40 of 40 clicks hit on phones and 17 of 20 on desktop, where it tries up to six times · `scripts/audit-site.mjs`
- [ ] IVR-stocks · Test IV Rank on single stocks once their option history is available. DoltHub has it from February 2019 but needs a full local copy · [[research/10-real-quote-calibration-results]]
- [x] Mig-018 · 2026-12-22: 018 ran on Neon with the owner's approval. No row changed, no policy added, and both `/api/health` say `rls: ok`. Joining Top 10 Traders is open. Once a dividend or split is stored, do not roll back to `9735275` or older 6.4 code: it cannot read it. **Not yet checked:** a real member joining on Preview.
- [x] Mig-020 · 2026-12-22: `020_score_samples.sql` ran on Neon with the owner's approval. The table is empty and the site's roles cannot read it.
- [x] Mig-021 · 2026-12-23: `021_score_sample_version.sql` ran alone on Neon with the owner's approval. `score_version` is required, the table is empty, the site's roles still cannot read it · [[research/14-weekly-recorder-analysis-plan]]
- [x] Recorder-harden · 2026-12-23: on the default branch with the owner's approval, before Week 1 · [[research/14-weekly-recorder-analysis-plan]]
- [ ] Mig-022 · `022_score_sample_version_check.sql` is in `migrate.mjs` and tested locally, not on Neon. Optional: the recorder already refuses such rows · **Acceptance:** constraint `score_samples_version_known` exists.
- [x] Scan-expirations · 2026-12-23: Codex widens the weekly scan to every expiration from 1 to 45 days. `studyDates` keeps the recorder on each ticker's two listed expirations nearest 24 days, and a ticker whose study date fails to load is left out, so the study does not change with it · `scoreSamples.ts` · [[research/14-weekly-recorder-analysis-plan]], amendment 4
- [ ] Samples-start · 2026-12-23: 6.4 with `score_version` (`3f141c1`) is on the default branch, on the owner's instruction. The weekly job now scores Weekly Picks with v2; the 300 rows already frozen this week stay as they were. Nothing was deployed · **Remaining:** the test week is stored (50 rows, 2026-12-23). Confirm 50 rows again for Week 1, the week of 28 December · [[research/14-weekly-recorder-analysis-plan]]
- [ ] Job-role · **User decision:** code and `019_ul_job_role.sql` are ready and tested locally. On Neon: create `options_lab_job` in SQL, set `JOB_DATABASE_URL` in Vercel, deploy, then `npm run db:migrate -- --job-role`. In another order the daily ranking stops publishing · [[01-Architecture]] · **Acceptance:** the site's role cannot call `ul_publish_run`, and a board still appears.
- [x] Ranked-pause · 2026-12-22: an uneven or reverse split settles the ticker in cash; no account is paused for good · `rankedPaper.ts`, `userLeaderboard.ts`
- [x] Mig-017 · 2026-12-22: 014, 015 and 017 ran on Neon with the owner's approval. Top 10 Traders shows 0 of 10.
- [x] Live-policy · Done 2026-12-22 with the owner's approval; Production and Preview say `rls: ok`. Was: drop policy `owner_summary` on `wheel_ledger` and `user_broker_connections` on Neon. Production's older health check fails while they exist, which closes Live. Neon's owner bypasses row security, so nothing uses them · `database/014_user_insights.sql` · **Acceptance:** Production `/api/health` says `rls: ok`.
- [x] Ranked-quotes · 2026-12-29: the owner decided no. The owner's Tradier token serves only the owner, so member ranked orders stay refused until a feed licensed for members exists · `api/[...route].ts`
- [ ] Signoff-63 · Review the 6.3 Preview and the Gemini brief, then approve or reject the Production release · [[research/latest-change-report]] · **Acceptance:** a clear yes or no.
- [x] Mig-014 · Done 2026-12-22 with Mig-017. Was: run `npm run db:migrate` with the direct owner connection. Adds last-seen times, owner Live totals (014) and quote times (015); it only adds · **Acceptance:** Users (Owner) shows Live totals.
- [ ] Mig-016 · After Production runs the Phase 4 code, run `npm run db:migrate -- --state-rls`. Earlier, Production members would see empty Paper accounts · `database/016_user_state_rls.sql` · **Acceptance:** `tests/state-rls.test.ts` passes on a copy and a member's Paper trades still load.
- [x] Prod-strikes · 2026-12-20: `966ce46` on Production `options-t7vh1ma1s` (owner said DEPLOY; undo `options-hm8fkyec1`) and Preview `options-d01jr16l3`. Production checked in a browser at 1440 and 390. Preview browser checks need a fresh `VERCEL_OIDC_TOKEN` (`.env.local` one expired 2026-12-11).
- [ ] WAF-rate · Add the one Hobby WAF rate-limit rule on `/api/*` keyed by IP (about 300 per 60 s) in the Vercel Firewall. Covers SEC-04/05/06 at the edge · [[research/claude-swarm/01-security-hobby-audit]] · **Acceptance:** rule visible in the Firewall log.
- [ ] Snap-key · Copy a valid `SNAPTRADE_CLIENT_ID` and `SNAPTRADE_CONSUMER_KEY` pair into Vercel **Production** and redeploy. Preview's pair works; production's client id is refused · [[02-Auth-and-Preview]] · **Connect Broker** on the public site opens the SnapTrade portal
- [ ] Accounts-setup · Set `OWNER_USERNAMES` and `OWNER_SIGNUP_CODE` in Vercel **Production** (and Preview), redeploy, then register the owner before sharing the link. The Users tab and the owner's earlier holdings are closed until then · [[02-Auth-and-Preview]] · the OWNER badge, Live switch and Users tab appear

## Ready for Astra (implementation / QA)
- [x] Truthful-live · 2026-12-27: the December 25 work is on Production with the owner's approval. SPY on the live overview is 0.05% from its tape
- [x] Overview-QA · 2026-12-23: all eight commands pass with 0 errors; `qa:full` covers six widths · [[research/latest-change-report]]
- [x] Scan-publish · 2026-12-24: the 12:48 ET job scanned 62 of 62 tickers and published contracts at 7 days on Preview and Production.
- [x] Preview-audits · 2026-12-24: `audit-site.mjs` and `agent:paper-trade` allow for the Auth0 sign-in and the audit reads the weeks of a deployed site. Both finish on Preview with 0 errors, the audit on Production too.
- [x] Week-label · 2026-12-24: a finished week without a settled contract now says "Not settled" · `leaderboardView.js` `weekName`
- [x] LB-freeze · 2026-12-22: `/api/health` shows 300 frozen Monday rows. Before: the week of 2026-12-21 had 0. GitHub started the 15:00 and 19:30 UTC runs at 22:16 and 01:40 UTC, both after the close, so nothing could be captured in session. The next in-session run should freeze. Consider an earlier or extra trigger · `leaderboard-refresh.yml` · **Acceptance:** `/api/health` `frozenMondayRows` > 0.
- [x] Plan-rest · 2026-12-22: QA-13, 15–18, SEC-04, SEC-15 and PERF-06–11 are done, with tests or audit steps. SEC-04 caps upstream loads per server instance; WAF-rate still adds the limit at the edge.
- [x] Test-db · 2026-12-22: `npm run test:db` gives each group its own database. 689 pass, 0 skipped.
- [ ] Trade-live · Run `npm run agent:watch-live-trade`, sign in within 90 seconds, and expect 0 issues. Then compare Entry credit and Open P&L in **Stats** with the broker · `watch-live-trade-agent.mjs`, `tradeStatsDrawer.js`
- [x] Fill-quote · 2026-12-22: a sync saves the bid and ask for a sale made the same day; Stats shows **Quote near your fill**. A broker whose history arrives the next day gets none · `wheelLedger.ts`, `tradeStatsDrawer.js`
- [ ] Builder-live · Check the synced free-lot basis and available calls across real accounts. Compare a reported strict pick with an estimated review in the ladder and verify Live cannot confirm. See [[research/latest-change-report]].
- [ ] FIGR-live · Run `npm run agent:watch-figr -- --url https://optionslab-preview.vercel.app`, sign in once in its window, and expect 0 issues with the real account · `watch-figr-cc-agent.mjs`
- [ ] Scan-live · Signed in on Preview: FIGR scan shows `Delayed · Yahoo`, the account list shows real balances, and Import & Scan covers the real holdings · `cspWorkspace.js`, `scannerPortfolio.js`
- [ ] Scan-feed · **User decision:** add `TRADIER_API_TOKEN` to Vercel Preview for live quotes and reported greeks · `marketDataFeeds.ts`
- [x] IV-feed · 2026-12-22: Yahoo supplies closes, sparkline and at-the-money IV when Cboe answers 403. IV Rank history may still hold older Cboe values · `marketDataFeeds.ts`, `marketDataEngine.ts`
- [ ] CC-setup · Background delivery is off. Verify the dispatch migration, configure the owner-selected destinations and scheduler in [[02-Auth-and-Preview]], then verify test sends and workflow counts.
- [ ] CC-live · During market hours sign in, compare the Live opportunity card against the broker, verify a real green-day toast and check that confirmation stays disabled. Check browser permission on a real device.
- [ ] CC-hold · **User decision:** should the background job read synced holdings? It needs an owner-scoped database function, because RLS blocks jobs without a session · `ccOpportunityEngine.ts`
- [ ] TV-qa · On Preview, signed out and signed in: Market Snapshot candles from Yahoo or Alpaca for SPY and BRK.B, all 9 intervals, pinch zoom and pan on a real phone, Shift+click measure, and a Paper fill marker with its confirmation time · `tradingChart.js`, `equityChart.ts`
- [x] TV-live · 2026-12-22: Live journal and Wheel ledger fills are chart markers; a fill without a time says so · `liveFills.js`, `app.js`
- [ ] Verify authenticated partial account coverage and OPRA availability on Preview. Follow [[02-Auth-and-Preview]] before main.
- [ ] J-qa · Signed in on Preview: Sync, then open Journal. Expect a provisional "Bought 300 shares (synced holdings)" for same-day GEMI changes, replaced next day by "Bought shares" with the note kept. Check the header note when a crypto sub-account exists · `wheelLedger.ts` `syncWithJournal`, `journal.ts`
- [ ] Review QA · Automated with fixtures 2026-12-21: ticker, side, strike, expiry, price, quote badge and liquidity stay locked from Radar through Full chain to the Paper fill (`audit:site`, `audit:mobile`). Remaining: one signed-in check with real quotes in market hours, and the bottom sheet on a real phone.
- [x] Finder · Move Radar and expiration controls above the cards. Keep 45 days by default, offer custom horizons through 365 days, and scope both verdicts to a single week. See [[03-Wheel-Invariants]].
- [x] M-qa · Automated in `audit:site`/`audit:mobile` (×, active ticker, double-click, Esc) at 1440×900 and 390×844 emulation; a physical phone is still untested · Market Snapshot on a real device: the card opens from a ticker; it closes with ×, a tap on the active ticker, a double-click, and Esc (Esc must not fire while the command palette or a ticker suggestion list is open) · `public/app.js` `hideMarket`
- [ ] T-qa · Click through the 4 tabs on Preview, signed out and signed in: hash restore on refresh (#paper/#leaderboard/#finder/#chain), Option Chain to #chain, Inspect payoff to #chain, Review paper trade to #paper, keyboard arrows on the tab bar · `public/app.js`, `public/styles.css`
- [ ] C-live · The last-close label and Paper fill are now browser-tested with a fixture (QA-12). Remaining: signed in after hours, one real Tradier or public closing chain · `wheelSearch.js` `closingComparison`
- [x] R-qa · 2026-12-21: the roll drawer opens by itself on the held call, for a synced call (`audit:site`) and an open Paper call (`agent:paper-trade -- --local`).
- [x] R5 · ITM short calls compare remaining time value with an upcoming per-share dividend. Missing inputs show a reminder. The roll drawer accepts manual scenarios.
- [x] P-assign · Exercise both manual settlement actions, release collateral and reconcile effective basis, shares, cash and realized results. See [[research/03-paper-agent-ux-findings]].


## Ready for Opus Review
- [ ] Yahoo-cache · Review the separate Yahoo cache in `marketOverview.ts` once the study dependencies are no longer frozen · [[research/15-astra-next-sprint-brief]]

## Ready for Opus (math / backend / research)
- [ ] B-decide · **User decision:** adopt "ITM runs to assignment at 21 DTE" (alerts still say "Review at 21 DTE")? The repair call was adopted 2026-12-13; the IVR 30–70 gate became a warning on 2026-12-22 · [[research/02-wheel-backtest-results]]
- [ ] B3 · Fit `REGIMES` to real IV/price history once a data source is chosen · `scripts/backtest/wheel_sim.py`
- [ ] **Vault Audit:** Kevin, market open: on Preview, compare USD net value, cash and position times with the broker statement. Fixtures cover automatic sync, timestamps and staleness. The 10-minute broker sync runs at all hours by design; only quote polling and the watch cron follow New York market hours.

## Done
- [x] 2026-12-27 · Claude · Sizer port released to Production; December 25 work merged and browser-tested · [[research/latest-change-report]]
- [x] 2026-12-26 · Claude · Compact phone layout on every tab, with an audit limit of 200 px a card · [[research/latest-change-report]]
- [x] 2026-12-25 · Astra · Sprint 1 implementation and eight regression tests on `feat/astra-truthful-data`. See [[research/latest-change-report]].
- [x] 2026-12-23 · Codex · Local grouped holdings, estimate cards and multi-expiry Weekly Picks implementation and unit coverage. Browser checks were finished under Overview-QA.
- [x] 2026-12-22 · Codex · OSS readiness and wheel-engine packaging on feat/oss-readiness. Review [manual steps](../OSS-RELEASE.md) before publication.
- [x] 2026-12-21 · Claude · Live Market QA & Release Checklist `e83b069`: Needs Attention moved above the account summary, QA-12 closed, P-qa extended. Audit triage is in [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-20 · Claude · LB-cc-rate resolved (Kevin): covered calls scored by the position's realized ROC. Backfill rerun (backup of 662 rows kept locally); production `options-hm8fkyec1`.
- [x] 2026-12-20 · Codex · Rapid clicks `8900a96` · 465 tests, both audits, five widths, 337 account checks and four paper fills passed. Production browser burst had zero errors. [[research/latest-change-report]]
- [x] 2026-12-20 · Claude · LB-refresh: GitHub secret `DATABASE_URL` set (Kevin approved). Manual run 50686027158 passed: settle and refresh reached Neon, `[leaderboard] week=2026-12-21 frozen_rows=0 status=ok`. Check `/api/health` after Mon 16:30 UTC for `frozenMondayRows` > 0.
- [x] 2026-12-20 · Claude · LB-calls resolved: a covered call assigned at or above its entry price wins ("Called Away · Max Profit"). Contracts that outlive their week carry over and settle at expiration. December backfill rerun with `--force` (backup of 8 snapshots / 700 rows kept locally). Preview and production released.
- [x] 2026-12-20 · Claude · Finished Leaderboard weeks with verified winners, December backfill on `ep-hidden-boat` (backup of the previous 402 rows kept locally), Preview and production released. See [[research/latest-change-report]].
- [x] 2026-12-19 · Claude · Created the Leaderboard archive on `ep-hidden-boat`. Read-only check of stored journal option rows found none with wrong P&L, so no re-journaling is needed.
- [x] 2026-12-19 · Claude · Released the Leaderboard and the paused 6.3 work to Preview. See [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-19 · Codex · Implemented Leaderboard and seeded local Yahoo Delayed rankings for the week of Dec 14. Preview unchanged.
- [x] 2026-12-19 · Codex · Local implementation and fixture checks for shared balances, delayed CC/CSP analysis, alerts, pricing, stress, Stats, Paper rolls and Ctrl+K. Browser and deployment work remains open.
- [x] 2026-12-17 · Claude · Price negotiator, pricing toggle, Paper fills at the chosen limit, live trade stats and the live-trade agent. See [[research/latest-change-report]] and [[research/live-trade-agent-report]].
- [x] 2026-12-17 · Codex · Strategy Builder tabs, FIGR call and put reviews, coverage and close guards. All seven checks passed. See [[research/figr-visual-agent-audit]].
- [x] 2026-12-17 · Claude · Watchable FIGR agent, delta cap kept by Relax Filters, shared account totals, Margin Debit, above-the-fold Top Picks. See [[research/figr-visual-agent-audit]].
- [x] 2026-12-17 · Claude · Options Scanner: seven-column table without sideways scroll and a plain-English Contract Details drawer. See [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-17 · Claude · Options Scanner: working chains through Yahoo, fuzzy chips, 0.40 delta, portfolio import, Top Picks, comparison. See [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-17 · Codex · Live and Paper Covered Call Opportunities, quantity-aware reviews, WAIT group, daily snooze and session toast. See [[research/latest-change-report]].
- [x] 2026-12-17 · Claude · CC-gate: no 5% minimum for Paper covered calls, signals ranked by return per 30 days.
- [x] 2026-12-17 · Claude · Covered Call signals, bell and background delivery. See [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-16 · Claude · Chart polish: Vivid/Hollow/Classic palettes, gradient canvas, tighter framing, quieter S&R, near-window S&R. See [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-16 · Claude · Typography: self-hosted Inter, tabular sans numbers, ≤600 weights, 12px floor, audit guard. See [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-16 · Claude · TradingView Lightweight Charts v5 for Market Snapshot and the backtester, `GET market/chart`, S&R/EMA/VWAP/trade markers. See [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-16 · Claude · Paper tickets: full-width workspace, primary numeric row plus a metrics chip strip, compact `Source` times with exact ISO in data attributes, geometry checks at 1440×900 and 390×844. See [[04-Known-Issues-and-Changelog]].
- [x] 2026-12-15 · Post-audit hardening and Paper fault injection. See [[04-Known-Issues-and-Changelog]]. Profit allocation remains deferred.
- [x] 2026-12-14 · Claude · Journal sorting: six server sorts with a sort-bound keyset cursor, and a Sort select in the Live and Paper journals.
- [x] 2026-12-14 · Claude · Auto-journal on broker sync (share fills, same-day provisional rows deduped by the official fill) plus Gemini Part 1 backend fixes (Robinhood 4:15 PM/skew, partial USD totals, tape throttle and BRK.B, reconnect paths, market-data freshness/ETF/backoff, autopilot Wheel gate, IV baseline bound).
- [x] 2026-12-14 · Claude · Practice chains anchored to the real delayed spot (no hashed prices). Paper keeps the signed-in session state. Shared ticker/company autocomplete via `public/symbols.json` plus server search on Finder, Overview, Chain, Watchlist and Ctrl+K.
- [x] 2026-12-14 · Codex · IV-hist daily IV30 persistence with 252 dates per ticker, batched reads and local fallback. Radar retries 429s and warns on unknown IV Rank. Healthy sync skips the authorization lookup.
- [x] 2026-12-14 · Codex · P-qa extended at 1440×900 and 390×844. Needs Attention, Hold, two-leg rolls, closes, journal reconciliation, 10-row toggle, signed-in Paper routing, four snapshot dismissals and failed-sync preservation passed locally.
- [x] 2026-12-14 · Codex · S-reconnect handles disabled authorizations with the existing ID. Preview logs showed five successful syncs after the duplicate registration error. Disabled-link repair verified with SDK fixtures only.
- [x] 2026-12-14 · Codex · FIFO lock reuse, Hold escalation and multi-contract zero-equity stress covered. The running local quotes connector passed the fixed-origin PNA preflight.
- [x] 2026-12-14 Claude · Market-wide CSP scan: Nasdaq screener (small cap+, three rankings, cash-capped) → IV gate → Radar 10 at a time; Radar IV Rank lookup chunked by 10.
- [x] 2026-12-14 Claude · SnapTrade `SnaptradeError` parsing (codes now reach stale recovery and the UI), re-register on 400 1010, failed sync keeps cached holdings with Reconnect. `#paper`/`#finder`/`#chain` hash routing, Compare rolls top 10 + Show all, concentration counts existing short calls. Robinhood connector was stopped (CORS/PNA OK).
- [x] 2026-12-14 Claude · Phase 3 holding-period return, capital committed, liquidity confidence and Portfolio Impact (finished Codex's uncommitted work). Verify reported and last-close labels signed in on Preview.
- [x] 2026-12-14 Codex · Phase 2 queue, exposure, close and two-leg paper rolls. Verify authorized reported quotes and R5 manually on Preview. Local 390×844 practice checks covered put and call rolls and inherited rules.
- [x] 2026-12-14 Codex · Phase 1 polish D1-D4 and assignment eligibility. At 390×844 the first Practice review button was visible at y=209-253 after scanning, with 0 px overflow. Follow up with signed-in Live and Last close checks.
- [x] 2026-12-14 · Codex · Phase 1 shared contract review, exact Chain handoff and mobile Radar cards. Local paper checks use `npm run agent:paper-trade -- --local` without replacing hosted findings.
- [x] 2026-12-13 · A8-apply · `db:migrate` on `ep-hidden-boat`; `journal.created_at` `is_nullable = 'NO'`. A8-fix · `journal_source_shape` `convalidated = true` (Claude)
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
