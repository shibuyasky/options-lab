---
title: Paper review and management history
updated: 2026-12-21
tags: [options-lab, archive]
---
[[../04-Known-Issues-and-Changelog]]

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

## 2026-12-14 · Codex · IV-hist
- `cfc6295` persists daily IV30 in one Redis batch per overview, skips healthy SnapTrade authorization lookups and resumes Radar after throttling.
- Typecheck and build passed. Tests passed 308 with one Postgres skip. Both browser audits passed 43 checks and Paper reconciled at both sizes. Preview market probe returned 3,541 symbols.
- History-based IV Rank needs 20 prior observed trading days per ticker and a non-flat range. SnapTrade portal sign-in remains interactive. The health probe logged a pg SSL mode warning.

## 2026-12-16 · Claude · TradingView price charts
- `GET market/chart` (9 intervals, clamped ranges, BRK.B→BRK-B, 15 s/60 s/5 min cache, ascending unique epoch seconds, malformed OHLC rows dropped, close-only never gets wicks). Lightweight Charts v5.4.0 vendored. Market Snapshot (1180 px, 420/300 px canvas) and the backtester (`Equity Curve | Underlying Chart`) share `tradingChart.js`. It provides Candles, Heikin Ashi, OHLC Bars, Line and Area, S&R price lines, Paper trade markers and strike/BE lines, EMA 20/50, session VWAP, a volume pane, Magnet, Measure (or Shift+click), a Reset button and range buttons that pick a fitting interval. Double-clicks inside the chart never close the card.
- `audit:site`/`audit:mobile` now serve the production CSP locally and fail on CSP log entries. A real pointer moves the crosshair HUD, and the audit cycles intervals, types and overlays, checks that the price pane stays on top, and confirms a Paper fill becomes a marker (48 checks per viewport). Fixed during QA: removing the main series first made v5 promote the volume pane, which left a blank chart. 350 tests passed, 2 skipped. The paper agent passed with 2 fills per width.
- Open: Live-mode journal markers are not wired (Paper only). Payoff-chart S&R markers were skipped. Rolls, assignments and closes are marked at midday of their date because the ledger stores only dates. No physical-phone check of pinch zoom.
## 2026-12-16 · Claude · Paper tickets layout
- Paper workspace widened to 100rem (matches Finder). Each ticket is one nowrap numeric row (`Term / 30d`, Delta with a `modeled` tag, `Source` pill plus one ET time) and a full-width chip strip (IV Rank / practice gate, capital committed, spread, liquidity, concentration warning, Portfolio Impact), with no repeated DTE, 30d or score. `feedTimes` (`wheelTerminal.js`) shows one time, or `stock → option` when they differ. It is shared by the Wheel ranked `Source` column and the review drawer. Exact ISO times stay in `title` and `data-as-of`/`data-option-time`.
- `audit:site`/`audit:mobile` add a Paper tickets step: zero page, card, scroll and strip overflow, no raw ISO in ticket rows, desktop cells ≤ 90 px, Review trade and Portfolio Impact inside the card and hit-testable (46 checks per viewport). Typecheck, `npm test`, build and `agent:paper-trade -- --local` (2 fills per width) passed.
- Open: ticket rows show `Dec 18` without the year (Paper is ≤ 45 DTE). Management and journal keep the ISO date. No physical-phone check.
