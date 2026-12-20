---
title: Latest change report
updated: 2026-12-20
owner: claude
tags: [options-lab, report]
---
# Live mode for every account
[[00-Home]] · [[04-Known-Issues-and-Changelog]] · [[02-Auth-and-Preview]]

- **Production:** https://options-lab-one.vercel.app · `options-52qmbzozr`
- **Preview:** https://options-lab-phase2-kevinmontoya459-5762.vercel.app · `options-10ftd1wfq` (needs your Vercel login)

Both run `f8c0fe8`, checked 2026-12-20.

**Connect Broker does not work on production yet.** SnapTrade rejects the production `SNAPTRADE_CLIENT_ID` with "Invalid clientId provided". Preview's keys work. To fix it:
1. In the SnapTrade dashboard, copy the client ID and consumer key that Preview uses.
2. In Vercel → `options-lab` → Settings → Environment Variables, set both `SNAPTRADE_CLIENT_ID` and `SNAPTRADE_CONSUMER_KEY` for **Production**.
3. Redeploy production.

**Variables**
| Variable | Production | Preview |
|---|---|---|
| `SNAPTRADE_CLIENT_ID`, `SNAPTRADE_CONSUMER_KEY` | Set, but the client ID is rejected | Working |
| `OWNER_USERNAMES`, `OWNER_SIGNUP_CODE` | **Missing** | **Missing** |
| `BROKER_ENCRYPTION_KEY`, `APP_DATABASE_URL`, `AUTH_DATABASE_URL` | Set | Set |
| `TRADIER_ACCESS_TOKEN` | Set (owner only) | Missing, so Preview uses Yahoo |
| `SESSION_SECRET`, `DATABASE_URL` | Not used by the site | Not used by the site |

Robinhood needs no server key. `DATABASE_URL` is the database owner login, so keep it out of Vercel.

## 1. What Moved & Where to Find It
| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Paper / Live switch | Owner only | Header, everyone | Members open their own Live. Signed out, Live opens Create Account with a short explanation |
| Live workspace | Owner only | Every account | All ten tabs. **Users (Owner)** and the OWNER badge stay with the owner |
| Connect Your Brokerage Account | Small panel | Top of Live → Overview | Shown until a brokerage is linked. It replaces empty holdings and sync messages |
| Connect Broker | Overview only | Also in the Broker Account strip | Opens SnapTrade read-only. Returning to the site starts a sync |
| Disconnect | None | Live → Overview → Brokerage connection | Removes the link and synced holdings. Journal and Wheel Ledger history stay |
| Broker API | `/api/brokers*`, owner only | `/api/broker/status`, `portfolio`, `accounts`, `connect`, `sync`, `disconnect` | 401 signed out. Each account gets only its own data |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper signed out and choose **Live**. Expect Create Account with "unlock Live mode".
2. Create a test account, then choose **Live**. Expect the **Connect Your Brokerage Account** card, dashes instead of balances and no Users tab.
3. Open Options Scanner, Strategy Builder and Leaderboard in the sidebar. They work without a brokerage.
4. Choose **Connect Broker** and finish in SnapTrade. Expect to return to Overview with your holdings syncing.
5. Create a second account and open **Live**. Expect the empty card, with none of the first account's holdings.
6. Back in the first account, choose **Disconnect**. The card returns.
7. Repeat steps 1–3 on https://options-lab-one.vercel.app. Step 4 works there once the SnapTrade keys are replaced.

## 3. AI Agent Trading Verification
| Check | Result |
|---|---|
| Typecheck, build, `npm test` | PASS · 443 passed, 4 skipped (they need PostgreSQL) |
| Account, isolation and backend tests on local PostgreSQL 16 | PASS · 6 of 6. Three people linked, synced and disconnected without seeing or changing each other's data |
| `npm run audit:site`, `npm run audit:mobile` | PASS · 0 errors |
| `npm run qa:full` | PASS · 61 checks at each of 5 widths, 337 account checks, 0 errors |
| `npm run agent:paper-trade -- --local` | PASS · 4 simulated fills reconciled |
| Public site, real temporary member, 1440×900 and 390×844 | PASS · 58 checks, no sideways scroll. Only console error: the failed connect below |
| Real SnapTrade connect and disconnect on Preview | PASS · portal link returned, then removed |
| Real SnapTrade connect on production | **FAIL** · 503, SnapTrade refuses the client ID |

The browser audits ran on `c7af801`. `f8c0fe8` changes one server check and passed typecheck, tests and build. Local audits use made-up brokerage data. All temporary accounts were deleted.

**Not checked:** a member finishing a real brokerage login and syncing real holdings, and the owner account on either site.

## 4. Data Source / Sign-In Requirements
- **No account:** Paper, Scanner, Strategy Builder, Leaderboard, Journal and Research on delayed or modeled data.
- **Any account:** Live, with your own read-only SnapTrade link. Market data stays on free delayed feeds. The link secret is encrypted (AES-256-GCM) and never returned. Sign-out closes the workspace.
- **Owner account:** also the Users tab, Tradier quotes and alert channels. Holdings synced before accounts existed stay behind the second Auth0 sign-in, so a password alone does not open them.
- Live is review only. A simulated fill is never a broker order.

**Owner setup:** add `OWNER_USERNAMES` and `OWNER_SIGNUP_CODE` (16 or more characters), redeploy, then create that account with the code. An account that already exists stays a member, so pick an unused username.

**Undo:** `npx vercel rollback options-bgtiu0xed-kevinmontoya459-5762.vercel.app`. The database changes can stay.
