---
title: 05-Handoff-Queue
updated: 2026-12-12
owner: shared
tags: [options-lab, handoff]
---

# Handoff queue
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · rules in `CLAUDE.md` / `AGENTS.md`

**Code owner (only this agent edits app source, tests, config or `database/`):** `Opus` · since 2026-12-12 13:45 (Astra stopped, out of tokens)

The other agent writes only to `docs/obsidian/research/` and this note. To hand over, change the owner line, commit, then start.

Item format: `- [ ] ID · task · files · source note · acceptance`

## Ready for Astra (implementation / QA)
- [ ] A2 (server) · Browser side done. Review server clock skew in `marketDataFeeds.ts` against [[03-Wheel-Invariants]]. Keep the two-minute ceiling.
- [ ] A6 · Journal summary only on the first page (`cursor` undefined) · `src/services/journal.ts:85` · audit · `tests/journal.test.ts` still green
- [ ] A7 · Disable Load more while a journal request runs · `public/workspaceTabs.js:309` · audit · mobile audit passes twice in a row
- [ ] A5 · Keep loaded pages after a journal save, edit or delete · `public/workspaceTabs.js:442,471,479` · audit
- [ ] A8 · `journal.created_at SET NOT NULL` after checking for zero NULLs · `database/migrate_all.sql` · audit · migrate, then confirm in Neon
- [ ] A1b · SnapTrade "Refresh from broker", **blocked:** the user must confirm the plan tier (Daily or Real-time) first · `src/services/snaptrade.ts`, `public/app.js` · [[02-Auth-and-Preview]]
- [ ] R1 · Expected-move ±1σ band on ranked strikes (roadmap #1, size S) · `wheelTerminal.js`, `optionChainTable.js` · [[research/01-market-benchmark-roadmap]]

## Ready for Opus Review
- [ ] Check the latest Preview sign-in and compare USD net value, balance and position times to a signed-in broker account. Verify automatic live refresh during market hours. See [[04-Known-Issues-and-Changelog]].

## Done
- [x] 2026-12-12 · Astra's sprint committed; client skew tolerance, header broker as-of, null-safe `syncedUsd`, `vercel` 69.1.0, Tier-1 rule restored (Opus)
- [x] 2026-12-12 · A1(a), A2 browser checks · Broker timestamps and expiry of stock and option quotes across Wheel, Scanner and Research (Astra)
- [x] 2026-12-12 · A3 · `qa_hunter` agent exists at `.codex/agents/qa_hunter.toml` (Astra)
- [x] 2026-12-12 · Vault and tiered agent files (Opus)
- [x] 2026-12-12 · Narrow SnapTrade reset, journal paging, constraint validated (`c8971ad`, `45e8aee`) (Opus)
- [x] 2026-12-12 · Market roadmap and shadow audit (Opus)
