---
title: 04-Known-Issues-and-Changelog
updated: 2026-12-14
owner: shared
tags: [options-lab, changelog]
---
# Known issues and changelog
[[00-Home]] · [[05-Handoff-Queue]] · [[03-Wheel-Invariants]]
Newest first. Each sprint gets **3 lines**: *what changed (commits)* · *evidence* · *open items*. Use [[templates/compound-checklist]].
## 2026-12-14 · Claude · Journal sorting (Live + Paper)
- `GET journal?sort=` accepts `date_desc` (default), `date_asc`, `pnl_desc`, `pnl_asc`, `ticker_asc` and `strategy_asc`; anything else is a 400. Each sort orders by its key (NULLS LAST for P&L, ticker and strategy), then `created_at`, then `id`. The cursor is now base64url JSON `{s, k:[key|null, created_at µs, id]}`, tied to its sort and strictly validated; old `<ts>_<id>` cursors return 400 ("Reload the journal"). The summary is unchanged. The Live journal has a Sort select next to All/Auto/Manual; changing it reloads page 1 and the sort persists through saves and deletes. The Paper journal uses `sortPaperJournal` with the same six options.
- Real-SQL test: 6 sorts × 3 filters, pages of 2, compared with a literal ORDER BY (opt-in `TEST_DATABASE_URL`; passed on a local PG16 cluster). A mock test covers validation and the SQL shape; a paper comparator test; an audit step at 1440 and 390 px (45 checks each); the paper agent sorts its two fills at both widths.
- Open: the Postgres sort test skips in CI without `TEST_DATABASE_URL`. Text sorts follow the database collation, while Paper sorts by code point.
- **Journal at 0 rows. Root cause:** `POST brokers/sync` never ran the fill import, which ran only on Wheel Refresh, and share fills were dropped. **Fix:** sync now chains `syncWithJournal` (best-effort, separate transaction) and journals `Bought/Sold shares` (share backfill v2: 365 days plus any-age fills for tickers still held, re-run once for fills already stored). Same-day holdings deltas create provisional `position:<acct>:<ticker>:<date>` rows, which the official fill replaces with the note kept. Journal copy now uses IV Rank 30–70 instead of 5–10%. **Backend fixes:**
  - Robinhood: 5 s clock skew and 4:15 PM ET option sessions.
  - USD totals ignore no-USD sub-accounts (`partial`/`incompleteAccounts`).
  - `market/tape`: IP throttle (120/min); BRK.B→BRK-B for Yahoo, with a User-Agent.
  - SnapTrade: `reconnect` on decryption failure and on zero accounts from a disabled link.
  - Chains with no live contract downgrade to delayed. Unprofiled symbols use a real Yahoo price or report unavailable.
  - Nasdaq retries as an ETF. Host backoff needs 3 timeouts in 10 s. Epoch and root-symbol normalization, Alpaca `liveTime`, finite `maxPrice`.
  - Autopilot enforces |Δ| ≤ 0.30 (reported), 0–45 DTE, score ≥ 65, and live or last-close quotes.
  - Connector accepts a JSON charset. The IV baseline is bounded by the quote's Eastern date.
