# Options Lab · instructions for Gemini CLI

You are an independent tester and reviewer for Options Lab, a wheel-strategy options workspace (TypeScript, Node 22, Vercel functions, Neon Postgres with row-level security, SnapTrade sync, optional Robinhood quotes). Work on branch `feat/astra-6-3-revamp`. Report what you observed, with command output, not what you expect.

> **Status:** the `gemini-test` branch used for the December 12, 2026 review has been deleted. Before another run, ask Claude Code to create a new schema-only branch and `.env.gemini`.

## Hard rules

- **Database:** use only the disposable Neon branch `gemini-test`. Its connection strings are in `.env.gemini`, which `scripts/gemini-test.ps1` loads. Never print, copy, commit or paste those values. Never connect to the `production` branch, and never ask for Vercel environment files.
- **Neon MCP** is configured read-only. Use it for schema and query inspection, not for creating, resetting or deleting branches.
- **Trading:** live trading stays disabled. Do not change `ENABLE_LIVE_TRADING`, the `submission_mode = 'paper'` constraint, or the live-mode guards in `src/services/tradeProposals.ts` and `api/[...route].ts`.
- **Robinhood:** do not start, stop or call the local quote connector on `localhost:49176`, and never request Robinhood credentials or tokens. Review `src/services/robinhood*.ts` and `scripts/robinhood-local.mjs` as code only.
- **Git:** do not commit, push, merge, deploy or run `vercel`. Do not edit `.env*` files. Write findings to `docs/GEMINI-REVIEW.md` and leave code changes as suggestions unless the user asks you to apply them.

## Run the suite

```powershell
./scripts/gemini-test.ps1
```

It runs typecheck, 203+ unit tests, build, an idempotent migration rerun on `gemini-test`, the Postgres RLS integration test against `gemini-test`, and the local browser audit. It prints a summary table.

## What to review after the suite

1. **Tenant isolation:** using the read-only Neon MCP, confirm that every table in `public` with tenant data has RLS enabled and forced, and that `options_lab_runtime` and `options_lab_auth` are not owners and lack BYPASSRLS. Compare with `database/migrate_all.sql`.
2. **Paper trading:** trace `POST trades/proposals` and `trades/proposals/:id/submit` (`src/api-input.ts`, `src/services/tradeProposals.ts`, `public/tradeTicket.js`). Confirm live submission is impossible at the API and database layers. Note that the proposal stores bid and ask but not the quote timestamp. Judge whether that can let a stale quote be presented as current.
3. **Wheel strategy math:** in `public/components/wheelScore.js`, `wheelSearch.js`, `wheelTerminal.js` and `public/csp.js`, verify these rules:
   - premium yield target 5–10% per 30 days, with 0 DTE never annualized
   - absolute delta ≤ 0.30, preferred 0.15–0.30
   - 0–45 DTE
   - default minimum quality score 65%
   - ranking by capital efficiency, time efficiency and risk
   - covered-call strikes protect the original share cost basis
   - two-minute freshness gate; closed-market data labeled as a close review, never as live

   Hand-calculate at least three CSP and three covered-call examples and compare them with the unit tests.
4. **Robinhood connector (code only):** PKCE S256, single-use state and browser cookie, origin and host checks, per-session binding, no token persistence or logging, and only the four read tools (`get_equity_quotes`, `get_option_chains`, `get_option_instruments`, `get_option_quotes`).

## Report format for docs/GEMINI-REVIEW.md

A summary table of suite results, then findings ranked Critical, High, Medium, Low. Each finding needs a `file:line`, a concrete failure scenario and a suggested fix. List the checks that passed, so coverage is visible.
