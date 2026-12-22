---
title: 00-MASTER-ACTION-PLAN
updated: 2026-12-19
owner: claude
tags: [options-lab, audit, plan, research]
---

# Master action plan

Merged from four read-only audits of `feat/astra-6-3-revamp` at `4966f68` plus Astra's uncommitted work, read 2026-12-19 from 11:32 to 11:43 ET. Exact snippets, examples and tests are in the linked reports.

- [[01-security-hobby-audit]] (SEC)
- [[02-math-invariants-audit]] (MATH)
- [[03-qa-coverage-blueprint]] (QA, BUG)
- [[04-perf-and-next-wave]] (PERF, features)

**Line numbers will have moved.** Find each place by the code quoted in its report.

## Counts

| Audit | P0 | P1 | P2 |
|---|---:|---:|---:|
| Security and Hobby | 0 | 3 | 12 |
| Wheel math | 2 | 10 | 4 |
| QA coverage | 3 | 9 | 6 |
| Performance | 0 | 5 | 6 |
| **Total** | **5** | **27** | **28** |

The three QA P0s are missing checks, not known wrong behaviour. Two suspected product bugs (BUG-1, BUG-2) are not counted. X-01 in the security report is the same defect as MATH-01 and is counted once, under MATH.

**How sure are we?** The "Checked" column below means:
- **Code:** the orchestrator re-read the cited code on the working tree and it matches the finding.
- **Agent:** only the auditing agent checked it.

Nothing was confirmed on a live account or in a browser.

## Before starting

1. Wait until Astra has committed and the owner line in [[05-Handoff-Queue]] has changed.
2. Run the full test suite. Agent 2 saw `paper-management.test.ts`, "a hold suppresses only its exact reason", fail on a copy of the uncommitted work: "ITM / ATM" now comes before the expected `R5`. Settle that first, so later failures are not confused with it.
3. Search for each quoted snippet again. Drop any item Astra has already fixed.
4. Signed in, read `positions[].kind` in the `/api/portfolio` response. `stock` or `etf` confirms MATH-01 on live data.

## Fix queue

One commit per step, each with its test.

### Wave 1: wrong money figures and lost work

| Step | Items | Sev | Change | Files | Checked |
|---:|---|---|---|---|---|
| 1 | MATH-01, QA-03 | P0 | Rename SnapTrade share kinds to `equity` once, before `syncedAccounts = portfolio.accounts`. In the same commit change the audit fixtures from `equity` to `stock`, and make the fixture total equal the sum of its accounts, so the old bug would fail the audit. | `public/app.js`, `scripts/audit-site.mjs` | Code |
| 2 | MATH-02 | P0 | Record the fill that closed each put cycle in the full replay and book P&L on that fill only. Then re-journal stored rows once. | `src/services/wheelLedger.ts`, `src/services/journal.ts` | Code |
| 3 | PERF-01, PERF-02, PERF-03 | P1 | Keep unsaved notes across a refresh, sync on tab return only when due, and stop background syncs clearing the AI report and Autopilot work. | `public/workspaceTabs.js`, `public/app.js` | Code |
| 4 | MATH-05, MATH-04, then MATH-03 | P1 | Make the profit pool right before fixing how it is split: include rolled-call P&L, defer call P&L until the shares leave, then split the total pool instead of the remainder. | `public/paperLedger.js`, `public/profitAllocator.js` | Code |
| 5 | MATH-15, MATH-07 | P1 | Count open spreads in ticker stress and the 20% cap, and re-price them from fresh chain rows. | `public/portfolioImpact.js`, `public/paperSizer.js`, `public/paperLedger.js`, `public/paperDesk.js` | Agent |

Notes on these steps:
- **Step 1:** the rename is safe in the browser. No browser request sends positions back, and the API does not read them from a request body. Do not rename the stored kind: server filters use `stock`, `etf` and so on, and would stop matching `equity`.
- **Step 2:** the fix has not been run. Add the four cases in the MATH-02 table as tests first. The re-journal pass changes stored data, so take a Neon branch or backup and get the owner's approval.
- **Step 3:** PERF-02 also reduces the overlapping syncs behind SEC-01. An explicit "Sync now" must always work.

### Wave 2: reliability and remaining money paths