- Typecheck and build passed. Tests: 331 pass, 1 Postgres skip, including the GEMI provisional→official dedup, SPY 16:14:55 review, equity + crypto totals, BRK.B tape and throttle, disabled-link reconnect, and autopilot |Δ| and modeled-delta exclusion. Both audits passed 44 checks; the paper agent passed locally.
- Open: GEMI/BULL/FWDI rows need a real signed-in sync on Preview (SnapTrade history lags about a day; provisional rows cover the same day). The Paper desk practice gate still says "5–10% yield" because Practice has no IV Rank.
## 2026-12-14 · Claude · Real practice spot and ticker autocomplete
- Practice chains take spot from the delayed `market/tape` quote (OSCR showed a hashed $296.00 instead of ~$23.56). No spot means "Unable to fetch spot price for X", never an invented price. Paper uses session state for quote labels and symbol search, so a signed-in user no longer sees "Sign in for quotes". `public/symbols.json` (rebuild: `node scripts/build-symbol-directory.mjs`) holds 4.3k Nasdaq-screener stocks and 61 ETFs. It gives instant matches from 1 character, ranked exact ticker > ticker prefix > company name, merged with server search after 130 ms. It covers Finder, Overview, Chain, Watchlist and Ctrl+K. The company name shows beside the ticker in the price bar and review drawer.
- Unit tests cover the ranking (oscar→OSCR, apple→AAPL) and spot anchoring. Both audits run the Paper session check and Oscar→OSCR $23.56 with 0 px overflow at 1440 and 390. The local paper agent uses fixed fixture spots.
- Open: the directory is a snapshot, so newer listings rely on server search (signed in). The exchange tag shows Stock/ETF only, because the screener export has no exchange field.
## 2026-12-14 · Codex · IV-hist
- `cfc6295` persists daily IV30 in one Redis batch per overview, skips healthy SnapTrade authorization lookups and resumes Radar after throttling.
- Typecheck and build passed. Tests passed 308 with one Postgres skip. Both browser audits passed 43 checks and Paper reconciled at both sizes. Preview market probe returned 3,541 symbols.
- History-based IV Rank needs 20 prior observed trading days per ticker and a non-flat range. SnapTrade portal sign-in remains interactive. The health probe logged a pg SSL mode warning.
## 2026-12-14 · Claude · Market-wide CSP scan
- `0c72b12`, `e9696e2`. Wheel Radar → **Scan market** with Most active / Largest / Biggest movers. `GET /api/market/screener` reads the Nasdaq screener (3,541 stocks, small cap and up, cached 10 min). It keeps names priced $5+ with $10M+ daily dollar volume, drops preferreds, notes, warrants and units, applies a price cap of unreserved cash ÷ 100 (Paper: buying power ÷ 100) and returns the top 40. The client drops a *known* IV Rank outside 30–70 (unknown stays, same as the Radar gate). The Radar then scans 10 at a time with Scan next. Also fixed: the Radar IV Rank lookup sent up to 20 symbols to an endpoint capped at 10, so lists over 10 got no IV Rank.
- Typecheck and build passed, 302 tests passed and 1 skipped. Both audits passed 42 checks: screener cash cap, IVR gate in 10-symbol calls, an unknown IVR kept, batches of 10 + 1. The local agent passed at both widths. Preview `dpl_5y2u4EHeCuiHnMRHda6du4RMaBth` is on the [fixed alias](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#finder). The health probe reports `screenerUniverse: 3541` from Vercel, and the Preview audit passed 6 checks.
- Open — IV Rank history is kept in memory per serverless instance (`observeIv`), so real tickers almost always show IV Rank unknown and the 30–70 gate rarely applies. It needs persisted daily IV30 (Redis or Postgres). Live picks need the Robinhood local connector running during market hours, because server chains without API keys are delayed. Throughput is about 10 tickers/min under the 60 req/min tenant limit.
## 2026-12-14 · Claude · SnapTrade sync, #paper routing, P-qa automation
- `21f2915`. **SnapTrade root cause:** the SDK throws `SnaptradeError {status, responseBody}`, but `sdkCall` read axios's `response.data`, so every SnapTrade code and detail was dropped. Stale-user recovery never matched and the UI showed a bare "SnapTrade request failed". Preview logs: `POST /brokers/sync` returned 200 `{connected:false,accounts:[]}` because this tenant has no `broker_users` row, which wiped the view to Disconnected. Then `registerSnapTradeUser` returned 400 because `ol_<hash>` still exists at SnapTrade. Fixes: parse both error shapes and show `HTTP · code`. On 400 1010 "already exist", re-register with a suffixed id. A sync with no identity or a stale user fails with `reconnect`, and the UI keeps the cached holdings and shows Reconnect. `#paper`/`#finder`/`#chain` now route on load and on `hashchange` (Live clears `#paper`). Compare rolls shows the top 10 (nearest DTE, closest strike) with Show all. Existing short calls now deliver shares in Portfolio Impact concentration. The Robinhood connector was simply not running; its CORS and PNA preflight already passed for the alias.
- Typecheck and build passed, 300 tests passed and 1 skipped (new: SnaptradeError shape, multi-lot covered-call roll + close, Hold vs later R5/stale/expiry, zero-equity impact). Both local audits passed 41 checks each, adding failed-sync preservation, direct `/#paper` and double-click dismiss. The failed-sync check fails on the pre-fix `app.js`. `agent:paper-trade --local` passed at 1440 and 390: Needs Attention, Hold, put roll (95 choices, 10 shown), covered-call roll, both closes, with cash, reserve, realized and journal reconciled. Preview `dpl_7bAnaG2hTkLwG3YA2HecZWksk346` is on the [fixed alias](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper). The Preview audit passed 6 checks, `/#paper` was verified on the alias at both widths, and there were 0 runtime errors.
- Open — Reconnecting SnapTrade needs one signed-in Connect through the SnapTrade portal (interactive OAuth). The orphaned `ol_<hash>` SnapTrade user is left in place, not deleted. Why this tenant's `broker_users` row disappeared is unknown without a DB read. `npm run quotes:local` must be running on this PC for Robinhood quotes; it has no startup task.
## 2026-12-13 · Astra · Paper assignment and R5
- Manage can assign a short put, reserve the resulting lots for covered calls, and settle called-away shares. The journal separates stock P&L from both option credits.
- `7ffb1c4` passed typecheck and build. Tests had 282 passes and one Postgres skip. Both audits passed 39 checks each. Preview exercised 18 steps per width with zero runtime errors, including settlement, basis, rule pairs, journal and both R5 states. See [[research/03-paper-agent-ux-findings]].
- Assignments are user-triggered simulations even outside the money. The current market service has no dividend calendar. Enter a per-share cash dividend and ex-date in the roll tools to check a scenario.
## 2026-12-13 · Astra · Wheel Finder calendar and Radar
- Finder now opens with Radar in the header and an expiration strip above the verdicts. Select 45, 90, 180 or 365 days and toggle a week to filter both cards.
- `45c279d` passed typecheck and build, 278 tests passed and one Postgres check skipped. Both local audits passed 39 checks each. The Preview agent verified 6, 13, 26 and 52 modeled dates, both week reset controls and four paper put fills across desktop and mobile. See [[research/03-paper-agent-ux-findings]].
- The practice calendar is modeled. Available market dates depend on provider listings and access. The Robinhood local connector needs the updated code for dates past 45 days.
## Open issues
- **Reported $6,082 balance.** The old UI mixed estimates with synced equity. The literal was only in a test. Identifying a specific stored row or upstream cache requires the signed-in account. Sync now pulls SnapTrade. The header always shows the broker's own as-of time next to the app sync time, not only when stale. A separate broker refresh can incur charges and has not been requested.
- **Production gate.** Live intraday quote refresh is not yet verified in market hours. See [[02-Auth-and-Preview]].
- **SnapTrade code `0000`.** It is not documented, so the reset rule may be too broad (A4).
- **Preview sign-in.** Probed 2026-12-12 without a login: the alias `/api/auth/config` is configured with `appOrigin` = alias; Auth0 accepts the alias callback and lists it as a web origin; an invalid token gets 401; health shows DB, RLS and encryption OK. Raw deployment and branch URLs match the Open Preview Alias redirect. The failure is not reproduced; it needs the exact error text from a real attempt. Trusted origins stay alias-only.
- **npm audit:** 35 advisories in the `vercel` 69.1.0 devDependency tree (CLI only, never in the function bundle). Runtime `zod` 4.6.7 is not affected.
## 2026-12-14 · Codex · Preview brokerage and Paper hardening
- Disabled SnapTrade links reuse their authorization ID. Empty or pending syncs preserve snapshots. Direct Paper opens before Live data loads. Rolls rank by distance to 30 DTE then strike, with a reversible top-ten limit.
- Typecheck and build passed. Tests passed 305 with one database skip. Playwright launched local Chrome after raw CDP startup timed out. Both audits passed 42/42 and the local Paper agent reconciled four rolls and closes.
- Preview logs showed two sync 503s, a duplicate-user registration error and five successful syncs. No disabled token was confirmed. Repair used fixtures. Connector preflight passed on port 49176.
## 2026-12-14 · Claude · Phase 3 decision metrics and Portfolio Impact
- `5017197` (finishing Codex's uncommitted work) and `a1c383d`. Radar rows, mobile cards and the review drawer show holding-period return with DTE beside the 30-day yield, capital committed, spread and liquidity confidence, with Practice model labels. Portfolio Impact covers post-assignment concentration, all simultaneous put cash and −10%/−20% stress for the ticker. Paper stress stays separate from `stressShortPuts`, which never prices simulated quotes.
- Typecheck and build passed, 296 tests passed and 1 skipped. Both local audits passed 39 checks each. The local paper agent verified 4 fills with no findings. At 1440 and 390×844 there was 0 px overflow, and stress, put cash, rolls and closes matched hand math. Preview `dpl_kJEG6SH6vzKi1MNiDadQpMLpuDKz` (`a1c383d`) is on the [fixed alias](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#finder).
- Open — Stress covers the selected ticker only. The paper agent does not exercise rolls or the Needs Attention queue. Verify reported and last-close liquidity labels signed in on Preview.
## 2026-12-14 · Codex · Phase 2 paper management
- Added triggered alerts, exposure, buybacks and linked atomic rolls. Open option P&L uses the last ask.
- Typecheck and build passed, 290 tests passed and 1 skipped. Local 390×844 put and call rolls reconciled. Playwright startup recovered both audits with 39 checks each and the paper agent verified 4 fills. Check authorized quotes and manual dividend inputs on [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper).
## 2026-12-14 · Codex · Phase 1 polish D1-D4
- Changed FIFO payoff basis, live expiry, mobile scan focus, source tags and post-assignment guidance.
- Typecheck and build passed, 287 tests passed, 1 skipped. Playwright launch recovered Chrome startup timeouts, 39 checks per width passed and 4 local fills reconciled. Verify signed-in feeds on [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper).
## 2026-12-14 · Codex · Phase 1 contract review
- Changed — Radar, Finder and Chain share one paper review drawer with a payoff slider. Radar switches to cards below 640 px.
- Evidence — Typecheck and build passed, 285 tests passed, 0 failed, 1 skipped. Local Chrome via Playwright passed 39 checks per width after direct launch timeouts. Four paper fills reconciled and 390×844 Radar had 0 px overflow.
- Open — Verify authorized live and last-close handoffs on [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#finder) and test a physical phone.
## 2026-12-13 · Opus · Sticky tab bar and dismissible Market Snapshot
- The tab bar pins directly under the sticky header (at the top on phones, where the header scrolls away), and switching tabs returns to the top. A phone override declared before the base rule lost the cascade; it now comes after it.
- Market Snapshot starts closed and opens from a Watchlist ticker or the logo. It closes with ×, the active ticker again, a double-click, or Esc.
- The first × button reused the id `market-close` (already Prev. close), so the button showed the price. It is now `market-hide`, and audit:site fails on any duplicate id.
## 2026-12-13 · Opus · Paper / Finder / Chain tabs
- The signed-out stack is now 3 tabs (Paper Workspace, Wheel Finder, Chain & Builder), kept in the URL hash (#paper, #finder, #chain) so a refresh stays on the same tab.
- Option Chain and Inspect payoff go to Chain & Builder; ticker searches go to Wheel Finder; "Review paper trade" goes to Paper. Signed in, nothing changes.
- The paper agent switches tabs as it works. Its paper boundary check now tests that Paper is launched, not that it is visible.
## 2026-12-13 · Opus · One Wheel Finder view
- Removed the Guide / Chain & Greeks toggle and the full Greeks table from the Wheel Finder. The Option Chain view is the single place for the full chain and Greeks.
- Removed the remaining yield-target copy ("5–10% monthly target", "inside the 5–10% target") from the Best/Closest and Trap explanations.
- A roll's "Check quote" status now counts only quote and data problems, not the selling rules (delta, ITM, DTE, basis).
## 2026-12-13 · Opus · Beginner roll tools
- The ITM guardrail list and the roll comparator now share one accordion. It opens only when the user holds a short call on the ticker.
- The 6-row red warning wall and the per-row guardrail notes are replaced by one info tip; the red badge appears only for the selected call. The default is the held call, else the highest strike at or below spot.
- A one-sentence takeaway sits above a 5-column table ("FOMO point" is renamed Max Profit Price, with tooltips). Raw bid/ask, upside and annualized are behind "Show advanced numbers".
## 2026-12-13 · Opus · Paper empty start, last-close picks, IV Rank warning
- A fresh Paper account starts with $100,000 cash and no positions (no seeded shares or history). Practice puts work on any ticker; the Paper Scan covers SPY QQQ NVDA AAPL AMD.
- When the market is closed, a real-feed chain is scored at its last close and can be the pick or a Paper Put Ticket ("Market Closed · Last Close"). Simulated Paper rows skip the reported-quote checks ("Practice · Simulated Quote").
- An unknown IV Rank now warns ("regime unverified") instead of blocking, in the Builder, Radar and autopilot. The filter bar shows IV Rank 30–70; the trap copy drops "5% floor".
## 2026-12-13 · Opus · IV Rank 30–70 pick gate + repair call
- The Wheel pick now needs IV Rank 30–70, with score ≥ 65, |Δ| ≤ 0.30 and 1–45 DTE, in the Builder, Radar and server autopilot. When IV Rank is unknown or out of band, there is no pick and the reason is shown. The 30-day yield only feeds the score.
- Repair call: while shares are under water, a call strike may sit below the original basis down to basis − net premium (new Builder input). Paper practice keeps the 5–10% gate, labelled as such. The CSP scanner is unchanged.
- The autopilot now fetches the overview for every non-hedge intent so it gets IV Rank, and its message names the gated tickers.
## 2026-12-12 · Opus · Backtest v3 + Paper Wheel ship to Preview
- **Changed:** `d7dd616` calibrated `wheel_sim.py` (4.5% T-bill carry, IVR 30–70 band gate, ITM options run to assignment at 21 DTE, repair on every gate, PMCC LEAPS held 180→60 DTE; 10 × 1M cycles) → [[research/02-wheel-backtest-results]]. Took over from Astra and shipped Astra's Paper ledger; the live Wheel ranked table now shows "Feed · stock / option time" beside Score in both views (`wheelTerminal.js`, `tableSort.test.ts`, `audit-site.mjs`). **Evidence:** see the commit message and [[research/03-paper-agent-ux-findings]] for test, build and Preview paper-trade results. Backtest: IVR 30–70 + Core ETF 20% = +3.36% net CAGR; no trading combination beats 4.5% T-bills. **Open:** B-decide (band gate, repair call, ITM-to-assignment) is a user decision; the "Review at 21 DTE" alert wording is unchanged on purpose.
## 2026-12-12 · Astra · Paper Wheel Preview
- Radar and Builder feed a session-only paper ledger with collateral, per-trade alerts and a Trade Journal.
- Desktop and mobile each verified $100k cash, two modeled NVDA fills, two alert pairs and two journal entries. See [[research/03-paper-agent-ux-findings]].
- Reported market quotes require a separate authorized check. Live orders remain blocked.
## 2026-12-12 · Opus · $100k paper cash + Wheel backtest
- **Changed:** Paper Mode (`paperWorkspace.js` `PAPER_STARTING_CASH`) and Autopilot sample buying power start at $100,000.00 (was $32,750); $6,082 exists only in broker fixtures. New `scripts/backtest/wheel_sim.py` Monte Carlo (1M cycles in ~15 s) → `data/backtest-summary.json` + [[research/02-wheel-backtest-results]].
- **Evidence:** typecheck and build pass; tests 264 pass, 0 fail, 1 skip; audit:site and audit:mobile at 0 errors; `wheel_sim.py --self-test` ok; the no-edge put payoff matches BS within 0.05%. **Open:** backtest regimes are assumptions (B3); yield gate decision B1; seeded holdings still make net equity higher than $100k.
## 2026-12-12 · Astra · Preview paper discovery
- Added the [Playwright report](research/03-paper-agent-ux-findings.md) and `npm run agent:paper-trade`. Fixed 401s from signed-out market lookups and isolated ranked rows from the roll comparator. See `e79ec78` and `40f6380`.
- Two consecutive `qa_hunter` passes each completed typecheck, build, 264 passing tests, 0 failures, 1 Postgres skip, and 39 checks per viewport with zero errors. [Fixed alias](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) and [raw Preview](https://options-p4on0albk-kevinmontoya459-5762.vercel.app) each passed six signed-out checks.
- Preview showed $32,750 cash and $168,184.40 net. Each width screened 2,940 rows across five tickers. No eligible trades, alert pairs or journal writes. Only separate offline fixtures exercised successful fills. No broker login, live execution or production deployment.
## 2026-12-12 · Opus · R4 Wheel Radar
- **Changed:** a Wheel Radar panel scans up to 20 tickers (2 at a time) with the same `scanWheelDates` + `wheelDecision` and ranks in-target puts by 30-day yield. Only a live match inside its 2-minute window is a pick; it re-ranks when that window closes. Stale, partial, failed and rate-limited tickers are "not ranked". A rate limit stops new tickers. Analysis only.
- **Evidence:** typecheck and build pass; tests 259 pass, 0 fail, 1 skip (new `wheel-radar.test.ts`); audit:site and audit:mobile at 0 errors, with a fresh ticker as the pick and a 5-minute-old one not ranked. **Open:** a full 20-ticker scan is about 200 chain requests; behaviour under the real feed's limits is unmeasured. The watchlist is not saved between visits.
## 2026-12-12 · Opus · R2 management alerts
- **Changed:** short options in Portfolio get **Manage**, which prefills a 50% take-profit rule (entry = average cost per share; a value over 20x the current mark is left blank) and adds a server 21 DTE rule without duplicates. The take-profit check now needs a live chain and contract quote under 2 minutes old, judged after the fetch. Delayed or stale data reads as unavailable.
- **Evidence:** typecheck and build pass; tests 253 pass, 0 fail, 1 skip (new `marketAlerts.test.ts`); audit:site and audit:mobile at 0 errors, with the Manage prefill and focus checked in the browser. **Open:** the take-profit rule lives in browser storage while the 21 DTE rule is on the server (they don't sync across devices); whether SnapTrade's option `cost_basis` is per share or per contract is unconfirmed on live data.
## 2026-12-12 · Opus · R3 IV context strip
- **Changed:** the Wheel card shows overview IV Rank, IV Percentile and IV30 vs HV30 with the source label (a short history is flagged), plus ATM IV term structure across the scanned 1–45 DTE chains with an SVG sparkline and an inversion flag (front > back × 1.05). Display only. Close reviews use the review clock and omit today's IV rank.
- **Evidence:** typecheck and build pass; tests 250 pass, 0 fail, 1 skip; audit:site and audit:mobile at 0 errors, with the strip and term structure checked in the browser. **Open:** no inversion check needs a minimum DTE span between front and back; the ATM IV uses the nearest strike that reports an IV, without a quote-quality filter.
## 2026-12-12 · Opus · R1 expected move + queue clear
- **Changed:** Wheel ranked table gains a sortable "Move (1σ)" column (strike distance in expected moves, ATM IV per expiry, display only) with an inside-move marker; server feeds use one `liveTime` window (2 min back, 5 s forward); journal keeps loaded pages after edits, computes the summary on first pages only, and disables Load more while busy; A8 migration written.
- **Evidence:** typecheck and build pass; tests 248 pass, 0 fail, 1 skip; audit:site and audit:mobile at 0 errors, with new Move-column browser assertions.
- **Open:** apply A8 with `npm run db:migrate`; Opus review item still needs a signed-in session in market hours.
## 2026-12-12 · Opus · Astra handover and stabilization
- **Changed:** committed Astra's account header, synced USD net liquidity (`syncedUsd`) and Wheel/CSP freshness work. Added a 5 s clock-skew tolerance (`CLOCK_SKEW_MS`) shared by `quotesFresh` and `csp.js`; the header always shows the broker as-of time; `syncedUsd` is null-safe on positions; `vercel` devDependency bumped to 69.1.0; Tier-1 rule restored in `CLAUDE.md`/`AGENTS.md`.
- **Evidence:** typecheck and build pass; tests 246 pass, 0 fail, 1 skip; audit:site and audit:mobile at 0 errors.
- **Open:** SnapTrade broker refresh (A1b) waits on the plan tier; the Preview origin is hard-coded in `public/app.js:30` (check before production).
## 2026-12-12 · Opus · vault and handoff system
- **Changed:** tiered `CLAUDE.md`/`AGENTS.md` (identical); vault notes 00–05; `templates/`; research notes 01–02.
- **Evidence:** every note is under 120 lines; both agent files are 47 lines and byte-identical.
- The shared review queue is in [[05-Handoff-Queue]].
## 2026-12-12 · Opus · review fixes `c8971ad`, `45e8aee`
- **Changed:** narrow SnapTrade auto-reset; journal keyset paging, `source` filter and full-history SQL summary; `journal_source_shape` validated in Neon; the audit waits for journal requests to settle.
- **Evidence:** typecheck, test (242 pass, 1 skip needing `TEST_DATABASE_URL`) and build pass; audit:site and audit:mobile at 0 errors; Preview `options-giry57xyz` is aliased.
- **Open:** the Postgres journal test is unexercised; Vercel CLI pin is 44.2.10 but 47.2.2 or later is required.
## 2026-12-12 · Astra · Wheel and journal `a710ea2` … `ccdd06d`
- **Changed:** trade journal auto-tracking; Wheel polish; sortable ranked columns; the 2-minute gate holds after a failed refresh; SnapTrade stale-credential recovery.
- **Evidence:** desktop and mobile audits extended to every workspace tab.
- **Open:** Preview sign-in failure under investigation, and the $6,082 balance above.
