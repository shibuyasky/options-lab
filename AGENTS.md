# Options Lab (`options-lab`) · agent routing
`CLAUDE.md` (Claude Code) and `AGENTS.md` (Codex) are identical: edit both together.

## Context tiers (load the least that answers the question)
| Tier | Read | When |
|---|---|---|
| 1 · always first | `docs/obsidian/00-Home.md` + `docs/obsidian/05-Handoff-Queue.md` | Every session, before any source search |
| 2 · targeted | ONE linked note for the subsystem you touch | Never bulk-read the vault |
| 3 · symbols | `graphify-out/` (`GRAPH_REPORT.md`, `graph.json`) | Exact symbol/file dependency lookups |
| 4 · source | Only the files tiers 1–3 point to | Last |

| Touching | Tier-2 note |
|---|---|
| Routes, services, DB, RLS | `docs/obsidian/01-Architecture.md` |
| Auth0, APP_ORIGIN, Preview, SnapTrade/Robinhood OAuth, deploy | `docs/obsidian/02-Auth-and-Preview.md` |
| Wheel scoring, quotes, chain/ladder UI, tickets | `docs/obsidian/03-Wheel-Invariants.md` |
| Bugs, history, open items | `docs/obsidian/04-Known-Issues-and-Changelog.md` |

Graphify = what calls what (AST facts). Obsidian = intent, invariants, handoffs. Never copy one into the other.

## Operating rules
1. **Tier 1 first.** Read `docs/obsidian/00-Home.md` and `docs/obsidian/05-Handoff-Queue.md` before searching any source files. Update the vault when architecture or routes change.
2. **Tier 2 only.** Open the single note for the subsystem you touch.
3. **Graphify vs Obsidian.** Use `graphify-out/` for symbol lookups and `docs/obsidian/` for architecture intent, invariants and handoffs.
4. **Compound at sprint end.** Before finishing a sprint or PR, run `docs/obsidian/templates/compound-checklist.md`:
   - update the affected note;
   - append a 3-line entry to `04-Known-Issues-and-Changelog.md`;
   - update `05-Handoff-Queue.md`.
5. **Parallel safety.** One agent owns code edits at a time, named under "Code owner" in `05-Handoff-Queue.md`. The other agent writes only to `docs/obsidian/research/` and `05-Handoff-Queue.md`.

## Hard rules
- Paper trading only. Never enable live order execution.
- Never remove SnapTrade stale-credential auto-recovery (`src/services/snaptrade.ts`) or the live brokerage sync indicators.
- Deploy only to Vercel **Preview** and assign the fixed alias. Never merge `main` or promote production.
- Invoke `qa_hunter` via /subagents or ask "Run qa_hunter against the current diff". Use fresh command results.
- Never print or commit secrets (`.env*`, connection strings, tokens).
- Delegate file searches to `Explore` (haiku), test/build runs to `test-runner` (haiku), and diff reviews to `code-reviewer` (sonnet). Codex uses `.codex/agents/qa_hunter.toml` for audits.

## Post-Change User Handoff Report
Every feature or UI change must save the complete report in `docs/obsidian/research/latest-change-report.md` and print it in the final reply. Include these four sections every time.
1. What Moved & Where to Find It — Markdown table with Feature | Old Location | New Location | What Changed.
2. How Kevin Can Personally Test It (Step-by-Step) — exact clicks and visible outcomes starting at https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper.
3. AI Agent Trading Verification — list exact PASS/FAIL checks and trades with rerun commands `npm run agent:paper-trade -- --local` and `npm run qa:full`. Disclose skips, untested paths and fixtures.
4. Data Source / Sign-In Requirements — distinguish signed-out functionality, authenticated providers and live brokerage keys. Never imply a simulated fill is a broker order.

## Verify, then ship
```sh
npm run typecheck && npm test && npm run build
npm run audit:site     # 1440px
npm run audit:mobile   # 390px
```
After every check passes:
- Stage only the files you changed: `git add <paths>`, never `git add -A`, because the other agent may have work in the tree.
- Commit with a concise message and push the current feature branch.
- Never push if any check fails.

## Token & Quota Discipline

- **Filter verbose logs:** Route `npm test`, `npm run build`, `audit:site`, `audit:mobile` and `agent:paper-trade` through `rtk` or pipe to `tail -n 30`, so only exit codes and failures enter context.
- **Targeted iteration:** Run single-file tests while iterating; run the full `typecheck` + `test` + `build` + `audit` + `agent:paper-trade` chain only once, at the end, before committing.
- **Minimal reads:** Search for specific symbols or functions instead of reading whole files up front.
- **One task per thread:** Keep each session scoped to a single feature and rely on `docs/obsidian/05-Handoff-Queue.md` for state.
