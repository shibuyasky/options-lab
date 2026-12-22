# Options Lab

[Try the Paper preview](https://optionslab-preview.vercel.app/#paper) · [Public app](https://options-lab-one.vercel.app) · [Wheel engine](packages/wheel-engine) · [Contributing](CONTRIBUTING.md)

[![CI](https://github.com/shibuyasky/options-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/shibuyasky/options-lab/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/shibuyasky/options-lab/badge)](https://scorecard.dev/viewer/?uri=github.com/shibuyasky/options-lab)

Options Lab connects an options screen to the question that follows a trade. If a cash-secured put assigns, how much capital is tied up, which shares can cover a call and where does the whole cycle break even? Use the journal, payoff charts and replayable ledger to follow that history through rolls and assignment.

Paper simulates fills. Broker connections provide read-only data and **live order execution is disabled**. Signed-out practice starts with simulated cash and no holdings. Reloading clears that session. Manual research lives at `/research/`. The badges above depend on successful GitHub workflow runs on the default branch.

## Five-minute local quickstart

Use a current Node.js 22.x release and npm. From a new checkout, copy the [example configuration](.env.example) only if you have no local file. Leave provider credentials blank.

```sh
git clone https://github.com/shibuyasky/options-lab.git
cd options-lab
node -e "const fs=require('node:fs');if(!fs.existsSync('.env.local'))fs.copyFileSync('.env.example','.env.local',fs.constants.COPYFILE_EXCL)"
npm ci
npm test -w options-wheel-engine
```

The standalone suite builds the package and replays synthetic contracts without accounts or keys. For a local browser walkthrough with Chromium installed, run `npm run agent:paper-trade -- --local`. Install the browser once with `npx playwright install chromium` if needed. The [hosted preview](https://optionslab-preview.vercel.app/#paper) is also available without local infrastructure.

## How it fits together

| Layer | Responsibility |
| --- | --- |
| `public/` | Browser ES modules for research, the Paper desk, local lot reservations and simulated settlement |
| `api/[...route].ts` and `src/services/` | Route validation, authentication, rate limits, market data, broker normalization and persistence |
| [Wheel engine](packages/wheel-engine/README.md) | Pure replay of normalized fills, market dates, payoff and modeled marks |
| `database/` | Postgres schema, tenant isolation and role checks |

## Accounting guarantees

- Supply one account per replay. Ticker and currency separate cycles. A corrected fill replaces the previous record under the same ID. Only an explicit void cancels a fill.
- Each open put reserves strike × multiplier × contracts. Only explicitly linked, matched same-session roll legs share that reserve. Unmatched quantities keep their exposure.
- Assigned shares enter at strike. The imported ledger uses weighted average cost for partial call-aways. The Paper desk reserves eligible lots FIFO and requires full coverage.
- Premium is a signed total after fees. Whole-cycle break-even per remaining share is `(remaining stock cost − net premium − realized stock gain) / remaining shares`. Released principal is separate from profit.
- Rank on integer New York dates. Never annualize 0 DTE. Use the actual close for pricing. Modeled marks never stand in for executed trades.

## Verification

```sh
npm run typecheck
npm test
npm run build
```

These commands include the workspace. Database integration tests can skip without disposable test databases. See [contributor checks](CONTRIBUTING.md) for browser QA.

## Roadmap

6.3 focuses on transparent paper accounting, review and weekly research history. The 6.4 plan adds ranked Paper competition and a public performance leaderboard. The existing research rankings track strategies separately.

## Contributing

Browse [good first issues](https://github.com/shibuyasky/options-lab/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) or the [starter drafts](docs/GOOD-FIRST-ISSUES.md). Follow the [contribution guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities [privately](SECURITY.md). Distributed under the [MIT license](LICENSE).

## Optional backend setup

For authenticated workflows, provision disposable Neon login roles as described in the deployment guide, set the direct owner URL as `DATABASE_URL` in your shell and run `npm run db:migrate` against the development database only.

`db:migrate` applies [the consolidated schema](database/migrate_all.sql) to a
fresh database or an existing Options Lab schema. It can be rerun and includes
the Phase 9 privilege restrictions. The build compiles the API and checks the
browser JavaScript. Run `npm run dev:vercel` for local Vercel development with a
dedicated test environment. Use a protected HTTPS preview for the full sign-in
and broker flows.

- [Architecture](docs/ARCHITECTURE.md) covers the request and data flows, broker integration, and safety boundaries.
- [Deployment](docs/DEPLOYMENT.md) covers Neon roles, environment variables, Vercel settings, and smoke tests.

## API Hardening and Diagnostics

Run `database/verify.sql` against a disposable database to exercise role and cross-tenant boundaries.

`GET /api/auth/session` returns a 200 bootstrap with the session identity, workspace mode, and available capabilities. Open Paper to practice a cash-secured put. A covered call requires eligible shares.

`GET /api/health` returns 200 with `core.demo`, `core.live`, and individual database, RLS, encryption, market feed, and SnapTrade states. The market feed reports its configuration or theoretical fallback. `HEAD /api/health` returns the same status and headers. Results are reused for 10 seconds per function instance. API responses include an `X-Request-Id` for matching requests to JSON logs.

Authenticated API traffic is limited to 60 requests per tenant over a rolling minute. Configure `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for a shared quota. The quota is local to each function instance when Redis is unavailable or unconfigured. Authentication endpoints also enforce the existing Redis-backed abuse controls.

## Trade Ticket & Risk Guardrail Review

Sync a brokerage account and create a draft for a standard USD covered call or cash-secured put. The review requires the brokerage to have refreshed balances and positions within 30 minutes. It requires unreserved shares for calls or verified buying power and cash for puts. The projected exposure to the underlying must stay at or below 25% of USD net account value.

Review flags spreads above 20% of midpoint, expiration within seven days, and a supplied earnings date during the trade. The ticket accepts optional bid, ask, and earnings inputs and warns when those details are unavailable. Approval and paper submission each require their own five-minute confirmation and acknowledgment of any warnings. A paper submission records the decision without placing an order or simulating fills.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | /api/trades/proposals | List saved proposals |
| POST | /api/trades/proposals | Create a draft with `accountId`, `ticker`, `strategy` (`covered-call` or `cash-secured-put`), `contracts`, `expiration` (YYYY-MM-DD), `strike`, `limitPrice`, and optional `bid`, `ask`, and `earningsDate` |
| GET | /api/trades/proposals/{id} | Read the proposal and its audit history |
| POST | /api/trades/proposals/{id}/review | Run checks and issue a confirmation token when they pass |
| POST | /api/trades/proposals/{id}/approve | Confirm the reviewed draft with `confirmationToken` and `acknowledgeWarnings` |
| POST | /api/trades/proposals/{id}/reject | Reject a draft or approved proposal with an optional `reason` |
| POST | /api/trades/proposals/{id}/submit | Record paper submission with a fresh `confirmationToken`, `acknowledgeWarnings`, and optional `mode: "paper"` |

Keep `ENABLE_LIVE_TRADING=false`. The current SnapTrade connection is read-only and live submission is unavailable.

## AI Portfolio Insights

Sync your brokerage and select **Analyze synced portfolio** to save a snapshot and see risk flags, short call assignment alerts, and strategies to evaluate for each holding.

Set the server-side `OPENAI_API_KEY` to enable AI summaries and recommendations. `PORTFOLIO_LLM_MODEL` defaults to `gpt-4o-mini`. For another provider that supports Chat Completions with strict JSON Schema output, set `PORTFOLIO_LLM_BASE_URL` to its HTTPS API base, `PORTFOLIO_LLM_API_KEY` to its key, and `PORTFOLIO_LLM_MODEL` to its model. The provider receives aggregate exposure metrics and selected holding and contract details. Reports use deterministic rules when keys are empty or the provider is unavailable.

Concentration uses absolute market values of priced positions within each currency. Net Greeks use signed position quantities and contract multipliers. Option estimates use Black–Scholes with 30% volatility, a 4% risk-free rate, and zero dividends. Short calls are flagged from 2% below strike through in-the-money. Share coverage and estimated cash reserved for short puts are calculated within each account. Margin utilization is debit divided by net account value where the inputs are available. Sync again to refresh broker-reported margin data.

`POST /api/analysis/portfolio` accepts `{}` and returns `201` with `snapshotId`, `createdAt`, `metrics`, and `report`. If the tenant has no synced brokerage accounts, the endpoint returns `409`.

## Strategy Scanner

Sync a brokerage account, then select a strategy template and an option type. The scanner uses up to ten watch tickers or defaults to tickers in the synced portfolio. Covered calls use available shares and their cost basis in each account. Cash-secured puts use that account’s USD cash after reserving collateral for existing short puts.

Set `OPTION_CHAIN_API_KEY` to a server-side Tradier token. `OPTION_CHAIN_PROVIDER` defaults to `tradier`. `OPTION_CHAIN_ENVIRONMENT` defaults to `production` and also supports `sandbox` for delayed market data. The API requests listed expirations in the next 60 days. A configured provider failure returns an error.

With an empty key, the scanner displays **Theoretical / Estimated Chain (No Live Chain API Key)**. It uses a synced position price or a SnapTrade underlying quote and generates weekly expirations and a strike grid using Black–Scholes with 30% annual volatility, a 4% annual risk-free rate, and zero dividends. The output includes estimated premiums and Greeks. Option bid, ask, volume, and open interest are unset.

## Wheel Cycle Tracker

Sync your brokerage positions and select **Refresh Wheel ledger** to import transaction history. The ledger follows short puts through assignment and uses the resulting shares for covered calls in the same account and currency. It matches explicitly linked same-session buybacks and replacement sales as rolls. Use **Exclude** for cycles that belong to another strategy, such as spreads.

Raw cost per share is the weighted assignment strike of the shares still held. Adjusted break-even subtracts cumulative net option premium and realized stock P&L from their cost before dividing by the remaining shares. Annualized yield is net option premium divided by peak tracked capital, scaled to 365 calendar days from opening through today or the close date. Premium totals are reported by currency. The tracker flags active cycles when synced positions lack the recorded shares or contracts. Missing broker history can leave a cycle incomplete.

| Method | Path | Body |
|---|---|---|
| GET | /api/wheel | Loads the ledger, active and historical cycles, and premium totals |
| POST | /api/wheel | `{}` imports SnapTrade transaction history for synced accounts and refreshes the ledger |
| PATCH | /api/wheel | `{accountId, cycleId, tracked}` includes or excludes an identified cycle |

## Alerts, Trade Journal, and Strategy Backtester

Existing journal entries appear in **Trade Journal**.

In **Alerts Center**, add a ticker and expiration, then choose an expiration window or an ITM threshold for a call or put. **Check alerts** evaluates expiration using New York calendar days and uses the synced brokerage connection to request underlying quotes for ITM rules. Each rule can trigger once. Removing a rule preserves its alert history.

In **Strategy Backtester**, paste or upload daily `date,open,high,low,close,volume` CSV data for one underlying. Premiums and strikes are modeled with Black–Scholes and volatility from the latest 20 close-to-close returns, with 25% annual volatility during warm-up. The model uses the first supplied close on or after the target expiration date for settlement, and marks remaining positions at the final close. It assumes one contract, zero interest and dividends, and no transaction costs, slippage, or early exercise. Win rate uses settled trades and includes share P&L for covered calls. The Sharpe-style ratio annualizes daily equity returns with a zero benchmark and 252 sessions per year.

This made-up example shows the format. It is not real market data. Paste it into **Daily OHLCV CSV** or save it as a CSV file:

```csv
date,open,high,low,close,volume
2026-01-05,100.00,102.50,99.00,101.25,1200000
2026-01-06,101.25,103.00,100.50,102.75,950000
2026-01-07,102.75,103.25,100.00,100.50,1430000
```

- The header is optional. Keep the columns in this order.
- Provide 2 to 5,000 rows with one row per date. An uploaded file can be up to 1 MiB.
- Prices run from 0.01 to 1,000,000. The high is the largest and the low the smallest price of its row. Volume is a whole number, zero or more.

If the second row said `2026-01-06,101.25,102.00,100.50,102.75,950000`, its high of 102.00 would be below its close of 102.75. The backtest would stop with "High and low must bracket open and close on 2026-01-06." Change the high to at least 102.75 and run it again. A missing or non-numeric cell is reported as "Invalid OHLCV data row 2", counted without the header.

| Method | Path | Purpose |
|---|---|---|
| GET / POST | `/api/alerts` | List rules and recent history, or create a rule with `ticker`, `expiration`, and either `kind: "expiration"` with `daysBefore` or `kind: "itm"` with `optionType` (`CALL` or `PUT`), `strike`, and optional `thresholdPercent` |
| PATCH / DELETE | `/api/alerts/{id}` | Set `{enabled}` or remove the rule |
| POST | `/api/alerts/check` | Check pending rules and return the number of new alerts and any missing quotes |
| GET / POST | `/api/journal` | List recent entries or create one with `note` and optional `ticker`, `strategy`, `tradedOn`, `tags`, and `accountId` |
| GET / PATCH / DELETE | `/api/journal/{id}` | Read, update supplied fields, or delete an entry |
| POST | `/api/backtest` | Run `covered-call`, `wheel`, or `credit-spread` with `strategy`, `bars` (daily OHLCV objects), and optional `shortDelta`, `dte`, `initialCapital`, `spreadType` (`bull-put` or `bear-call`), and `spreadWidth` |

## API contracts
Domain routes require an authenticated session. POST, PATCH, and DELETE requests require application/json and exact APP_ORIGIN. Successful domain reads and writes use `{data: ...}`. The Wheel ledger returns the full reconciled history. The journal and alert history return the 100 most recent records.

| Method | Path | Body |
|---|---|---|
| GET | /api/brokers/accounts | — |
| POST | /api/brokers/accounts | {label} (manual analysis account only) |
| GET | /api/brokers/connections | — |
| GET | /api/strategies/list | — |
| POST | /api/strategies/create | {accountId,name,rules:{template,description}} |
| POST | /api/strategies/version | {strategyId,rules:{template,description}} |
| GET | /api/portfolio/snapshots | — |
| POST | /api/portfolio/snapshots | {accountId,observedAt,equity,cash,realizedPnl,marginDebit,currency:'USD'} |
| GET | /api/journal/list | — |
| POST | /api/journal/create | {accountId,note} |
| GET | /api/opportunities/list | — |
| GET | /api/orders/list | — |
| GET | /api/risk/status | — |
| GET | /api/market/options/:symbol | Optional `template` and `kind` query parameters |

The options route returns the chain, its source, and candidates screened against synced accounts. `template` accepts `time-efficiency` (default), `capital-protection`, `maximum-income`, `wheel`, or `portfolio-recovery`. `kind` accepts `all` (default), `CALL`, or `PUT`.

IDs for manually managed records are UUIDs. Money fields in the legacy snapshot routes are decimal strings. `observedAt` is canonical UTC ISO with milliseconds. Strategy drafts cannot enable execution. Order submit returns 409 by design. Domain routes share a transport dispatcher and delegate business rules and persistence to service modules.

## Strategy Builder and Payoff Visualizer

The builder lists five read-only core templates and your private templates. To customize a core template, edit its fields and save a new copy.

| Method | Path | Purpose |
|---|---|---|
| GET, POST | `/api/strategies` | List visible templates or create a private template |
| GET, PATCH, DELETE | `/api/strategies/:id` | Read a visible template or edit/delete a private template you own |
| POST | `/api/strategies/payoff` | Calculate a single-expiration payoff |

Template fields are `name`, `minDte`, `maxDte`, `targetDelta` (absolute value from 0 to 1), `targetOtmPct`, `minAnnualizedYieldPct`, `maxAssignmentRiskPct`, `tickerAllowlist`, and `tickerDenylist`. Supply at least one target. Percentages use whole percent units, so 15 means 15%. Ticker lists are arrays. PATCH can send only the fields to change. DELETE accepts an empty JSON object. All writes and payoff requests require the configured origin and JSON content type.

Payoff requests specify `strategy`, `dte`, `contracts`, `legs` in ascending strike order, and `stockBasis` for a covered call or collar. Each leg supplies a `strike` and an unsigned per-share `premium`. The six strategy keys are `covered-call`, `cash-secured-put`, `bull-put-spread`, `bear-call-spread`, `iron-condor`, and `collar`. The simulator assumes 100 shares per contract and reports simple annualized return on capital as best expiration P/L divided by capital, multiplied by 365 divided by DTE. Capital is net stock cost for stock positions, cash collateral less premium for cash-secured puts, and maximum loss for spreads.


## Integrated trading workspace

The workspace includes the ticker ribbon and command palette, account telemetry with beta-weighted SPY delta, an interactive option chain ladder, and a strategy tray with expiration and theoretical payoff curves. Presets support single-leg and multi-leg analysis, stock coverage, target dates, and IV scenarios. Quote badges identify live, delayed, and simulated inputs.

AI Autopilot ranks proposals using synced holdings and available market data. The Wheel ledger reconciles brokerage transactions. Alerts, structured journal entries, and the historical backtester share the authenticated workspace. Research-page proposal staging uses the same confirmation dialog as the main workspace.

Browser contracts use top-level objects for authentication, brokerage, market feeds, and portfolio analysis. Strategy templates, telemetry, Wheel, alerts, journal, backtests, and paper proposals use `{data: ...}`. Consult the architecture guide for the browser endpoint map.
