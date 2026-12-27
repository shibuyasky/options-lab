---
title: latest-change-report
updated: 2026-12-26
owner: Claude
tags: [options-lab, handoff]
---

# Compact phone layout on every tab

Built on `feat/options-lab-6-4-overhaul` for phones (under 768 px). Released to Preview only: `options-4csxbgvbx` (`54fdeaa`), undo `options-juuvnhtx4` (`9ccc578`). Neon and Production were not touched. The report for the Robinhood quotes row is the [previous version of this file](https://github.com/shibuyasky/options-lab/blob/c27c2f1/docs/obsidian/research/latest-change-report.md).

## What moved and where to find it

Heights are measured at 390×844 with the audit's sample data.

| Feature | Old location | New location | What changed |
|---|---|---|---|
| Leaderboard picks | Leaders, 435 px a card | Same tab, 147 px | Three lines: contract with score, chart and **Review**; four figures; spot, open interest and earnings. The first card starts at 359 px, was 637. |
| Leaderboard filters | Several rows above the cards | **Filters**, beside CSP / CC | The button counts the filters that are on. The company name is also in **Review**. |
| Finished weeks, Top 10 Traders | 418 and 133 px | 163 and 89 px | Same card. People show score, drop, win rate and closed cycles; the service has no equity or open positions for them. AI bots show those. |
| Scanner cards and rows | 398–430 and 226–228 px | 162–180 and 153–164 px | Same card as Leaders. Ticker, **Scan** and presets stay on top; the rest is behind **Filters**. |
| Paper balance | Three figures in the header | 2×2 in the header | Adds **Risk / Θ**, on phones only. |
| Reset, available cash, realized P&L | Paper strip | Paper → **Details** | The strip is one line. |
| Needs Attention | 176–317 px | 117–136 px | One row of buttons per alert. |
| Holdings, open options, journal | 300, 113 and 237–350 px | 118, 71 and 81–131 px | Tap an open option for Stats, Close and rolls. |
| Live Overview and Journal | Tall cards | Same place | Two-line holdings, 2×2 figures. Saved notes come before the form. |
| Strategy Builder | Controls in several rows | Two control rows under Picks, Chain, Radar and **Filters** | Horizon, "Good only", pricing and More inputs are behind **Filters**. |
| Strike Ladder | 79 px a row | 47 px a row | Strike, Bid / Ask, Delta over OTM, 30d yield, then score and **Review**. About 14 strikes fit on the screen. |

Desktop layout is unchanged. One label is shorter there too: AI bots say **Positions** instead of Open positions.

## How Kevin can personally test it

1. On your phone, open https://optionslab-preview.vercel.app/#paper. The header shows four figures in two rows, ending with **Risk / Θ**. Tap **Details** on the Paper strip: available cash, realized P&L and Reset appear.
2. Tap **Leaders**. The first pick is on the screen without scrolling, and each card has three lines. Tap the score for its breakdown, then **Review**.
3. Tap **Filters**, choose a price range and close it. The button reads **Filters (2)** or similar.
4. Tap **Top 10 Traders**. Each person takes two lines.
5. Tap **Scanner**, enter `NVDA` and tap **Scan**. The cards match Leaders. **Filters** opens the delta, yield and other limits.
6. Tap **Builder**, then **Strike Ladder**. Count at least eight strikes on the screen, and tap **Review** on one.
7. Buy 100 shares and sell a covered call in Paper, then open **Positions** and **Journal**. Each holding and entry is a short card.
8. Open the same pages on your PC. Nothing should have moved.

## AI agent trading verification

| Check | Result | Detail |
|---|---|---|
| `npm run typecheck`, `npm run build` | PASS | |
| `npm test` | PASS | App 709 passed, 0 failed, 35 skipped (need a database; no SQL changed). Wheel engine 12 passed |
| `npm run audit:site` | PASS | 115 checks, 0 errors |
| `npm run audit:mobile` | PASS | 121 checks at 390 and at 360, 0 errors. Tallest card: Leaders 147 px, Scanner 190 px (at 360) |
| `npm run qa:full` | PASS | 115 checks on each desktop width, 121 on each phone, 475 account checks, 0 errors |
| `npm run agent:paper-trade -- --local` | PASS | 1440, 390 and 360: shares, covered call, put, winning close, spread, journal and CSV, reconciled to the cent; 2 more fills in the lifecycle run |
| Desktop before and after | PASS | 21 screens at 1920, 1440, 1280 and 1024: same positions and heights |
| Preview, signed out | PASS | Health ok; site audit at 1440 and 390, the paper agent at three widths and the Gemini brief (18 steps), 0 errors |

**Fixed on the way:** `qa:full` first failed on phones. Part was real (long ranks, large prices, earnings dates and Radar cells did not fit) and is fixed. Part was the 7-second limit on each browser command while a game was running; the original code failed the same way. The limit is now 30 seconds.

Rerun: `npm run agent:paper-trade -- --local`, `npm run qa:full`.

**Audit changes:** a new check fails any Leaderboard or Scanner phone card over 200 px, wider than the screen, or with text under 12 px. Another fails if a phone-only part shows on desktop. The agent and audit now open **Filters** on phones before using controls inside it.

**Not tested:** a real phone, signed-in Live on the deployed Preview, and moving market quotes. The browser checks use fixtures. Distances under 0.05% show as -0.0% in the ladder.

**Different from the request:** Option Chain keeps Δ, Bid, Ask and price rather than a 30d Yield column. Live's header has no Risk / Θ. An open Paper option opens its actions with a tap on the row, not a ··· menu. The Wheel Ledger page was not redesigned.

## Data source and sign-in requirements

- **Signed out:** Leaders, Scanner, Builder and Paper work. Paper resets on reload. When no market feed answers, prices are labelled as simulated.
- **Signed in:** Paper trades and the watchlist are saved.
- **Live:** Overview, holdings and Live Journal need a sign-in and a SnapTrade brokerage link. This change does not touch either.
- Every fill is simulated. No broker order can be placed.
