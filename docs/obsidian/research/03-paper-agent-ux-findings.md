---
title: Paper agent UX findings
updated: 2026-12-13
owner: astra
tags: [options-lab, research, audit]
base: 7ffb1c4
---

# Paper Wheel discovery
[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

[Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) · 2026-12-13T17:04:04.234Z · local runner base 7ffb1c4 · npm run agent:paper-trade

**Modeled practice trades exercised.** 4 verified paper fills, 4 rule pairs verified, 4 journal entries reconciled.

| Width | Net equity | Cash | $100k cash | Radar results | Chain rows | Practice tickets | Fills | Manage pairs | Journal | Runtime errors | Failed steps |
|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|
| 1440 | $100,000.00 | $100,000.00 | Pass | Yes | 2940 | 3 | 2 | 2 | 2 | 0 | 0 |
| 390 | $100,000.00 | $100,000.00 | Pass | Yes | 2940 | 3 | 2 | 2 | 2 | 0 | 0 |

## Contract screening

Each viewport starts fresh at $100,000 cash. Wheel Finder diagnostics below use rounded display values. Practice tickets come from a separate Radar scan of the practice watchlist. They use the Preview pricing model and modeled delta, with generation times instead of exchange timestamps. Only the numeric strategy and simulated lifecycle are tested. Reported-delta market eligibility is unverified.

| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | IVR 30–70 | Practice yield + collateral | Good filter | Missing quote time |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1440 | NVDA | PUT | $158.75 | 294 | 294 | 116 | Unverified | 2 | 11 | 0 |
| 1440 | NVDA | CALL | $158.75 | 294 | 294 | 101 | Unverified | 0 | 6 | 0 |
| 1440 | SPY | PUT | $594.36 | 294 | 294 | 82 | Unverified | 0 | 0 | 0 |
| 1440 | SPY | CALL | $594.36 | 294 | 294 | 76 | Unverified | 0 | 0 | 0 |
| 1440 | QQQ | PUT | $512.75 | 294 | 294 | 93 | Unverified | 0 | 1 | 0 |
| 1440 | QQQ | CALL | $512.75 | 294 | 294 | 86 | Unverified | 0 | 0 | 0 |
| 1440 | AAPL | PUT | $231.18 | 294 | 294 | 88 | Unverified | 0 | 1 | 0 |
| 1440 | AAPL | CALL | $231.18 | 294 | 294 | 78 | Unverified | 0 | 0 | 0 |
| 1440 | AMD | PUT | $146.55 | 294 | 294 | 110 | Unverified | 1 | 8 | 0 |
| 1440 | AMD | CALL | $146.55 | 294 | 294 | 100 | Unverified | 0 | 4 | 0 |
| 390 | NVDA | PUT | $158.75 | 294 | 294 | 116 | Unverified | 2 | 11 | 0 |
| 390 | NVDA | CALL | $158.75 | 294 | 294 | 101 | Unverified | 0 | 6 | 0 |
| 390 | SPY | PUT | $594.36 | 294 | 294 | 82 | Unverified | 0 | 0 | 0 |
| 390 | SPY | CALL | $594.36 | 294 | 294 | 76 | Unverified | 0 | 0 | 0 |
| 390 | QQQ | PUT | $512.75 | 294 | 294 | 93 | Unverified | 0 | 1 | 0 |
| 390 | QQQ | CALL | $512.75 | 294 | 294 | 86 | Unverified | 0 | 0 | 0 |
| 390 | AAPL | PUT | $231.18 | 294 | 294 | 88 | Unverified | 0 | 1 | 0 |
| 390 | AAPL | CALL | $231.18 | 294 | 294 | 78 | Unverified | 0 | 0 | 0 |
| 390 | AMD | PUT | $146.55 | 294 | 294 | 110 | Unverified | 1 | 8 | 0 |
| 390 | AMD | CALL | $146.55 | 294 | 294 | 100 | Unverified | 0 | 4 | 0 |

## Bugs

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| — | — | None observed | — |

## Missing Data

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| — | — | None observed | — |

## High-ROI Feature Ideas

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| — | — | None observed | — |

## Run evidence

- 1440 px · 45 / 90 / 180 / 365 DTE displayed 6 / 13 / 26 / 52 modeled expirations. First and last week filters and both reset controls passed.
- 1440 px · R5 showed the missing-date reminder, flagged a hypothetical $2.50 dividend on an ITM call and restored the reminder after clearing it.
- 1440 px · Put assigned → 100 shares at $151.68 effective basis · cash $84,832.00 · equity $15,875.00 · net $100,707.00.
- 1440 px · Called away → stock $1,100.00 + combined premiums $279.00 = realized $1,379.00.
- 1440 px after settlement · cash $101,379.00 · reserved $0.00 · available $101,379.00.
- 1440 px · 18 steps · slowest Open Paper 2367 ms, Wheel Radar 1136 ms, Paper Wheel lifecycle 938 ms.
- 1440 px · P-1 · NVDA · PUT · 2026-12-18 · $153.00 · credit $132.00 · 5.18% per 30 days · 5 DTE · modeled Δ -0.2455 · score 100 · reserve $15,300.00.
- 1440 px · P-2 · NVDA · CALL · 2026-12-18 · $164.00 · credit $147.00 · 5.56% per 30 days · 5 DTE · modeled Δ 0.2868 · score 100 · reserve 100 shares.
- 390 px · 45 / 90 / 180 / 365 DTE displayed 6 / 13 / 26 / 52 modeled expirations. First and last week filters and both reset controls passed.
- 390 px · R5 showed the missing-date reminder, flagged a hypothetical $2.50 dividend on an ITM call and restored the reminder after clearing it.
- 390 px · Put assigned → 100 shares at $151.68 effective basis · cash $84,832.00 · equity $15,875.00 · net $100,707.00.
- 390 px · Called away → stock $1,100.00 + combined premiums $279.00 = realized $1,379.00.
- 390 px after settlement · cash $101,379.00 · reserved $0.00 · available $101,379.00.
- 390 px · 18 steps · slowest NVDA CALL 1429 ms, Paper Wheel lifecycle 1038 ms, R5 dividend reminder 964 ms.
- 390 px · P-1 · NVDA · PUT · 2026-12-18 · $153.00 · credit $132.00 · 5.18% per 30 days · 5 DTE · modeled Δ -0.2455 · score 100 · reserve $15,300.00.
- 390 px · P-2 · NVDA · CALL · 2026-12-18 · $164.00 · credit $147.00 · 5.56% per 30 days · 5 DTE · modeled Δ 0.2868 · score 100 · reserve 100 shares.
- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes 0. No broker session, real orders or production access.
- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.
