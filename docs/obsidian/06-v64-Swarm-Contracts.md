---
title: 06-v64-Swarm-Contracts
updated: 2026-12-22
owner: Claude (lead)
tags: [options-lab, contracts, v6.4]
---

# 6.4 interface contract (LOCKED)
[[00-Home]] · [[01-Architecture]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]

Only the lead edits this file. If something here cannot work, stop and report it. Do not work around it.

## 0. Rules for every agent
- Edit only the files you own (section 5). Need another file changed? Put the exact change in your final report.
- No git commands that write (no add, commit, stash, checkout, switch, restore). No deploys. No `db:migrate`. Never connect to Neon or read `.env*`.
- No new dependencies. No live order path. Never remove SnapTrade recovery or the sync indicators. `vercel.json` stays unchanged.
- Four agents share one working tree. A failure in a file you do not own is probably somebody's work in progress: report it, do not fix it.
- Run single test files while iterating. The lead runs the full chain.
- The work happens only in the worktree `C:/Users/user/projects/options-lab-v64`. Codex is editing `C:/Users/user/projects/options-lab` at the same time: never open, edit or run anything there.
- Existing tests that a deliberate change breaks: list test name, old and new expectation, and why. Never weaken a rule to make a test pass.

## 1. Quant core (Agent 1)
The browser has no bundler and cannot load TypeScript. The maths lives once in `public/lib/*.js` with a `.d.ts`, and `src/services/*.ts` re-exports it (same pattern as `public/lib/earlyExit.js`). Pure functions: no DOM, no fetch, no `Date.now()` unless passed as `now`.

```ts
// public/lib/wheelScoreV2.d.ts  (re-exported by src/services/wheelScoreV2.ts)
export type FactorKey = 'yield' | 'ivEdge' | 'safetyPop' | 'liquidity' | 'portfolioFit';
export const FACTOR_WEIGHTS: Record<FactorKey, number>; // 0.25, 0.20, 0.25, 0.20, 0.10
export const FACTOR_LABELS: Record<FactorKey, string>;
export type Factor = {score: number; weight: number; known: boolean; tags: string[]}; // score 0-100
export type EarningsWarning = {status: 'clear' | 'overlap' | 'unknown' | 'exempt'; date: string | null; daysTo: number | null; label: string};
export type ScoreInput = {
  kind: 'PUT' | 'CALL'; strike: number; spot: number; dte: number;   // dte = whole New York calendar days
  bid: number | null; ask: number | null; delta: number | null; gamma?: number | null; theta?: number | null;
  iv: number | null;                      // decimal, 0.35 = 35%
  openInterest: number | null; volume: number | null;
  collateral?: number | null;             // per share; default PUT strike, CALL spot
  ivRank?: number | null; hv?: number | null; chainMedianIv?: number | null; putSkew?: number | null; // hv, medians decimal; putSkew = OTM put IV - ATM IV
  earningsDate?: string | null; earningsExempt?: boolean; exDividendDate?: string | null; dividend?: number | null; today?: string;
  portfolio?: {equity: number | null; tickerExposure: number | null; freeCash: number | null; openPutCollateral: number | null;
    strikeFloor?: number | null; coverable?: boolean | null} | null;  // dollars; strikeFloor = FIFO floor per share
  contracts?: number;                     // default 1
};
export type WheelScoreV2 = {
  version: 2; wheelScore: number;         // integer 0-100
  factorBreakdown: Record<FactorKey, Factor>;
  earningsWarning: EarningsWarning; disqualified: string[]; tags: string[];
  metrics: {annualizedPct: number | null; termPct: number | null; pop: number | null; probTouch: number | null;
    breakeven: number | null; cushionPct: number | null; otmPct: number | null; spreadPct: number | null};
};
export function scoreContract(input: ScoreInput): WheelScoreV2;
export function explainLeaderboardRow(row: object): WheelScoreV2 | null; // from stored row fields only
```
- `wheelScore` = weighted mean of factors. `portfolioFit` unknown (no portfolio) is left out and the other weights are renormalised. `ivEdge` unknown scores a neutral 50, `known: false`, and is still counted. Missing liquidity inputs earn zero points, never neutral ones.
- Any entry in `disqualified` caps the score at 44, as existing rejects do: 0 DTE, no bid or bid < 0.05, no ask, spread > 25%, crossed quote, in the money, call under the FIFO floor, not coverable.
- ITM: `otmPct`, `annualizedPct` and `termPct` are `null`, never negative or zero. POP and touch probability come from IV (N(d2), reflection) and fall back to delta. Tags call them estimates.
- `explainLeaderboardRow` returns null when its result differs from the stored `wheel_score` (older formula). So the leaderboard may only score on fields the row stores: IV context there is unknown.

