---
title: Paper agent UX findings
updated: 2026-12-12
owner: astra
tags: [options-lab, research, audit]
base: 8659aad
---

# Paper Wheel discovery
[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

[Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) · 2026-12-13T04:41:36.542Z · local runner base 8659aad · npm run agent:paper-trade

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
| 1440 | TSLA | PUT | $335.72 | 294 | 294 | 115 | 4 | 4 | 0 | 0 |
| 1440 | TSLA | CALL | $335.72 | 294 | 294 | 100 | 2 | 2 | 0 | 0 |
| 390 | NVDA | PUT | $158.75 | 294 | 294 | 115 | 1 | 1 | 0 | 0 |
| 390 | NVDA | CALL | $158.75 | 294 | 294 | 102 | 1 | 1 | 0 | 0 |
| 390 | COIN | PUT | $238.40 | 294 | 294 | 118 | 9 | 9 | 0 | 0 |
| 390 | COIN | CALL | $238.40 | 294 | 294 | 100 | 2 | 0 | 0 | 0 |
| 390 | AAPL | PUT | $231.18 | 294 | 294 | 91 | 0 | 0 | 0 | 0 |
| 390 | AAPL | CALL | $231.18 | 294 | 294 | 78 | 0 | 0 | 0 | 0 |
| 390 | SPY | PUT | $594.36 | 294 | 294 | 84 | 0 | 0 | 0 | 0 |
| 390 | SPY | CALL | $594.36 | 294 | 294 | 76 | 0 | 0 | 0 | 0 |
| 390 | TSLA | PUT | $335.72 | 294 | 294 | 115 | 4 | 4 | 0 | 0 |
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

- 1440 px after fills · cash $100,335.00 · reserved $15,400.00 · available $84,935.00.
- 1440 px · 17 steps · slowest Open Paper 1588 ms, NVDA PUT 1062 ms, NVDA CALL 1060 ms.
- 1440 px · P-1 · NVDA · PUT · 2026-12-18 · $154.00 · credit $173.00 · 5.62% per 30 days · 6 DTE · modeled Δ -0.2902 · score 100 · reserve $15,400.00.
- 1440 px · P-2 · NVDA · CALL · 2026-12-18 · $164.00 · credit $162.00 · 5.10% per 30 days · 6 DTE · modeled Δ 0.2972 · score 100 · reserve 100 shares.
- 390 px after fills · cash $100,335.00 · reserved $15,400.00 · available $84,935.00.
- 390 px · 17 steps · slowest COIN PUT 1035 ms, Open Paper 969 ms, COIN CALL 869 ms.
- 390 px · P-1 · NVDA · PUT · 2026-12-18 · $154.00 · credit $173.00 · 5.62% per 30 days · 6 DTE · modeled Δ -0.2902 · score 100 · reserve $15,400.00.
- 390 px · P-2 · NVDA · CALL · 2026-12-18 · $164.00 · credit $162.00 · 5.10% per 30 days · 6 DTE · modeled Δ 0.2972 · score 100 · reserve 100 shares.
- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes 0. No broker session, real orders or production access.
- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.
