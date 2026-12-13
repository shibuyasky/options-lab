---
title: Paper agent UX findings
updated: 2026-12-12
owner: astra
tags: [options-lab, research, audit]
base: 3b6d096
---

# Paper Wheel discovery
[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

[Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) · 2026-12-13T03:28:39.898Z · local runner base 3b6d096 · npm run agent:paper-trade

**Modeled practice trades exercised.** 4 verified paper fills, 4 rule pairs verified, 4 journal entries reconciled.

| Width | Net equity | Cash | $100k cash | Radar results | Chain rows | Practice tickets | Fills | Manage pairs | Journal | Runtime errors | Failed steps |
|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|
| 1440 | $235,434.40 | $100,000.00 | Pass | Yes | 2940 | 5 | 2 | 2 | 2 | 0 | 0 |
| 390 | $235,434.40 | $100,000.00 | Pass | Yes | 2940 | 5 | 2 | 2 | 2 | 0 | 0 |

## Contract screening

Each viewport starts fresh. Full Chain diagnostics below use rounded display values. Practice tickets come from a separate Radar scan of the seeded portfolio. They use the Preview pricing model and modeled delta, with generation times instead of exchange timestamps. Only the numeric strategy and simulated lifecycle are tested. Reported-delta market eligibility is unverified.

| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | Also 5–10% | Also covered or funded | Good filter | Missing quote time |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1440 | NVDA | PUT | $158.75 | 294 | 294 | 115 | 1 | 1 | 0 | 0 |
| 1440 | NVDA | CALL | $158.75 | 294 | 294 | 102 | 1 | 1 | 0 | 0 |
| 1440 | COIN | PUT | $238.40 | 294 | 294 | 118 | 9 | 9 | 0 | 0 |
| 1440 | COIN | CALL | $238.40 | 294 | 294 | 100 | 2 | 0 | 0 | 0 |
| 1440 | AAPL | PUT | $231.18 | 294 | 294 | 91 | 0 | 0 | 0 | 0 |
| 1440 | AAPL | CALL | $231.18 | 294 | 294 | 78 | 0 | 0 | 0 | 0 |
| 1440 | SPY | PUT | $594.36 | 294 | 294 | 84 | 0 | 0 | 0 | 0 |
| 1440 | SPY | CALL | $594.36 | 294 | 294 | 76 | 0 | 0 | 0 | 0 |
| 1440 | TSLA | PUT | $335.72 | 294 | 294 | 115 | 5 | 5 | 0 | 0 |
| 1440 | TSLA | CALL | $335.72 | 294 | 294 | 100 | 2 | 2 | 0 | 0 |
| 390 | NVDA | PUT | $158.75 | 294 | 294 | 115 | 1 | 1 | 0 | 0 |
| 390 | NVDA | CALL | $158.75 | 294 | 294 | 102 | 1 | 1 | 0 | 0 |
| 390 | COIN | PUT | $238.40 | 294 | 294 | 118 | 9 | 9 | 0 | 0 |
| 390 | COIN | CALL | $238.40 | 294 | 294 | 100 | 2 | 0 | 0 | 0 |
| 390 | AAPL | PUT | $231.18 | 294 | 294 | 91 | 0 | 0 | 0 | 0 |
| 390 | AAPL | CALL | $231.18 | 294 | 294 | 78 | 0 | 0 | 0 | 0 |
| 390 | SPY | PUT | $594.36 | 294 | 294 | 84 | 0 | 0 | 0 | 0 |
| 390 | SPY | CALL | $594.36 | 294 | 294 | 76 | 0 | 0 | 0 | 0 |
| 390 | TSLA | PUT | $335.72 | 294 | 294 | 115 | 5 | 5 | 0 | 0 |
| 390 | TSLA | CALL | $335.72 | 294 | 294 | 100 | 2 | 2 | 0 | 0 |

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

- 1440 px after fills · cash $100,338.00 · reserved $15,400.00 · available $84,938.00.
- 1440 px · 17 steps · slowest Open Paper 2707 ms, Wheel Radar 927 ms, NVDA PUT 708 ms.
- 1440 px · P-1 · NVDA · PUT · 2026-12-18 · $154.00 · credit $175.00 · 5.68% per 30 days · 6 DTE · modeled Δ -0.2909 · score 100 · reserve $15,400.00.
- 1440 px · P-2 · NVDA · CALL · 2026-12-18 · $164.00 · credit $163.00 · 5.13% per 30 days · 6 DTE · modeled Δ 0.2981 · score 100 · reserve 100 shares.
- 390 px after fills · cash $100,338.00 · reserved $15,400.00 · available $84,938.00.
- 390 px · 17 steps · slowest Open Paper 923 ms, TSLA PUT 785 ms, SPY CALL 778 ms.
- 390 px · P-1 · NVDA · PUT · 2026-12-18 · $154.00 · credit $175.00 · 5.68% per 30 days · 6 DTE · modeled Δ -0.2909 · score 100 · reserve $15,400.00.
- 390 px · P-2 · NVDA · CALL · 2026-12-18 · $164.00 · credit $163.00 · 5.13% per 30 days · 6 DTE · modeled Δ 0.2981 · score 100 · reserve 100 shares.
- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes 0. No broker session, real orders or production access.
- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.
