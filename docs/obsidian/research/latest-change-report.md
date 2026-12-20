---
title: Latest change report
updated: 2026-12-20
owner: claude
tags: [options-lab, report]
---
# Options Lab is public: https://options-lab-one.vercel.app
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · [[02-Auth-and-Preview]]

Anyone can open this link, use the tools and create an account. No Vercel login. Code `3cf37e3`, production deployment `options-bgtiu0xed`, 2026-12-20.

**Live is closed to everyone, including Kevin, until the owner account exists.** Do this before sharing the link, because the first person to register a username gets it:
1. In Vercel → `options-lab` project → Settings → Environment Variables, add these for **Production** (and Preview if you use Live there):
   - `OWNER_USERNAMES`: your username, for example `kevin`
   - `OWNER_SIGNUP_CODE`: a private code of 16 or more characters
2. Redeploy production.
3. Open the public link, choose **Create Account**, enter that username, and enter the code when asked. The OWNER badge, **Paper | Live** and **Users (Owner)** then appear. Live still asks for the brokerage sign-in (Auth0) after that.

Do not add `DATABASE_URL` to Vercel. Accounts use `AUTH_DATABASE_URL`, which is already set. `DATABASE_URL` is the database owner login and is only needed as a GitHub Actions secret for Leaderboard refreshes.

## 1. What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Public site | Old December 12 build | https://options-lab-one.vercel.app | Current build, open to everyone |
| Live brokerage, `Paper / Live` switch, sign-in card | Every page | Owner account only | Removed from the page for everyone else. The server answers 401 signed out and 403 to members |
| Options Scanner | Live sidebar only | Second front tab, `#scanner` | Works without an account on delayed Yahoo quotes. Results open in Strategy Builder |
| Wheel Finder, Chain & Builder | Two front tabs | **Strategy Builder** tab | One tab with a Wheel Picks / Chain & Payoff switch. `#finder` and `#chain` still work |
| Trade Journal | Inside Paper | Also a front tab | Opens the Paper journal |
| Paper trades and watchlist | Lost on reload | Saved to your account | Trades made before signing up move into the new account |
| Expired Paper contracts | Could not be closed | Positions → **Settle Expiration** | Enter the closing price. It expires, assigns or settles at intrinsic value |
| Welcome banner | None | Top of the page, signed out | Create Account button. Stays away once dismissed |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://options-lab-one.vercel.app in a private window. Expect the page at once, a $100,000 practice balance and five tabs. There is no Paper | Live switch.
2. Open **Options Scanner**, type `AAPL`, press Enter, then **Scan contracts**. Expect ranked contracts marked as Yahoo delayed or last close.
3. Open **Paper Workspace → Trade Desk**, get an `AAPL` quote and choose **Buy shares**.
4. Choose **Create Account**. Expect your name at the top right and the AAPL shares still there.
5. Sign out, then sign in again. Expect the same shares.
6. Open https://options-lab-one.vercel.app/api/admin/users. Expect "Authentication required" or "Owner access required".
7. After the owner setup above, sign in as the owner. Expect the OWNER badge, the Live switch and the Users tab.

The same build is on Preview: https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper (Vercel login needed).

## 3. AI Agent Trading Verification
| Check | Result |
|---|---|
| Typecheck, build | PASS |
| `npm test` | PASS · 441 passed, 3 skipped (they need PostgreSQL) |
| Account and backend tests on local PostgreSQL 16 | PASS · 4 of 4, restricted roles |
| `npm run audit:site`, `npm run audit:mobile` | PASS · 0 errors |
| `npm run qa:full` | PASS · 61 checks at each of 5 widths, 237 account checks |
| `npm run agent:paper-trade -- --local` | PASS · 4 simulated fills, 4 rule pairs and 4 journal entries reconciled |
| Public site in a clean browser, 1440×900 and 390×844 | PASS · 69 checks, 0 console errors, 0 failed requests, 0px sideways scroll |
| Public site as a temporary member | PASS · register, trade, sign out, sign in, trade restored, real scan, 403 on owner routes |

The public run bought simulated AAPL shares in a temporary account. That account was deleted and the user list is empty. The local audits use made-up brokerage data.

**Not checked:** the owner account and Live on the public site (the owner variables are not set), real brokerage data behind the new owner check, and two devices saving at once outside the tests. `/api/broker/*` is not a route and answers 404. The real routes are `/api/brokers*` and answer 401 or 403.

## 4. Data Source / Sign-In Requirements
- **No account:** Paper, Scanner, Strategy Builder, Leaderboard, Journal and Research. Quotes are delayed Yahoo, Nasdaq or Cboe data. Practice chains are modeled and labelled Simulated. Each visitor address gets 90 scanner and chain requests a minute.
- **Account:** the same, plus saved Paper trades and watchlist, stored by user ID. There is no email verification or password reset yet.
- **Owner account and Auth0 sign-in:** Live brokerage (SnapTrade, Robinhood) and Tradier quotes. Kevin's Tradier feed never serves visitors. Live stays review only. A simulated fill is never a broker order.

**Custom domain:** add it under Vercel → Settings → Domains and create the DNS record it shows. Then set the Production `APP_ORIGIN` to the new address, add that address to the Auth0 callback, logout and web origin lists, and redeploy. Until `APP_ORIGIN` matches, sign-up and sign-in on the new domain are refused.

**Undo:** `npx vercel rollback options-1n1wk6sxv-kevinmontoya459-5762.vercel.app` restores the previous public build. The new database table can stay.
