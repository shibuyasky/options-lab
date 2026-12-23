---
title: latest-change-report
updated: 2026-12-22
owner: Claude
tags: [options-lab, handoff]
---
# IV Rank block becomes a warning · 2026-12-22

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]] · [[research/11-ivr-gate-real-quotes-results]] · branch `feat/options-lab-6-4-overhaul`

**Status:** Preview only: `options-buwibqpca` (`b24c37a`) on https://optionslab-preview.vercel.app. Production is unchanged. Undo: `options-dea68a7th` (`7561531`). The report for the rest of 6.4 is in [`3674223`](https://github.com/shibuyasky/options-lab/blob/3674223/docs/obsidian/research/latest-change-report.md).

**Why:** on real SPY, QQQ and IWM quotes from 2013 to 2025, allowing trades only at IV Rank 30–70 did not improve results. The block had been adopted from simulated markets. Single stocks are untested.

## 1. What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Contract pick | Strategy Builder card: "No pick" outside IV Rank 30–70 | Same card | The pick stays. A warning on the card says "IV Rank 12 outside 30–70". |
| Wheel Radar | "No pick" row outside 30–70 | Same table | The ticker ranks normally, with the warning in its Status. |
| Scan market | Left out tickers outside 30–70 before loading chains | Same button | All screened stocks are scanned, 10 at a time. A rate-limited ticker now shows as such instead of disappearing. |
| Autopilot | No Wheel proposal outside 30–70 | Insights → Autopilot | The proposal appears with an IV Rank warning among its checks. Credit spreads still need IV Rank 50 or higher. |
| Covered-call alerts | Warning on the alert; score sheet said "Not eligible" | Same | The warning stays. The score sheet no longer calls the contract ineligible for IV Rank. |
| Journal advice | Named IV Rank 30–70 as a rule | Live → Journal, new entries | Names only the delta and expiration rules. |

Unchanged: strict gate of 65, delta at most 0.30, 1 to 45 days, all quote checks, and the Paper yield limits.

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://optionslab-preview.vercel.app/#paper and sign in, because signed-out practice cannot read IV Rank. Switch to **Live**.
2. Open **Strategy Builder** and search a ticker whose IV Rank is below 30 or above 70. The card shows the warning, and a pick if a contract passes the other checks.
3. Open **Wheel Radar** and scan the same ticker during market hours. Its Status shows the warning, not "No pick".
4. Click **Scan market**. The status line no longer mentions IV Rank.
5. Open **Insights** and click **Harvest 30-DTE Wheel Premium**. A proposal outside 30–70 lists IV Rank as a warning.

## 3. AI Agent Trading Verification
Rerun with `npm run agent:paper-trade -- --local` and `npm run qa:full`.
- PASS `npm run typecheck` and `npm run build`, wheel engine included
- PASS `npm test`: 617 pass, 0 fail, 25 skipped because they need a database, plus 12 in the wheel engine
- PASS `npm run audit:site`: 104 checks, 0 errors, with new checks that an IV Rank of 12 keeps its pick and shows the warning. The first run stopped on a mistake in that new audit step; the rerun passed
- PASS `npm run audit:mobile`: 106 checks at 390 and 106 at 360, 0 errors
- PASS `npm run qa:full`: 628 checks at six widths and 475 account checks, 0 errors
- PASS `npm run agent:paper-trade -- --local` at 1440, 390 and 360: shares, covered call, cash-secured put, winning close, spread, journal, CSV
- PASS Preview: health ok, the new code is served, Gemini brief 18 steps, 0 failed, 0 warnings
- All but the Preview line use sample data (fixtures).
- NOT TESTED: the 25 database tests (no database code changed), signed-in pages on Preview with real quotes, Safari and Firefox

## 4. Data Source & Sign-In Requirements
- **Signed out:** practice cannot read IV Rank, so it shows "unavailable" as before.
- **Signed in:** IV Rank comes from the market overview. Radar picks still need live quotes under two minutes old.
- **Broker:** nothing here places an order. Paper fills are simulated.
- **Research data:** the option quotes behind the study have no documented origin. They stay on this computer, outside git, and are not used by the app.
