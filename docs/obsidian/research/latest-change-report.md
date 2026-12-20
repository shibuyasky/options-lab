---
title: Latest change report
updated: 2026-12-19
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report
Released to Preview from `308cd57` on 2026-12-19. Production is unchanged.

## Set this up first
The owner tab stays off until these are set in Vercel → options-lab → Settings → Environment Variables → **Preview**. Redeploy afterwards.

| Variable | Needed | Value |
|---|---|---|
| `OWNER_USERNAMES` | Yes | The username you will register, for example `kevin` |
| `OWNER_SIGNUP_CODE` | Yes | A private code of 16 or more characters. Sign-up asks for it once, so nobody else can claim your username |
| `OWNER_EMAILS` | Optional | Emails to reserve the same way |
| `AUTH_DATABASE_URL` | Already set | Accounts use it. Do not add the database owner's `DATABASE_URL` to Vercel |
| `SESSION_SECRET` | Not used | Sessions are random tokens stored as hashes |

Set them before you register. An account made earlier stays a member until its role is changed in the Neon console.

Vercel's login also guards the Preview address. Bruce cannot open it until you give him access in Vercel.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Sign In / Create Account | None | Top right. On phones, beside the logo | Username or email, plus a password |
| Name, OWNER badge, Sign Out | Sign out only, in Live | Top right | One button ends both the account and the Live session |
| Users (Owner) | None | Last front tab, and last in the Live sidebar | Counts, search, filter, disable, sign out a user |
| Live brokerage | Any Auth0 sign-in | Same place | Closed to member accounts. Signing in as a member ends a Live session open in that browser |
| Watchlist and call-alert settings | Shared by everyone on a browser | Same place | Saved per account |

## 2. How Kevin Can Personally Test It (Step-by-Step)

1. Set the two variables above and redeploy.
2. Open [Paper Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) and click **Create Account**. Use your reserved username. When asked, enter the owner setup code. Expect your name with a green **OWNER** badge.
3. Click **Sign Out**, then **Create Account** as Bruce. Expect his name, no badge and no **Users (Owner)** tab.
4. As Bruce, click **Live**. Expect a message that Live is for the owner only.
5. Sign out and sign in as yourself. Open **Users (Owner)**. Expect Bruce with his joined and last sign-in times.
6. For your brokerage, click **Live** and sign in with Auth0 as before. That sign-in is still separate.

## 3. AI Agent Trading Verification

- **PASS** · Typecheck and build. 437 tests, 0 failures, 3 PostgreSQL skips.
- **PASS** · Account tests and the existing backend test on a disposable PostgreSQL 16 with the restricted roles.
- **PASS** · `npm run qa:full`: 60 checks at 1920, 1440, 1280, 1024 and 390 px, then 129 account checks covering Bruce's sign-up, the refusals, the owner list and disabling, from 390 to 1920 px. 0 errors. Fixture data and an in-memory account store.
- **PASS** · Desktop and mobile audits, 59 checks each.
- **PASS** · `npm run agent:paper-trade -- --local` at 1440 and 390 px. All fills are simulated.
- **PASS** · Deployed API: signed-out account check 200, user list 401, portfolio 401, wrong login 401, foreign origin 403, health ok.
- **NOT TESTED** · Creating a real account on Preview, the deployed page in a browser, a real Live session beside an account, a physical phone.

## 4. Data Source / Sign-In Requirements

- Signed out or as a member: Paper, the practice scanner and the Leaderboard.
- Live balances need the Auth0 sign-in and a synced brokerage. Member accounts get 401 from those routes.
- Paper trades still reset on reload, so they are never shared, and they are not saved per account.
- There is no password reset or email check yet.
- No broker order was or can be placed.
