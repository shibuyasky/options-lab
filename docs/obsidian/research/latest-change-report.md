---
title: Covered Call signal and notification handoff
updated: 2026-12-17
owner: Claude
tags: [options-lab, research, handoff]
---

# Post-Change User Handoff Report
[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[03-Wheel-Invariants]]

## What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| "Open Covered Call Today" banner | None | Top of every workspace, only while a signal is active | Trigger, unlocked contracts, best call, alternates, **Review & Open CC**, **Snooze Today** |
| Alert bell | None | Header, right of the command search | Count badge. Opens signals, settings and delivery status |
| Watched CC Tickers and thresholds | None | Bell → form | Up to 10 tickers, four trigger levels, cost-floor switch, browser notifications. Saved in this browser |
| Email, phone, Discord/Slack alerts | None | Server settings, status in the bell | Off until you set them up (below) |
| Covered call minimum in Paper | 5–10% per 30 days | Up to 10% per 30 days, no 5% minimum | Signals rank calls Paper can fill first, then the best return per 30 days. Puts still need 5–10% |
| Sign-in | Reused the last Google account | Same button | Always asks which account to use |

## How Kevin Can Personally Test It (Step-by-Step)

1. Open https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper on a trading day. Click the **bell**. Expect "Add a watched ticker, or hold 100 unlocked shares, to start."
2. Type `FIGR` plus a ticker that is up today into **Watched CC Tickers**. Set **Green day at least** to `0.5`, click **Save settings**, wait a few seconds. Expect a signal marked **Practice · Modeled** and **Watchlist · needs 100 sh**. Open **Why other tickers are quiet** for the rest. If everything is red today, no banner is the correct result.
3. Click **Done**, then **Trade Desk → Stocks**. Buy 100 shares of the ticker that is up. Expect **1 contract unlocked** in the banner.
4. Click **Review & Open CC**. Expect the contract drawer. **Confirm paper trade** is enabled unless the banner says **Outside Paper fill limits · review only**, which means a score under 65 (usually under about 3.1% per 30 days, or thin liquidity) or more than 10%. On 2026-12-17 COIN at 4.89% filled, and FIGR at 2.43% was review only.
5. After a fill, open the bell. Expect "All shares already cover open calls". On any signal, click **Snooze Today**. It returns tomorrow, or through **Show 1 snoozed today**.
6. Sign in, open **Live** and the bell. Expect each delivery channel as "ready" or "not configured". **Send Test Notification** reports the result per channel.

## AI Agent Trading Verification

- PASS `npm run typecheck` and `npm run build`. PASS `npm test`: 376 tests, 374 passed, 0 failed, 2 PostgreSQL skips. Those 2 passed separately on a throwaway local PostgreSQL 16.
- PASS `npm run audit:site` (1440×900) and `npm run audit:mobile` (390×844): 49 checks each, 0 errors, no horizontal overflow.
- PASS `npm run qa:full` at 1920, 1440, 1024 and 390 px: 50 checks each, 0 errors. The first run FAILED with 3 errors per width because the count badge stuck out of the bell. Fixed, then all browser checks were rerun.
- PASS new browser check: Live banner → panel → test send → review (Confirm disabled in Live) → snooze → watchlist label → Paper: buy 100 AAPL, sell the call from the banner, locked shares go quiet → red day shows no banner.
- PASS `npm run agent:paper-trade -- --local` at 1440 and 390 px: bought 100 NVDA, sold a covered call and a cash-secured put, closed the winning call, filled a bull call spread, 2 more Wheel fills per width. Cash reconciled to the cent.
- PASS migration on the throwaway database: ran twice cleanly, the second process saw a duplicate, a failed send could retry, the auth role was refused.
- PASS on the deployed Preview (`4675c98`), signed out, real delayed stock quotes with modeled options, 1440×900 and 390×844: FIGR watchlist signal, bought 100 COIN in Paper, opened the $100 call expiring 2026-12-31 from the banner (4.89% per 30 days, score 98), confirmed the simulated fill, COIN went quiet, snooze worked, 0 px overflow, no console errors. Checked on the first deployment (`114edd1`): the cron route returned 401 without and with a wrong secret, `alerts/status` returned 401 signed out, and health was ok.

Not tested: a signed-in account with real market-hours quotes, a real email, phone or webhook delivery, a browser notification popup, a real Vercel cron or GitHub Actions run, and a physical phone. `database/verify.sql` was updated but not run. Browser audits use fixture prices and accounts.

Rerun: `npm run agent:paper-trade -- --local` and `npm run qa:full`.

## Data Source / Sign-In Requirements

- **Signed out:** delayed stock quotes and daily bars are real, option prices are modeled and labelled. IV Rank is not available, so the IV trigger cannot fire.
- **Signed in:** Live reads your synced holdings and real chains. Paper reads real chains while its source is **Reported quotes**. Without a live or fresh delayed quote there is no signal, never a modeled substitute.
- **Background alerts need setup.** Run `npm run db:migrate`. In Vercel set `CRON_SECRET`, `ALERT_CC_TICKERS` and at least one channel (`RESEND_API_KEY` + `ALERT_EMAIL_TO`, `ALERT_NTFY_TOPIC`, or `ALERT_WEBHOOK_URL`). In GitHub set the secrets `COVERED_CALL_WATCH_URL`, `CRON_SECRET` and, for Preview, `VERCEL_AUTOMATION_BYPASS_SECRET`.
- **The background job cannot see your brokerage holdings.** It has no session, so it uses `ALERT_CC_TICKERS`, for example `FIGR,NVDA:200:48.10`. Update it when your shares change, or it may suggest a call on shares you already covered.
- Vercel's own cron runs on production only. On Preview, GitHub Actions does the checking.
- A Paper fill is simulated. Nothing here sends a broker order.
