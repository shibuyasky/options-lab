---
title: Covered Call Opportunities and notifications
updated: 2026-12-17
owner: Codex
tags: [options-lab, research, handoff]
---

# Post-Change User Handoff Report

**[Preview is ready](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper)** on `feat/astra-6-3-revamp` at [1c7fd4f](https://github.com/shibuyasky/options-lab/commit/1c7fd4f41f10d9c924e55823d38fa32588dc7761). The in-app alerts work immediately. **Background delivery is off.** Live is review-only. No production deployment or main merge occurred.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Covered Call Opportunities · Today | Single global banner | Live → Overview and Paper → Positions & Risk, above holdings | OPEN TODAY shows unlocked shares, available contracts, reasons, bid/mid, delta, 30-day yield and up to two alternates. WAIT rows collapse together. |
| Alert controls | Header bell | Bell and lower-right toast | View Opportunity jumps to the card. Dismiss closes the toast. Snooze Today removes the ticker and reduces the count until New York midnight. |
| Review drawer | Defaulted to one contract | Each opportunity | Prefills the exact expiry, strike and available quantity. Live, watch-only and repair calls cannot fill. |

## 2. How Kevin Can Personally Test It (Step-by-Step)

1. Open [Paper Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) → **Positions & Risk**. Open the bell, add `FIGR` to **Watched CC Tickers**, check the 2% green-day threshold, delta and DTE, then **Save settings → Done**.
2. Look for **Watchlist · needs 100 sh**. With an eligible quote, **OPEN TODAY** defaults to +2%, +0.5% within 2% below resistance, or +1% with IV Rank ≥ 35. Otherwise expand **Waiting for green day** or check the quote explanation. Practice options are modeled.
3. Under **Trade Desk → Stocks**, get a quote for an affordable green ticker and buy 200 practice shares. Choose **View Opportunity** on the first toast, or use the bell if already dismissed. Verify two contracts, expand alternates and select **Review & Open CC**. Only confirm an eligible simulated trade.
4. On another signal, click **Snooze Today**. Verify the count falls and reload does not repeat the toast. Restore via **Show 1 snoozed today** in the bell. Reload resets Paper positions.
5. Sign in and open **Live → Overview**. Compare synced lots and open short calls. **Review CC Ticket** must match the card with confirmation disabled. Open the bell to opt into browser alerts, save and use **Send Test Notification** to see each channel’s status.

## 3. AI Agent Trading Verification

- **PASS** `npm run typecheck`, `npm test` (377 passed, 0 failed, 2 PostgreSQL journal skips) and `npm run build`.
- **PASS** `npm run audit:site` and `npm run audit:mobile` (49 checks each). `npm run qa:full` passed 50 checks each at 1920, 1440, 1024 and 390 px. Live and Paper fixtures had 0 px horizontal overflow and zero unexpected console or network errors.
- **PASS** Live NVDA with 350 shares and one short call showed 250 free shares and two review-only contracts. Two AAPL calls locked 200 Paper shares. Focused retests after the final IV guard, Dismiss check and scroll adjustment passed 20 tests and all four widths.
- **PASS** `npm run agent:paper-trade -- --local` at 1440×900 and 390×844. Each simulated NVDA cycle sold a Dec 24 $153 put for $180 and a Dec 18 $162 call for $49. Four fills, four management pairs and four journal entries reconciled. Lifecycle and roll checks took about 3–5 seconds.
- Windows blocked Chromium, so Node 22 and Chromium ran local fixtures in an isolated Vercel Sandbox. Network restrictions blocked Git push and `vercel --yes`. The GitHub and Vercel connectors published the matching tree and assigned the alias. Preview HTML, JS and CSS returned 200. Unauthenticated cron and alert status requests returned 401.
- Real brokerage quotes, OS notifications, external delivery, scheduled runs, database migration and physical phones remain unverified.

## 4. Data Source / Sign-In Requirements

Signed-out Paper uses delayed stocks and modeled options. Live requires sign-in, a linked SnapTrade brokerage and authorized quotes. Browser alerts need permission and an open app. In-app toasts deduplicate per ticker, session and New York day.

Preview lacks the background alert variables. Verify `npm run db:migrate` for `alert_dispatch_log`. Set `CRON_SECRET` (16+ characters), `ALERT_CC_TICKERS` and either `RESEND_API_KEY` plus `ALERT_EMAIL_TO` for email or `ALERT_NTFY_TOPIC` for phone push. `ALERT_WEBHOOK_URL` is optional. Redeploy Preview. The job uses the configured list, independent of synced holdings and browser snoozes.

[Vercel cron](https://vercel.com/docs/schedules/cron-jobs/quickstart) does not run on Preview. The repository’s [GitHub workflow](https://github.com/shibuyasky/options-lab/blob/feat/astra-6-3-revamp/.github/workflows/covered-call-watch.yml) needs `COVERED_CALL_WATCH_URL` set to the alias origin, the same `CRON_SECRET` and `VERCEL_AUTOMATION_BYPASS_SECRET` for protected Preview access.
