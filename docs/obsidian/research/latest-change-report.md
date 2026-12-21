---
title: latest-change-report
updated: 2026-12-21
owner: Claude
tags: [options-lab, handoff]
---
# Hybrid live stock router + Live Est. option repricing · 2026-12-21

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · [[01-Architecture]] · branch `feat/astra-6-3-revamp`

**Status:** Preview only. `options-k5j7gkpo8` (`13631cf`) is on https://optionslab-preview.vercel.app. Production is unchanged.

**Live check on Preview, 2026-12-21 3:50 PM ET:**
- `POST /api/leaderboard/live-quotes?strategy=csp` returned `pricingMode: live_estimated` with stock prices from Yahoo and the chain from Yahoo Delayed.
- It returned 20 row updates. For example, MU $700 put: stock $791.17, mark $16.00 (bid $15.90 / ask $16.10), day change -1.89%, Wheel Score 100.
- `isStale: true`: the chain anchor is the Dec 20 snapshot.

The previous report (Codex takeover + Early Exit Advisor) is in git history at `36ce322`.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Live stock prices | Yahoo or Tradier inside each feature | `src/services/marketDataRouter.ts` | Tries the connected broker, then Alpaca (free IEX or SIP), Finnhub, Tradier and Yahoo. Each is used only when configured. Shared 8 s cache, one upstream call per ticker, 30 s rest after a 429, never throws. |
| Option mark between chain refreshes | Fixed at snapshot time | `src/services/liveOptionEstimator.ts` | Real-time chain: passed through untouched. Move ≤ 2.5% with delta and gamma: delta-gamma estimate. Otherwise: Black-Scholes at the snapshot's implied volatility. Clamped to intrinsic value and the maximum, rounded to the option tick, bid ≤ mark ≤ ask. |
| Live ticks endpoint | — | `POST /api/leaderboard/live-quotes` (same query as the page) | Up to 25 visible This Week rows, with ROC, yield, OTM, delta, Wheel Score and day change recomputed. **Read-only:** never writes a snapshot, so Monday entry marks and settlement can't receive an estimate. |
| Leaderboard This Week | Static snapshot | Same table, ticking | Polls every 15 s while the market is open and the tab is visible (every 5 min when closed). Changed numbers flash green or red in place. Rows keep the snapshot ranking order, so nothing jumps or scrolls. |
| Price-source badge | "Last refreshed … ET" only | Next to the refresh time | **● Live OPRA / ● Live Broker** (real-time chain), **● Live Est. · Delayed Chain** (the tooltip names the stock-price source and the chain's capture time), or **Market Closed · Last Close**. |
| Review Ticket (from Leaderboard) | "Snapshot quote · …" | Same line | Says "Live Est. · stock live, option estimated from the snapshot chain", "Live quote" or "Snapshot quote". Paper staging still re-checks the current quote first (**Check quote & stage Paper order**). |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. During market hours, open https://optionslab-preview.vercel.app/#paper and sign in to Vercel if asked.
2. Click **Leaderboard**. On **This Week · Live Picks**, within about 1 second a cyan **● Live Est. · Delayed Chain** badge appears next to "Last refreshed".
3. Hover the badge. It says "Live stock price via Yahoo + Delta/Gamma mark estimate anchored to … ET chain".
4. Watch the Stock Price and Mark columns. Every 15 s, changed numbers flash briefly green or red. Rows stay in place.
5. Click a ticker. The Review Ticket's info line starts with **Live Est.** **Check quote & stage Paper order** still checks a fresh Paper quote before staging anything.
6. Open a finished week. No badge, no ticks, settled numbers only.
7. After 4 PM ET, the badge reads **Market Closed · Last Close** and the numbers stop changing.

## 3. AI Agent Trading Verification
- PASS `npm run typecheck` and `npm run build`.
- PASS `npm test`: 503 passed, 0 failed. New tests:
  - `tests/live-option-estimator.test.ts`:
    - puts and calls at +1% and -1.5% track Black-Scholes within 2¢;
    - a -8% CSP shock switches to the Black-Scholes path and stays at or above intrinsic;
    - real-time pass-through is exact;
    - bid ≤ mark ≤ ask on valid ticks with no NaN, and bad anchors return null;
    - the endpoint's repricing never returns `entry_mark`, `exit_mark`, `settlement_source` or `entry_at` and never changes the input rows;
    - a closed market returns no estimates;
    - at most 25 rows.
  - `tests/market-data-router.test.ts`:
    - Yahoo works with no keys;
    - Alpaca 429 → Finnhub → Tradier → Yahoo fallback with no throws;
    - the broker goes first;
    - concurrent callers share one request.
- PASS `npm run audit:site` and `npm run audit:mobile`. The Leaderboard step checks that the badge is visible with an allowed label, the row count is unchanged and there is no sideways scroll. The fixture runs the real repricer.
- PASS `npm run qa:full`: 0 errors at 1920, 1440, 1280, 1024, 390 and 360, plus 475 account checks.
  - One earlier run failed once at "1440px trades and watchlist return after signing in again".
  - That path doesn't touch anything changed here, and the rerun passed.
- PASS `npm run agent:paper-trade -- --local` at 1440, 390 and 360, 0 Critical or High findings.
- PASS `npm run agent:gemini-brief:local`: 18 steps, 0 FAIL, 0 WARN. It ran locally because Preview sits behind Vercel's login and needs a bypass secret.
- **Not covered:**
  - a browser test of an actual green/red flash;
  - a real Alpaca, Finnhub or Tradier key on Preview (all unset; Yahoo answered);
  - a real-time (Live OPRA) chain.

## 4. Data Source / Sign-In Requirements
- **Signed out:** the Leaderboard and its live ticks are public, using the same rate limit as the Leaderboard.
- **Stock prices:** Yahoo by default. Optional free keys to add in Vercel → Project → Settings → Environment Variables (Preview), then redeploy:
  - **Finnhub (free, 60 calls a minute):** `FINNHUB_API_KEY`
  - **Alpaca (free Basic, IEX feed):** `ALPACA_API_KEY` + `ALPACA_API_SECRET` (`ALPACA_STOCK_FEED=sip` only on a paid plan)
  - Tradier also works through the existing `TRADIER_API_TOKEN` or `OPTION_CHAIN_API_KEY`.
- **Option prices:**
  - Estimated from the stored snapshot chain unless that chain is from a real-time feed (Tradier or Alpaca) captured within 2 minutes.
  - "Live Est." is an estimate, never a quote or a fill.
  - Paper orders still use a fresh quote check.
  - Live mode never sends broker orders.
- **Known limits:**
  - When the snapshot is over 20 minutes old during market hours, it's only flagged (`isStale`) and not re-anchored automatically.
  - Live OPRA option quotes aren't fetched yet.
  - The Options Scanner has no Live Est. badge.
  - Health reports the leaderboard Monday freeze as missing for 2026-12-21; that's unrelated to this change.
