---
title: 01-Architecture
updated: 2026-12-25
owner: shared
tags: [options-lab, architecture]
---

# Architecture
The Paper workspace delegates settlement to `public/paperLedger.js`. It stores cents, reserves assigned lots for each covered call, and marks a ticker at the latest session spot, falling back to the newest assignment quote. Open options carry their entry credit as a liability. Effective basis includes the put credit. The journal measures stock P&L against the unadjusted acquisition strike before adding both credits once. Assignments are manual, session-only events.
The session-local Paper Wheel uses `paperDesk.js` for Radar, Builder review, alerts and the journal. `paperWorkspace.js` accounts for cash, reserved collateral and share lots. Practice uses `chainData.js` with a shared per-symbol spot, source, asOf and retrievedAt. The session optionQuotes flag enables live option polling. Provider attempts log timing, outcome, cache hits and retries without symbols or account data. The optional reported source reads authorized chains through the existing GET path and rejects simulated fallback. Paper fills never call an order API. Rescan to evaluate local alerts. Leaving the workspace resets the session.
[[00-Home]] · [[02-Auth-and-Preview]] · [[03-Wheel-Invariants]] · details in `docs/ARCHITECTURE.md`

## Wheel engine workspace
The Node app imports the TypeScript source in packages/wheel-engine through the existing service entry points. The workspace emits ESM and declarations for consumers. Broker normalization, account separation, journal writes and database access stay in the app. Browser session rules remain standalone, with an automated parity test. See [the package API](../../packages/wheel-engine/README.md).

## Request flow
`public/` (Vanilla ES modules, no bundler) → `fetch('/api/…')` → `api/[...route].ts` → `src/api-input.ts` (validation) + `src/rate-limit.ts` → `src/services/*` → Neon Postgres

## Frontend (`public/`)
| Area | Files |
|---|---|
| Shell, live sync, header | `index.html`, `app.js`, `mobileShell.js`, `mobile.css`, `liveMode.js`, `terminal.js` |
| Portfolio | `accountState.js` selects USD balances, debit, coverage and short exposure for the header, Overview, Scanner, Builder and Ledger. `accountAttention.js` checks fresh buybacks, strike risk and expiry. See `portfolioOverview.js`, `portfolioMarks.js`, `portfolioInsights.js`. |
| Chain + Wheel | `components/optionStrategyLab.js` coordinates quotes, holdings and reviews. `wheelTerminal.js` switches Top Picks, `strikeLadder.js` and Payoff & Compare (`contractCompare.js`). `wheelSearch.js` keeps review-only research separate from strict Wheel decisions. See also `optionChainTable.js`, `wheelScore.js` and `optionMath.js`. |
| Options Scanner | `csp.js` (ranking, diagnosis, quote badge), `cspWorkspace.js` (UI, shared with Research), `scannerReview.js` (Contract Details drawer, status pill, plain-English takeaway), `scannerPortfolio.js` (account labels, CC/CSP sizing, position text), `tickerChips.js` (multi-ticker field) |
| Journal, alerts | `workspaceTabs.js`, `marketAlerts.js` |
| Covered Call signals | `components/ccSignals.js` shares rules with the server. `components/notificationCenter.js` renders the Live and Paper cards, bell and session toast. Daily snoozes are local to this browser. |
| Wheel cycles | `wheelTracker.js`, `components/wheelLadder.js` and Import / Sync in Wheel Ledger. |
| Tickets (paper) | `tradeTicket.js`, `ticketPreview.js`, `components/stagedGuardrail.js` |
| Builder and analysis | `strategyBuilder.js`, `autopilot.js` in AI Portfolio Insights, `backtestChart.js`. Ctrl+K in `app.js` routes tickers and workspace actions. |
| Strategy and coverage | `src/services/strategyClassifier.ts` exports the shared `public/lib/strategyLabel.js` classifier. `components/strategyHeader.js` uses unlocked lots and unreserved cash for the current quantity. Labels never authorize a fill. |
| Quote review | `components/priceNegotiator.js` uses `spreadNegotiator.js` in sync with the TS service. `contractReview.js`, `portfolioImpact.js` and `eventGuard.js` calculate stress and event warnings. `components/tradeStatsDrawer.js` previews rolls. Only `paperManagement.js` can confirm simulated rolls. |
| Shell, portfolio and ladder styles | `styles.css`, `autopilot.css`, `components/optionStrategyLab.css` |

