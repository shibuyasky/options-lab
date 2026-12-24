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
| 6.4 types, API shapes and file ownership | [[06-v64-Swarm-Contracts]] |
| Strategy bots: rules, ledger events, runner | [[07-Strategy-Bots-Contract]] |
| Bugs, sprint history, open items | [[04-Known-Issues-and-Changelog]] |
| Who does what next | [[05-Handoff-Queue]] |
| Market research and feature roadmap | [[research/01-market-benchmark-roadmap]] |
| Latest shadow audit (ranked fixes) | [[research/02-astra-shadow-audit]] |
| Wheel Monte Carlo backtest (`scripts/backtest/wheel_sim.py`) | [[research/02-wheel-backtest-results]] |
| Paper Mode discovery on Preview | [[research/03-paper-agent-ux-findings]] · `npm run agent:paper-trade` |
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

## Tool & skill routing
| When | Use | Who |
|---|---|---|
| Run several agents in parallel, review diffs, open PRs | **T3 Code** (`t3` in the repo root): primary control plane. One git worktree per thread, turn-by-turn diff view, commit/push/PR. Its own `/mcp` endpoint lets agents read T3 projects and threads (read-only by default); it does not share MCP servers. | user |
| Find files or symbols | `graphify-out/` first (rebuilt by the post-commit hook), then the `Explore` agent (haiku) | both |
| Typecheck, test, build | `test-runner` agent (haiku) | Opus |
| Review a diff before commit | `code-reviewer` agent (sonnet); `agent-skills:code-review-and-quality` for a multi-axis pass | Opus |
| Full desktop and mobile QA | `.codex/agents/qa_hunter.toml` | Astra |
| Edit Wheel scoring, ceilings or hedges | `wheel-check` skill + [[03-Wheel-Invariants]] | both |
| Prepare a deploy | `deploy-ready` skill, then [[02-Auth-and-Preview]] (Preview only) | both |
| Library or API facts | `context7` MCP | both |
| Read-only SQL or schema | `neon-ro` MCP (`.mcp.json`; run `/mcp` once to sign in). Migrations stay `npm run db:migrate` | Opus |
| Deploy status, logs, env | Vercel plugin skills + its MCP (run `/mcp` once to sign in); `vercel` CLI 69.1.0 | Opus |
| Reproduce a UI bug by hand | `playwright` MCP; regressions go in `scripts/audit-site.mjs` | Opus |
| Failing test, auth/origin change, UI work | `agent-skills:` `debugging-and-error-recovery`, `security-and-hardening`, `frontend-ui-engineering` | both |
| Writing vault notes | `obsidian:obsidian-markdown`; new notes from [[templates/sprint-note]] | both |
| Every task | Ponytail (always on, both CLIs); RTK hook + `token-optimizer` MCP compress Codex shell output | auto |
| Second opinion | The Stop hook writes `gemini-review.md` (gitignored); review it with `gemini` | user |

## Current release
Run `npm run agent:paper-trade` for the Preview practice workflow. [[research/03-paper-agent-ux-findings]] separates modeled practice fills from reported market quotes.
Work on `feat/astra-6-3-revamp` and deploy only to [[02-Auth-and-Preview|Preview]]. Read [[04-Known-Issues-and-Changelog]] for the last verified state and [[05-Handoff-Queue]] for code ownership. Automatic live quote refresh requires a separate market-hours check.
