---
title: Latest change report
updated: 2026-12-17
owner: shared
tags: [options-lab, handoff]
---

# Post-Change User Handoff Report
[Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper) · `feat/astra-6-3-revamp` · `ac56180` · `dpl_EB7m2QKGxARMRQqAnVbHYemcqB6C`

The Windows network proxy blocked direct Git and Vercel CLI access. GitHub published the verified tree and Vercel deployed that commit using the connectors. The authorized Preview check returned HTTP 200 for the page and Builder, ladder and notification modules. Signed-out alert status returned 401. The anonymous browser reached Vercel sign-in, so interactive tests ran on the same code in the verification sandbox.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Strategy Builder | One long results page | Live → Strategy Builder or Paper → Wheel Finder | Top Picks, Strike Ladder and Payoff & Compare share the selected ticker and expiry. |
| Strike comparison | Ranked alternatives | Strike Ladder | Jump to ATM, filter to matches and review a strike. Estimated deltas carry an Est. Δ label. |
| Covered-call alerts | Live Overview and Paper Positions & Risk | Same, above holdings | The bell, daily snooze, WAIT group and session toast remain in place. The Builder now shows synced call capacity and basis. |

## 2. How Kevin Can Personally Test It (Step-by-Step)

1. Open [Paper Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper). Sign in to Vercel if prompted. Select **Wheel Finder** → **Covered calls**, enter **FIGR**, then **Find contracts**. Confirm the Practice label.
2. Switch from **Top Picks** to **Strike Ladder**. Choose an expiration, click **Jump to ATM**, then **Matches only**. Open a matching row and check its strike and date. Close it and choose **Payoff & Compare**.
3. Return to Live, sign in and open **Strategy Builder**. Search **FIGR** and compare calls and puts. If no contracts match, read the reasons. When offered, **Show best available contracts** widens liquidity filters. Verify the delta cap stays fixed and **Review Ticket** cannot confirm a Live order.
4. In **Overview** or Paper **Positions & Risk**, use the bell to watch **FIGR**. When an unsnoozed ticker shows **OPEN TODAY**, click **View Opportunity** in the toast. Verify free contracts, open the review and close it. Click **Snooze Today** and check the bell count drops. A quiet market may show only waiting rows.

## 3. AI Agent Trading Verification

- **PASS** Typecheck, build and tests (398 passed, 0 failed, 2 PostgreSQL journal tests skipped without `TEST_DATABASE_URL`). Site and mobile each passed 53 checks. Full QA passed 54 at each of 1920, 1440, 1024 and 390 px. Fixtures showed zero errors and no horizontal overflow on the tested cards and ladders.
- **PASS** The Paper agent verified the +8.67% NVDA toast, two-contract review, jump and snooze. At both 1440×900 and 390×844 it simulated the Dec 18, 2026 NVDA $156 put ($52 credit), assignment, then the $162 call ($41 credit) and call-away. Each run ended at $100,693 with $0 reserved. All four fills, four management pairs and four journal entries reconciled.
- **PASS** The FIGR agent passed 35 checks with real Yahoo close quotes and a mock account. Zero of 130 calls met default scanner filters, so it skipped the scanner cards, table, drawer, chart and comparison. Fixtures covered those paths. The Builder showed five relaxed call matches and one put match. Both review drawers blocked confirmation.
- Rerun with `npm run qa:full`, `npm run agent:paper-trade -- --local` and `npm run agent:watch-figr:headless`. Personal brokerage data, OS notifications and external delivery remain unverified.

## 4. Data Source / Sign-In Requirements

- Signed-out Paper uses simulated contracts. Live needs sign-in and synced holdings for coverage. Yahoo results are delayed or last-close research. Reported quotes require a supported feed such as configured Tradier (`TRADIER_API_TOKEN`). Live stays review-only.
- In-app signals work on load. Browser notifications require permission. **Background delivery is off on Preview.** The bell shows server status after sign-in. No Tradier or alert variables were present in the Preview configuration. Server delivery requires `CRON_SECRET` (16+ characters), `ALERT_CC_TICKERS` and a destination. Email uses `RESEND_API_KEY` and `ALERT_EMAIL_TO`. ntfy uses `ALERT_NTFY_TOPIC`. Webhooks use `ALERT_WEBHOOK_URL`.
- Preview needs a separate scheduler. The GitHub workflow uses `COVERED_CALL_WATCH_URL`, matching `CRON_SECRET` and `VERCEL_AUTOMATION_BYPASS_SECRET` if protected. Verify the dispatch migration before relying on delivery. Server scans use configured tickers independently of browser watchlists.
