---
title: latest-change-report
updated: 2026-12-21
owner: Claude
tags: [options-lab, handoff]
---
# Live Market QA & Release Checklist · 2026-12-21

[[05-Handoff-Queue]] · [[04-Known-Issues-and-Changelog]] · branch `feat/astra-6-3-revamp`

**Status:** Preview only. `options-m4ft93thv` (`e83b069`) is on https://optionslab-preview.vercel.app. Production is unchanged (`options-t7vh1ma1s`).

**Why Production stopped:** `OWNER_USERNAMES` and `OWNER_SIGNUP_CODE` are not set in Vercel Production, so the owner's Live workspace can't open there. The Production SnapTrade variables have not been replaced since SnapTrade refused the client ID on 2026-12-20. That refusal was not retested.

The previous report (hybrid live stock router) is in git history at `2805423`.

## 1. What Moved & Where to Find It

| Feature | Old Location | New Location | What Changed |
|---|---|---|---|
| Needs Attention alerts | Paper Workspace, after Available cash and Realized P&L | Paper Workspace, before them | Open alerts take a full-width row above the account figures. With no alerts it is still one line. |
| Paper agent checks | `npm run agent:paper-trade -- --local` | Same command | Adds alert position, market-open polling, last-close fills, the roll drawer on a held Paper call and four ways to close Market Snapshot. `--width=390` runs one screen size. |
| Radar → chain → Paper check | `npm run audit:site`, `npm run audit:mobile` | Same commands | Also locks the side, quote badge and liquidity rating. |

## 2. How Kevin Can Personally Test It (Step-by-Step)
1. Open https://optionslab-preview.vercel.app/#paper. **Needs Attention · 0** is on the left, before Available cash.
2. Click **Market Scanner**, scan, open a put and click **Confirm paper trade**. Wait a little over 2 minutes. A **Stale quote** alert appears above Available cash.
3. Click **Compare rolls**, then **Review paper roll**, then **Confirm paper roll**. If asked, click **Review updated quote** first. In **Trade Journal**, the old trade shows `→ P-2` and the new one shows `P-2 ← P-1`.
4. With an open Paper covered call, open **Strategy Builder**, enter that ticker, choose covered calls and open the payoff tab. The roll section is already open on your call.
5. Click a watchlist ticker to open Market Snapshot. Close it with **×**, the same ticker, a double-click on its heading, and **Esc**.
6. **At market open:** sign in, open Live and click **Sync now**. Compare net value, cash and position times with your broker statement.

## 3. AI Agent Trading Verification
- PASS `npm run typecheck`, `npm run build`.
- PASS `npm test`: 503 passed, 0 failed, 5 skipped (they need a PostgreSQL test database).
- PASS `npm run audit:site`, `npm run audit:mobile`: 0 errors at 1440, 390 and 360.
- PASS `npm run qa:full`: 0 errors at 1920, 1440, 1280, 1024, 390 and 360, plus 475 account checks.
- PASS `npm run agent:paper-trade -- --local` at 1440, 390 and 360. At each width:
  - a put was sold and assigned, then a call was sold and called away;
  - one put and one call were each rolled as a linked two-leg trade, then bought to close;
  - cash, collateral, realized P&L and journal links matched to the cent.
- The alert-position check was also run on the old layout, where it fails as it should.
- **Not covered:** a signed-in broker account, real option quotes in market hours, and a physical phone. Browser checks use fixture prices. Every fill is simulated.

## 4. Data Source / Sign-In Requirements
- **Signed out:** Paper, Strategy Builder practice chains, Market Snapshot and Leaderboard. Paper trades reset on reload.
- **Signed in:** reported option chains, last-close fills and saved Paper trades. Sign in only on `optionslab-preview.vercel.app`; the older phase2 address opens the app but can't complete sign-in.
- **Live brokerage:** needs a SnapTrade link and is read-only. The broker sync runs every 10 minutes at all hours. Live quote polling on the Leaderboard follows New York market hours: every 15 seconds when open, every 5 minutes when closed.
- No simulated fill is a broker order.
