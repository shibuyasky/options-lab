---
title: 02-Astra-Shadow-Audit
tags: [options-lab, research, audit]
updated: 2026-12-12
owner: opus
base: 45e8aee (feat/astra-6-3-revamp) + uncommitted AGENTS.md, docs/obsidian/
status: read-only audit; apply after Astra finishes
related: ["[[00-Home]]", "[[03-Wheel-Invariants]]", "[[04-Known-Issues-and-Changelog]]", "[[01-Market-Benchmark-Roadmap]]"]
---

# Shadow audit of the Astra 6.3 branch
[[00-Home]] · [[03-Wheel-Invariants]] · [[04-Known-Issues-and-Changelog]]

> **Live update (same session):** Astra's uncommitted diff (`app.js` +160/−81, `snaptrade.ts`, `portfolioAnalytics.ts`) adds `balancesAsOf` to the header. That covers **A1(a)**, so re-check it once it is committed. A1(b) (broker refresh) is not touched. The `app.js` line numbers below are from `45e8aee` and will shift.

**Scope:** `git log -10`, the uncommitted `AGENTS.md`, `docs/obsidian/*`, and the invariant paths in `public/` and `src/`. `.codex/agents/` is empty.

## Invariants verified as holding (no action)
- **2-minute gate.**
  - Server: `optionChainProvider.ts:190-191`, `robinhoodChain.ts:28`, `tradeGuardrails.ts:11`.
  - Client: `wheelSearch.js:35-39` (a kept live chain past 2 minutes is capped at score 44 with a reason).
- **0 DTE never normalized.**
  - Wheel DTE is whole calendar days (`optionMath.js:16` `calendarDays`).
  - `csp.js:40` normalizes only when `dte > 0`, and `csp.js:53` adds "Expires today".
  - `wheelSearch.js:49` ranks only `dte > 0`.
- **Cost basis.**
  - `wheelSearch.js:43-47` caps calls below the basis.
  - `wheelTerminal.js:152-154` offers ceilings only at or above the basis.
  - `wheelLadder.js` separates the original basis from the adjusted break-even.
- **APP_ORIGIN.** Writes need an exact `Origin` match plus JSON (`api/[...route].ts:107-109`), and `src/auth.ts:36-39` requires an exact HTTPS origin.
- **RLS.** Tenant work goes through `tenant(sessionHash, …)` (`api/[...route].ts:186`). Journal SQL always filters `user_id=$1`.

## Findings, ranked

| ID | Sev | Where | Issue | Minimal fix |
|---|---|---|---|---|
| A1 | **High (UX/data)** | `src/services/snaptrade.ts:226-251`; `public/app.js:436-441` | **Likely cause of the stale $6,082.** On SnapTrade's Daily plan, holdings, balances and total value are cached and refreshed once a day. A manual refresh needs `connections.refreshBrokerageAuthorization`, which is asynchronous and may be charged. `syncBroker` never calls it, so the 10-minute live sync (`app.js:433`) re-reads the cache. The header pill `Net Liq $X` (`app.js:439`) shows **no as-of time**. The overview KPI does (`portfolioOverview.js:53`). | (a) Append the broker as-of age to `netLiqParts`, reusing `brokerAsOf` from `portfolioOverview.js:302`, e.g. `Net Liq $6,082 · broker 9:31 AM`. (b) First confirm the plan tier on the SnapTrade dashboard billing page. If Daily, add a rate-limited "Refresh from broker" action that calls `refreshBrokerageAuthorization`, then re-syncs once `data_freshness.as_of` advances. Without webhooks, poll ≤ 3 times. |
| A2 | Low | `public/components/optionMath.js:11` | `quotesFresh` accepts **future** timestamps (negative age), so a skewed provider clock keeps quotes "fresh" until the stamp plus 2 minutes. The server uses `age >= 0` (`optionChainProvider.ts:190`), `portfolioMarks.js:16` allows −5 s, and `marketDataFeeds.ts:278,321` uses `Math.abs` (±2 minutes). | One rule everywhere: `const age = now + ahead - Math.min(...times); return times.length > 0 && age >= -5_000 && age <= 120_000;`. Replace `Math.abs(now - t) <= 120_000` in `marketDataFeeds.ts:278,321` with the same window. Add one test in `tests/tableSort.test.ts` (it already covers `quotesFresh`). |
| A3 | ✅ Resolved (qa_hunter.toml added) | `AGENTS.md` (uncommitted) | It tells agents to "invoke `qa_hunter`", but no such agent exists (`.codex/agents/` is empty). | Create `.codex/agents/qa_hunter.*`, or drop the line. |
| A4 | Low | `src/services/snaptrade.ts:135-138` | SnapTrade's docs don't list code `0000` ("user not found"). The detail regex resets on a matching message whatever the code. | Confirm `0000` with SnapTrade support or a real 401 body. If unconfirmed, keep `1083` plus the exact detail strings only. |
| A5 | Low | `public/workspaceTabs.js:442,471,479` | After a journal save, edit or delete, `refresh()` reloads page 1 only, so pages loaded with Load more disappear. | Accept and document it, or re-fetch with `limit = min(100, entriesData.length)` in `refresh()` after a mutation. |
| A6 | Low (perf) | `src/services/journal.ts:85-88` | The full-tenant summary (`unnest(tags)` + jsonb casts) runs on **every** page, including Load more. | Run the summary only when `cursor === undefined`. The UI already keeps the summary from page 1 (`workspaceTabs.js:309-318` never reads it). |
| A7 | Low | `public/workspaceTabs.js:309`; `setupRequests` at `:30` | Load more sits outside `#journal-fields`. Clicking it while a request runs is silently ignored, which caused the flaky mobile audit fixed in `45e8aee`. | Set `loadMore.disabled = true` before `request.run` and restore it in `refresh`/`loadMore`, or show `aria-busy` on `#journal-entries`. |
| A8 | Low | `database/001.sql:17` | `journal.created_at` has no `NOT NULL`. A NULL row breaks keyset paging (`nextCursor` becomes `"null_<id>"`). | `ALTER TABLE public.journal ALTER COLUMN created_at SET NOT NULL;` in `migrate_all.sql` after checking `SELECT count(*) FROM journal WHERE created_at IS NULL` = 0. |
| A9 | Info | `docs/obsidian/04-Known-Issues-and-Changelog.md` | It lists the $6,082 issue as open with no hypothesis. | Link it to A1. |

## Rough edges and overbuild
- **Two yield conventions.** `strategyScanner.ts:86` and `coveredCallPlaybook.js:192` annualize (×365/DTE), while the Wheel uses the 30-day equivalent. The Autopilot and Wheel screens can show different "yield" numbers for the same contract. Label the annualized ones "annualized", or move them to the 30-day metric.
- **Freshness constant.** `120_000` / `120000` is repeated in 8+ places. Export one `QUOTE_MAX_AGE_MS` from `tradeGuardrails.ts`, mirror it in `optionMath.js`, and fix it together with A2.

## Hand-back order
1. A1(a)
2. A2
3. A3
4. A6
5. A7
6. A1(b), after the plan tier is confirmed
7. A8, which needs the DB step from the [[02-Auth-and-Preview]] flow

Run `typecheck`, `test`, `build`, `audit:site` and `audit:mobile` after each.
