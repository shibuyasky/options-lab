---
title: 04-Known-Issues-and-Changelog
updated: 2026-12-17
owner: shared
tags: [options-lab, changelog]
---
# Known issues and changelog
[[00-Home]] · [[05-Handoff-Queue]] · [[03-Wheel-Invariants]]
Newest first. Each sprint gets **3 lines**: *what changed (commits)* · *evidence* · *open items*. Use [[templates/compound-checklist]].
## 2026-12-17 · Claude · Covered calls ranked by capital efficiency
- Owner decision: Paper no longer requires 5% per 30 days on covered calls. Signals rank fillable calls by return per 30 days. Puts, the 10% cap, score ≥ 65, delta, liquidity and cost-basis rules are unchanged.
- Typecheck and build passed, 374 tests passed with two Postgres skips, desktop, mobile and full QA had zero errors, the paper agent reconciled. On Preview a COIN call at 4.89% per 30 days filled in Paper at 1440 and 390 px.
- Open: the score still rejects liquid calls under about 3.1% per 30 days. The Finder still picks one ticket per ticker by score.
## 2026-12-17 · Claude · Covered Call signals
- Added the "Open Covered Call Today" banner, header bell, watch settings, email/ntfy/webhook delivery, a daily Vercel cron and a 30-minute GitHub Actions check. Browser and server share `ccSignals.js`. The Astra draft patch was not recoverable (no stash, unreachable object or GitHub event), so this was built from the request. Sign-in now always asks for the account.
- Typecheck and build passed. 373 tests passed, two Postgres skips (passed on a throwaway PG16, along with the migration). Desktop and mobile: 49 checks each, full QA 200 checks, zero errors. The paper agent reconciled. See [[research/latest-change-report]].
- Open: run `npm run db:migrate` and set the secrets before relying on background alerts. The job reads `ALERT_CC_TICKERS`, not synced holdings (RLS).
## 2026-12-16 · Codex · Paper desk
- Replaced stacked cards with five Paper tabs, integrated stock and option tickets, source recovery, a profit planner and journal CSV. Added the permanent handoff rule in both agent guides.
- 357 tests passed with two PostgreSQL skips. Desktop and mobile each reported 48 checks without errors. Full QA reported zero errors in 196 checks. See [[research/latest-change-report]] for trading evidence.
- Verify signed-in market-hours quotes and expiry management separately. Sample allocations cannot fund trades. Orders are simulated and reset on reload.

