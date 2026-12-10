# Deploy Options Lab to Vercel

Use Node.js 22, a dedicated Neon Postgres database or branch for each deployed environment, an Auth0 SPA and API, an Upstash Redis endpoint, and SnapTrade commercial API credentials. Set up a protected HTTPS preview with test identities and a permitted test brokerage account before releasing to production.

## 1. Provision Neon and apply the schema

1. Create or select the Neon database and branch. For an existing installation, rehearse the upgrade on a disposable branch and record the restore point and target branch before migrating production. Use the same owner that applied the existing Options Lab migrations.
2. Connect as the owner using the direct Neon URL. Create the two login roles with SQL and separate generated passwords. Roles created through Neon's Console, CLI, or API can inherit `neon_superuser`. If these roles already exist, use their existing credentials and confirm they are nonowners with no role memberships or elevated attributes. [Neon role management](https://neon.com/docs/manage/roles)

   ```sql
   CREATE ROLE options_lab_auth LOGIN PASSWORD '<generated auth password>';
   CREATE ROLE options_lab_runtime LOGIN PASSWORD '<generated runtime password>';
   ```

   Keep the real passwords in your secret store. If the database revokes `CONNECT` from `PUBLIC`, grant `CONNECT` on that database to both login roles. Confirm each role can connect to the selected database and reports the expected `SELECT current_user`.

