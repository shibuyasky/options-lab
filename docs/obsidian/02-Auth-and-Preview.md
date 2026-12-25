---
title: 02-Auth-and-Preview
updated: 2026-12-21
owner: shared
tags: [options-lab, auth, deploy, snaptrade]
---

# Auth, Preview and broker connections

Before promoting to main, update Vercel `APP_DATABASE_URL` and `AUTH_DATABASE_URL` from `sslmode=require` to `sslmode=verify-full` and test both connections. Verify the origin near `public/app.js:30` (currently `previewOrigin` at line 37) against the fixed Preview alias.

[[00-Home]] · [[01-Architecture]] · deploy details in `docs/DEPLOYMENT.md`

## Origin and Auth0
- **Fixed Preview alias:** `https://optionslab-preview.vercel.app`. It is the exact `APP_ORIGIN` on Preview.
- **Auth0 PKCE:** callbacks return to the canonical origin only. `src/auth.ts` rejects any origin that is not exact HTTPS.
- **Session cookie:** Secure, HttpOnly, host-only, SameSite=Strict.
- **Never** accept a raw deployment URL as a trusted callback or CSRF origin.

`app.js` reads GET `/api/auth/session` and GET `/api/auth/config`. On a matching deployment host, Open Preview Alias navigates to the pinned root. Only a validated Wheel ticker and Robinhood mode can follow. Drop codes, state and return URLs. Start fresh PKCE there. `liveMode.js` offers the same action.

## Username accounts
- Separate from Auth0. `src/services/userAuthStore.ts` stores them through `AUTH_DATABASE_URL`. Only `options_lab_auth` can read `app_users`, and it cannot change a role. On Vercel a missing database fails. Locally the store is in memory.
- Cookie `__Host-ol-user`: HttpOnly, Secure, SameSite=Lax, 14 days. The database keeps only a SHA-256 of the token.
- Owner needs the stored role **and** a place in `OWNER_USERNAMES` or `OWNER_EMAILS`. Claiming a listed name needs `OWNER_SIGNUP_CODE` (16+ characters). Emails are not verified.
- The router reads the Auth0 cookie only for the owner account, except on Preview (`VERCEL_ENV=preview`), where Vercel Authentication admits only the team and Auth0 alone opens Live. Leaderboard jobs and alerts stay owner-only everywhere. A member's workspace hangs on their own account session. Keep that split ahead of `identity()`.
- Members link SnapTrade themselves. Their SnapTrade user and encrypted secret are in `user_broker_connections`. The owner's earlier workspace stays in `broker_users` behind Auth0. No broker user or secret is ever read from an environment variable.
- Production is public at `options-lab-one.vercel.app`. A new domain also needs the Production `APP_ORIGIN` and the Auth0 origin lists.

## Deploy
1. Push the feature branch.
2. Deploy to Preview with `vercel --yes`. The global CLI and the project devDependency (`npx vercel`, `npm run dev:vercel`) are both 69.1.0. Vercel refuses CLIs older than 47.2.2.
3. Point the alias at the ready deployment: `vercel alias set <deployment-url> optionslab-preview.vercel.app`.

This sprint authorizes Preview only. Never merge `main`. Market-hours quote refresh, production origins, callbacks and migration status need independent verification.

## Covered Call background alerts
- Keep one weekday cron in `vercel.json`. [Vercel cron](https://vercel.com/docs/schedules/cron-jobs/quickstart) does not run on Preview. Use the GitHub workflow for `GET /api/cron/covered-call-watch`. [GitHub schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) require the workflow on the default branch, which GitHub reported as `feat/astra-6-3-revamp` on 2026-12-17.
- Server variables: `CRON_SECRET` (16+ characters), `ALERT_CC_TICKERS`, and any of `RESEND_API_KEY` + `ALERT_EMAIL_TO`, `ALERT_NTFY_TOPIC`, `ALERT_WEBHOOK_URL`. Redeploy after a change.
- GitHub secrets: `COVERED_CALL_WATCH_URL`, the same `CRON_SECRET`, and `VERCEL_AUTOMATION_BYPASS_SECRET` while the target is protected. Without the first two the workflow does nothing. The repository is public, so its logs are too.
- Run `npm run db:migrate` before relying on alerts. A configured database must accept the `alert_dispatch_log` claim before dispatch.

## SnapTrade (read-only brokerage)
- Connect checks the tenant’s SnapTrade authorizations. Sync checks only after a non-stale 401, 403 or disabled-link error. Connect passes the first disabled authorization ID as `reconnect` for read-only repair. A disabled link keeps the same user and cached portfolio.
- **Auto-reset:** replace the saved SnapTrade user only when the stored secret can't be decrypted, or on a 401 with code `1083` or `0000` (`0000` is unconfirmed). A partner 401 (`1076`) keeps the user and returns a retryable error.
- **Cached data:** the Daily plan refreshes balances and holdings once a day, so a sync re-reads that cache. Show the broker as-of time on every balance. A manual refresh needs `refreshBrokerageAuthorization`, which may be charged. See [[research/02-astra-shadow-audit]] A1.

## Robinhood (quotes)
- OAuth grants stay on localhost (`npm run quotes:local`).
- GET `/api/quotes/robinhood/status` and POST `/api/quotes/robinhood/connect` provide session bindings. Auth0, brokerage sync and quote consent are separate.
- `capabilities.localQuotes` in GET `/api/auth/session` decides who sees the row: the owner's Live session, on a registered origin, with no live server option feed (`offersLocalQuotes` in `src/bootstrap.ts`). The browser adds the 768px limit and never triggers Chrome's local network prompt by itself.
- Allowed app origins are listed in `src/services/robinhoodSession.ts` and mirrored in `public/robinhoodLocal.js`.

## Database access
- Migrate with the `neondb_owner` **direct** URL on endpoint `ep-hidden-boat` (the app DB). `ep-rapid-block` in `.env.gemini` is a separate endpoint.
- Never print the password.