## 2026-12-16 · Codex · Astra
- Integrated through c488eb7. Added account controls, stock and spread accounting, chart overlays and responsive audits. See [[research/08-astra-revamp-and-qa-report]].
- 355 tests passed, two Postgres skips. Desktop/mobile passed 48 each, full QA 196 checks with zero reported errors. Local agent reconciled four journal entries.
- Open items include signed-in quotes, variable Inter, distribution accounting, automatic spread expiry and Neon TLS.
## 2026-12-16 · Claude · Chart color and framing
- Candle palettes: Vivid (default, #00E599/#FF3B69), Hollow and Classic, set by a persisted `Colors` toggle (`options-tv-palette`). Heikin Ashi, OHLC bars, line/area (2.5px, emerald gradient) and volume (35% tint) follow the palette. The canvas has a #080E18→#050911 gradient with 6% grid lines, and O/H/L/C/Δ in the HUD are tinted by direction.
- Framing: rightOffset 8, barSpacing 10 (min 4), and loads over 110 bars open on the latest 110. Main scale margins are .12/.22. S&R lines are 38% translucent with dark-tinted axis badges; only the live price badge is solid (colored by the day's change). `detectSupportResistance(..., {near})` prefers levels within ±18% of the visible window and falls back to all levels. The Market Snapshot card is up to 1440px wide, with a 460/320px canvas.
- Limit: Lightweight Charts draws 1px borders only, so Hollow candles use a 1px outline, not the requested 1.5px. Both audits: 48 checks, 0 errors. 351 tests passed. Paper desk work is parked in stash `claude-paper-desk-wip-20261216`.
## 2026-12-16 · Claude · Typography
- Inter 400/500/600 (Fontsource 5.3.2, latin subset, OFL in `public/fonts/Inter-OFL.txt`) is self-hosted from `public/fonts/`. Google Fonts and JetBrains Mono are gone, and the CSP drops `fonts.googleapis.com`/`fonts.gstatic.com`. Numbers use `--num` (Inter, `tnum`/`lnum`, `zero` off); `--code` monospace is only for `kbd`. Weights max out at 600 with `font-synthesis-weight: none`. Muted text is #94a3b8, ink #f1f5f9.
- The root font is 14px, so the 12px floor is `.86rem` (not `.75rem`). 99 smaller sizes were raised, and `small` has a floor. The journal sort tap target is now a real 36px.
- `renderCheck` now fails any screen where Inter isn't loaded, text ≤14px has weight ≥700, text is under 12px, or monospace appears outside `kbd`/`code`. Both audits ran 48 checks with 0 errors; 350 tests passed; the paper agent passed. Not done: retuning uppercase letter-spacing (still .08–.11em).
## 2026-12-16 · Claude · TradingView price charts
- `GET market/chart` (9 intervals, clamped ranges, BRK.B→BRK-B, 15 s/60 s/5 min cache, ascending unique epoch seconds, malformed OHLC rows dropped, close-only never gets wicks). Lightweight Charts v5.4.0 vendored. Market Snapshot (1180 px, 420/300 px canvas) and the backtester (`Equity Curve | Underlying Chart`) share `tradingChart.js`. It provides Candles, Heikin Ashi, OHLC Bars, Line and Area, S&R price lines, Paper trade markers and strike/BE lines, EMA 20/50, session VWAP, a volume pane, Magnet, Measure (or Shift+click), a Reset button and range buttons that pick a fitting interval. Double-clicks inside the chart never close the card.
- `audit:site`/`audit:mobile` now serve the production CSP locally and fail on CSP log entries. A real pointer moves the crosshair HUD, and the audit cycles intervals, types and overlays, checks that the price pane stays on top, and confirms a Paper fill becomes a marker (48 checks per viewport). Fixed during QA: removing the main series first made v5 promote the volume pane, which left a blank chart. 350 tests passed, 2 skipped. The paper agent passed with 2 fills per width.
- Open: Live-mode journal markers are not wired (Paper only). Payoff-chart S&R markers were skipped. Rolls, assignments and closes are marked at midday of their date because the ledger stores only dates. No physical-phone check of pinch zoom.
## 2026-12-16 · Claude · Paper tickets layout
- Paper workspace widened to 100rem (matches Finder). Each ticket is one nowrap numeric row (`Term / 30d`, Delta with a `modeled` tag, `Source` pill plus one ET time) and a full-width chip strip (IV Rank / practice gate, capital committed, spread, liquidity, concentration warning, Portfolio Impact), with no repeated DTE, 30d or score. `feedTimes` (`wheelTerminal.js`) shows one time, or `stock → option` when they differ. It is shared by the Wheel ranked `Source` column and the review drawer. Exact ISO times stay in `title` and `data-as-of`/`data-option-time`.
- `audit:site`/`audit:mobile` add a Paper tickets step: zero page, card, scroll and strip overflow, no raw ISO in ticket rows, desktop cells ≤ 90 px, Review trade and Portfolio Impact inside the card and hit-testable (46 checks per viewport). Typecheck, `npm test`, build and `agent:paper-trade -- --local` (2 fills per width) passed.
- Open: ticket rows show `Dec 18` without the year (Paper is ≤ 45 DTE). Management and journal keep the ISO date. No physical-phone check.
## 2026-12-15 · Codex · Post-audit hardening
- Gated polling, throttled Radar exclusions, shared session hours, partial USD coverage, shared Paper marks and review checks.
- Local verification passed after correcting a typed fixture and Git report access. 341 passed, 2 optional database tests skipped, 45 checks per viewport, 4 Paper fills with fault checks.
- Before promoting to main, update Vercel `APP_DATABASE_URL` and `AUTH_DATABASE_URL` from `sslmode=require` to `sslmode=verify-full` and test both connections. Verify the origin near `public/app.js:30` (currently `previewOrigin` at line 37) against the fixed Preview alias.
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
Earlier entries in [[research/08-2026-12-12-changelog]].
