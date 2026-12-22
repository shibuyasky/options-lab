# Contributing to Options Lab

A useful first contribution starts with a reproducible example. Use invented tickers and balances and keep screenshots free of identifiers. Read the [code of conduct](CODE_OF_CONDUCT.md) and use [private disclosure](SECURITY.md) for vulnerabilities.

## Claim a starter task

1. Find an open [good first issue](https://github.com/shibuyasky/options-lab/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22). Check assignees, recent comments and linked PRs. A draft in [the backlog](docs/GOOD-FIRST-ISSUES.md) may still be unpublished.
2. Comment with your proposed approach and a test case. Ask the maintainer to confirm the task is available. If you stop working on it, leave a short handoff.
3. Fork the repository and create one focused branch from the upstream default. Use a fresh checkout and Node.js 22.x.

```sh
git clone https://github.com/YOUR-LOGIN/options-lab.git
cd options-lab
git remote add upstream https://github.com/shibuyasky/options-lab.git
git fetch upstream
git switch -c fix/issue-number upstream/feat/astra-6-3-revamp
npm ci
```

Use the [quickstart](README.md#five-minute-local-quickstart) to copy the blank environment template if needed. Unit tests and the wheel package work without broker access or a database. For UI checks install Chromium once with `npx playwright install chromium`. Use a disposable database for optional integration checks.

## Required checks

```sh
node --experimental-strip-types --test tests/wheelLedger.test.ts
npm test -w options-wheel-engine
npm run typecheck
npm test
npm run build
```

For browser changes also run `npm run audit:site`, `npm run audit:mobile`, `npm run qa:full` and `npm run agent:paper-trade -- --local`. Keep previews, live accounts and real provider credentials out of fixtures.

## Wheel math review

- Rank on bid before fees. A standard put reserves strike × 100 per contract. A covered call needs 100 unreserved shares. Never rank 0 DTE on annualized or 30-day yield.
- Replay one account at a time. Keep currencies separate. Apply signed premium once. Track realized stock gains separately and return principal separately from profit.
- For partial call-away, remove proportional weighted cost in imported history. Paper locks eligible lots FIFO. Exercise multi-lot and partial cases. Test both linked and unrelated same-day fills. A roll closes at ask and opens at bid together in Paper.
- Preserve the original cost floor for rolls. The [invariants](docs/obsidian/03-Wheel-Invariants.md) describe labeled repair calls and the adjusted break-even exception.
- Use Eastern dates for integer DTE and session close for fractional pricing. Keep browser and server calendars in sync. Reject live picks with missing, mixed or stale inputs. Keep estimated prices visibly modeled.
- Live order execution stays disabled. A modeling or UI change must never submit a broker order.

## Submit a pull request

Review `git diff --check` and the staged diff. Commit only related paths. Push the topic branch to your fork and open a PR against the upstream default branch. Link the issue, explain the behavior and list actual results, skips and fixture limitations. Include reproduction steps for a bug and before/after screenshots for UI changes. Review and understand every line, including any tool-assisted work. Do not commit local environment files, credentials, personal data, generated packages or audit output.
