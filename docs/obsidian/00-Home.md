---
title: 00-Home
updated: 2026-12-12
owner: shared
tags: [options-lab, index]
---

# Options Lab · Home
This is the Tier-1 router: read this note plus [[05-Handoff-Queue]], then open **one** note below. Use `graphify-out/` for symbol lookups.

## Route by subsystem
| Touching | Open |
|---|---|
| `public/` modules, `api/[...route].ts`, `src/services/`, Neon RLS | [[01-Architecture]] |
| Auth0, `APP_ORIGIN`, Preview alias, SnapTrade/Robinhood OAuth, deploys | [[02-Auth-and-Preview]] |
| Wheel scoring, quote freshness, chain/ladder UI, tickets | [[03-Wheel-Invariants]] |
| Bugs, sprint history, open items | [[04-Known-Issues-and-Changelog]] |
| Who does what next | [[05-Handoff-Queue]] |
| Market research and feature roadmap | [[research/01-market-benchmark-roadmap]] |
| Latest shadow audit (ranked fixes) | [[research/02-astra-shadow-audit]] |
| New research or audit note | copy [[templates/sprint-note]] |
| Sprint end | run [[templates/compound-checklist]] |

Long-form references outside the vault: `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/LIVE_MARKET_DATA.md`, `docs/ROBINHOOD-QUOTES.md`, `docs/CLAUDE-HANDOFF.md`.

## Verify
Run these from the repository root and check every exit code.
```sh
npm run typecheck
npm test
npm run build
npm run audit:site     # 1440px, expect 0 errors
npm run audit:mobile   # 390px, expect 0 errors
```

Use `.codex/agents/qa_hunter.toml` to run these checks. See `dist/audit/site.json` and `site-mobile.json`. Set `AUDIT_SCREENSHOTS=1` for local fixture captures only.

## Current release
Work on `feat/astra-6-3-revamp` and deploy only to [[02-Auth-and-Preview|Preview]]. Read [[04-Known-Issues-and-Changelog]] for the last verified state and [[05-Handoff-Queue]] for code ownership. Automatic live quote refresh requires a separate market-hours check.
