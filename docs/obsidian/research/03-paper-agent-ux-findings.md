---
title: Paper agent UX findings
updated: 2026-12-13
owner: astra
tags: [options-lab, research, audit]
base: 9032e55
---

# Paper Wheel discovery
[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

[Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) · 2026-12-13T06:41:39.341Z · local runner base 9032e55 · npm run agent:paper-trade

**Modeled practice trades exercised.** 4 verified paper fills, 4 rule pairs verified, 4 journal entries reconciled.

| Width | Net equity | Cash | $100k cash | Radar results | Chain rows | Practice tickets | Fills | Manage pairs | Journal | Runtime errors | Failed steps |
|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|
| 1440 | $100,000.00 | $100,000.00 | Pass | Yes | 2940 | 2 | 2 | 2 | 2 | 0 | 0 |
| 390 | $100,000.00 | $100,000.00 | Pass | Yes | 2940 | 2 | 2 | 2 | 2 | 0 | 0 |

## Contract screening

Each viewport starts fresh at $100,000 cash. Wheel Finder diagnostics below use rounded display values. Practice tickets come from a separate Radar scan of the practice watchlist. They use the Preview pricing model and modeled delta, with generation times instead of exchange timestamps. Only the numeric strategy and simulated lifecycle are tested. Reported-delta market eligibility is unverified.

| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | Also 5–10% | Also covered or funded | Good filter | Missing quote time |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1440 | NVDA | PUT | $158.75 | 294 | 294 | 116 | 2 | 2 | 12 | 0 |
| 1440 | NVDA | CALL | $158.75 | 294 | 294 | 102 | 2 | 0 | 6 | 0 |
| 1440 | SPY | PUT | $594.36 | 294 | 294 | 84 | 0 | 0 | 0 | 0 |
| 1440 | SPY | CALL | $594.36 | 294 | 294 | 76 | 0 | 0 | 0 | 0 |
| 1440 | QQQ | PUT | $512.75 | 294 | 294 | 94 | 0 | 0 | 1 | 0 |
| 1440 | QQQ | CALL | $512.75 | 294 | 294 | 87 | 0 | 0 | 0 | 0 |
| 1440 | AAPL | PUT | $231.18 | 294 | 294 | 90 | 0 | 0 | 1 | 0 |
| 1440 | AAPL | CALL | $231.18 | 294 | 294 | 78 | 0 | 0 | 0 | 0 |
| 1440 | AMD | PUT | $146.55 | 294 | 294 | 110 | 1 | 1 | 11 | 0 |
| 1440 | AMD | CALL | $146.55 | 294 | 294 | 100 | 1 | 0 | 4 | 0 |
| 390 | NVDA | PUT | $158.75 | 294 | 294 | 116 | 2 | 2 | 12 | 0 |
| 390 | NVDA | CALL | $158.75 | 294 | 294 | 102 | 2 | 0 | 6 | 0 |
| 390 | SPY | PUT | $594.36 | 294 | 294 | 84 | 0 | 0 | 0 | 0 |
| 390 | SPY | CALL | $594.36 | 294 | 294 | 76 | 0 | 0 | 0 | 0 |
| 390 | QQQ | PUT | $512.75 | 294 | 294 | 94 | 0 | 0 | 1 | 0 |
| 390 | QQQ | CALL | $512.75 | 294 | 294 | 87 | 0 | 0 | 0 | 0 |
| 390 | AAPL | PUT | $231.18 | 294 | 294 | 90 | 0 | 0 | 1 | 0 |
| 390 | AAPL | CALL | $231.18 | 294 | 294 | 78 | 0 | 0 | 0 | 0 |
| 390 | AMD | PUT | $146.55 | 294 | 294 | 110 | 1 | 1 | 11 | 0 |
| 390 | AMD | CALL | $146.55 | 294 | 294 | 100 | 1 | 0 | 4 | 0 |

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

- 1440 px after fills · cash $100,285.00 · reserved $29,500.00 · available $70,785.00.
- 1440 px · 17 steps · slowest Paper batch 2109 ms, Open Paper 1217 ms, Wheel Radar 1104 ms.
- 1440 px · P-1 · NVDA · PUT · 2026-12-18 · $153.00 · credit $144.00 · 5.65% per 30 days · 5 DTE · modeled Δ -0.2532 · score 100 · reserve $15,300.00.
- 1440 px · P-2 · AMD · PUT · 2026-12-18 · $142.00 · credit $141.00 · 5.96% per 30 days · 5 DTE · modeled Δ -0.2750 · score 100 · reserve $14,200.00.
- 390 px after fills · cash $100,285.00 · reserved $29,500.00 · available $70,785.00.
- 390 px · 17 steps · slowest Paper batch 2719 ms, NVDA CALL 1383 ms, Wheel Radar 746 ms.
- 390 px · P-1 · NVDA · PUT · 2026-12-18 · $153.00 · credit $144.00 · 5.65% per 30 days · 5 DTE · modeled Δ -0.2532 · score 100 · reserve $15,300.00.
- 390 px · P-2 · AMD · PUT · 2026-12-18 · $142.00 · credit $141.00 · 5.96% per 30 days · 5 DTE · modeled Δ -0.2750 · score 100 · reserve $14,200.00.
- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes 0. No broker session, real orders or production access.
- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.