3. Export the direct, TLS-enabled owner URL as `DATABASE_URL` in the shell running the migration. The helper reads this variable from its process environment. It works on Windows and Unix and uses the installed `pg` dependency. [Neon direct and pooled connections](https://neon.com/docs/connect/connection-pooling)

   ```sh
   npm ci
   npm run db:migrate
   ```

   To apply the same file directly through `psql`, use `psql -X -v ON_ERROR_STOP=1 -d "$DATABASE_URL" -f database/migrate_all.sql` in a POSIX shell or substitute `$env:DATABASE_URL` in PowerShell.

4. The script applies 001, `runtime-role.sql` (002), then 003–008, with the restricted privileges from 009. It installs the complete schema on an empty database and preserves existing app data during upgrades. It restores role grants and forced RLS and seeds missing core templates. An error rolls back the migration. Use this entry point for future reruns of this baseline.
5. On a disposable target, run `database/verify.sql` via `psql` with `-X -v ON_ERROR_STOP=1` using a test operator allowed to `SET ROLE` to both app logins. The fixtures roll back. This checks access with valid, missing, expired, and revoked sessions and rejects cross-tenant reads, writes, and foreign-key references.
6. Set `AUDIT_APP_DATABASE_URL` and `AUDIT_AUTH_DATABASE_URL` to the runtime and auth logins on a disposable, migrated local PostgreSQL database. Run `node --experimental-strip-types --test tests/integration/backend.test.ts` to exercise the API and database together with simulated SnapTrade responses. The test creates two tenant fixtures.

## 2. Configure the application

Set the variables for both Vercel targets. A Production deployment uses Production variables even when it builds a release branch. Keep Preview and Production on separate databases and use separate test credentials where available. The app uses role-specific TLS connection strings to the same database and branch within each environment. Use the Neon pooled endpoints for the two function connections and keep the migration owner URL outside Vercel. Redeploy after updating environment variables. [Vercel environment variables](https://vercel.com/docs/environment-variables)

Enable **Automatically expose System Environment Variables** in Vercel. The sign-in limiter requires `VERCEL=1` before it trusts the client IP header supplied by Vercel. Session exchanges allow 10 requests per client IP per rolling minute and return `429` with `Retry-After` when throttled. Session exchanges return `503` if the trusted address, Redis, or rate-limit key is unavailable. [Vercel system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables)

With no session cookie, `GET /api/auth/session` returns 200 in demo mode without querying PostgreSQL or Redis. A verified session opens the live workspace when the runtime database is available. A database outage leaves the paper workspace available. `GET /api/auth/config` reports whether sign-in is configured without making a network request.

| Variable | Value |
| --- | --- |
| `APP_ORIGIN` | Exact deployed HTTPS origin with no trailing slash or path, such as `https://preview.example.com`. Use a stable preview origin for sign-in and broker returns. |
| `AUTH_DATABASE_URL` | Neon TLS URL for `options_lab_auth`. |
| `APP_DATABASE_URL` | Neon TLS URL for `options_lab_runtime`. |
| `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL` | Auth0 issuer with its configured trailing slash, API identifier, and HTTPS JWKS URL. The API expects RS256 access tokens. |
| `OIDC_CLIENT_ID`, `OIDC_TOKEN_TYP` | Public SPA client ID and expected access-token `typ`. The example uses `at+jwt`, which requires the matching Auth0 token profile. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | HTTPS Upstash Redis REST endpoint and token. Auth throttles require Redis. |
| `RATE_LIMIT_HMAC_KEY` | Independent random 32-byte secret encoded as 64 hexadecimal characters. |
| `AUTH_GLOBAL_LIMIT_PER_MINUTE` | Optional global session exchange ceiling. Defaults to `10000`. |
| `SNAPTRADE_CLIENT_ID`, `SNAPTRADE_CONSUMER_KEY` | SnapTrade commercial API credentials for the environment. |
| `BROKER_ENCRYPTION_KEY` | Independent random 32-byte key encoded as 64 hexadecimal characters. Retain the original key for existing encrypted broker credentials until their envelopes can be re-encrypted. |
| `ENABLE_LIVE_TRADING` | Set `false`. The deployed integration supports read-only brokerage access and paper review. |
| `OPTION_CHAIN_PROVIDER`, `OPTION_CHAIN_API_KEY`, `OPTION_CHAIN_ENVIRONMENT` | Optional Tradier configuration. Use `tradier` and `production` or `sandbox`. Leave the key empty for explicitly labeled estimates. |
| `OPENAI_API_KEY`, `PORTFOLIO_LLM_MODEL`, `PORTFOLIO_LLM_BASE_URL`, `PORTFOLIO_LLM_API_KEY` | Optional portfolio summaries. The default model is `gpt-4o-mini`. For an alternate OpenAI-compatible provider, supply its HTTPS base URL, API key, and model with strict JSON Schema support. Empty credentials select the deterministic report. |

### Auth0

Configure the SPA for Authorization Code with PKCE and register the exact application root URL, including `/`, as an allowed callback for each environment. Add each app origin to Allowed Web Origins. Configure the API audience and token profile to match the environment variables. The current browser code and Content Security Policy allow `https://shibuyasky.us.auth0.com`. For another tenant or custom domain, update both `public/app.js` and `vercel.json` before deployment. [Auth0 Authorization Code with PKCE](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow-with-pkce)

### SnapTrade

Use a SnapTrade commercial integration authorized for the relevant brokerage. The app generates the read-only portal URL on the server and sets its return to `${APP_ORIGIN}/?broker=connected`. Allow that HTTPS return URL in any integration-level redirect restrictions. Authorize an account through **Connect brokerage**, return to the app, and select **Sync portfolio** to fetch the account snapshot. Brokerage credentials stay with the hosted portal. SnapTrade credentials and the encryption key stay in server environment configuration. [SnapTrade portal setup](https://docs.snaptrade.com/docs/implement-connection-portal)

## 3. Build, test, and release

- [ ] Import the repository with its root as the Vercel Root Directory, the **Other** framework preset, and Node.js **22.x**. `vercel.json` runs `npm run build`, serves `public/`, rewrites `/api/*` to the catch-all function, and supplies browser security headers. The local build emits the API to ignored `dist/` and syntax-checks browser modules. Vercel packages the API function from `api/`. [Vercel build configuration](https://vercel.com/docs/builds/configure-a-build)
- [ ] Run `npm run typecheck`, `npm test`, and `npm run build` with Node.js 22. Apply the consolidated migration to the intended branch before testing the deployment. Run it twice on the disposable test database to check rerun behavior.
- [ ] Deploy a protected preview. Use the origin configured in `APP_ORIGIN` and load `/` and `/research/`. Check `GET /api/health` for `200` and `database`, `rls`, `encryption`, and `snaptrade` all `ok`. `HEAD /api/health` returns the same status and headers. Both methods are independent of app sessions and remain subject to Vercel Deployment Protection. For automated checks on a protected preview, send the configured bypass secret in the `x-vercel-protection-bypass` request header. Match the API's `X-Request-Id` to its structured log entry. [Vercel Protection Bypass for Automation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)
- [ ] Sign in and out. Verify session cookie flags and confirm that unauthenticated requests, cross-tenant access, writes from an unexpected Origin, and revoked sessions are rejected. Test authentication separately from the health endpoint, which does not check Auth0 or Redis.
- [ ] Connect and sync a test brokerage. Verify authorization, balance, position, and freshness fields. Exercise strategy templates and payoff, portfolio analysis, the scanner and its source label, the Wheel ledger, alerts, journal, and a sample backtest.
- [ ] Review a paper proposal with fresh test data. Confirm that stale or insufficiently covered proposals are blocked, warnings require acknowledgment, and approval and submission require separate confirmations. Confirm the paper audit is recorded and live submission is blocked.
- [ ] Verify production variables and migration target, then repeat health, sign-in, and read-only broker checks on the staged production build before promotion. Keep the previous deployment available for application rollback. A Vercel rollback only changes the app deployment, so handle any database restore separately using the recorded Neon restore point.

## Final integration audit

Run the three release checks from the repository root.

```sh
npm run typecheck
npm test
npm run build
```

The additional database integration test requires a disposable migrated PostgreSQL database with separate runtime and auth logins. Supply loopback-only `AUDIT_APP_DATABASE_URL` and `AUDIT_AUTH_DATABASE_URL`, then run `node --experimental-strip-types --test tests/integration/backend.test.ts`. Apply `database/migrate_all.sql` twice to verify rerun behavior before testing.

The final local audit exercised the real HTTPS browser, rewritten API routes, and PostgreSQL RLS with fixture identity, brokerage, Redis, and market transports. It covered brokerage return synchronization, scanner filters, chain expiration changes, templates, payoff charts, Wheel tracking, journal CRUD, alerts, backtests, and the paper proposal lifecycle. Browser instrumentation captured zero console errors and zero unhandled rejections after fixing the research confirmation dialog. External fonts were fulfilled locally during the network-isolated browser run.

Production and Preview require their own configured environment scopes. Confirm dependency readiness fields in health, then repeat the authenticated acceptance flow on the intended deployment. Local fixture verification does not certify provider availability or Vercel cold-start latency.
