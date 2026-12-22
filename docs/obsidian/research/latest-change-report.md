---
title: latest-change-report
updated: 2026-12-22
owner: Codex
tags: [options-lab, handoff]
---
# Open source readiness · 2026-12-22

Local branch `feat/oss-readiness` from `c235c62`. No deployment or publication.

## What moved and where to find it

| Feature | Old location | New location | What changed |
| --- | --- | --- | --- |
| Replay, calendar and pricing | `src/services/` and `src/market-date.ts` | `packages/wheel-engine/src/` | App adapters preserve existing imports. The package adds validated replay and payoff utilities. |
| Contributor setup | README | README, CONTRIBUTING, `.github/`, [tickets](../../GOOD-FIRST-ISSUES.md) | Setup, governance, CI, Scorecard and ten drafts. |

## How Kevin can personally test it

1. Open [Paper Preview](https://optionslab-preview.vercel.app/#paper) signed out. This is the existing deployment, so it can only show the prior behavior.
2. Choose a practice ticker in Paper, select a simulated put and open its review. Verify the simulation label and reserved collateral. Close the review without submitting.
3. In the local checkout run `npm test -w options-wheel-engine` for the new package. The two-strike test expects 100 remaining shares and an adjusted basis of 81.50.

## AI agent trading verification

- PASS on Node 26.15.0 for `npm run typecheck`, `npm test` and `npm run build`. 547 passed, 0 failed, 6 database skips. CI targets Node 22.
- BLOCKED at browser startup for `npm run audit:site`, `npm run audit:mobile`, `npm run qa:full` and `npm run agent:paper-trade -- --local`. Playwright reported spawn EPERM. No browser checks completed and no trades were verified.
- The packed module passed its 12 tests and the README examples in a fresh local consumer. Those repeat checks are excluded from the total.

## Data source and sign-in requirements

Package tests use synthetic inputs. Signed-out Paper resets on reload. Saved state needs sign-in. Reported chains and read-only broker sync require configured providers and authorization. No live order path exists. No authenticated sessions or external providers were tested.

[Review and release commands](../../OSS-RELEASE.md) · [Previous report at the base commit](https://github.com/shibuyasky/options-lab/blob/c235c62c32d993a25d1e6fc767e3c0d962851507/docs/obsidian/research/latest-change-report.md)