## UI routes under `/api/`
- Sync now uses POST `brokers/sync` and applies its response immediately. Disabled authorizations, empty investment lists and pending balances or positions fail before replacing snapshots. GET `portfolio` reads the tenant snapshot. Both use `portfolioAnalytics.ts → syncedUsd`. GET `portfolio/telemetry` adds risk analytics. Keep market estimates separate from synced net equity.
- Use the oldest USD sync, balance and position timestamps. Flag provider lag after ten minutes or if unknown. Reserve short puts at strike × size × quantity within each account. Sum nonnegative unreserved cash.
- GET `wheel` reads imported transactions, POST imports and PATCH changes tracking. Header metrics count tracked USD cycles and net premiums on cycles closed within 30 days. On mismatch, suppress realized premium and use known short contract counts for activity. A connected, empty ledger contributes zero premium.
- Scanner and Research use GET `market/chain`, `market/overview` and `market/symbols`. Insights use POST `analysis/portfolio` and `analysis/autopilot`.
- Price charts use GET `market/chart?symbol&interval&range` (`src/services/equityChart.ts`): 9 intervals (1m–1mo), ranges clamped to each interval's span, Yahoo v8 (1h bars grouped into 4h) or Alpaca SIP bars, UTC epoch-second bars. Public per-IP like `market/tape` (throttled before validation); with Alpaca it needs a signed-in allowed tenant. The client is `public/components/tradingChart.js` on TradingView Lightweight Charts v5, vendored at `public/vendor/lightweight-charts.mjs` (Apache-2.0, license beside it) and served from `'self'`; pure math in `chartLevels.js`.
- Trade Guardrails uses GET/POST `trades/proposals`. See GET `risk/status`. Other tools use `strategies`, `journal`, `alerts` and POST `backtest`.
- Covered Call alerts use GET `alerts/status` (booleans only) and POST `alerts/test` (3 per 10 minutes across all accounts), both signed in. GET `cron/covered-call-watch` needs `Authorization: Bearer $CRON_SECRET` and returns counts only, because GitHub Actions logs of this repository are public.

## Weekly market leaderboard
- Both public reads share an independent 600/minute per-IP budget. The page already includes the archive list. A bounded in-process cache shares a pending read per week and strategy before filtering, sorting and pagination. Active pages and week lists use 30s shared caching plus 120s stale revalidation. Explicit settled pages use 300s plus 600s. Settled pages default to 50 via HTTP, with the UI explicitly requesting 20 or 50.
- Each view uses `public/lib/safeFetch.js` to cancel superseded reads and guard state updates. Leaderboard retains the previous table, caches query results for 60s or 10 minutes for explicit settled weeks, and retries a transient read once. Journal and Ledger writes remain serialized.
- Public GET `/api/leaderboard` and `/api/leaderboard/weeks` serve shared research. POST `/api/leaderboard/refresh` requires the cron bearer or a rate-limited admin session with the registered origin. It has a short scan budget.
- `leaderboardStore.ts` initializes `weekly_leaderboard_snapshots` and `weekly_leaderboard_entries` when they are missing, which needs the owner's `DATABASE_URL`, and grants `options_lab_runtime` access. The deployed app falls back to `APP_DATABASE_URL`, whose role cannot create tables. Until the owner has run it once, Preview serves a short live scan per server instance. One transaction replaces both current New York week rankings. Prior weeks are read-only. Local JSON is ignored by Git and ephemeral on Vercel.
- Set the owner `DATABASE_URL` as a GitHub Actions secret only. Vercel Preview needs no new variable. The default branch runs the weekday worker on the schedule in `.github/workflows/leaderboard-refresh.yml`. An authorized manual dispatch can run the worker on a selected ref. A Preview deploy alone cannot replace the stored rankings. Without a database it skips Actions writes. No Vercel schedule changes.
- Active pages return `expirations` across the current ranking before pagination. The `expiry`, `minDte` and `maxDte` filters also scope live quote requests. A full scan paces per host, while a short scan can return partial results. See [[03-Wheel-Invariants]] for selection rules.
- A week is `active` until its last session closes (Thursday in a Good Friday or Christmas week), then live picks move to the next week. The first capture taken while the market is open is copied to ranks above 1000 and frozen. `leaderboardSettlement.ts` scores those rows, saves `summary_stats_json` for all of them, and keeps the top 50 winners per strategy.
- `settle-leaderboard-week.mjs` runs in every workflow run, so a missed Friday is caught up. POST `/api/leaderboard/settle` has the same guard as refresh and marks open contracts with Black–Scholes at the real close. `backfill-december-leaderboard.mjs` filled Nov 30 to Dec 18 once. Live-tracked results are never replaced.
- A new column needs the owner to run any leaderboard script once before the app role can read it.
- `leaderboardView.js` is mounted twice on the one route `#leaderboard`: the front tab `#stack-leaderboard` outside Live and `#panel-leaderboard` in Live. Old `#paper/leaderboard` links redirect on load. URL parameters after the hash preserve the selected week, strategy, filters, sort and page.