**Relationship to the old score (binding).** `wheelScore.ts` / `public/components/wheelScore.js` stay as they are and remain the strict *gate*: ≥ 65, delta ≤ 0.30 and every quote check in [[03-Wheel-Invariants]] (IV Rank 30–70 became a warning on 2026-12-22). v2 is the number shown on badges and orders rows that passed the gate. v2 never makes a rejected contract eligible.

```ts
// public/lib/rollOptimizer.d.ts  (src/services/rollOptimizer.ts)
export type HeldShort = {kind: 'PUT' | 'CALL'; ticker: string; strike: number; expiration: string; contracts: number;
  entryCredit: number | null; ask: number | null; dte: number; lockedLotEntries?: number[]; netPremiumPerShare?: number | null};
export type RollQuote = {strike: number; expiration: string; dte: number; bid: number | null; ask: number | null;
  delta: number | null; openInterest: number | null; volume: number | null; iv?: number | null; fresh: boolean};
export type RollStyle = 'defensive' | 'time-yield' | 'repair';
export type RollCandidate = {style: RollStyle; label: string; strike: number; expiration: string; dte: number;
  netPerShare: number; netCredit: number;            // dollars for all contracts after $0 fees; negative = debit
  incrementalDte: number; incrementalAnnualizedPct: number | null; newBreakeven: number | null;
  collateralDelta: number; delta: number | null; reasons: string[]};
export type RollPlan = {rollCandidates: RollCandidate[]; unavailable: Partial<Record<RollStyle, string>>; warnings: string[]};
export function optimizeRoll(held: HeldShort, chain: RollQuote[], opts: {spot: number; now: number; maxDebitPct?: number}): RollPlan;
```
- At most one candidate per style. Close at ask, reopen at bid. Only `fresh` two-sided quotes. Always later in time; never down on a call or up on a put; |Δ| ≤ 0.40; spread ≤ 25%.
- `defensive`: a safer strike for a credit or a small debit. `time-yield`: the same strike, 7 to 21 days later, for a credit, best annualized. `repair`: a credit that lowers the net wheel breakeven most.
- Every call roll, any style: `strike >= max(lockedLotEntries)`. No lot data means no call candidates (fail closed). A style without a candidate explains itself in `unavailable`.

```ts
// public/lib/portfolioStress.d.ts  (src/services/portfolioStress.ts)
export type StressPosition =
  | {type: 'stock'; ticker: string; shares: number; spot: number | null}
  | {type: 'option'; ticker: string; kind: 'PUT' | 'CALL'; strike: number; expiration: string; dte: number; contracts: number; // positive = short contracts
      mark: number | null; iv?: number | null; spot: number | null};
export type StressScenario = {shockPct: number; netEquity: number; equityChange: number; equityChangePct: number | null;
  putsItm: number; callsItm: number; assignmentCash: number; cashAvailable: number; cashAfter: number; status: 'surplus' | 'deficit'};
export type StressTest = {scenarios: StressScenario[]; missing: string[]; assumptions: string[]};
export const STRESS_SHOCKS: number[]; // [-0.05, -0.10, -0.15, -0.20]
export function stressPortfolio(input: {cash: number; positions: StressPosition[]}): StressTest;
export function expiryConcentration(positions: StressPosition[]): {expiration: string; dte: number; contracts: number; putCollateral: number; tickers: string[]}[];
```
- Every ticker falls by the same percentage at once. Short options are worth intrinsic value at the shocked price. `cashAvailable` is gross cash (it already holds the put collateral). `assignmentCash` = strike × 100 × contracts for every put in the money. A position with no price goes to `missing` and is never treated as zero risk.

`strategyScanner.scanPortfolio` candidates gain `wheel: WheelScoreV2` and sort by it for the `wheel` template only; other templates keep their order. `evaluateContract().wheel_score` becomes the v2 score.

## 2. Database (Agent 3)
Migration: **`database/017_user_leaderboard.sql`**, appended to the list in `scripts/migrate.mjs` after 015 and before the optional 016. It must run whether or not 016 has, be idempotent, only add objects, take the same advisory lock, and set grants for `options_lab_runtime` and `options_lab_auth` the way 012 and 014 do.
- Tables `ul_enrollments`, `ul_accounts`, `ul_events`, `ul_daily_nav`, `ul_closed_cycles`, `ul_runs`, `ul_results`, `ul_job_checkpoints`; view `v_ul_public_top10`. Users reference `public.app_users(id) ON DELETE CASCADE`.
- ENABLE and FORCE RLS on every participant table: `user_id = nullif(current_setting('app.current_user_id', true), '')::uuid`. The server sets it with `set_config(..., true)` inside a transaction, only after `readAccount` has verified the session. Never from request input.
- Cross-account work (list job accounts, read run metrics, publish) goes through narrow `SECURITY DEFINER` functions with a fixed `search_path`. FORCE also binds the owner, so the owner needs explicit policies `TO CURRENT_USER`, as in 014.
- `ul_set_consent(p_mode text, p_opt_in boolean, p_pseudonym text)`: takes the user from the setting, syncs `app_users.leaderboard_opt_in` (true while any mode is on), 7-day cooldown before opting in again.
- `v_ul_public_top10`: latest published run per mode and window, consenting active users only, re-ranked with `row_number()` over the stored top 50, first 10. It is empty when fewer than 10 consenting eligible users remain. No user id, username, dollars or tickers.
- `app_user_state` RLS already exists in 016, and `portfolio.ts` has no `SELECT *`. Verify, do not rewrite.
- If 017 has not run (42P01, 42883, 3F000), reads answer `status: 'unavailable'` and writes 503 `ranked_unavailable`. The rest of the site must not notice. A permission error (42501) is a real fault: it is logged and answered as 503, never as `unavailable`.

