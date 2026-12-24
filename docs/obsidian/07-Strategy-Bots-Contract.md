---
title: 07-Strategy-Bots-Contract
updated: 2026-12-24
owner: Claude (lead)
tags: [options-lab, contract, bots]
---

# Strategy bots: the contract
[[00-Home]] · [[01-Architecture]] · [[03-Wheel-Invariants]] · [[06-v64-Swarm-Contracts]]

Six automated accounts trade Ranked Paper: real quotes, simulated fills, never a broker order. Shapes: `src/services/botTypes.ts`. Names: `src/config/strategyBots.ts`. Monthly return figures are design targets, never results: no page or message may promise or imply them.

## Decisions that differ from a literal reading of the request
1. **Credit collateral.** Ledger cash already contains the credit, so the hold is the gross width (`width * 100 * contracts`). Buying power then falls by exactly `(width - credit) * 100 * contracts`, which is what `maxRisk` shows. Holding `width - credit` as well would count the credit twice. Iron condor: the wider wing, once.
2. **Bots never join the human cohort.** The board opens at 10 people so that nobody is singled out. Bots have their own list, ranked by total return, and never count toward the 10, the percentiles or a human's rank.
3. **Older releases must never touch a bot account.** Production shares the database. `023` leaves bots out of `ul_job_accounts`, `ul_job_members` and `ul_job_metrics`; only the bot runner settles and values them.
4. **Delayed quotes are for the runner only.** No HTTP route may fill a bot or multi-leg order. A signed-in bot account is read-only: its orders get 403 `bot_account`. Human rules in `placeRankedOrder` stay as they are by default.
5. **Closing** needs an uncrossed quote that is at most 25% of mid or at most $0.10 wide. Anything wider is refused and the next run tries again: 0.05 against 5.00 once booked the full loss of a sound spread in a review. A worthless long wing may be sold at a bid of zero. The same rule decides which quotes value a holding. **Opening** is strict: every leg needs bid >= 0.05, ask > bid, (ask - bid) / mid <= 0.25, multiplier 100, an IV and at least 1 calendar DTE.
6. **PMCC** has no rule in the request for the long call's end: the whole position closes once the long has 60 DTE or less.
7. **Expiration of a multi-leg position** is cash at intrinsic value of the official close, no fee. A PMCC short that expires in the money settles the whole position at intrinsic, as if the long were exercised. It can never leave negative cash.

## Ledger (`ul_events`)
- New types `STRAT_OPEN`, `STRAT_ADJUST`, `STRAT_CLOSE`, `STRAT_SETTLE`. New nullable columns: `strategy_type text`, `position_id uuid`, `legs jsonb` (array of `LegFill`), `net_cents bigint` (signed cash without fees). `position_id` is the id of the opening event, so it is also the cycle id and `ul_closed_cycles` needs no change.
- The old columns stay filled: `kind`, `strike_cents` and `expiration` from the first leg, `contracts` the position size, `price_cents` = `abs(net_cents) / (100 * contracts)` rounded, `fee_cents` = 65 for every contract of every leg traded. `quote_evidence_jsonb` holds `{reason, quoteSource}`.
- One position is one cycle: it closes when no leg is held, and wins when cash after fees is above zero.
- An open, adjust or close is one event with all legs: all fill or none do.
- After every event: `cash >= sum of holds + cash-secured puts`, so cash is never negative.
- PMCC: every short strike must be `>=` long strike + net debit paid so far per share, and a short never expires after the long.

