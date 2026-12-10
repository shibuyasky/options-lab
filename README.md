# Options Lab

Phase 2 remains open pending live acceptance.

See [Windows acceptance guide](PHASE2-VERIFICATION.md) for setup and signoff.
The workspace supports analysis accounts, strategy drafts, manual snapshots and
journaling. The manual research interface is under `/research/`.

## Trade Ticket & Risk Guardrail Review

Apply `database/007_trade_proposals.sql` after the SnapTrade migration and sync a brokerage account. Create a draft for a standard USD covered call or cash-secured put. The review requires the brokerage to have refreshed balances and positions within 30 minutes. It requires unreserved shares for calls or verified buying power and cash for puts. The projected exposure to the underlying must stay at or below 25% of USD net account value.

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

`ENABLE_LIVE_TRADING` defaults to false. Live submission also requires a trading-capable integration. The current SnapTrade connection is read-only.

## AI Portfolio Insights

Apply `database/004_ai_analysis.sql` after migration 003 and sync your brokerage. Select **Analyze synced portfolio** to save a snapshot and see risk flags, short call assignment alerts, and strategies to evaluate for each holding.

Set the server-side `OPENAI_API_KEY` to enable AI summaries and recommendations. `PORTFOLIO_LLM_MODEL` defaults to `gpt-4o-mini`. For another provider that supports Chat Completions with strict JSON Schema output, set `PORTFOLIO_LLM_BASE_URL` to its HTTPS API base, `PORTFOLIO_LLM_API_KEY` to its key, and `PORTFOLIO_LLM_MODEL` to its model. The provider receives aggregate exposure metrics and selected holding and contract details. Reports use deterministic rules when keys are empty or the provider is unavailable.

Concentration uses absolute market values of priced positions within each currency. Net Greeks use signed position quantities and contract multipliers. Option estimates use Black–Scholes with 30% volatility, a 4% risk-free rate, and zero dividends. Short calls are flagged from 2% below strike through in-the-money. Share coverage and estimated cash reserved for short puts are calculated within each account. Margin utilization is debit divided by net account value where the inputs are available. Sync again to refresh broker-reported margin data.

`POST /api/analysis/portfolio` accepts `{}` and returns `201` with `snapshotId`, `createdAt`, `metrics`, and `report`. If the tenant has no synced brokerage accounts, the endpoint returns `409`.

## Strategy Scanner

Sync a brokerage account, then select a strategy template and an option type. The scanner uses up to ten watch tickers or defaults to tickers in the synced portfolio. Covered calls use available shares and their cost basis in each account. Cash-secured puts use that account’s USD cash after reserving collateral for existing short puts.

Set `OPTION_CHAIN_API_KEY` to a server-side Tradier token. `OPTION_CHAIN_PROVIDER` defaults to `tradier`. `OPTION_CHAIN_ENVIRONMENT` defaults to `production` and also supports `sandbox` for delayed market data. The API requests listed expirations in the next 60 days. A configured provider failure returns an error.

With an empty key, the scanner displays **Theoretical / Estimated Chain (No Live Chain API Key)**. It uses a synced position price or a SnapTrade underlying quote and generates weekly expirations and a strike grid using Black–Scholes with 30% annual volatility, a 4% annual risk-free rate, and zero dividends. The output includes estimated premiums and Greeks. Option bid, ask, volume, and open interest are unset.

## Wheel Cycle Tracker

Apply `database/006_wheel_ledger.sql` after the SnapTrade schema, sync your brokerage positions, and select **Refresh Wheel ledger** to import transaction history. The ledger follows short puts through assignment and uses the resulting shares for covered calls in the same account and currency. It matches same-day buybacks and replacement sales as rolls. Use **Exclude** for cycles that belong to another strategy, such as spreads.

Raw cost per share is the weighted assignment strike of the shares still held. Adjusted break-even subtracts cumulative net option premium from their cost before dividing by the remaining shares. Annualized yield is net option premium divided by peak tracked capital, scaled to 365 calendar days from opening through today or the close date. Premium totals are reported by currency. The tracker flags active cycles when synced positions lack the recorded shares or contracts. Missing broker history can leave a cycle incomplete.

| Method | Path | Body |
|---|---|---|
| GET | /api/wheel | Loads the ledger, active and historical cycles, and premium totals |
| POST | /api/wheel | `{}` imports SnapTrade transaction history for synced accounts and refreshes the ledger |
| PATCH | /api/wheel | `{accountId, cycleId, tracked}` includes or excludes an identified cycle |

## API contracts
POST and PATCH requests require application/json and exact APP_ORIGIN. All routes except session creation require a session. Responses are JSON. Successful domain reads and writes use `{data: ...}`. The Wheel ledger returns the full reconciled history. Other domain lists return at most 100 records.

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

IDs are UUIDs. Money fields in the persistence routes are decimal strings. `observedAt` is canonical UTC ISO with milliseconds. Strategy drafts cannot enable execution. Order submit returns 409 by design. Domain routes share a transport dispatcher, and six domain service modules separate persistence operations.

## Strategy Builder and Payoff Visualizer

Apply `database/005_strategy_templates.sql` after the runtime roles are installed. The builder lists five read-only core templates and your private templates. To customize a core template, edit its fields and save a new copy.

| Method | Path | Purpose |
|---|---|---|
| GET, POST | `/api/strategies` | List visible templates or create a private template |
| GET, PATCH, DELETE | `/api/strategies/:id` | Read a visible template or edit/delete a private template you own |
| POST | `/api/strategies/payoff` | Calculate a single-expiration payoff |

Template fields are `name`, `minDte`, `maxDte`, `targetDelta` (absolute value from 0 to 1), `targetOtmPct`, `minAnnualizedYieldPct`, `maxAssignmentRiskPct`, `tickerAllowlist`, and `tickerDenylist`. Supply at least one target. Percentages use whole percent units, so 15 means 15%. Ticker lists are arrays. PATCH can send only the fields to change. DELETE accepts an empty JSON object. All writes and payoff requests require the configured origin and JSON content type.

Payoff requests specify `strategy`, `dte`, `contracts`, `legs` in ascending strike order, and `stockBasis` for a covered call or collar. Each leg supplies a `strike` and an unsigned per-share `premium`. The six strategy keys are `covered-call`, `cash-secured-put`, `bull-put-spread`, `bear-call-spread`, `iron-condor`, and `collar`. The simulator assumes 100 shares per contract and reports simple annualized return on capital as best expiration P/L divided by capital, multiplied by 365 divided by DTE. Capital is net stock cost for stock positions, cash collateral less premium for cash-secured puts, and maximum loss for spreads.

