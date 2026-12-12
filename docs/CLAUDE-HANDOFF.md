# Options Lab handoff · December 12, 2026 ET

## Verified December 12, 2026 00:28 ET

Real Robinhood authorization completed on the localhost connector: callback, token exchange, MCP initialization and the NVDA quote check all succeeded. NVDA chains then returned for 11 expirations as `close` (weekend review). Live intraday refresh remains to be verified during a regular session.

## Production plan · approved December 12, 2026

The user approved updating production (https://options-lab-one.vercel.app) with this branch on Monday, December 14, 2026, after automatic quote refresh is confirmed on Preview during regular market hours. The connector, API and browser already accept both the Preview and production origins (`appOrigins` in `src/services/robinhoodSession.ts`, mirrored in `public/robinhoodLocal.js`). Before the production deploy, confirm the production `APP_ORIGIN` is exactly `https://options-lab-one.vercel.app`, Auth0 callbacks include it, and the production database has the current migration. Deploy with `vercel deploy --prod` only after that check and the user's go-ahead in that session. Never merge to main.

## History rewrite · December 12, 2026

Every branch was rewritten so commits use the GitHub noreply address, then force-pushed, and the repository was made public. Commit IDs from before that date no longer exist on GitHub; the ones cited below are updated. A full pre-rewrite mirror is kept outside the repo at `C:\Users\user\Projects\options-lab-backup-2026-12-12.git`. The default branch is `feat/astra-6-3-revamp`.

## Resume here

Work on `shibuyasky/options-lab`, branch `feat/astra-6-3-revamp`. Windows checkout is `C:\Users\user\Projects\options-lab`. The latest application commit is `fd9a466950f0832a521ae27e0c5d7cd81dbd0022`. The following handoff commit contains only documentation and a diagnostic script. Earlier fixes `cd5a7f6` and `85a5941` cover the Wheel scanner.

**Pending user authorization.** The user was already asked once to authorize Robinhood again on the same PC. First check for a completed connection. Preserve any running connector. Restarting discards its in-memory grant. Ask the user only for actual interactive authorization, never passwords, tokens, cookies, redirect URLs or PowerShell commands.

- [Stable NVDA Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/?wheel=robinhood&symbol=NVDA) is the exact origin required for sign-in and the connector.
- [Deployed build](https://options-qr1v205go-kevinmontoya459-5762.vercel.app) is Preview only. No production deployment. No merge to main.
- Run `./scripts/check-robinhood-handoff.ps1` from the checkout for read-only checks. At handoff the Node listener was on 127.0.0.1 port 49176, PID 34520. PIDs can change. Only start `npm run quotes:local` if the service is absent. A foreground process was launched by Codex and may end with the tool session. There is no Windows startup installation.
- Read [ROBINHOOD-QUOTES.md](./ROBINHOOD-QUOTES.md). The original hosted callback ended at Robinhood's OAuth error page after Preview returned 200 on connect. The exact provider rejection was never observed. The provider [lists localhost](https://robinhood.com/us/en/support/articles/agentic-trading-overview/) as supported and refers other platforms to support. Registration gave the same public client ID on both origins. It does not establish consent.

## What changed

The desktop client registers `http://localhost:49176/callback`, handles PKCE, state and a single-use browser cookie, exchanges the code locally and checks an NVDA quote before redirecting back to the Options Lab site (Preview or production) that started the connection. Only four market-data tools are used. The provider grant can include broader permissions. Trading must stay disabled. This is an on-device connector, not a persistent cloud feed. Session lifetime is bounded by the token expiry and eight hours. There is no refresh-token storage.

- `scripts/robinhood-local.mjs`, `src/services/robinhoodLocal.ts`, `robinhoodSession.ts`, `robinhoodTools.ts`, `robinhoodChain.ts` implement the listener, OAuth, MCP and data normalization.
- `api/[...route].ts` and `src/api-input.ts` gate connect and status behind session auth and rate limiting. They issue a session binding. A 200 alone does not mean connected. Vercel no longer receives the OAuth callback. Do not log the binding.
- `public/robinhoodLocal.js`, `public/app.js`, `public/research/copilot.js`, `public/index.html` and `vercel.json` implement the client connection, status, selection and CSP. The visible Wheel chain refreshes every minute. The public tape and server-side analytics use separate feeds. SnapTrade sync supplies portfolio positions independently.
- `public/components/optionStrategyLab.js`, `wheelSearch.js`, `wheelTerminal.js`, `wheelScore.js` and `public/csp.js` handle the scanner. Preserve 5–10% per 30 days, absolute reported delta ≤0.30, 0–45 DTE, no annualizing 0 DTE, quality ≥65, liquidity, cost basis and two-minute freshness gates. Retain explicit historical reviews outside regular hours. Never render old prices as live.

## Exact next checks

1. Check the local process and Preview status. A successful local run prints "Authorization and NVDA quote verified" and chain counts. No new authorization was confirmed before handoff. The earlier dry run stopped before consent. Chrome may ask for local or loopback network permission as part of connecting. Do not change permissions in a personal browser on the user's behalf.
2. On the same PC and signed-in tab, confirm local POST /status returns connected true, then verify actual POST /chain responses for NVDA and all currently synced equity tickers. Verify both CSP and CC views, missing dates, term and normalized yields, account basis and the visible refresh after 60 seconds. Do not expose auth values. Check current portfolio again, since the last two reads had different counts. Historical quotes on Saturday are expected. Verify actual live movement during a regular market session separately.
3. If approval fails, isolate whether it stops before /launch, on Robinhood, on the local callback, at token exchange or at the first MCP call. Inspect only sanitized status and error categories. No impersonation of another client or reuse of ChatGPT credentials. If local authorization is rejected, verify current provider support before changing the implementation.
4. Review failure paths including disconnect during a pending code exchange, expired sessions, denial of loopback access and a restart. Preserve strict CSP, origin/host checks, session isolation, RLS, Zod, rate limits, SnapTrade recovery and read-only execution. Never commit .env files, browser profiles, access grants, personal positions or raw quote captures.
5. Run `npm run typecheck`, `npm test`, `npm run build`, `npm run audit:site`. Commit verified fixes on this branch and push. For application changes only, run `vercel deploy --yes --environment preview` and `vercel alias set <new-preview-url> options-lab-phase2-kevinmontoya459-5762.vercel.app`. Never deploy production. Run the protected Preview audit below.

```powershell
$env:AUDIT_PREVIEW_URL='https://options-lab-phase2-kevinmontoya459-5762.vercel.app'
vercel env run '--' node scripts/audit-site.mjs
```

## Evidence and limits

Typecheck, build, 202 tests, 25 local audit checks and 5 Preview audit checks passed. Mock OAuth tests check isolation, PKCE, callback replay and disconnect. A disposable Chromium profile with local network permission and a simulated signed-in API reached the Robinhood authorization URL with the localhost redirect and S256. It stopped there. No successful real callback, token exchange, authenticated chain or live refresh was verified.

The previous scanner build passed a separate 20-case browser replay using captured Robinhood responses. This is not evidence of a live Preview grant. The last task was interrupted while preparing a new single-expiration sample replay through the connector. Regenerate any needed input privately and discard temporary files. No account data or credentials are included in this handoff.