## 3. API JSON (Agent 3 serves, Agent 2 renders)
Errors: `{error, code, requestId}`. Money in dollars, percentages as numbers (1.99 = 1.99%).

**GET `/api/leaderboard/users?mode=paper|live&window=weekly|monthly|all`** · public · `Cache-Control: public, max-age=10, stale-while-revalidate=20`
```json
{"mode":"paper","window":"weekly","status":"published|cohort_building|unavailable|disabled","asOf":"ISO|null",
 "minCohort":10,"eligibleCount":0,
 "rows":[{"rank":1,"pseudonym":"ThetaFox","score":87.4,"twrPct":3.1,"maxDrawdownPct":1.2,"winRatePct":71.0,"closedCycles":9}]}
```
`disabled` = `mode=live` while `RANKED_LIVE_ENABLED` is not `true`. `rows` is empty unless `published`.

**GET `/api/leaderboard/users/me?mode=&window=`** · account · `no-store`
```json
{"mode":"paper","window":"weekly","status":"as above","optedIn":false,"pseudonym":null,"cooldownUntil":null,"rank":null,"score":null,
 "eligibility":{"eligible":false,"requirements":[{"key":"navDays|closedCycles","label":"Trading days recorded","have":2,"need":5}]},
 "metrics":{"twrPct":null,"maxDrawdownPct":null,"winRatePct":null,"closedCycles":0}}
```
Minimums: weekly 5 days and 1 cycle; monthly 15 and 3; all 20 and 5.

**PATCH `/api/leaderboard/users/preferences`** · account · body `{"mode":"paper","optIn":true,"pseudonym":"ThetaFox"}` (strict; pseudonym `^[A-Za-z0-9][A-Za-z0-9 _-]{2,19}$`, required to opt in, must not match the username, display name or email name) → `{"mode","optedIn","pseudonym","cooldownUntil"}`. 409 codes: `cooldown_active`, `rename_limit` (once in 7 days), `pseudonym_taken` (one answer for every unavailable name, so it never reveals a username), `live_unavailable`. 400: `invalid_pseudonym`.

**GET `/api/ranked-paper/account`** · account. Never creates anything.
```json
{"status":"open|not_opened|unavailable","startingCash":100000,"cash":100000,"reserved":0,"buyingPower":100000,"netLiq":100000,
 "netLiqAsOf":"YYYY-MM-DD|null","netLiqEstimated":false,"paused":"reason|null",
 "positions":[{"id":"uuid","ticker":"SPY","kind":"PUT","strike":500,"expiration":"2027-01-15","contracts":1,"entryPrice":2.1,"openedAt":"ISO"}],
 "shares":[{"ticker":"SPY","shares":100,"available":100,"costBasis":500}],
 "recent":[{"id":"uuid","type":"STO","ticker":"SPY","kind":"PUT","strike":500,"expiration":"2027-01-15","contracts":1,"price":2.1,"fee":0.65,"at":"ISO"}],
 "corporateActions":[{"id":"uuid","type":"DIVIDEND|SPLIT|ADJUST","ticker":"KO","date":"YYYY-MM-DD","shares":100,"cash":51,"ratio":null,"strikeCut":null}]}
```
**POST `/api/ranked-paper/orders`** · account. The first accepted order opens the permanent account.
```json
{"idempotencyKey":"uuid","action":"STO|BTC|ROLL","ticker":"SPY","kind":"PUT|CALL","strike":500,"expiration":"2027-01-15","contracts":1,
 "rollTo":{"strike":495,"expiration":"2027-02-19"}}
```
`rollTo` only and always with ROLL. Strict schema: any price field is a 400. → 201 `{"order":{...same shape as recent},"account":{...as GET},"replayed":false}`; replaying the key returns 200 with the first result and `replayed: true`; the same key with a different body is 409 `idempotency_conflict`. Rejections are 422 with `code`: `market_closed`, `quote_stale`, `quote_unavailable`, `illiquid`, `insufficient_cash`, `insufficient_shares`, `position_missing`, `invalid_roll`.

