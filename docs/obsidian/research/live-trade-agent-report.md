---
title: Live trade agent report
updated: 2026-12-17
owner: shared
tags: [options-lab, qa, agent]
---

# Live trade agent report
[[../05-Handoff-Queue]] · Written by `scripts/agents/watch-live-trade-agent.mjs`. Screenshots stay in `dist/`, which is not committed.

## Latest run

- **Run:** 2026-12-17T21:32:47.379Z · 8 s · headless · slow motion 0 ms
- **Target:** this checkout on localhost, real quotes, made-up account holding the example contract
- **Result:** 0 issues in 86 checks
- **Example contract:** FIGR 2026-12-24 $29.00 call · bid $0.25 / ask $0.45 · Yahoo delayed · made-up fill at $0.45

### Improvement log

- The example contract has a spread above 50% of its midpoint, so its Open P&L at the midpoint is soft. The drawer also shows P&L at the ask; a last-trade price would narrow this, but the feed sends no trade time.
- Brokers send no bid and ask from the moment of the fill, so the edge card compares with the quote now and says so. Saving the quote when a sync first sees a new fill would make it exact.
- Fill odds come from the position inside the spread, not from order-book data. Comparing them with your real fills over time would calibrate them.

### Checks

| Time (UTC) | Step | Check | Result | Detail |
|---|---|---|---|---|
| 21:32:49 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | Sync finishes and the button is ready again | PASS |  |
| 21:32:49 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | Stats opens from the Wheel Ledger | PASS |  |
| 21:32:50 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | Stats opens from the Journal | PASS |  |
| 21:32:50 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | The contract is listed in the Overview, Wheel Ledger and Journal | PASS | Overview, Wheel Ledger, Journal |
| 21:32:50 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | Searching opens no console errors | PASS |  |
| 21:32:50 | 3 · Open Live Trade Stats | The badge says whether the trade is synced or manual | PASS |  |
| 21:32:50 | 3 · Open Live Trade Stats | Card: Live P&L & Profit Capture | PASS |  |
| 21:32:50 | 3 · Open Live Trade Stats | Card: Negotiation & Execution Edge | PASS |  |
| 21:32:50 | 3 · Open Live Trade Stats | Card: Safety, Greeks & Outcome | PASS |  |
| 21:32:50 | 3 · Open Live Trade Stats | Card: Next Step | PASS |  |
| 21:32:50 | 3 · Open Live Trade Stats | No NaN, undefined or null on screen | PASS |  |
| 21:32:50 | 3 · Open Live Trade Stats | Drawer does not overflow | PASS |  |
| 21:32:50 | 3 · Open Live Trade Stats | Drawer text meets WCAG AA contrast | PASS |  |
| 21:32:51 | 4 · Recalculate every stat independently | Entry credit is the example fill | PASS | shows $45.00, expected 45.00 |
| 21:32:51 | 4 · Recalculate every stat independently | Spot matches the feed | PASS | $26.80 vs $26.80 |
| 21:32:51 | 4 · Recalculate every stat independently | Days left | PASS | shows 7, expected 7.00 |
| 21:32:51 | 4 · Recalculate every stat independently | Bid and ask match the feed | PASS | $0.25 – $0.45 |
| 21:32:51 | 4 · Recalculate every stat independently | Current mark is the midpoint | PASS | shows $0.35 / sh, expected 0.35 |
| 21:32:51 | 4 · Recalculate every stat independently | Open P&L | PASS | shows +$10.00, expected 10.00 |
| 21:32:51 | 4 · Recalculate every stat independently | P&L if closed at the ask | PASS | shows +$0.00, expected 0.00 |
| 21:32:51 | 4 · Recalculate every stat independently | % of max profit captured | PASS | shows 22.2%, expected 22.22 |
| 21:32:51 | 4 · Recalculate every stat independently | Price improvement vs bid | PASS | shows +$20.00, expected 20.00 |
| 21:32:51 | 4 · Recalculate every stat independently | Edge versus midpoint | PASS | shows +$10.00, expected 10.00 |
| 21:32:51 | 4 · Recalculate every stat independently | The edge card says it uses the quote now | PASS |  |
| 21:32:51 | 4 · Recalculate every stat independently | OTM cushion in dollars | PASS | shows +$2.20 (8.2%), expected 2.20 |
| 21:32:51 | 4 · Recalculate every stat independently | OTM cushion in percent | PASS | +$2.20 (8.2%) |
| 21:32:51 | 4 · Recalculate every stat independently | Delta | PASS | shows 0.22, expected 0.22 |
| 21:32:51 | 4 · Recalculate every stat independently | Est. probability OTM is 1 − |Δ| | PASS | shows 78%, expected 78.00 |
| 21:32:51 | 4 · Recalculate every stat independently | Delta is labelled by its source | PASS | estimated_bs |
| 21:32:51 | 4 · Recalculate every stat independently | Term return | PASS | shows 1.68%, expected 1.68 |
| 21:32:51 | 4 · Recalculate every stat independently | 30-day pace | PASS | shows 7.20%, expected 7.20 |
| 21:32:51 | 4 · Recalculate every stat independently | Effective breakeven | PASS | shows $24.55, expected 24.55 |
| 21:32:51 | 4 · Recalculate every stat independently | Max total profit | PASS | shows $445.00, expected 445.00 |
| 21:32:51 | 4 · Recalculate every stat independently | A next step is suggested | PASS | On Track |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Fast buyback stays inside the quote | PASS | 0.45 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Fast: cost to close | PASS | shows $45.00, expected 45.00 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Fast: P&L at this price | PASS | shows +$0.00, expected 0.00 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Sweet Spot buyback stays inside the quote | PASS | 0.40 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Sweet Spot: cost to close | PASS | shows $40.00, expected 40.00 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Sweet Spot: P&L at this price | PASS | shows +$5.00, expected 5.00 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Patient buyback stays inside the quote | PASS | 0.30 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Patient: cost to close | PASS | shows $30.00, expected 30.00 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Patient: P&L at this price | PASS | shows +$15.00, expected 15.00 |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Roll preview lists net prices or says why not | PASS | $30.00 call · Jan 22, 2027 · 36 DTE Net credit $95.00 at target prices · +$60.00 at bid and ask |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | Roll preview is review only | PASS |  |
| 21:32:51 | 5 · Negotiate the buyback and preview a roll | The drawer has no order button | PASS |  |
| 21:32:52 | 6 · Open the chart with strike and breakeven lines | Chart draws candles and the $29.00 strike line | PASS | type candles |
| 21:32:52 | 6 · Open the chart with strike and breakeven lines | Chart draws the breakeven line | PASS | 29.00 24.55 |
| 21:32:52 | 6 · Open the chart with strike and breakeven lines | Chart opens without console errors | PASS |  |
| 21:32:52 | 7 · Strategy Builder pricing and the contract in the ladder | Upfront credit uses the target by default | PASS | Upfront credit · at $1.05 $105.00 |
| 21:32:52 | 7 · Strategy Builder pricing and the contract in the ladder | Bid pricing shows the guaranteed credit | PASS | Upfront credit · at $0.95 $95.00 |
| 21:32:53 | 7 · Strategy Builder pricing and the contract in the ladder | The ladder lists the example contract | PASS | 2026-12-24/29 |
| 21:32:53 | 8 · Work the price negotiator in the Review Ticket | Walk playbook gives one plain instruction | PASS | Try $0.40 first; if unfilled after 30–60s, walk down $0.10 to $0.30 sweet spot. Don’t settle for $0.25 bid unless urgent. |
| 21:32:53 | 8 · Work the price negotiator in the Review Ticket | Fast (Bid): credit, term return, 30-day pace, breakeven and max profit | PASS | $0.25 · $25.00 · 0.93% · 4.00% |
| 21:32:53 | 8 · Work the price negotiator in the Review Ticket | Fast (Bid): gain versus the bid | PASS | no gain at the bid |
| 21:32:53 | 8 · Work the price negotiator in the Review Ticket | Fast (Bid): marker, ticket credit and price agree | PASS | Your limit $0.25 at 0% |
| 21:32:53 | 8 · Work the price negotiator in the Review Ticket | Sweet Spot: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.30 · $30.00 · 1.12% · 4.80% |
| 21:32:53 | 8 · Work the price negotiator in the Review Ticket | Sweet Spot: gain versus the bid | PASS | +$5.00 (+20% vs Bid) |
| 21:32:53 | 8 · Work the price negotiator in the Review Ticket | Sweet Spot: marker, ticket credit and price agree | PASS | Target $0.30 at 25% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stretch: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.40 · $40.00 · 1.49% · 6.40% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stretch: gain versus the bid | PASS | +$15.00 (+60% vs Bid) |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stretch: marker, ticket credit and price agree | PASS | Your limit $0.40 at 75% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Fast is the bid and is instant | PASS | Fill odds: Instant |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Prices rise from Fast to Sweet Spot to Stretch | PASS | 0.25 → 0.30 → 0.40 |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stepper +: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.30 · $30.00 · 1.12% · 4.80% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stepper +: gain versus the bid | PASS | +$5.00 (+20% vs Bid) |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stepper +: marker, ticket credit and price agree | PASS | Target $0.30 at 25% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | One tick up raises the price | PASS | 0.30 |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stepper −: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.25 · $25.00 · 0.93% · 4.00% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stepper −: gain versus the bid | PASS | no gain at the bid |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Stepper −: marker, ticket credit and price agree | PASS | Your limit $0.25 at 0% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | One tick down returns to the bid | PASS |  |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 35%: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.30 · $30.00 · 1.12% · 4.80% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 35%: gain versus the bid | PASS | +$5.00 (+20% vs Bid) |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 35%: marker, ticket credit and price agree | PASS | Target $0.30 at 25% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 70%: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.40 · $40.00 · 1.49% · 6.40% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 70%: gain versus the bid | PASS | +$15.00 (+60% vs Bid) |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 70%: marker, ticket credit and price agree | PASS | Your limit $0.40 at 75% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 100%: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.45 · $45.00 · 1.68% · 7.20% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 100%: gain versus the bid | PASS | +$20.00 (+80% vs Bid) |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Slider at 100%: marker, ticket credit and price agree | PASS | Your limit $0.45 at 100% |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | The ask is marked unlikely to fill | PASS | Fill odds: Unlikely at Ask |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | A price above the ask is pulled back inside the quote | PASS | 0.45 |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | A price below the bid is pulled back inside the quote | PASS | 0.25 |
| 21:32:54 | 8 · Work the price negotiator in the Review Ticket | Live stays review only | PASS |  |
| 21:32:54 | 9 · Write the scorecard | No console errors during the mission | PASS |  |

