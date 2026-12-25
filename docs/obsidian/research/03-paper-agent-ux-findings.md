---
title: Paper agent UX findings
updated: 2026-12-24
owner: astra
tags: [options-lab, research, audit]
base: 9ccc578
---

# Paper Wheel discovery
[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

[Preview](https://optionslab-preview.vercel.app) · 2026-12-25T00:25:01.970Z · local runner base 9ccc578 · npm run agent:paper-trade

**Modeled practice trades exercised.** 6 verified paper fills, 6 rule pairs verified, 6 journal entries reconciled.

| Width | Net equity | Cash | $100k cash | Radar results | Chain rows | Practice tickets | Fills | Manage pairs | Journal | Runtime errors | Failed steps |
|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|
| 1440 | $100,000.00 | $100,000.00 | Pass | Yes | 2940 | 3 | 2 | 2 | 2 | 0 | 0 |
| 390 | $100,000.00 | $100,000.00 | Pass | Yes | 2940 | 3 | 2 | 2 | 2 | 0 | 0 |
| 360 | $100,000.00 | $100,000.00 | Pass | Yes | 2940 | 3 | 2 | 2 | 2 | 0 | 0 |

## Contract screening

Each viewport starts fresh at $100,000 cash. Wheel Finder diagnostics below use rounded display values. Practice tickets come from a separate Radar scan of the practice watchlist. They use the Preview pricing model and modeled delta, with generation times instead of exchange timestamps. Only the numeric strategy and simulated lifecycle are tested. Reported-delta market eligibility is unverified.

| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | IVR 30–70 | Practice yield + collateral | Good filter | Missing quote time |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1440 | NVDA | PUT | $140.86 | 294 | 294 | 112 | Unverified | 1 | 9 | 0 |
| 1440 | NVDA | CALL | $140.86 | 294 | 294 | 99 | Unverified | 0 | 4 | 0 |
| 1440 | SPY | PUT | $739.84 | 294 | 294 | 104 | Unverified | 0 | 0 | 0 |
| 1440 | SPY | CALL | $739.84 | 294 | 294 | 96 | Unverified | 0 | 0 | 0 |
| 1440 | QQQ | PUT | $679.75 | 294 | 294 | 108 | Unverified | 0 | 0 | 0 |
| 1440 | QQQ | CALL | $679.75 | 294 | 294 | 101 | Unverified | 0 | 0 | 0 |
| 1440 | AAPL | PUT | $345.53 | 294 | 294 | 109 | Unverified | 0 | 0 | 0 |
| 1440 | AAPL | CALL | $345.53 | 294 | 294 | 98 | Unverified | 0 | 0 | 0 |
| 1440 | AMD | PUT | $479.70 | 294 | 294 | 113 | Unverified | 1 | 5 | 0 |
| 1440 | AMD | CALL | $479.70 | 294 | 294 | 100 | Unverified | 0 | 1 | 0 |
| 390 | NVDA | PUT | $140.86 | 294 | 294 | 112 | Unverified | 1 | 9 | 0 |
| 390 | NVDA | CALL | $140.86 | 294 | 294 | 99 | Unverified | 0 | 4 | 0 |
| 390 | SPY | PUT | $739.84 | 294 | 294 | 104 | Unverified | 0 | 0 | 0 |
| 390 | SPY | CALL | $739.84 | 294 | 294 | 96 | Unverified | 0 | 0 | 0 |
| 390 | QQQ | PUT | $679.75 | 294 | 294 | 108 | Unverified | 0 | 0 | 0 |
| 390 | QQQ | CALL | $679.75 | 294 | 294 | 101 | Unverified | 0 | 0 | 0 |
| 390 | AAPL | PUT | $345.53 | 294 | 294 | 109 | Unverified | 0 | 0 | 0 |
| 390 | AAPL | CALL | $345.53 | 294 | 294 | 98 | Unverified | 0 | 0 | 0 |
| 390 | AMD | PUT | $479.70 | 294 | 294 | 113 | Unverified | 1 | 5 | 0 |
| 390 | AMD | CALL | $479.70 | 294 | 294 | 100 | Unverified | 0 | 1 | 0 |
| 360 | NVDA | PUT | $140.86 | 294 | 294 | 112 | Unverified | 1 | 9 | 0 |
| 360 | NVDA | CALL | $140.86 | 294 | 294 | 99 | Unverified | 0 | 4 | 0 |
| 360 | SPY | PUT | $739.84 | 294 | 294 | 104 | Unverified | 0 | 0 | 0 |
| 360 | SPY | CALL | $739.84 | 294 | 294 | 96 | Unverified | 0 | 0 | 0 |
| 360 | QQQ | PUT | $679.75 | 294 | 294 | 108 | Unverified | 0 | 0 | 0 |
| 360 | QQQ | CALL | $679.75 | 294 | 294 | 101 | Unverified | 0 | 0 | 0 |
| 360 | AAPL | PUT | $345.53 | 294 | 294 | 109 | Unverified | 0 | 0 | 0 |
| 360 | AAPL | CALL | $345.53 | 294 | 294 | 98 | Unverified | 0 | 0 | 0 |
| 360 | AMD | PUT | $479.70 | 294 | 294 | 113 | Unverified | 1 | 5 | 0 |
| 360 | AMD | CALL | $479.70 | 294 | 294 | 100 | Unverified | 0 | 1 | 0 |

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

- 1440 px · 45 / 90 / 180 / 365 DTE displayed 6 / 12 / 25 / 52 modeled expirations. First and last week filters and both reset controls passed.
- 1440 px · R5 showed the missing-date reminder, flagged a hypothetical $2.50 dividend on an ITM call and restored the reminder after clearing it.
- 1440 px · Put assigned → 100 shares at $134.37 effective basis · cash $86,563.00 · equity $14,086.00 · net $100,649.00.
- 1440 px · Called away → stock $1,200.00 + combined premiums $272.00 = realized $1,472.00.
- 1440 px after settlement · cash $101,472.00 · reserved $0.00 · available $101,472.00.
- 1440 px · 18 steps · slowest Paper Wheel lifecycle 2564 ms, Open Paper 2053 ms, NVDA PUT 1983 ms.
- 1440 px · P-1 · NVDA · PUT · 2026-12-31 · $136.00 · credit $163.00 · 5.14% per 30 days · 7 DTE · modeled Δ -0.2807 · score 100 · reserve $13,600.00.
- 1440 px · P-2 · NVDA · CALL · 2026-12-31 · $148.00 · credit $109.00 · 3.32% per 30 days · 7 DTE · modeled Δ 0.2256 · score 70 · reserve 100 shares.
- 390 px · 45 / 90 / 180 / 365 DTE displayed 6 / 12 / 25 / 52 modeled expirations. First and last week filters and both reset controls passed.
- 390 px · R5 showed the missing-date reminder, flagged a hypothetical $2.50 dividend on an ITM call and restored the reminder after clearing it.
- 390 px · Put assigned → 100 shares at $134.37 effective basis · cash $86,563.00 · equity $14,086.00 · net $100,649.00.
- 390 px · Called away → stock $1,200.00 + combined premiums $272.00 = realized $1,472.00.
- 390 px after settlement · cash $101,472.00 · reserved $0.00 · available $101,472.00.
- 390 px · 18 steps · slowest Paper Wheel lifecycle 2432 ms, NVDA PUT 1897 ms, Open Paper 1075 ms.
- 390 px · P-1 · NVDA · PUT · 2026-12-31 · $136.00 · credit $163.00 · 5.14% per 30 days · 7 DTE · modeled Δ -0.2807 · score 100 · reserve $13,600.00.
- 390 px · P-2 · NVDA · CALL · 2026-12-31 · $148.00 · credit $109.00 · 3.32% per 30 days · 7 DTE · modeled Δ 0.2256 · score 70 · reserve 100 shares.
- 360 px · 45 / 90 / 180 / 365 DTE displayed 6 / 12 / 25 / 52 modeled expirations. First and last week filters and both reset controls passed.
- 360 px · R5 showed the missing-date reminder, flagged a hypothetical $2.50 dividend on an ITM call and restored the reminder after clearing it.
- 360 px · Put assigned → 100 shares at $134.37 effective basis · cash $86,563.00 · equity $14,086.00 · net $100,649.00.
- 360 px · Called away → stock $1,200.00 + combined premiums $272.00 = realized $1,472.00.
- 360 px after settlement · cash $101,472.00 · reserved $0.00 · available $101,472.00.
- 360 px · 18 steps · slowest Paper Wheel lifecycle 2516 ms, NVDA PUT 1812 ms, Open Paper 1625 ms.
- 360 px · P-1 · NVDA · PUT · 2026-12-31 · $136.00 · credit $163.00 · 5.14% per 30 days · 7 DTE · modeled Δ -0.2807 · score 100 · reserve $13,600.00.
- 360 px · P-2 · NVDA · CALL · 2026-12-31 · $148.00 · credit $109.00 · 3.32% per 30 days · 7 DTE · modeled Δ 0.2256 · score 70 · reserve 100 shares.
- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes 0. No broker session, real orders or production access.
- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.
