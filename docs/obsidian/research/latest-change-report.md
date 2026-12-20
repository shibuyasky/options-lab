---
title: Latest change report
updated: 2026-12-19
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report
Released to Preview from `3641b0a` on 2026-12-19. Production is unchanged.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Leaderboard, signed out or in Paper | Fourth tab inside Paper Workspace | Second front tab, beside Paper Workspace | Always visible under the watchlist |
| Leaderboard, in Live | Fifth in the sidebar, below AI Portfolio Insights | Second in the sidebar, after Overview | Order is Overview, Leaderboard, Options Scanner, Strategy Builder, AI Portfolio Insights |
| Leaderboard button on the sign-in card | Sign-in card | Removed | The front tab replaces it |
| Leaderboard address | `#paper/leaderboard` in Paper | `#leaderboard` in both modes | Old links still open it |

The Leaderboard is not repeated inside Paper Workspace. The front tabs stay visible there, so a second button would break the one-button rule.

## 2. How Kevin Can Personally Test It (Step-by-Step)

1. Open [Paper Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) and sign in to Vercel if asked. Expect four tabs: **Paper Workspace, Leaderboard, Wheel Finder, Chain & Builder**.
2. Click **Leaderboard**. It turns green, the address ends in `#leaderboard`, and ranked puts appear.
3. Click **Covered Calls**, then page **2**. Click **Paper Workspace**, then **Leaderboard**. Expect covered calls, page 2.
4. Sign in and switch to **Live**. **Leaderboard** is second in the sidebar.
5. On a phone, expect all four tabs in one row with no sideways scrolling. Live has ten tools, so its row scrolls, with Leaderboard visible at the start.

## 3. AI Agent Trading Verification

- **PASS** · Typecheck and build. 434 tests, 0 failures, 3 PostgreSQL skips.
- **PASS** · Desktop and mobile audits, 59 checks each. `npm run qa:full`, 60 checks at 1920, 1440, 1280, 1024 and 390 px, 0 errors. They check one Leaderboard button, its place in the first four tabs, the highlight, kept sort and page, and no page overflow. These use fixture accounts.
- **PASS** · `npm run agent:paper-trade -- --local` at 1440 and 390 px. All fills are simulated.
- **PASS** · The deployed page has the new tab order, and its Leaderboard API answers.
- **NOT TESTED** · Clicking through the deployed page in a browser, a signed-in brokerage account and a physical phone.

## 4. Data Source / Sign-In Requirements

- Signed out: Paper and the Leaderboard work. Rankings use Yahoo Delayed quotes and estimated delta.
- The archive holds the week of Dec 14. Later weeks need the owner `DATABASE_URL` as a GitHub Actions secret, or a manual refresh.
- Live balances and positions need a signed-in, synced brokerage account.
- No broker order was or can be placed.
