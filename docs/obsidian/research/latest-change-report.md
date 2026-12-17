---
title: Latest change report
updated: 2026-12-17
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report
Price negotiator, live trade stats and the live-trade agent, built on Codex's Strategy Builder (`ac56180`) · Preview only · [[../05-Handoff-Queue]]

## What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Limit price | Fixed at the bid, except a slider in Trade Guardrails | Review Ticket, Scanner details, and **Negotiate price** on the top pick | Bid-to-ask bar, `Fast`, `Sweet Spot` and `Stretch` chips, slider, one-tick buttons and a typed price. Credit, returns, breakeven, max profit and the gain over the bid update as you move it. |
| Pricing | Always the bid | `Pricing: Target (Mid)` or `Bid (Instant)` in the Scanner and Strategy Builder | Changes the credits and returns shown. Ranking, scores and filters always use the bid. |
| More inputs | End of the filter row | Beside `Pricing` | Keeps the cards on the first screen. |
| Paper fills | Always at the bid | Review Ticket in Paper | Fills at the limit you choose, inside the bid and ask. It still starts at the bid. |
| Live trade stats | Only cost and P&L columns in the Overview | **Stats** on each open short option in Overview, Wheel Ledger and Journal | P&L, profit captured, buyback prices, fill quality, cushion, delta, returns, breakeven, next step, chart lines and roll preview. |
| A trade that has not synced | Not possible | **Inspect any trade** in Overview, or a `?inspectTrade=` link | Same stats, marked `Manual / Unsynced Preview`. Nothing is saved. |
| Live-trade agent | None | `npm run agent:watch-live-trade` | Finds a contract, recalculates each stat with its own arithmetic, and works the negotiator. |

**What the audit found.** Credit and return used the bid in the Scanner, Strategy Builder, Review Ticket and Paper fills. Only Trade Guardrails let you change a limit, and nothing suggested a buyback price. A synced option already carried its fill as average cost per share, but entry credit, percent captured, cushion, breakeven and delta were not shown for an open trade. The broker does not send the bid and ask from the moment of a fill, so the fill is compared with the quote now, and the drawer says so.

## How Kevin Can Personally Test It (Step-by-Step)
**Try the negotiator in Paper, signed out**
1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper, scan, and press **Review trade** on any ticket.
2. Press **Fast**, **Sweet Spot** and **Stretch**, then the − and + buttons. The credit and the green gain badge change when the price does.
3. Press **Confirm paper trade**. The message says the price it filled at, and the bid when you chose more.

**Check a live trade, signed in**
1. Choose **Live**, sign in, open **Overview** and press **Sync now**.
2. Press **Stats** on an open short option. Compare Entry credit and Open P&L with your broker. Your broker may mark the option at its last price instead of the midpoint.
3. Press **Preview Roll Candidates**, then **Open Chart (Strike & Breakeven Lines)**. The chart shows both lines.
4. If a new trade has not synced, press **Inspect any trade**, or open this sample link while signed in: https://options-lab-phase2-kevinmontoya459-5762.vercel.app/?inspectTrade=FIGR:2026-12-24:29:C:0.45

**Find a contract, signed in**
1. Open **Strategy Builder**, search `FIGR`, and choose **Covered calls**.
2. Switch `Pricing` between Target and Bid. The credit changes and the ranking does not.
3. Open **Strike Ladder**, pick an expiration and press **Review** on a strike. Live never enables the confirm button.

**Watch the agent** (PowerShell, in `C:\Users\user\projects\options-lab-scanner`)
```powershell
npm run agent:watch-live-trade
```
Chrome opens the Preview with its own profile. Sign in within 90 seconds. The sample contract expires on 2026-12-24; after that, add your own, for example `-- --expiry 2027-01-15 --strike 30 --credit 0.80`. To watch without signing in, add `-- --local`.

## AI Agent Trading Verification
| Check | Result |
|---|---|
| `npm run typecheck`, `npm run build` | PASS |
| `npm test` | PASS, 416 passed, 0 failed, 2 skipped (they need PostgreSQL) |
| `npm run audit:site`, `npm run audit:mobile` | PASS, 55 checks each, 0 errors |
| `npm run qa:full` (1920, 1440, 1024 and 390 px) | PASS, 56 checks at each width, 0 errors |
| `npm run agent:paper-trade -- --local` | PASS at 1440 and 390 px: stock, covered call, cash-secured put, winning close, spread, journal and CSV reconciled to the cent |
| `npm run agent:watch-figr:headless` | PASS, 0 issues in 55 checks, real FIGR quotes |
| `npm run agent:watch-live-trade:headless` | PASS, 0 issues in 87 checks, real FIGR quotes |

The live-trade agent recalculated entry credit, mark, open P&L, percent captured, days left, cushion, delta, returns, breakeven, max profit and fill quality. It also checked each chip, the one-tick buttons, three slider positions and out-of-range prices. Tolerances are $0.05 and 0.1 points. Full list: [[live-trade-agent-report]].

Rerun: `npm run agent:paper-trade -- --local` and `npm run qa:full`.

**Deployed:** `2ddbb5c` on `feat/astra-6-3-revamp`, Preview `dpl_9bKHDUMYBZbzAh2VrNLFeczDxMwX`, aliased to https://options-lab-phase2-kevinmontoya459-5762.vercel.app. Four served files matched this checkout byte for byte. Production was not touched.

**Live-trade agent note:** after the close every ladder strike on the example date failed a rule (in the money or wide spread), and the code owner's ladder disables Review on those rows. The agent then reviewed the Top Picks contract instead.

**Not tested:** anything against your signed-in Preview and real brokerage account, the headed 90-second sign-in wait, and a physical phone. The audits use fixture accounts and quotes. The watch agents use real delayed quotes, taken after the close, with a made-up account. The paper agent fills at the bid. A separate browser check confirmed a Paper put at Stretch: it filled at $0.33 against a $0.32 bid, and the message named both.

## Data Source / Sign-In Requirements
- **Signed out:** Paper works, with the negotiator on modeled practice quotes. The Live Scanner, Strategy Builder on real chains, and trade stats need sign-in.
- **Signed in with a brokerage connected:** Overview, Wheel Ledger and Journal list your open options. Sync reads them and cannot trade.
- **Quotes:** Yahoo sends delayed quotes, about 15 minutes late, and no Greeks. Delta is estimated. After the close you see the last close.
- **Prices:** a target is a limit to try. Only the bid is a price someone is offering now. Fill odds are a rule of thumb, not a measured chance.
- **Agent with the Preview:** your sign-in stays in `.playwright-live-agent-profile/`, which is not committed. Delete the folder to forget it. The report leaves out page text and the contract. Screenshots can show balances and stay in `dist/`, which is not committed.
- A Paper fill is simulated. Nothing here sends a broker order.