### Screenshots

- `dist/audit/live-trade-agent/latest-run/01-overview.png`
- `dist/audit/live-trade-agent/latest-run/03-stats.png`
- `dist/audit/live-trade-agent/latest-run/05-buyback.png`
- `dist/audit/live-trade-agent/latest-run/05-rolls.png`
- `dist/audit/live-trade-agent/latest-run/06-chart.png`
- `dist/audit/live-trade-agent/latest-run/07-builder-negotiator.png`
- `dist/audit/live-trade-agent/latest-run/07-review-ticket.png`
- `dist/audit/live-trade-agent/latest-run/08-negotiator.png`

## Latest run

- **Run:** 2026-12-17T22:14:25.041Z · 87 s · headed · slow motion 550 ms
- **Target:** this checkout on localhost, real quotes, made-up account holding the example contract
- **Result:** 0 issues in 87 checks
- **Example contract:** FIGR 2026-12-24 $29.00 call · bid $0.25 / ask $0.45 · Yahoo delayed · made-up fill at $0.45
- **Review Ticket:** no ladder strike passed its rules, so the Top Picks contract was reviewed

### Improvement log

- The example contract has a spread above 50% of its midpoint, so its Open P&L at the midpoint is soft. The drawer also shows P&L at the ask; a last-trade price would narrow this, but the feed sends no trade time.
- Brokers send no bid and ask from the moment of the fill, so the edge card compares with the quote now and says so. Saving the quote when a sync first sees a new fill would make it exact.
- Fill odds come from the position inside the spread, not from order-book data. Comparing them with your real fills over time would calibrate them.

