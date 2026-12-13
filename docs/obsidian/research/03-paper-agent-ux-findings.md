---
title: Paper agent UX findings
updated: 2026-12-13
owner: astra
tags: [options-lab, research, audit]
base: 69054cc
---

# Paper Wheel discovery
[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

[Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) · 2026-12-13T05:35:37.206Z · local runner base 69054cc · npm run agent:paper-trade

**Modeled practice trades exercised.** 4 verified paper fills, 4 rule pairs verified, 4 journal entries reconciled.

| Width | Net equity | Cash | $100k cash | Radar results | Chain rows | Practice tickets | Fills | Manage pairs | Journal | Runtime errors | Failed steps |
|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|
| 1440 | $235,434.40 | $100,000.00 | Pass | Yes | 2940 | 5 | 2 | 2 | 2 | 0 | 0 |
| 390 | $235,434.40 | $100,000.00 | Pass | Yes | 2940 | 5 | 2 | 2 | 2 | 0 | 0 |

## Contract screening

Each viewport starts fresh. Full Chain diagnostics below use rounded display values. Practice tickets come from a separate Radar scan of the seeded portfolio. They use the Preview pricing model and modeled delta, with generation times instead of exchange timestamps. Only the numeric strategy and simulated lifecycle are tested. Reported-delta market eligibility is unverified.

| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | Also 5–10% | Also covered or funded | Good filter | Missing quote time |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1440 | NVDA | PUT | $158.75 | 294 | 294 | 116 | 2 | 2 | 0 | 0 |
| 1440 | NVDA | CALL | $158.75 | 294 | 294 | 102 | 2 | 2 | 0 | 0 |
| 1440 | COIN | PUT | $238.40 | 294 | 294 | 118 | 13 | 13 | 0 | 0 |
| 1440 | COIN | CALL | $238.40 | 294 | 294 | 100 | 4 | 0 | 0 | 0 |
| 1440 | AAPL | PUT | $231.18 | 294 | 294 | 91 | 0 | 0 | 0 | 0 |
| 1440 | AAPL | CALL | $231.18 | 294 | 294 | 78 | 0 | 0 | 0 | 0 |
| 1440 | SPY | PUT | $594.36 | 294 | 294 | 84 | 0 | 0 | 0 | 0 |
| 1440 | SPY | CALL | $594.36 | 294 | 294 | 76 | 0 | 0 | 0 | 0 |
| 1440 | TSLA | PUT | $335.72 | 294 | 294 | 115 | 7 | 7 | 0 | 0 |
| 1440 | TSLA | CALL | $335.72 | 294 | 294 | 100 | 3 | 3 | 0 | 0 |
| 390 | NVDA | PUT | $158.75 | 294 | 294 | 116 | 2 | 2 | 0 | 0 |
| 390 | NVDA | CALL | $158.75 | 294 | 294 | 102 | 2 | 2 | 0 | 0 |
| 390 | COIN | PUT | $238.40 | 294 | 294 | 118 | 13 | 13 | 0 | 0 |
| 390 | COIN | CALL | $238.40 | 294 | 294 | 100 | 4 | 0 | 0 | 0 |
| 390 | AAPL | PUT | $231.18 | 294 | 294 | 91 | 0 | 0 | 0 | 0 |
| 390 | AAPL | CALL | $231.18 | 294 | 294 | 78 | 0 | 0 | 0 | 0 |
| 390 | SPY | PUT | $594.36 | 294 | 294 | 84 | 0 | 0 | 0 | 0 |
| 390 | SPY | CALL | $594.36 | 294 | 294 | 76 | 0 | 0 | 0 | 0 |
| 390 | TSLA | PUT | $335.72 | 294 | 294 | 115 | 7 | 7 | 0 | 0 |
| 390 | TSLA | CALL | $335.72 | 294 | 294 | 100 | 3 | 3 | 0 | 0 |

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

- 1440 px after fills · cash $100,306.00 · reserved $15,300.00 · available $85,006.00.
- 1440 px · 17 steps · slowest Open Paper 2361 ms, NVDA PUT 779 ms, SPY PUT 730 ms.
- 1440 px · P-1 · NVDA · PUT · 2026-12-18 · $153.00 · credit $145.00 · 5.69% per 30 days · 5 DTE · modeled Δ -0.2540 · score 100 · reserve $15,300.00.
- 1440 px · P-2 · NVDA · CALL · 2026-12-18 · $164.00 · credit $161.00 · 6.09% per 30 days · 5 DTE · modeled Δ 0.2964 · score 100 · reserve 100 shares.
- 390 px after fills · cash $100,306.00 · reserved $15,300.00 · available $85,006.00.
- 390 px · 17 steps · slowest Open Paper 858 ms, SPY PUT 772 ms, NVDA CALL 721 ms.
- 390 px · P-1 · NVDA · PUT · 2026-12-18 · $153.00 · credit $145.00 · 5.69% per 30 days · 5 DTE · modeled Δ -0.2540 · score 100 · reserve $15,300.00.
- 390 px · P-2 · NVDA · CALL · 2026-12-18 · $164.00 · credit $161.00 · 6.09% per 30 days · 5 DTE · modeled Δ 0.2964 · score 100 · reserve 100 shares.
- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes 0. No broker session, real orders or production access.
- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.
