---
title: Paper agent UX findings
updated: 2026-12-20
owner: astra
tags: [options-lab, research, audit]
base: d25fea8
---

# Paper Wheel discovery
[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

[Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) · 2026-12-21T02:44:11.718Z · local runner base d25fea8 · npm run agent:paper-trade

**Incomplete run.** 0 verified paper fills, 0 rule pairs verified, 0 journal entries reconciled.

| Width | Net equity | Cash | $100k cash | Radar results | Chain rows | Practice tickets | Fills | Manage pairs | Journal | Runtime errors | Failed steps |
|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|
| 1440 | unknown | unknown | Mismatch | No | 0 | unknown | 0 | 0 | Unavailable | 1 | 1 |

## Contract screening

Each viewport starts fresh at $100,000 cash. Wheel Finder diagnostics below use rounded display values. Practice tickets come from a separate Radar scan of the practice watchlist. They use the Preview pricing model and modeled delta, with generation times instead of exchange timestamps. Only the numeric strategy and simulated lifecycle are tested. Reported-delta market eligibility is unverified.

| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | IVR 30–70 | Practice yield + collateral | Good filter | Missing quote time |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|

## Bugs

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| Critical | Open Paper | Browser run stopped. | Check local Chromium availability, Preview access and the paper-mode boundary. |
| High | Access | Preview requested a redirect. No credentials were forwarded. | Check Vercel Preview protection. |
| High | Open Paper | Failed GET / | Inspect this step in a clean Paper session. |
| High | Open Paper | Step did not complete at 1440 px. | Reproduce from the prior step and verify that the control is visible and actionable. |

## Missing Data

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| — | — | None observed | — |

## High-ROI Feature Ideas

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| — | — | None observed | — |

## Run evidence

- 1440 px · 1 steps · slowest Open Paper 194 ms.
- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes 0. No broker session, real orders or production access.
- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.
