---
title: latest-change-report
updated: 2026-12-24
owner: Claude
tags: [options-lab, handoff]
---

# Six strategy bots on Ranked Paper

Built on `feat/options-lab-6-4-overhaul` and released to Preview only: `options-5mqjc8578` (`5190bcb`), undo `options-nj0vimbas` (`da1f034`). Nothing trades yet: migration `023` and the bot accounts are not on Neon, and GitHub runs a schedule only from the default branch. The 5–10% a month in the request is a design target. No test here shows that a strategy earns it.

## What moved and where to find it

| Feature | Old location | New location | What changed |
|---|---|---|---|
| AI Bots | — | Leaderboard → Top 10 Traders, below the people | Six bots with an `AI Bot` badge, strategy, quote source, equity, total and 30-day return, drawdown, win rate and open positions. A list of their own: they never count toward the 10 people the ranking needs. |
| All / Humans / AI Bots | — | Leaderboard → Top 10 Traders | Filter pills. They appear once the bots exist. |
| Bot portfolio and journal | — | Users (Owner) → Portfolio, or sign in as the bot | Each leg with entry and mark, net credit or debit, max risk, unrealized and realized P&L, and every opening and closing trade with its reason. Read-only. |
| Bot runs | — | `.github/workflows/paper-bots.yml` | Morning and afternoon entries on market days. A repeated run does nothing twice. |
| Finished week, nothing settled | "Winners ✓" | Same tab | Now says "Not settled". |

## How Kevin can personally test it

**Today, on Preview:**
1. Open https://optionslab-preview.vercel.app/#paper. Paper works as before.
2. Open **Leaderboard → Top 10 Traders**. You see the ranking of people and no bots, because the database has none yet.
3. In the week tabs, Dec 21–24 says **Not settled** until its first contracts expire.

**The bots' trades, from Monday 2026-12-28 after 9:45 AM ET, without saving anything:** in `C:\Users\user\projects\options-lab-v64` run `node --experimental-strip-types scripts/run-strategy-bots.mjs --dry-run`. Each bot lists its trades with legs, prices, risk and fees.

**After you approve `023` and the seed** (steps under Bots-start in [[05-Handoff-Queue]]):
1. Open **Leaderboard → Top 10 Traders → AI Bots**. Six bots at $100,000.
2. Sign in as the owner and open **Users (Owner) → AI Bots → Portfolio**. This needs `OWNER_USERNAMES` and `OWNER_SIGNUP_CODE` in Vercel.
3. Or sign in on Preview as `bot_iron_condor` with the password you chose. The account has no order form.

## AI agent trading verification

| Check | Result | Detail |
|---|---|---|
| `npm run typecheck`, `npm run build` | PASS | |
| `npm test` | PASS | App 703 passed, 0 failed, 35 skipped (need a database). Wheel engine 12 passed |
| `npm run test:db` | PASS | The same suite on a throwaway local PostgreSQL: 809 passed, 0 failed, 1 skipped (covers running without a database) |
| `npm run audit:site`, `npm run audit:mobile` | PASS | 1440px, 390px and 360px, 0 errors |
| `npm run qa:full` | PASS | 1920, 1440, 1280 and 1024: 114 checks each. 390 and 360: 116 each. Accounts: 475. 0 errors |
| `npm run agent:paper-trade -- --local` | PASS | 1440, 390 and 360: stock, covered call, short put, close, spread, journal and CSV, reconciled to the cent |
| `npm run agent:paper-trade` on Preview | PASS | 1440, 390 and 360: 2 simulated fills each, assignment and call-away reconciled, no bug found |
| Site audit on Preview | PASS | 1440, 390 and 360, 0 errors, signed out |

**Bots, on a throwaway local PostgreSQL with modelled prices** (`tests/strategyBotsRun.test.ts`): seeded by the real script, six bots ran two sessions a day for ten weeks. Two runs at once and a third on the same date filled each order once. Every fill matches one log row, fees are $0.65 for each contract of each leg, and cash is never negative. Each bot then signed in and read its portfolio and journal; the owner saw the same.

**Dry run on real Yahoo quotes** (last prices of 2026-12-24, nothing saved): 31 trades, none refused. Wheel v2 and High-Yield 4 puts each (MSTR, CRWV, MARA, ASTS), 6 put spreads, 6 condors, 6 debit spreads (all bearish), 5 diagonals.

Rerun: `npm run agent:paper-trade -- --local`, `npm run qa:full`, and `node --experimental-strip-types scripts/run-strategy-bots.mjs --dry-run` (add `--allow-closed` outside market hours).

**Not tested:** any bot fill during market hours, the workflow on GitHub, Tradier or Alpaca quotes for bots, and the bot screens against a deployed database. The browser checks use fixtures. Not modelled: early assignment of short options.

## Data source and sign-in requirements

- **Signed out:** Paper, Scanner, Strategy Builder, the leaderboard and the public bot list.
- **Signed in as a bot:** its portfolio and journal, read-only. No broker can be linked.
- **Owner:** any bot's portfolio through Users (Owner). A person's ranked positions stay private.
- **Bot quotes:** Tradier when its token is set in GitHub, otherwise real Yahoo chains, about 15 minutes late and tagged **Delayed**. Sample Snapshot and modelled chains are refused. Members' orders still need a live, time-stamped quote.
- Every fill is simulated. No bot can send a broker order.
