---
title: latest-change-report
updated: 2026-12-29
owner: Claude
tags: [options-lab, handoff]
---

# Unsettled Leaderboard weeks and the owner-only Tradier token

On Preview only. Production and Neon were not changed. The report for the sizer and the December 25 work is the [previous version of this file](https://github.com/shibuyasky/options-lab/blob/ad7b259/docs/obsidian/research/latest-change-report.md).

Why Dec 21–24 looked empty: all 300 tracked contracts (150 puts, 150 calls) expire on January 8 or 15, so none has a result. Winners Only had nothing to list, while the badge claimed a verified settlement. The data is correct.

## What moved and where to find it

| Feature | Old location | New location | What changed |
|---|---|---|---|
| Dec 21–24 list | Leaderboard → **Dec 21–24**, opened on Winners Only | Same | Opens on **Show All Tracked**, best Wheel Score first, with a note that nothing has expired yet. Winners Only still works. |
| Week badge | "Verified Live Settlement" on every live week | Same | **Open · Awaiting Expiry**, then **Partially Settled (X/Y)**, and Verified only when all have settled. |
| Open rows | "Carried Over · Open", profit "—" | Same | **Open · Exp Jan 15**, the week-end mark with "Est.", and profit marked "Unrealized". |
| Sorting by realized profit or ROC | Same | Same | The server already put open rows last in both directions. A test now guards it. |
| Settlement time | At the closing bell | Same | 20 minutes after it: 1:20 PM ET on an early close, 4:20 PM ET otherwise. Free quotes run 15 minutes late. |
| Tradier token | Also used for a member's broker sync and some public scans | Owner only | Members and visitors get the public delayed feeds. The weekly GitHub job no longer reads the token. |
| Greeks time | Not shown | Scanner contract review | **Greeks updated** with the time, when the feed reports one. It never counts as the quote's age. |
| Tradier check | Not there | `scripts/check-tradier.mjs` | Prints environment, quote age, Greeks age, spread and rate limit. Never prints the token. |

## How Kevin can personally test it

1. Open https://optionslab-preview.vercel.app/#paper and choose **Leaderboard**.
2. Choose **Dec 21–24**. **Show All Tracked** is already selected, the badge says **Open · Awaiting Expiry**, and the note reads "0 contracts have expired yet — showing all 150 carried-over contracts until their expiration dates."
3. Read any row: the outcome says **Open · Exp Jan 8** or **Jan 15**, and the profit says **Unrealized**.
4. Click **Winners Only**. The list is empty and says why. Click **Show All Tracked** to return.
5. Choose **Covered Calls (CCs)**. It opens the same way.
6. Choose **Dec 14–18**. It still opens on Winners Only.
7. For Tradier, add `TRADIER_API_TOKEN=…` to `.env.local` in the project folder. During market hours run `node --experimental-strip-types scripts/check-tradier.mjs`. It should say Production and a quote age of a few seconds.

## AI agent trading verification

| Check | Result | Detail |
|---|---|---|
| `npm run typecheck`, `npm run build` | PASS | |
| `npm test` | PASS | App 727 passed, 0 failed, 35 skipped (need a database). Wheel engine 12 passed |
| `npm run test:db` on a disposable local PostgreSQL | PASS | 834 passed, 0 failed, 1 skipped (it covers running without a database). Includes a member's `brokers/sync` through the real route |
| `npm run audit:site` | PASS | 116 checks, 0 errors at 1440 |
| `npm run audit:mobile` | PASS | 122 checks each at 390 and 360, 0 errors |
| `npm run qa:full` | PASS | 116 checks on four desktop widths, 122 on two phones, 475 account checks, 0 errors |
| `npm run agent:paper-trade -- --local` | PASS | 1440, 390, 360: shares, covered call, put, winning close, spread, journal, CSV, reconciled to the cent |
| Preview `options-f5pwyw1yx`, signed out | PASS | Health ok; audits at 1440 and 390, 9 checks each, 0 errors. The real Dec 21–24 week shows 150 open puts and 150 open calls at both sizes. The first run failed on an audit step that assumed no real contract qualifies in market hours; the previous build failed it too, and the step is corrected |
| `scripts/check-tradier.mjs` | PASS after the close | Production token, HTTP 200, SPY quote 1 s old, all 60 options with Greeks. Option quote age in market hours is not measured |

Rerun: `npm run agent:paper-trade -- --local`, `npm run qa:full`.

**Not tested:** option quote age from Tradier in market hours, a signed-in Live session, a real phone. The audits use fixture data; the unsettled week in them is built from sample contracts.

## Data source and sign-in requirements

The Leaderboard works signed out, on delayed Yahoo quotes and real closing prices. Tradier quotes need the owner account. Member Ranked Paper orders stay refused, because no feed open to members reports when a quote was made. Live holdings need SnapTrade. Every fill is a Paper simulation; no broker order is ever sent.