| Step | Items | Sev | Change | Files | Checked |
|---:|---|---|---|---|---|
| 6 | SEC-01, SEC-09 | P1, P2 | Do not wait for the sync lock, add an app query timeout, raise the pool to 10, and handle connections lost mid-transaction. | `src/db.ts`, `src/services/snaptrade.ts` | Code (SEC-01) |
| 7 | QA-01, QA-02 | P0 | Add the exposure bar check and the Radar to Full chain to ticket check (Blocks 1 and 2). | `scripts/` | Code (no existing check found) |
| 8 | BUG-1, QA-07 | P1 | List every held call in the roll drawer, then add Block 6. | `public/components/wheelTerminal.js`, `scripts/` | Code |
| 9 | MATH-06 | P1 | Let Paper settle a short option that expired worthless. | `public/paperLedger.js`, `public/paperManagement.js`, `public/paperDesk.js` | Agent |
| 10 | MATH-09, MATH-11 | P1 | Use the covered lot's basis on the call ticket, and print `Est. Δ` at the four sites that show a plain delta. | `public/paperPanels.js`, `public/components/` | Agent |
| 11 | SEC-03 | P1 | Report a missing Greeks feed instead of `ok`. Keep the delta rule. | `src/services/ccOpportunityEngine.ts`, `public/components/notificationCenter.js` | Code |
| 12 | MATH-08 | P1 | Include stock P&L from called-away shares in the adjusted break-even. Needs a migration, so it has its own step. | `src/services/wheelLedger.ts`, `database/` | Agent |

### Wave 3: load, test strength and hardening

| Step | Items | Sev | Change | Checked |
|---:|---|---|---|---|
| 13 | PERF-05, PERF-04 | P1 | Stop polling for hidden holdings, honour Retry-After, and rescan delayed feeds every 5 minutes. Give quote polling its own limiter **before** Alpaca is enabled. | Agent |
| 14 | QA-04, 05, 06, 08, 09, 10, 11, 12 | P1 | Add the remaining test blocks. Start with QA-09, because today the paper agent can record a bug and still exit 0. QA-12 has no drafted block. | Agent |
| 15 | SEC-02 | P1 if sign-up is open | Disable public sign-up in Auth0. A code allowlist is optional; set its variable in every environment first, or the owner is locked out. | Agent |
| 16 | BUG-2 and all P2 items | P2 | Take these when their files are next open. SEC-05 and SEC-07 are the cheapest. | Agent |

MATH-10 is not in the queue. It is the first owner decision below.

## Owner decisions

1. **MATH-10:** may Paper sell a call below the original assignment price when the whole cycle still profits? [[03-Wheel-Invariants]] says no, except a labelled repair call. `paper-lifecycle.test.ts` expects yes. Change one of them.
2. **SEC-02:** is public sign-up enabled in Auth0, including the Google connection?
3. **SEC-03:** add a Tradier key? Without one or Alpaca, background covered-call alerts cannot fire. This is already `Scan-feed` in the queue.
4. **MATH-02:** approve the re-journal pass over stored rows once the fix is tested.

## Release-blocking checks

| Check | Automated coverage today | What unblocks it |
|---|---|---|
| Vault audit | Weak: the fixture total does not match its accounts | Step 1, QA-04, then one signed-in market-hours check |
| Review QA | None for Radar to Full chain to ticket | Step 7, then one open-market check |
| Phase 2 cockpit | Partial: queue order and exposure bar unchecked | Step 7, QA-05 |
| Phase 3 impact | Arithmetic only | Step 5, QA-06 |
| R-qa, roll drawer | None; the paper agent opens the drawer itself | Step 8 |
| Mobile 390px | Partial: scripted click, badge text not read | QA-08, then a real phone |
| M-qa | The four ways to close are automated; Esc with the palette open is not | QA-10 |
| P-qa | Runs, but can pass with recorded bugs | QA-09 |

The drafted Playwright blocks pass a syntax check only. Expect small selector or timing fixes on the first run.

## Vercel Hobby

- `vercel.json` has one daily cron, so it complies.
- The 10s to 60s limit in the brief is outdated. Agent 1 reports that Vercel now documents 300s on Hobby with Fluid compute. The project's own setting was not checked.
- Only theoretical worst cases exceed 300s: the cron with 10 tickers on a slow Yahoo (SEC-07), very large broker syncs (SEC-13), and Alpaca paging on `market/options`.

## Next-wave features

Start after Wave 1, because features 1 to 3 depend on correct shares and realized P&L.

| Order | Feature | Size | Depends on |
|---:|---|---|---|
| 1 | Assignment cash calendar | S | Step 1 |
| 2 | Remaining yield on held short options | S | Step 1 |
| 3 | Realized premium return by ticker | S | Step 2 |
| 4 | Load price history into the backtester | S | Both chart feeds being split-adjusted (unverified) |
| 5 | Event guard for held short options | M | Astra's `eventGuard.js` being committed |

Beta-weighted delta and broker sync health were dropped because the app already has both.

## Not verified

- Live `positions[].kind`, SnapTrade fill timestamps and any signed-in behaviour.
- Auth0 sign-up policy, Vercel project settings, Neon pooler use, and whether Alpaca is configured on Preview.
- Any fix in a browser. MATH-03 to MATH-06 and SEC-09 were tried on scratch copies; the other fixes were not run.
- Timings: all performance impacts are estimated from code.
