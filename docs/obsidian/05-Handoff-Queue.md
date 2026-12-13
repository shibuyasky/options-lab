---
title: 05-Handoff-Queue
updated: 2026-12-12
owner: shared
tags: [options-lab, handoff]
---

# Handoff queue
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · rules in `CLAUDE.md` / `AGENTS.md`

**Code owner (only this agent edits app source, tests, config or `database/`):** `Astra` · 2026-12-12 · Preview paper-trading discovery agent

The other agent writes only to `docs/obsidian/research/` and this note. To hand over, change the owner line, commit, then start.

Item format: `- [ ] ID · task · files · source note · acceptance`

## Ready for Astra (implementation / QA)
- [ ] Paper · Verify starting cash independently of seeded positions. Connect reported quotes to a contract-specific practice ticket, local management rules and journal. See [[research/03-paper-agent-ux-findings]]. Keep simulated prices outside the live ranking gate.
- [ ] A8-apply · Run `npm run db:migrate` (owner, direct URL, `ep-hidden-boat`), then confirm `journal.created_at` is NOT NULL · [[02-Auth-and-Preview]] · user or agent with DB access
- [ ] R5 · **Next sprint.** Ex-dividend early-assignment guardrail for short calls (roadmap #5, size S) · `coveredCallPlaybook.js`, `wheelTerminal.js` + test · [[research/01-market-benchmark-roadmap]]
- [ ] A1b · SnapTrade "Refresh from broker", **blocked:** the user must confirm the plan tier (Daily or Real-time) first · `src/services/snaptrade.ts`, `public/app.js` · [[02-Auth-and-Preview]]

## Ready for Opus Review
- [ ] Check the latest Preview sign-in and compare USD net value, balance and position times to a signed-in broker account. Verify automatic live refresh during market hours. See [[04-Known-Issues-and-Changelog]].

## Done
- [x] 2026-12-12 · Paper discovery agent, strict quote and order identity checks, signed-out market lookup fixes (Astra)
- [x] 2026-12-12 · R4 · Wheel Radar: a watchlist of up to 20 tickers ranked by in-target put (same `wheelDecision`); only live quotes under 2 minutes old rank, and a pick is re-ranked when its quote expires (Opus)
- [x] 2026-12-12 · R2 · Manage action on short options prefills a 50% take-profit + 21 DTE pair; take-profit fires only on live quotes under 2 minutes old (Opus)
- [x] 2026-12-12 · R3 · Wheel IV context strip: IV Rank/Percentile, IV30 vs HV30, ATM term structure with inversion flag, display only (Opus)
- [x] 2026-12-12 · R1 · Wheel ranked table "Move (1σ)" column + inside-move marker, display only (Opus)
- [x] 2026-12-12 · A2 server `liveTime` (±5 s skew), A5 keep loaded journal pages, A6 summary on first page only, A7 Load more disabled while busy, A8 migration written (Opus)
- [x] 2026-12-12 · Astra's sprint committed; client skew tolerance, header broker as-of, null-safe `syncedUsd`, `vercel` 69.1.0, Tier-1 rule restored (Opus)
- [x] 2026-12-12 · A1(a), A2 browser checks · Broker timestamps and expiry of stock and option quotes across Wheel, Scanner and Research (Astra)
- [x] 2026-12-12 · A3 · `qa_hunter` agent exists at `.codex/agents/qa_hunter.toml` (Astra)
- [x] 2026-12-12 · Vault and tiered agent files (Opus)
- [x] 2026-12-12 · Narrow SnapTrade reset, journal paging, constraint validated (`c8971ad`, `45e8aee`) (Opus)
- [x] 2026-12-12 · Market roadmap and shadow audit (Opus)