**POST `/api/admin/leaderboard/users/reconcile`** · `role === 'owner'` · body `{}` → `{"status","accounts","navRows","settled","skipped","postponed","published"}` (counts only).

Ranked rules: $100,000 once, no reset, no deposits. Fill STO at bid and BTC at ask, $0.65 per contract. Opening trades need an open market, a real quote ≤ 60 s old, bid ≥ 0.05, OI ≥ 50 and spread ≤ 25%. At most 60 days out (`expiration_too_far`), 20 tickers (`too_many_tickers`) and 100 orders a day (`daily_order_limit`); a paused account answers `account_paused`. Put cash is fully reserved; calls need free shares, which come only from assignment. No data flows to or from Practice (`app_user_state`).

## 4. Scoring and cron (Agent 3)
Pure functions in `userLeaderboardScoring.ts`, exported for tests:
```ts
timeWeightedReturn(days: {nav: number; flow: number}[]): number       // flow lands before that day's close; result is a fraction
maxDrawdown(returnsIndex: number[]): number                            // fraction, >= 0
smoothedWinRate(wins: number, closed: number): number                  // (wins + 5) / (closed + 10)
percentile(values: number[], value: number): number                    // 0-100, ties share the mid rank
scoreCohort(rows: Metrics[], window: 'weekly' | 'monthly' | 'all'): Ranked[] // 55 risk-adjusted / 25 TWR / 20 win rate
aggregateCycles(events: CycleEvent[]): {id: string; status: 'open' | 'closed'; pnl: number | null; win: boolean | null}[]
MIN_PUBLIC_COHORT = 10
```
- `Metrics = {id: string; twr: number; maxDrawdown: number; downsideDev: number; wins: number; closed: number; enrolledAt: string}`; `Ranked = Metrics & {score: number; rank: number}`. Risk-adjusted: `twr / max(maxDD, 0.02)` for monthly and all, `twr / max(downsideDev, 0.005)` weekly.
- Ties: score, risk-adjusted value, TWR, lower drawdown, more closed cycles, earlier `enrolledAt`, id.
- An assignment stays open until its shares are called away. It is never a win on its own.
- **Only what follows joining counts:** sessions that open later and cycles opened later. The same contract opened twice on one market day is one cycle.
- Joining, ranking, dividends and splits need `018_ranked_corporate_actions.sql`. With 017 only, joining answers 503, nothing is published, dividends and splits wait. A split that leaves contracts of other than 100 shares settles the ticker in cash (`corporateActions[].settledAt`).
- NAV date = last finished session: cash + shares at the official close − short options at a Black–Scholes mark whose volatility is fitted to the middle of the quote at the fill, flagged `estimated`. Reserved collateral is never subtracted again.
- The job runs inside `GET cron/covered-call-watch` after `runCoveredCallWatch()` returns, in its own `try/catch` and time budget. The existing response fields stay; it adds `leaderboard: {status, ...counts}`. It must be safe to run every 30 minutes, because a GitHub Action calls the same route.

## 5. File ownership
**Frozen, nobody edits:** `src/services/{wheelLedger,liveOptionEstimator,blackScholes,marketCalendar,marketDataEngine}.ts` and `src/market-date.ts`. Codex is moving them into `packages/wheel-engine` on `feat/oss-readiness`. Import from them freely.

Work only in the worktree `C:/Users/user/projects/options-lab-v64`. `C:/Users/user/projects/options-lab` belongs to Codex.

| Agent | Owns |
|---|---|
| 1 Quant | `src/services/{strategyScanner,leaderboardEngine,rollOptimizer,portfolioStress,wheelScoreV2}.ts`, `public/lib/{wheelScoreV2,rollOptimizer,portfolioStress}.{js,d.ts}` |
| (frozen) | `src/services/{wheelLedger,liveOptionEstimator,blackScholes,marketCalendar,marketDataEngine}.ts`, `src/market-date.ts`: Codex is moving these into `packages/wheel-engine`. Import from them, do not edit them. Agent 1's Phase 4 fixes in them are already in place |
| 2 UI | everything else in `public/`, `scripts/audit-site.mjs`, `scripts/audit-mobile.mjs` |
| 3 Backend | `database/`, `scripts/migrate.mjs`, `src/services/userLeaderboard*.ts`, `src/services/rankedPaper*.ts`, `api/[...route].ts`, `src/api-input.ts`, `src/db.ts` |
| 4 QA | `tests/`, `scripts/agents/` |
| Lead | `docs/`, `tsconfig*.json`, `package.json`, `vercel.json`, every other file |