- Access: `market/chain`, `market/overview`, `market/screener` and `market/symbols` are public on free delayed feeds (`publicMarketEngine`, 90 requests a minute per address). Members stay on those feeds in Live too. Every other workspace route needs a signed-in account (401 otherwise) and reads only that account's workspace. The owner also needs the Auth0 session. `alerts/test` and `leaderboard/refresh` are owner only.
- GET and PUT `account/state` hold one account's Paper trades and watchlist (`app_user_state`, `accountSync.js`). `revision` stops an old tab from overwriting newer trades.
- `data-account-only` marks Live markup and `data-owner-only` the Auth0 quote sign-in. `account.css` hides them until an account is confirmed, and `openVisitor()` in `app.js` removes what the person may not use. For a visitor the Live button opens Create Account.
- Broker: GET `broker/status`, `broker/portfolio` and `broker/accounts` return one summary. POST `broker/connect`, `broker/sync` and `broker/disconnect`. `brokers/connect` and `brokers/sync` are the same handlers. `#broker-onboarding` and `#strip-connect` show while nothing is linked, and `/?broker=connected` syncs on return.
- Accounts: POST `auth/register`, `auth/login` and `auth/logout`, GET `auth/me`. Owner only: GET `admin/users`, PATCH `admin/users/:id/status`, POST `admin/users/:id/revoke-sessions`. `authModal.js` draws the header controls and dialog. `ownerAdminView.js` is mounted in the front tabs and the Live sidebar only after the server confirms the owner. `userScope.js` keys saved settings by account.
## API and services
- **One router:** `api/[...route].ts`.
  - Writes need an exact `Origin === APP_ORIGIN` plus a JSON content type.
  - Tenant work runs inside `tenant(sessionHash, fn)`.
  - `GET /api/journal` takes `limit`, `cursor` and `source=all|auto|manual`, and returns `hasMore`, `nextCursor` and a full-history `summary`.
