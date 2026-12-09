# Phase 2.3 Windows acceptance guide

Use a disposable database, synthetic accounts, a dedicated test OIDC tenant,
a separate Redis instance and a protected HTTPS preview. Record the tested
commit, role names, timestamps and redacted results for each gate.

## 1. Dependencies and checks

In PowerShell from the candidate root with Node.js 22 and PostgreSQL 16 client tools:

```powershell
node --version
npm install --package-lock-only --ignore-scripts
npm ci --ignore-scripts
npm test
npm run typecheck
Get-ChildItem public -Recurse -Filter *.js | ForEach-Object {
  node --check $_.FullName
  if ($LASTEXITCODE) { throw "JavaScript syntax check failed for $($_.Name)" }
}
```

Review the generated lockfile and dependency audit before recording acceptance.
This candidate has no verified lockfile.

## 2. Database

Provision distinct LOGIN roles named `options_lab_auth` and
`options_lab_runtime` with managed passwords. Both must be nonowners without
superuser, BYPASSRLS, CREATE ROLE, CREATE DATABASE or elevated memberships.
Keep the owner connection outside the preview. Load its URL into the current
shell as `DATABASE_URL` without recording it in command history.

```powershell
foreach ($file in '001.sql', 'runtime-role.sql', 'verify.sql') {
  psql $env:DATABASE_URL -X -v ON_ERROR_STOP=1 -f "database/$file"
  if ($LASTEXITCODE) { throw "PostgreSQL check failed for $file" }
}
```

The schema and role script are one-time operations for this disposable database.
For a disposable clone with the base schema already applied, run only the role
migration and verification after checking existing role memberships and grants.
The verification rolls back test fixtures. Confirm both runtime URLs
authenticate as the intended roles using `SELECT current_user`.

## 3. Protected preview and identity

Set the exact HTTPS `APP_ORIGIN`, the role-specific TLS connection strings as
`APP_DATABASE_URL` and `AUTH_DATABASE_URL`, and the remaining values from
`.env.example` in protected preview configuration. Use a random 32-byte hex
HMAC key and a dedicated Redis token. Configure test OIDC to issue RS256 API
access tokens with the configured issuer, audience and token type. The exchange
requires an issued-at time within five minutes. Use your provider's approved
test token flow and verify MFA policy there.

- Exchange a fresh access token with `POST /api/auth/session`, a matching Origin
  and JSON body `{}`. Confirm the cookie uses Secure, HttpOnly, SameSite=Strict
  and Path=/ and that GET returns the current identity.
- Confirm unsigned, expired, wrong-type, wrong-issuer and wrong-audience tokens
  fail. Confirm missing or wrong Origin and a non-JSON POST fail. Confirm logout,
  revocation, account disablement and expiry remove application access.
- Create isolated synthetic users in separate browser profiles. Exercise account,
  strategy and journal creation and reads. Confirm cross-user reads and writes
  are denied, including foreign-key references. Check the research interface and
  verify broker connect and order submission return 409 for an active session.
- Verify the platform overwrites the trusted forwarding header, Redis Lua
  windows behave at their configured thresholds, and Redis outages fail closed.
  Check Retry-After, provider login throttling and protected edge limits with
  controlled test traffic. Check logs for accidental credential disclosure.

Keep Phase 2 OPEN until the recorded checks and independent security review
pass. Phase 3 remains on hold.
