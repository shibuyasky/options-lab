---
title: Paper agent UX findings
updated: 2026-12-12
owner: astra
tags: [options-lab, research, audit]
base: 40f6380
---

# Paper Wheel discovery
[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

[Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) · 2026-12-13T02:51:13.711Z · local runner base 40f6380 · npm run agent:paper-trade

**Paper trading blocked.** 0 verified paper fills, 0 rule pairs verified, 0 journal entries reconciled.

| Width | Net equity | Cash | $100k cash | Radar results | Screened | Eligible | Fills | Manage pairs | Journal | Runtime errors | Failed steps |
|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|
| 1440 | $168,184.40 | $32,750.00 | Mismatch | No | 2940 | 0 | 0 | 0 | Unavailable | 0 | 0 |
| 390 | $168,184.40 | $32,750.00 | Mismatch | No | 2940 | 0 | 0 | 0 | Unavailable | 0 | 0 |

## Contract screening

Each viewport uses a fresh browser. The table counts displayed rows, including rejected rows. Rounded delta and yield are diagnostic only. A fill needs unrounded source values, reported delta, quality ≥65, an eligible 1–45 DTE contract, two-minute freshness, cash or shares, protected cost basis and a matching paper ticket. Same-day contracts cannot qualify.

| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | Also 5–10% | Also covered or funded | Good filter | Missing quote time |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1440 | NVDA | PUT | $128.29 | 294 | 294 | 110 | 1 | 1 | 0 | 294 |
| 1440 | NVDA | CALL | $128.29 | 294 | 294 | 94 | 0 | 0 | 0 | 294 |
| 1440 | COIN | PUT | $98.56 | 294 | 294 | 115 | 10 | 10 | 0 | 294 |
| 1440 | COIN | CALL | $98.56 | 294 | 294 | 99 | 3 | 0 | 0 | 294 |
| 1440 | AAPL | PUT | $339.46 | 294 | 294 | 104 | 0 | 0 | 0 | 294 |
| 1440 | AAPL | CALL | $339.46 | 294 | 294 | 96 | 0 | 0 | 0 | 294 |
| 1440 | SPY | PUT | $708.11 | 294 | 294 | 95 | 0 | 0 | 0 | 294 |
| 1440 | SPY | CALL | $708.11 | 294 | 294 | 88 | 0 | 0 | 0 | 294 |
| 1440 | TSLA | PUT | $351.54 | 294 | 294 | 112 | 5 | 0 | 0 | 294 |
| 1440 | TSLA | CALL | $351.54 | 294 | 294 | 98 | 1 | 1 | 0 | 294 |
| 390 | NVDA | PUT | $128.29 | 294 | 294 | 110 | 1 | 1 | 0 | 294 |
| 390 | NVDA | CALL | $128.29 | 294 | 294 | 94 | 0 | 0 | 0 | 294 |
| 390 | COIN | PUT | $98.56 | 294 | 294 | 115 | 10 | 10 | 0 | 294 |
| 390 | COIN | CALL | $98.56 | 294 | 294 | 99 | 3 | 0 | 0 | 294 |
| 390 | AAPL | PUT | $339.46 | 294 | 294 | 104 | 0 | 0 | 0 | 294 |
| 390 | AAPL | CALL | $339.46 | 294 | 294 | 96 | 0 | 0 | 0 | 294 |
| 390 | SPY | PUT | $708.11 | 294 | 294 | 95 | 0 | 0 | 0 | 294 |
| 390 | SPY | CALL | $708.11 | 294 | 294 | 88 | 0 | 0 | 0 | 294 |
| 390 | TSLA | PUT | $351.54 | 294 | 294 | 112 | 5 | 0 | 0 | 294 |
| 390 | TSLA | CALL | $351.54 | 294 | 294 | 98 | 1 | 1 | 0 | 294 |

## Bugs

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| High | Opening balance | Expected $100,000.00 starting cash. Observed $32,750.00 cash and $168,184.40 net equity. | Provide a reproducible $100,000 paper balance before any fills. |

## Missing Data

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| High | Cash-secured put | No paper put sale control is available. | Add a strike-specific paper put ticket with reserved cash. |
| High | Manage | No Manage control on paper holdings or Wheel history. | Support local 21-DTE and 50% profit alerts per short option. |
| High | Wheel Radar | Sign in for live brokerage quotes to run the Radar. | Offer a read-only paper scan without switching workspaces. |
| High | Quote quality | The practice chain uses simulated prices and modeled delta. It cannot supply a qualifying reported delta. | Offer an authorized read-only data source in Paper while keeping execution isolated. |
| High | Quote time | Rows omit a verifiable contract timestamp. | Show the feed, option quote time and stock quote time beside the score. |
| High | Trade Journal | No visible Trade Journal entry in the Paper workspace. Wheel history is a different list. | Expose a paper-only journal with contract identity, opening credit and rules. |

## High-ROI Feature Ideas

| Impact | Step | Evidence | Recommended change |
|---|---|---|---|
| High | Builder | Review has no explicit paper fill action for Cash-Secured Put. | Carry the selected strike, expiry and credit into a paper ticket. |
| High | Builder | Review has no explicit paper fill action for Covered Call. | Carry the selected strike, expiry and credit into a paper ticket. |
| High | Paper lifecycle | No eligible fills to reconcile with Journal or management rules. | Keep a paper trade ID across screening, fill, alerts and the Trade Journal. |
| Medium | Opening equity | Net equity is $168,184.40 including seeded positions. Cash is $32,750.00. | Explain how starting cash and the preloaded portfolio combine, or offer a cash-only reset. |

## Run evidence

- 1440 px · 17 steps · slowest Open Paper 2214 ms, NVDA PUT 807 ms, TSLA CALL 661 ms.
- 390 px · 17 steps · slowest Open Paper 900 ms, SPY PUT 663 ms, COIN PUT 591 ms.
- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes 0. No broker session, real orders or production access.
- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.