- **Services:**
  - Brokerage and positions: `snaptrade.ts` (read-only sync), `portfolioAnalytics.ts`.
  - `marketOverview.ts` adapts the public and authenticated overview responses. It keeps reported quotes ahead of delayed Yahoo, fills missing estimated earnings and uses real closes for HV30. Its Yahoo cache is separate from the frozen engine. Alpaca and closed-session opt-out keep their original responses.
  - Market data: `marketDataEngine.ts` (IV rank, IV percentile, expected move), `ivHistory.ts` (one Upstash batch per overview with IV30, local fallback), `optionChainProvider.ts`, `robinhoodChain.ts`.
  - Live ticks: `marketDataRouter.ts` (spot by role: broker → Alpaca IEX/SIP → Finnhub → Yahoo; never the owner's Tradier token, because signed-out visitors use it, 8 s shared cache, 429 backoff), `liveOptionEstimator.ts` (pass-through, delta-gamma or IV-anchored Black-Scholes), `leaderboardLive.ts` behind `POST /api/leaderboard/live-quotes` (≤ 25 This Week rows, read-only).
  - Chain order: Alpaca alone when configured, otherwise Tradier (`OPTION_CHAIN_API_KEY`, `TRADIER_ACCESS_TOKEN` or `TRADIER_API_TOKEN`) → Yahoo (`yahooSession.ts`: cookie and crumb in memory for 1 hour, refreshed once on 401) → Cboe. With no real feed, `unavailable.code` separates an outage from a ticker without options. The browser uses the local Robinhood connector first when connected.
  - Wheel and trades: `wheelLedger.ts`, `journal.ts`, `alerts.ts`, `tradeProposals.ts`, `tradeGuardrails.ts`.
  - Covered Call watch: `ccOpportunityEngine.ts` (cron gate, session gate, `ALERT_CC_TICKERS`) and `alertDelivery.ts` (Resend, ntfy, Discord/Slack, daily dedupe). The job has no session, so RLS keeps it from synced holdings.

## Database (Neon Postgres)
- **Schema:** `database/migrate_all.sql`. It is idempotent and applied with `npm run db:migrate` using the owner role and the direct (non-pooler) URL.
- **Member workspaces:** `012_member_brokers.sql` makes `auth_api.current_tenant()` accept a live username session. The workspace id is the `app_users` id. `account_workspace()` creates it on first use. Sign-out, expiry and disabling close it at once. Rerun 012 after `runtime-role.sql` or `migrate_all.sql` (`npm run db:migrate` does), or members lose access.
- **Saved Paper state:** `userAuthStore.ts` binds the session through `withSession` (`src/db.ts`) on every read and write. `016_user_state_rls.sql` adds forced RLS and runs only with `npm run db:migrate -- --state-rls`, after **every** deployment on that database (Production too) has this code; older ones would show empty Paper accounts. Once on, each later migration reapplies it. The app works before and after 014, 015 and 016.
- **RLS:** a transaction-local `app.session_hash` scopes every tenant row. The runtime role is `options_lab_runtime` (`database/runtime-role.sql`).
- **`alert_dispatch_log`** has one row per New York day, ticker and channel. Only the runtime role can read, insert or delete. A failed claim on a configured database stops dispatch. Without a database, deduplication lasts for one server instance.
- **Constraints:** `journal_source_shape` has been validated (2026-12-12).

## User leaderboard and Ranked Paper (6.4)
- **Contract:** [[06-v64-Swarm-Contracts]]. `017_user_leaderboard.sql` adds the `ul_*` tables, all with forced RLS on `app.current_user_id`, which `asUser` (`src/db.ts`) sets from a verified account. Until it runs, reads answer `unavailable` and writes 503.
- **Ranked Paper** (`rankedPaper.ts`): one permanent $100,000 account. Cash, collateral and shares are replayed from the append-only `ul_events`; there is no balance column. Fills use only a server quote at most 60 s old. Nothing is shared with Practice.
- **Quotes:** the owner's orders read `marketDataEngine`, members' orders the free feeds, which have no quote time. So a member order is refused until the owner decides otherwise.
- **Daily job** (`userLeaderboard.ts`): runs inside `cron/covered-call-watch` after the alerts, with its own error handling and time budget. It uses a lease row, not an advisory lock, because pooled Neon connections can lose session locks. Cash dividends go to shares held at the ex-date and count as return. Whole-number forward splits convert the holding. A 3-for-2 or reverse split, a spin-off, a special dividend as large as a strike, or a split listed after its contracts were closed settles the ticker in cash at the last close before it, and the account goes on. A jump above 1.4x with no split listed yet makes the account wait. `018_ranked_corporate_actions.sql` adds these events, `ul_names` (who holds a public name, readable by no app role), the rename limit and `ul_job_members`. Without it nobody can join, nothing is published, dividends wait and splits wait. Once such an event is stored, do not roll back to `9735275` or older 6.4 code: it cannot read it. After a cash settlement do not roll back to `e5a6f98` either: it would read it as a split that changes nothing.
- **Job role** (`019_ul_job_role.sql`, opt-in, not on Neon): only `options_lab_job` may call `ul_publish_run`. Order: create the role in SQL, set `JOB_DATABASE_URL`, deploy, then `npm run db:migrate -- --job-role`. Until then the job publishes as the site's role. It covers publishing only: the site's role can still write a member's own account rows.
- **Score samples** (`020_score_samples.sql`, on Neon since 2026-12-22): the first full in-session refresh of a week stores 50 random contracts, five from each fifth of the scores for puts and calls, and settlement closes them at the bid. Owner access only, never shown. `scoreSamples.ts` skips it while the table is missing. `score_version` (`021_score_sample_version.sql`, on Neon since 2026-12-23) is the commit that scored the row, and is required. Only a GitHub Actions run (`GITHUB_SHA`) that covers 95% of the tickers records, under a per-week lock (`352002`).
- **Strategy bots** ([[07-Strategy-Bots-Contract]], `023_strategy_bots.sql`, not on Neon): six seeded accounts trade Ranked Paper by rule. `.github/workflows/paper-bots.yml` runs `scripts/run-strategy-bots.mjs` as the database owner: `botRunner` → `paperBots` (plans) → `botMarket` (real chains) → `rankedStrategyOrders` (fills). Multi-leg positions are `STRAT_*` rows in `ul_events`. The members' daily job never sees a bot; the site shows them through `ul_bot_board()`, and only the owner opens one (`GET /api/admin/users/:id/ranked`).
- `RANKED_LIVE_ENABLED` only opens the Live tab. No data source stands behind it yet: leave it unset.
- **Database tests:** set `LEADERBOARD_AUTH_`, `LEADERBOARD_APP_` and `LEADERBOARD_OWNER_DATABASE_URL` to one disposable local database. Give `user-auth`, `state-rls` and `multi-tenant-broker` (`AUDIT_AUTH_`, `AUDIT_APP_DATABASE_URL`) a fresh database each.

## Integrations
- Paper uses `paperWorkspace.js` and the local option model. In the signed-out shell, `tickerSuggest.js` accepts ticker symbols without protected lookups and `optionStrategyLab.js` skips the authenticated overview.
- `scripts/agents/watch-figr-cc-agent.mjs` (`agent:watch-figr`, `:headless`) drives the signed-in Scanner with a visible cursor and HUD. Without `--url` it serves `public/` with real quotes and a made-up margin account. With `--url` it uses its own Chrome profile (`~/.options-lab-agent`) and the user signs in by hand. Its report is committed to a public repository, so it never records real balances.
- `scripts/agents/paper-trader-agent.mjs` uses isolated desktop and mobile Playwright sessions on the fixed alias. `paper-wheel.mjs` checks the request allowlist and exact quote eligibility. No HTTP writes are permitted. Run `npm run agent:paper-trade` to regenerate [[research/03-paper-agent-ux-findings]]. A completed discovery can still report blocked fills.
- **SnapTrade:** brokerage data, read-only. Notes in [[02-Auth-and-Preview]].
- **Robinhood:** quotes through a localhost OAuth connector. See `docs/ROBINHOOD-QUOTES.md`.
- **Never enable live execution.**

## Signed-out stack tabs
The page splits into three tabs below the watchlist, set by `main[data-stack]` and the URL hash: **Paper Workspace** `#paper` (landing card or paper desk), **Wheel Finder** `#finder` (cards, roll tools, Radar) and **Chain & Builder** `#chain` (ladder, builder, staged ticket). CSS hides the inactive parts; the DOM never moves. `showStack` in `app.js`: Option Chain and Inspect payoff go to `#chain`; ticker searches and Sell CC go to `#finder`; launching Paper and "Review paper trade" go to `#paper`. Signed in (`main[data-mode=live]`), the lab lives in the workspace's Strategy Builder tab and the bar is hidden.