### Checks

| Time (UTC) | Step | Check | Result | Detail |
|---|---|---|---|---|
| 22:14:28 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | Sync finishes and the button is ready again | PASS |  |
| 22:14:33 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | Stats opens from the Wheel Ledger | PASS |  |
| 22:14:40 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | Stats opens from the Journal | PASS |  |
| 22:14:42 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | The contract is listed in the Overview, Wheel Ledger and Journal | PASS | Overview, Wheel Ledger, Journal |
| 22:14:42 | 2 · Sync the broker and look for FIGR 2026-12-24 $29 call | Searching opens no console errors | PASS |  |
| 22:14:47 | 3 · Open Live Trade Stats | The badge says whether the trade is synced or manual | PASS |  |
| 22:14:47 | 3 · Open Live Trade Stats | Card: Live P&L & Profit Capture | PASS |  |
| 22:14:47 | 3 · Open Live Trade Stats | Card: Negotiation & Execution Edge | PASS |  |
| 22:14:47 | 3 · Open Live Trade Stats | Card: Safety, Greeks & Outcome | PASS |  |
| 22:14:47 | 3 · Open Live Trade Stats | Card: Next Step | PASS |  |
| 22:14:47 | 3 · Open Live Trade Stats | No NaN, undefined or null on screen | PASS |  |
| 22:14:47 | 3 · Open Live Trade Stats | Drawer does not overflow | PASS |  |
| 22:14:47 | 3 · Open Live Trade Stats | Drawer text meets WCAG AA contrast | PASS |  |
| 22:14:47 | 4 · Recalculate every stat independently | Entry credit is the example fill | PASS | shows $45.00, expected 45.00 |
| 22:14:47 | 4 · Recalculate every stat independently | Spot matches the feed | PASS | $26.80 vs $26.80 |
| 22:14:47 | 4 · Recalculate every stat independently | Days left | PASS | shows 7, expected 7.00 |
| 22:14:47 | 4 · Recalculate every stat independently | Bid and ask match the feed | PASS | $0.25 – $0.45 |
| 22:14:47 | 4 · Recalculate every stat independently | Current mark is the midpoint | PASS | shows $0.35 / sh, expected 0.35 |
| 22:14:47 | 4 · Recalculate every stat independently | Open P&L | PASS | shows +$10.00, expected 10.00 |
| 22:14:47 | 4 · Recalculate every stat independently | P&L if closed at the ask | PASS | shows +$0.00, expected 0.00 |
| 22:14:47 | 4 · Recalculate every stat independently | % of max profit captured | PASS | shows 22.2%, expected 22.22 |
| 22:14:47 | 4 · Recalculate every stat independently | Price improvement vs bid | PASS | shows +$20.00, expected 20.00 |
| 22:14:47 | 4 · Recalculate every stat independently | Edge versus midpoint | PASS | shows +$10.00, expected 10.00 |
| 22:14:47 | 4 · Recalculate every stat independently | The edge card says it uses the quote now | PASS |  |
| 22:14:47 | 4 · Recalculate every stat independently | OTM cushion in dollars | PASS | shows +$2.20 (8.2%), expected 2.20 |
| 22:14:47 | 4 · Recalculate every stat independently | OTM cushion in percent | PASS | +$2.20 (8.2%) |
| 22:14:47 | 4 · Recalculate every stat independently | Delta | PASS | shows 0.21, expected 0.21 |
| 22:14:47 | 4 · Recalculate every stat independently | Est. probability OTM is 1 − |Δ| | PASS | shows 79%, expected 79.00 |
| 22:14:47 | 4 · Recalculate every stat independently | Delta is labelled by its source | PASS | estimated_bs |
| 22:14:47 | 4 · Recalculate every stat independently | Term return | PASS | shows 1.68%, expected 1.68 |
| 22:14:47 | 4 · Recalculate every stat independently | 30-day pace | PASS | shows 7.20%, expected 7.20 |
| 22:14:47 | 4 · Recalculate every stat independently | Effective breakeven | PASS | shows $24.55, expected 24.55 |
| 22:14:47 | 4 · Recalculate every stat independently | Max total profit | PASS | shows $445.00, expected 445.00 |
| 22:14:47 | 4 · Recalculate every stat independently | A next step is suggested | PASS | On Track |
| 22:14:49 | 5 · Negotiate the buyback and preview a roll | Fast buyback stays inside the quote | PASS | 0.45 |
| 22:14:49 | 5 · Negotiate the buyback and preview a roll | Fast: cost to close | PASS | shows $45.00, expected 45.00 |
| 22:14:49 | 5 · Negotiate the buyback and preview a roll | Fast: P&L at this price | PASS | shows +$0.00, expected 0.00 |
| 22:14:51 | 5 · Negotiate the buyback and preview a roll | Sweet Spot buyback stays inside the quote | PASS | 0.40 |
| 22:14:51 | 5 · Negotiate the buyback and preview a roll | Sweet Spot: cost to close | PASS | shows $40.00, expected 40.00 |
| 22:14:51 | 5 · Negotiate the buyback and preview a roll | Sweet Spot: P&L at this price | PASS | shows +$5.00, expected 5.00 |
| 22:14:54 | 5 · Negotiate the buyback and preview a roll | Patient buyback stays inside the quote | PASS | 0.30 |
| 22:14:54 | 5 · Negotiate the buyback and preview a roll | Patient: cost to close | PASS | shows $30.00, expected 30.00 |
| 22:14:54 | 5 · Negotiate the buyback and preview a roll | Patient: P&L at this price | PASS | shows +$15.00, expected 15.00 |
| 22:14:57 | 5 · Negotiate the buyback and preview a roll | Roll preview lists net prices or says why not | PASS | $30.00 call · Jan 22, 2027 · 36 DTE Net credit $95.00 at target prices · +$60.00 at bid and ask |
| 22:14:57 | 5 · Negotiate the buyback and preview a roll | Roll preview is review only | PASS |  |
| 22:14:57 | 5 · Negotiate the buyback and preview a roll | The drawer has no order button | PASS |  |
| 22:14:59 | 6 · Open the chart with strike and breakeven lines | Chart draws candles and the $29.00 strike line | PASS | type candles |
| 22:14:59 | 6 · Open the chart with strike and breakeven lines | Chart draws the breakeven line | PASS | 29.00 24.55 |
| 22:14:59 | 6 · Open the chart with strike and breakeven lines | Chart opens without console errors | PASS |  |
| 22:15:10 | 7 · Strategy Builder pricing and the contract in the ladder | Upfront credit uses the target by default | PASS | Upfront credit · at $1.05 $105.00 |
| 22:15:13 | 7 · Strategy Builder pricing and the contract in the ladder | Bid pricing shows the guaranteed credit | PASS | Upfront credit · at $0.95 $95.00 |
| 22:15:23 | 7 · Strategy Builder pricing and the contract in the ladder | The ladder lists the example contract | PASS | 2026-12-24/29 |
| 22:15:23 | 7 · Strategy Builder pricing and the contract in the ladder | A row that fails a rule cannot be reviewed and says why | PASS |  |
| 22:15:29 | 8 · Work the price negotiator in the Review Ticket | Walk playbook gives one plain instruction | PASS | Try $0.40 first; if unfilled after 30–60s, walk down $0.10 to $0.30 sweet spot. Don’t settle for $0.25 bid unless urgent. |
| 22:15:31 | 8 · Work the price negotiator in the Review Ticket | Fast (Bid): credit, term return, 30-day pace, breakeven and max profit | PASS | $0.25 · $25.00 · 0.93% · 4.00% |
| 22:15:31 | 8 · Work the price negotiator in the Review Ticket | Fast (Bid): gain versus the bid | PASS | no gain at the bid |
| 22:15:31 | 8 · Work the price negotiator in the Review Ticket | Fast (Bid): marker, ticket credit and price agree | PASS | Your limit $0.25 at 0% |
| 22:15:34 | 8 · Work the price negotiator in the Review Ticket | Sweet Spot: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.30 · $30.00 · 1.12% · 4.80% |
| 22:15:34 | 8 · Work the price negotiator in the Review Ticket | Sweet Spot: gain versus the bid | PASS | +$5.00 (+20% vs Bid) |
| 22:15:34 | 8 · Work the price negotiator in the Review Ticket | Sweet Spot: marker, ticket credit and price agree | PASS | Target $0.30 at 25% |
| 22:15:36 | 8 · Work the price negotiator in the Review Ticket | Stretch: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.40 · $40.00 · 1.49% · 6.40% |
| 22:15:36 | 8 · Work the price negotiator in the Review Ticket | Stretch: gain versus the bid | PASS | +$15.00 (+60% vs Bid) |
| 22:15:36 | 8 · Work the price negotiator in the Review Ticket | Stretch: marker, ticket credit and price agree | PASS | Your limit $0.40 at 75% |
| 22:15:36 | 8 · Work the price negotiator in the Review Ticket | Fast is the bid and is instant | PASS | Fill odds: Instant |
| 22:15:36 | 8 · Work the price negotiator in the Review Ticket | Prices rise from Fast to Sweet Spot to Stretch | PASS | 0.25 → 0.30 → 0.40 |
| 22:15:40 | 8 · Work the price negotiator in the Review Ticket | Stepper +: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.30 · $30.00 · 1.12% · 4.80% |
| 22:15:40 | 8 · Work the price negotiator in the Review Ticket | Stepper +: gain versus the bid | PASS | +$5.00 (+20% vs Bid) |
| 22:15:40 | 8 · Work the price negotiator in the Review Ticket | Stepper +: marker, ticket credit and price agree | PASS | Target $0.30 at 25% |
| 22:15:40 | 8 · Work the price negotiator in the Review Ticket | One tick up raises the price | PASS | 0.30 |
| 22:15:42 | 8 · Work the price negotiator in the Review Ticket | Stepper −: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.25 · $25.00 · 0.93% · 4.00% |
| 22:15:42 | 8 · Work the price negotiator in the Review Ticket | Stepper −: gain versus the bid | PASS | no gain at the bid |
| 22:15:42 | 8 · Work the price negotiator in the Review Ticket | Stepper −: marker, ticket credit and price agree | PASS | Your limit $0.25 at 0% |
| 22:15:42 | 8 · Work the price negotiator in the Review Ticket | One tick down returns to the bid | PASS |  |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 35%: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.30 · $30.00 · 1.12% · 4.80% |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 35%: gain versus the bid | PASS | +$5.00 (+20% vs Bid) |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 35%: marker, ticket credit and price agree | PASS | Target $0.30 at 25% |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 70%: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.40 · $40.00 · 1.49% · 6.40% |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 70%: gain versus the bid | PASS | +$15.00 (+60% vs Bid) |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 70%: marker, ticket credit and price agree | PASS | Your limit $0.40 at 75% |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 100%: credit, term return, 30-day pace, breakeven and max profit | PASS | $0.45 · $45.00 · 1.68% · 7.20% |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 100%: gain versus the bid | PASS | +$20.00 (+80% vs Bid) |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | Slider at 100%: marker, ticket credit and price agree | PASS | Your limit $0.45 at 100% |
| 22:15:44 | 8 · Work the price negotiator in the Review Ticket | The ask is marked unlikely to fill | PASS | Fill odds: Unlikely at Ask |
| 22:15:45 | 8 · Work the price negotiator in the Review Ticket | A price above the ask is pulled back inside the quote | PASS | 0.45 |
| 22:15:46 | 8 · Work the price negotiator in the Review Ticket | A price below the bid is pulled back inside the quote | PASS | 0.25 |
| 22:15:46 | 8 · Work the price negotiator in the Review Ticket | Live stays review only | PASS |  |
| 22:15:48 | 9 · Write the scorecard | No console errors during the mission | PASS |  |

### Screenshots

- `dist/audit/live-trade-agent/latest-run/01-overview.png`
- `dist/audit/live-trade-agent/latest-run/03-stats.png`
- `dist/audit/live-trade-agent/latest-run/05-buyback.png`
- `dist/audit/live-trade-agent/latest-run/05-rolls.png`
- `dist/audit/live-trade-agent/latest-run/06-chart.png`
- `dist/audit/live-trade-agent/latest-run/07-builder-negotiator.png`
- `dist/audit/live-trade-agent/latest-run/07-review-ticket.png`
- `dist/audit/live-trade-agent/latest-run/08-negotiator.png`
