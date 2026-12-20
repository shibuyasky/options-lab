---
title: 04-Known-Issues-and-Changelog
updated: 2026-12-20
owner: shared
tags: [options-lab, changelog]
---
# Known issues and changelog
[[00-Home]] · [[05-Handoff-Queue]] · [[03-Wheel-Invariants]]
Newest first. Each sprint gets **3 lines**: *what changed (commits)* · *evidence* · *open items*. Use [[templates/compound-checklist]].
## 2026-12-20 · Claude · Live and self-service brokerage for every account
- `c7af801`, `f8c0fe8`. Each username account has its own workspace (`012_member_brokers.sql`), SnapTrade link (`user_broker_connections`) and `/api/broker/*` routes. Members stay on free delayed feeds and cannot reach the owner's alert channels. Disconnect clears the link and holdings.
- 443 tests passed, 4 skipped; 6 of 6 on PostgreSQL 16, including cross-account isolation. Both audits, `qa:full` at five widths, 337 account checks and the paper agent passed. Preview `options-10ftd1wfq` linked and unlinked a real SnapTrade user. Production is `options-52qmbzozr`.
- Open: **production cannot link a brokerage.** SnapTrade answers "Invalid clientId provided" to its `SNAPTRADE_CLIENT_ID`. `/api/health` still says `snaptrade: ok`, because its probe does not check the key. Owner variables are unset.
## 2026-12-20 · Claude · Public site, owner-only Live, saved Paper accounts
- `3cf37e3`. Live routes need the owner account and the Auth0 session (401 signed out, 403 member). Visitors get five front tabs on delayed public data. `app_user_state` keeps each account's Paper trades and watchlist. Expired Paper contracts can be settled.
- 441 tests passed, 3 skipped; 4 of 4 on PostgreSQL 16. Both audits, `qa:full` at five widths, 237 account checks and the paper agent passed. [Production](https://options-lab-one.vercel.app) `options-bgtiu0xed` passed 69 checks in a clean browser. Preview is `options-6dw237947`.
- Open: `OWNER_USERNAMES` and `OWNER_SIGNUP_CODE` are unset, so Live is closed to everyone. No password reset or email check. Live on production is unchecked. See [[research/latest-change-report]].
## 2026-12-19 · Claude · User accounts and owner list
- `308cd57`. Username accounts in `app_users` and `app_sessions`, separate from Auth0. Owner-only **Users (Owner)** tab at `#admin-users`. Members get 401 from every workspace route, and signing in as one revokes a Live session in the same browser. Names in `OWNER_USERNAMES` need `OWNER_SIGNUP_CODE` to register.
- 437 tests passed, 3 skipped. PostgreSQL 16 account and backend tests passed. `qa:full` passed at five widths plus 129 account checks, both audits passed 59, and the paper agent passed. Preview `options-nz2qupx6z` was checked by API only. No real account has been created there.
## 2026-12-19 · Claude · Leaderboard front tab
- `3641b0a`. Leaderboard is the second front tab outside Live and second in the Live sidebar, above AI Portfolio Insights. One button per layout: the Paper inner tab and the sign-in card button are gone. Both modes use `#leaderboard`, and sort, filters and page survive tab changes. Old `#paper/leaderboard` links redirect. Leaving the tab closes its Review dialog.
- Typecheck and build passed, 434 tests passed and 3 skipped. Both audits 59 checks, `qa:full` 60 checks at five widths, and the paper agent passed. Preview `options-9m3x29z5l` is on the fixed alias; its page was checked by HTTP only.
## 2026-12-19 · Codex, Claude · Weekly Leaderboard, shared account state, rolls and Paper accounting `50cf53c`
- Added the Leaderboard tab in Paper and Live, one account state, Needs Attention, roll review and stress. Fixed broker share coverage, journal P&L, the Paper profit pool (call profit is sweepable only after the shares leave), archive access for the restricted database role, and phone, 1024 and 1280 px layouts.
- [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#leaderboard) ready. Typecheck and build passed. 434 tests passed, 3 PostgreSQL skips; the Leaderboard one passed separately on a disposable PostgreSQL 16. Desktop and mobile 59 checks each, full QA 60 at each of five widths, zero errors. Paper agent reconciled. Live-trade 118 and FIGR 37 checks, 0 issues.
- Open: the archive holds the week of Dec 14, but weekday refreshes need a GitHub secret. Stored journal option rows were checked and are correct. Not checked signed in. See [[research/latest-change-report]].

## 2026-12-17 · Claude · Price negotiator, live trade stats, live-trade agent `6e56018`
- Added `spreadNegotiator.ts` with a browser copy, a limit-price strip in the Review Ticket, Scanner and Strategy Builder, a Target / Bid pricing toggle, Paper fills at the chosen limit, and a Stats drawer from Overview, Wheel Ledger, Journal and `?inspectTrade=`. Ranking stays on the bid. The two watch agents share `watch-kit.mjs`.
- Typecheck and build passed. 416 tests passed, two Postgres skips. Desktop and mobile 55 checks each, full QA 56 at each of four widths, zero errors. The paper agent reconciled. The live-trade agent had 0 issues in 87 checks on real quotes with a made-up account. Built on Codex's Strategy Builder (`ac56180`). Review fixed a contract name in signed-in reports, share cost borrowed from another account, and 0% yields on contracts without a bid.
- Open: not run against a signed-in account. Fill odds are a rule of thumb. The broker sends no quote from the fill, so execution edge uses the quote now.
## 2026-12-17 · Codex · Strategy Builder and FIGR review `ac56180`
- Completed Claude’s Top Picks, Strike Ladder and Payoff & Compare. Research-only estimates stay separate from strict Wheel picks, plans, rolls and fills. Fixed stale timers, ETF close checks and uncovered reviews.
- [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) · Typecheck and build passed, 398 tests passed, 2 PostgreSQL skips. Site/mobile 53 each, full QA 54 per width, no errors. Four simulated fills reconciled. See [[research/latest-change-report]].
- The FIGR run passed 35 checks with a mock account. Zero default scanner matches meant five steps were skipped. Verify signed-in accounts and delivery separately. See [[research/figr-visual-agent-audit]].
## 2026-12-17 · Claude · Watchable FIGR agent and Scanner fixes `1fb309e`
- Added `agent:watch-figr` (visible cursor, click ripples, HUD, 11 steps). `Relax Filters` had been writing a 0.80 delta that stayed for later scans; it now never touches the cap. The header and Scanner share one total, negative cash reads Margin Debit, the account strip is one line, zero-capacity cards say `Est. credit (1x)`, and the cards and table start fit at 1440×900.
- Typecheck and build passed. 392 tests passed, two Postgres skips. Desktop and mobile 51 checks each, full QA 52 at each of four widths, zero errors. The paper agent reconciled. The agent went from 9 issues to 0 on real FIGR quotes. See [[research/figr-visual-agent-audit]].
- Open: the agent has not run against a signed-in Preview. Google may refuse sign-in inside an automated browser.
## 2026-12-17 · Claude · Options Scanner table fits one screen
- Seven columns replace sixteen. The feed and time show once above the table, the Verdict text wall is now a four-card Contract Details drawer, and tables narrower than 820px become cards.
- Typecheck and build passed. 391 tests passed, two Postgres skips. Desktop and mobile 51 checks each, full QA 52 at each of four widths, zero errors. The paper agent reconciled. The audits now fail on sideways scroll, repeated quote pills, ranking jargon or clipped pills at 1280×800, 1440×900, 1920×1080 and 390×844. See [[research/latest-change-report]].
- Open: the signed-in Preview check in `Scan-live` still applies. Spread, OI, volume, IV and breakeven are no longer sortable.
## 2026-12-17 · Claude · Options Scanner repair and portfolio-first redesign
- Root cause: Cboe, the only chain feed on Preview, now redirects every ticker to a host that answers 403, so every scan failed, not only FIGR. Added Yahoo with cookie and crumb ahead of it, distinct outage and filter messages, fuzzy ticker chips, a 0.40 default delta, account balances, portfolio import, Top Picks and a two-contract comparison.
- Typecheck and build passed. 389 tests passed, two Postgres skips. Desktop and mobile 50 checks each, full QA 51 at each of four widths, zero errors. The paper agent reconciled. Real FIGR, SPY, NVDA and BRK.B chains ranked locally through Yahoo. See [[research/latest-change-report]].
- Open: Cboe also fed IV Rank, IV30 and HV30, so those can show as unavailable. Preview has no Tradier key, so chains are delayed. Yahoo gives no greeks or time per option quote. Signed-in Preview scans still need a check.
## 2026-12-17 · Codex · Covered Call Opportunities · Today `1c7fd4f`
- Added Live and Paper cards, WAIT groups, session toasts, quantity-aware review and ticker-specific repair limits. Hardened duplicate delivery protection.
- [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) ready. Typecheck and build passed. Tests passed 377, skipped 2. Desktop, mobile and full QA had zero errors. Four simulated fills reconciled. See [[research/latest-change-report]].
- Background delivery is off. Verify real feeds, browser permission, provider delivery and PostgreSQL separately.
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
## Open issues
- **Reported $6,082 balance.** The old UI mixed estimates with synced equity. The literal was only in a test. Identifying a specific stored row or upstream cache requires the signed-in account. Sync now pulls SnapTrade. The header always shows the broker's own as-of time next to the app sync time, not only when stale. A separate broker refresh can incur charges and has not been requested.
- **Production gate.** Live intraday quote refresh is not yet verified in market hours. See [[02-Auth-and-Preview]].
- **SnapTrade code `0000`.** It is not documented, so the reset rule may be too broad (A4).
- **Preview sign-in.** Probed 2026-12-12 without a login: the alias `/api/auth/config` is configured with `appOrigin` = alias; Auth0 accepts the alias callback and lists it as a web origin; an invalid token gets 401; health shows DB, RLS and encryption OK. Raw deployment and branch URLs match the Open Preview Alias redirect. The failure is not reproduced; it needs the exact error text from a real attempt. Trusted origins stay alias-only.
- **npm audit:** 35 advisories in the `vercel` 69.1.0 devDependency tree (CLI only, never in the function bundle). Runtime `zod` 4.6.7 is not affected.
Paper review, management and brokerage hardening are in [[research/2026-12-14-paper-changelog]]. Earlier entries in [[research/09-2026-12-13-changelog]].