## Database (`database/023_strategy_bots.sql`, local only until the owner approves)
- `app_users`: `is_bot boolean NOT NULL DEFAULT false`, `bot_strategy_id text` (unique when set), `bot_strategy_label text`; a bot has both, a person neither.
- `ul_bot_status` (one row for each bot account, same forced RLS as the other `ul_*` tables): `account_id` PK, `user_id`, `equity_cents`, `cash_cents`, `open_positions`, `quote_source`, `marks jsonb` (array of `QuoteMark`), `marked_at`.
- `bot_run_log(id, bot_username, trade_date, slot_window, action_key, status, summary jsonb, created_at)`, unique `(bot_username, trade_date, action_key)`. No site role may read or write it.
- `auth_api.ul_bot_board()`: for active bots only, `strategy_id, strategy_label, pseudonym, equity_cents, open_positions, quote_source, marked_at, opened_at, days jsonb, cycles jsonb` (`days` and `cycles` as in `ul_job_members`). No username, no id. Execute for `options_lab_runtime`.
- Safe to run twice and after every other file; code works without it.
- **After `023`, never run `db:migrate` from an older checkout.** It puts the job functions back without the bot filter and takes the `ul_bot_board` grant away. Then the bot list is empty and a trigger on `ul_results` keeps bots off the human board, but bots still count in the job's percentiles. Run the current `db:migrate` to repair it.

## Service functions
| File | Owner | Exports |
|---|---|---|
| `rankedStrategies.ts` | engine | pure: `priceOpen`, `priceClose`, `holdCents`, `maxRiskCents`, `validateStrategy`, `strategyReplay` pieces, `settleStrategy`, `strategyValue` |
| `rankedStrategyOrders.ts` | engine | `executeStrategyOrder(userId, order, {market, now, key, record})`, `executeWheelOrder(userId, order, {market, now, key, record})`, `readBotAccount(userId)`, `settleBot(userId, {now, closes})` → `{navRows, settled, complete}`, `markBot(userId, marks, {now, quoteSource})` |
| `rankedPaper.ts`, `userLeaderboard.ts` | engine | `replay` also returns `strategies`; `rankedAccount` also returns `strategies: StrategyView[]`, `journal: JournalEntry[]` (newest 200) |
| `paperBots.ts` | strategy | pure over `BotMarket`: `planExits(bot, account, market, now)`, `planEntries(bot, account, market, now)` → `Promise<BotOrder[]>` |
| `botMarket.ts` | runner | `createBotMarket({env, fetcher, now, allowClosed})` |
| `botRunner.ts`, `scripts/run-strategy-bots.mjs` | runner | `runStrategyBots({dryRun, now, market, closes})` |
| `botBoard.ts`, API routes | lead | `botBoard()` → `BotRow[]` |

`settleBot` must return `complete: false` when a close is missing; the runner then trades nothing for that bot. `executeWheelOrder` reuses `placeRankedOrder` with an explicit delayed-quote option that no route passes, and that option refuses any account that is not a bot in the database.

## HTTP
- `GET /api/leaderboard/users` adds `bots: BotRow[]` for `mode=paper` (empty without `023`), whatever the human board's `status` is.
- `GET /api/ranked-paper/account` adds `strategies` and `journal`. When the account is a bot it also has `bot: {strategyId, strategyLabel}`.
- `GET /api/admin/users` rows add `bot: {strategyId, strategyLabel} | null`. `GET /api/admin/users/:id/ranked` (owner only) returns the ranked account view of a bot, and 404 for a person.

- A bot session may only read and sign out: every other method answers 403 `bot_account`, brokerage links included.
- `/api/ranked-paper/account` of a bot adds `mark` and `unrealized` to each plain option and share holding. A person's answer keeps its shape.

## Runs
- Trade date and hours are New York time. Slots: `morning` from 09:45 to 13:30, `afternoon` from 13:30 to the close. Before 09:45, after the close and on a holiday nothing trades; settlement still runs.
- Action keys: `entries:<slot>` (entries were planned in this slot), `open:<ticker>`, `close:<positionId>`, `roll:<positionId>`, `wheel:<ticker>:<kind>`. The log row is written in the fill's own transaction. A second run on the same date changes nothing that is done.
- Order in a run, per bot: settle finished sessions, exits, entries (once a slot), marks and status. Quotes mark holdings only during trading hours; otherwise the official close from settling stands. One bot's failure never stops the others; the process exits 1 if any failed.
- `--dry-run` is the default and writes nothing. It works without a database or `023`, from a fresh $100,000 account. `--live-paper` is needed to write. `--allow-closed` works only with `--dry-run` and says so in its output.
- The GitHub log is public: counts and strategy names only in `--live-paper`, never ids or connection details.
