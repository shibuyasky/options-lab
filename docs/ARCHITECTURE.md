# Options Lab architecture

Options Lab serves a browser workspace for options research and paper trade review. The workspace at `/` uses a TypeScript JSON API. The standalone `/research/` interface serves its own static assets for manual research.

```mermaid
flowchart LR
    Browser[Browser workspace] -->|Static assets| CDN[Vercel CDN]
    Browser -->|Authorization code with PKCE| OIDC[Auth0]
    Browser -->|Same-origin JSON and session cookie| API[Vercel Node.js API]
    Browser -->|Read-only connection portal| Broker[SnapTrade]
    API -->|JWKS| OIDC
    API -->|Auth connection| Auth[Neon auth_api]
    API -->|Runtime connection| DB[Neon tenant tables]
    DB -.->|Active session lookup for RLS| Auth
    API -->|Rate limits| Redis[Upstash Redis]
    API -->|Credentials, sync, activity, and quotes| Broker
    API -->|Optional listed option chains| Tradier[Tradier]
    API -->|Optional portfolio summary| LLM[OpenAI-compatible provider]
```

## Request and identity flow

1. Vercel serves the HTML, CSS, and browser modules in `public/`. `vercel.json` routes `/api/*` to `api/[...route].ts`. The handler dispatches requests through the method and input schemas in `src/api-input.ts` to the services in `src/services/`.
2. The browser uses Auth0 Authorization Code with PKCE. `POST /api/auth/session` exchanges a fresh RS256 access token for an app session after verifying the issuer, audience, token type, timestamps, and signature against the configured JWKS. The database identity is keyed by `(issuer, subject)`. The app stores a SHA-256 hash of the opaque session token and issues an eight-hour `__Host-ol` cookie with `Secure`, `HttpOnly`, `SameSite=Strict`, and `Path=/`. Revoked, disabled, and expired sessions lose access.
3. Mutating routes require an exact `APP_ORIGIN` and JSON. Session exchanges use the platform-provided client address and Redis, and fail closed if their dependencies are unavailable. The public session bootstrap returns 200 with `authenticated`, `mode`, `user`, `workspace`, and `capabilities`. A missing cookie skips both databases. A valid identity and a readable workspace database enable live mode. Paper mode uses browser-local sample data and requires no tenant permissions. Authenticated domain traffic allows 60 requests per tenant over a rolling minute, using Redis when available and an in-process quota per function instance during outages. Logout revokes the cookie's session in PostgreSQL and clears the browser cookie.
4. The runtime pool opens a transaction and sets `app.session_hash` locally for that transaction. RLS policies call `auth_api.current_tenant()` to resolve the active session to a tenant UUID. A caller-supplied tenant UUID cannot authorize a request. The setting is cleared when the transaction ends, even when the connection returns to the pool.

## Data and access boundaries

| Component | Responsibility |
| --- | --- |
| Migration owner | Owns schema objects, installs the schema, seeds core templates, and grants privileges. The owner connection is used outside the app. |
| `options_lab_auth` | Runs fixed-search-path `SECURITY DEFINER` identity and session functions in `auth_api`. Identity tables are accessed through those functions. |
| `options_lab_runtime` | Performs scoped domain operations. Forced RLS and minimal grants govern tenant tables. The legacy order table has read access, and legacy execution writes are absent. |
| Identity and journal data | `users` and `sessions` hold identities and hashed sessions. Tenant tables store manual accounts, drafts and versions, snapshots, journal entries, and audit events. Composite foreign keys prevent references to another tenant's records. |
| Broker and derived data | `broker_users` holds encrypted user secrets. `broker_authorizations` and `broker_portfolios` hold normalized connection and portfolio snapshots. Other tenant tables hold portfolio analyses, Wheel transactions and ledger cycles, alerts and alert history, and paper proposals and their audit trail. |
| Strategy templates | Five core templates are shared read-only with authenticated users. Users can create, edit, or delete their own templates. |

`database/migrate_all.sql` installs the schema and refreshes policies and grants in one transaction. A transaction-level advisory lock serializes concurrent runs. `database/verify.sql` checks database role boundaries and tenant isolation with disposable fixtures.

## Broker and research flows

- **Connect and sync.** `POST /api/brokers/connect` registers a SnapTrade user for the tenant as needed and creates a portal link with `connectionType: 'read'`. The brokerage signs the user in through SnapTrade's hosted portal, and the browser returns to the app. `GET /api/brokers` lists authorizations and stored portfolios. `POST /api/brokers/sync` fetches accounts, balances, and positions. `GET /api/portfolio` reads the stored snapshot. The server encrypts SnapTrade user secrets with AES-256-GCM and binds each envelope to its tenant and broker integration. [SnapTrade Connection Portal](https://docs.snaptrade.com/docs/implement-connection-portal)
- **Scan and model.** The scanner screens covered calls and cash-secured puts against the positions and cash in each synced account. It uses listed option chains with a configured Tradier key or explicitly labeled Black–Scholes estimates with an empty key. A configured provider failure returns an error. The payoff visualizer calculates single-expiration scenarios. The backtester runs modeled strategies on user-supplied daily OHLCV data.
- **Review a portfolio.** The analysis service calculates exposure, Greeks, coverage, and risk flags and stores a report snapshot. When configured, the LLM receives aggregate metrics and selected holding and contract details to produce a validated summary. The app uses deterministic rules when the provider is unavailable or disabled.
- **Track and record.** The Wheel refresh imports paginated SnapTrade activity, replays assignments, expirations, and rolls by account, and compares open cycles with the synced holdings. Wheel adjusted basis subtracts net cycle premium from the remaining share cost. SnapTrade transaction history can lag holdings by a day. Alert checks run on demand and store each rule's trigger once. The journal supports manual account notes and standalone structured entries. [SnapTrade data freshness](https://docs.snaptrade.com/docs/realtime-data)

## Trade and operational guardrails

- Trade proposals accept standard USD covered calls and cash-secured puts. Review requires complete broker-reported balances and positions no more than 30 minutes old, verified collateral or shares in the selected account, and projected underlying exposure at or below 25% of USD net account value.
- The scanner, portfolio analytics, and trade review reserve collateral while a short position remains in the broker snapshot, including when it is awaiting settlement. The option model uses 4 p.m. New York time for expiration. Alert rules use New York calendar dates and can trigger throughout expiration day.
- Review warns about missing or wide quotes, upcoming expiration, and missing or relevant earnings dates. Approval and paper submission rerun risk checks and each require a fresh, one-use, session-bound confirmation valid for five minutes. Warnings require explicit acknowledgment. The proposal audit is append-only.
- A paper submission records the decision without a broker order or fill simulation. The SnapTrade integration requests read access, legacy order submission is blocked, and the app has no live connector. Keep `ENABLE_LIVE_TRADING=false`.
- API responses use `Cache-Control: no-store` and an `X-Request-Id` that correlates with structured request logs. `GET /api/health` returns 200 with core demo and live readiness, database and RLS probes, broker encryption and SnapTrade states, and market feed configuration. Results are reused for 10 seconds per function instance.
