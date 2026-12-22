# Wheel math, margin and reinvestment audit

- **HEAD:** `4966f685a0cf76ffc178b60e430aafa8c943f7b1`, branch `feat/astra-6-3-revamp`. Read 2026-12-19 11:32 to 11:45 ET.
- **Moving target:** Astra was editing this tree during the audit. Files whose uncommitted diff was rechecked at 11:40 are marked WIP. Line numbers are from the working tree, so search for the quoted code if they moved.
- **Method:** "executed" means the repo function ran in Node from a scratch folder with the inputs shown. No repo file, database, network or build was touched.

## Counts

| P0 | P1 | P2 | Unverified items |
|---:|---:|---:|---:|
| 2 | 10 | 4 | 6 |

P0 = wrong money figure in a normal case. P1 = wrong in a plausible edge case, or a Paper-only sizing error. P2 = minor. MATH-03 occurs in normal Paper use, but it is P1 because it never spends more than the whole pool and no broker order exists.

## Invariants

| Invariant | Result | Evidence |
|---|---|---|
| Broker shares are recognized as call coverage and cost basis | **FAIL** | MATH-01 |
| Realized P&L is booked once per cycle (Live journal) | **FAIL** | MATH-02 |
| Realized P&L and cash are booked once (Paper, assign, roll, call away) | Pass | Executed. $153 put, then $164 call away = $1,380, cash 101,380. Covered by `paper-lifecycle.test.ts` |
| Put roll and call roll net into one Wheel cycle | Pass | `wheelLedger.test.ts`. Reordered and midnight fills included |
| Adjusted break-even after a partial call-away | **FAIL** | MATH-08 |
| Ticket break-even uses the lots that settle | **FAIL** on the Trade page, pass in the review drawer | MATH-09 |
| Never offer a call below the original share basis | **FAIL** in Paper and journal advice | MATH-10 (tested convention, conflicts with the note) |
| Negative cash never funds puts | Pass | Executed. `cspCash` with cash −5,000 and BP 20,000 = 0, capacity 0 |
| Open short puts reduce free cash | Pass | Executed. 10,000 cash less one $80 put = 2,000 |
| Zero or negative net never produces a percentage | Pass | `portfolio-impact.test.ts` |
| Concentration counts held shares | Pass on the server. Browser figures **fail** through MATH-01 | Executed |
| Black-Scholes at T = 0 | Pass | `optionValue` returns intrinsic. `blackScholes` throws, and chain callers require DTE > 0 |
| IV above 200% stays finite | Pass | Executed at 300% and 900%. The probability shown is misleading, MATH-13 |
| Missing or zero IV | Pass for null. Zero throws, MATH-16 | Executed |
| Tick rounding, sells down and buys up | Pass in `spreadNegotiator`. **Fail** in the trade ticket | MATH-12 |
| Zero-bid and crossed quotes give no price | Pass | Executed on WIP code |
| Estimated delta is always labelled | **FAIL** at four sites | MATH-11 |
| Bull spread max loss, net credit, width lock | Pass | Executed. 2 × 100/105 put: credit $400, loss $600, reserve $1,000 |
| Spread loss within the pool, and 2% of net for puts | Pass | `paperLedger.js` `spread()`, `profitAllocator.js` `put` |
| Pool spent once in total | Pass | `distributed`, `astra-paper.test.ts` |
| Each bucket spent once | **FAIL** | MATH-03 |
| Only complete closed cycles fund the pool | **FAIL** | MATH-04, MATH-05 |
| Expired contracts settle | **FAIL** for short options | MATH-06. Spread expiry is a **known** open issue |

## P0

### MATH-01 · Real broker shares are invisible to the browser (executed)
`public/components/ccSignals.js:32`, and the same filter in `portfolioMarks.js:12,60`, `portfolioOverview.js:177`, `scannerPortfolio.js:73`, `components/tradeStatsDrawer.js:33`, `app.js:720,1220` and `accountState.js:27` (WIP).

```js
if (p.kind !== 'equity' || p.currency !== 'USD' || !(Number(p.quantity) > 0)) continue;
```

`normalizePosition` (`src/services/snaptrade.ts:229`) stores `kind:i.kind` unchanged. The installed SnapTrade SDK types list `stock`, `etf`, `adr`, `cef`, `preferred_stock` and others, never `equity`. Server modules use those names. No mapping exists between `GET portfolio` and the browser. Browser tests and audit fixtures use `equity`, so they cannot catch it.

Example: 200 ABC at $25 cost, $30 price, one short $35 call.

| Figure | Actual with `stock` | Correct (same data as `equity`) |
|---|---|---|
| Free call lots | none | 1 lot, basis $25 |
| Scanner, $33 call at $1.00 | "Needs 100 sh ($3,000)", max profit $400 | "200 sh · +$900 max profit" |
| Capital deployed, top exposure | $0, $0 | $6,000, $6,000 |
| Live stock mark at $36 | none | $7,200 |
| Cost basis in trade stats | none | $25 |

Fix: normalize once in `app.js`, before `syncedAccounts = portfolio.accounts;`.

```js
const shareKinds = new Set(['stock','etf','adr','cef','preferred_stock']);
portfolio.accounts = portfolio.accounts.map(a => ({...a, positions:(a.positions ?? []).map(p =>
  shareKinds.has(p.kind) ? {...p, kind:'equity'} : p)}));
```

Do not change the stored kind, because the server filters depend on it. Confidence is high on code and SDK types. No live payload was inspected. **Settling check:** signed in, read `positions[].kind` in the `/api/portfolio` response.

### MATH-02 · Live journal double-counts or drops realized P&L (executed)
`src/services/journal.ts:276,319` and the per-fill replay in `src/services/wheelLedger.ts:451-457`.

```ts
const putCycleClosed = cycle?.closedAt === event.date && (cycle.status === 'put_expired' || cycle.status === 'put_closed');
realizedPnl: putCycleClosed ? cents(cycle!.netPremium) : null
```

Each fill is replayed with every fill at the same or an earlier time. The code comment says SnapTrade often stamps fills at midnight UTC, so fills on one date see each other. The journal summary sums `realizedPnl`.

| Case | Journal total | Correct |
|---|---:|---:|
| $50 put (+$200) and $48 put (+$150) expire the same Friday | **$700** | $350 |
| 2 puts sold for $400, bought back in two $100 fills on one date | **$400** | $200 |
| Put expires (+$200) and a new put opens the same date | **$0** | $200 |
| Timed roll: +200, −300 at 15:00:00, +350 at 15:00:01, then expires | **$150** | $250 |

The third case drops the gain because `[0]` picks the newest cycle, which is the new put. A midnight-stamped roll gives the correct $250.

Fix: mark the one fill that closed each cycle in the full replay, and book only that one.

1. In `replayGroup`, beside `cycle.closedAt=event.date`, set `cycle.closingEventId=event.id`. Clear it beside `previous.closedAt=null`.
2. In `saveAccountCycles`, build `const closers=new Map(cycles.filter(c=>c.closedAt&&c.status.startsWith('put_')).map(c=>[c.closingEventId,c.netPremium]))` from the full history.
3. Pass `closers.get(event.id) ?? null` to `brokerJournalEntry` as `realizedPnl`, replacing `putCycleClosed`.

Rows already stored need one re-journal pass. The fix was not run.

## P1

### MATH-03 · The SPY bucket can be spent again, and it drains the others (executed, fix tested)
`public/profitAllocator.js:9-10`, used by `paperPanels.js` `plan()` and `paperLedger.js` `spread()`.

```js
const cents=Math.floor(100*Math.max(0,Math.min(account.power,account.sweep))+.000001);
const [,core,call,guard]=weights.map(w=>Math.floor(cents*w/100));
```

`sweep` is already net of SPY purchases, so each purchase triggers a fresh split of the remainder. With $10,000 closed profit, 50/50 and SPY at $100, the core budget goes 5,000, 2,500, 1,250 and so on until $9,900 is in SPY and only $100 of the pool is left. Correct is $5,000 in SPY and $5,000 kept as cash. Under Balanced Hybrid one full $3,000 core purchase cuts the call bucket from $2,000 to $1,400 and offers another $2,100 of SPY.

Fix: expose `distributed:dollars(distributed)` in `snapshot()`, then in `allocate`:

```js
const spent=Math.round(100*(account.distributed??0)), pool=cents+spent;
let left=cents;
const take=n=>{const part=Math.max(0,Math.min(left,n));left-=part;return part};
const core=take(Math.floor(pool*weights[1]/100)-spent), call=take(Math.floor(pool*weights[2]/100)), guard=Math.floor(pool*weights[3]/100);
// and: const put=allowed ? take(Math.min(guard,Math.floor(2*account.net))) : 0;
```

On a scratch copy this gave 5,000 once, then 0, and left the other buckets at 4,000 / 2,000 / 1,000.

### MATH-04 · Call premium funds the pool while the shares are still held (executed, fix tested)
`public/paperLedger.js:154`.

```js
else closed += (old.cyclePnl ?? 0)+pnl;
```

Put assigned at $50 for $2.00 with the stock at $40. A call sold at $1.50 is bought back at $0.50. Actual sweep is **$100**, while net liquidity is $99,300. Correct is $0, because the cycle is open. `lot.carry` already defers put-roll P&L this way, so calls are the exception. The rule comes from the research blueprint ("ineligible until the complete cycle closes"), not from the invariants note.

Fix: for a CALL closed without a replacement, add the P&L to `lot.carry` across `old.cover`, pro rata with the remainder on the last lot. `releaseCarry` then pays it out when shares leave.

### MATH-05 · P&L from rolled calls never reaches the closed-cycle total (executed, fix tested)
`public/paperLedger.js:187`, in `assign()`.

```js
closed += stock + premium;
```

`t.cyclePnl` is omitted, so `closed` stays wrong for good.

- **Too high:** a call roll loses $300, then the shares are called away for +$800. Realized is $500. Later an open put roll books +$200. Sweep shows **$700**. Correct is $500, because the put cycle is still open.
- **Too low:** a call roll gains $100, then +$500 on call away. Sweep shows **$500**. Correct is $600.

Fix: `closed += stock + premium + (t.cyclePnl ?? 0);`

### MATH-06 · An expired out-of-the-money short option cannot be settled in Paper (executed, fix tested)
`public/paperManagement.js` `usable()` requires `calendarDays(r.expiration,now) >= 0`. `components/chainData.js` throws "That simulated expiration is no longer available." The ledger has no expire action.

$50 put sold for $2.00, stock at $55, the day after expiration. Actual power is **$95,200** with $5,000 reserved and $0 realized. Correct is $100,200, $0 and $200. The only exit is "Simulate Assignment", which buys 100 shares at $50. A worthless call likewise keeps its shares locked.

The vault lists automatic **spread** expiry as open. The short-option case is only noted as "management of expiry to be verified".

Fix: add `expire(id,date,spot)` that requires `date > t.expiration` and an out-of-the-money settlement price. It books the full credit, releases the reserve or locks, and records `type:'Expired'`. `settlementText` in `paperDesk.js` needs a branch for that type.

### MATH-07 · Open spreads keep their entry mark (executed)
`public/paperLedger.js` `snapshot()` uses `position.mark`, which is written only at open and close. Single-leg trades are re-marked by `markTrade`.

Two 100/105 bull puts opened with XYZ at $100 are marked at −$440. With the market at $70, net liquidity stays at **$109,960**. At maximum loss the spread is worth −$1,000, so net is $560 too high. The error is bounded by the spread width. It feeds the 2% and 20% limits.

Fix: in `paperDesk.js` `candidates()`, after the loop that calls `markTrade`, re-price each open spread from fresh rows (`mark = (bid of long − ask of short) × units`). Until then, show the age of the mark.

### MATH-08 · Adjusted break-even ignores stock P&L on shares already called away (executed)
`src/services/wheelLedger.ts:332`.

```ts
adjustedCostBasis:cycle.shares>0?(cycle.shareCost-cycle.netPremium)/cycle.shares:null
```

200 shares assigned at $50 with $400 premium. One $45 call sold for $100 is assigned. Actual is **$45.00**. Cash out is 10,000 − 500 − 4,500 = 5,000 for 100 shares, so the whole-cycle break-even is **$50.00**. `wheelLadder.js` says a strike at the adjusted figure "keeps the whole cycle from closing at a loss", which is false here. The ladder's protective strike still shows $50 because it takes the higher of the two. Journal advice uses the $45 figure. A gain on called-away shares errs the other way. With no partial call-away the formula is correct.

Fix: accumulate `realizedStock += shares*option.strike − removedShareCost` on call assignment, persist it in `wheel_ledger`, and subtract it in the numerator. This needs a migration.

### MATH-09 · Trade page call ticket uses the average basis, not the covered lot (executed)
`public/paperPanels.js:261`.

```js
const basis=a.holdings.find(h=>h.ticker===c.symbol)?.basis??c.spot;
```

Lots of 100 at $48 and 100 at $60. A $50 call at $1.50 locks only the $48 lot. The ticket computes max profit **−$250** and break-even **$52.50**. Settlement books +$350, and the true break-even is $46.50.

Fix: use `reviewValues({...row,contracts:q},a).basis` from `contractReview.js`, and fall back to the average when coverage is null.

### MATH-10 · Paper and journal accept calls below the original share basis (executed, owner decision)
`public/paperLedger.js:165` sets `basis = cents(t.strike) - cents(t.bid)`, and `coverLots` uses it as the floor. `journal.ts:304,309` advises "at or above" the adjusted basis.

Put assigned at $50 for $2.00: Paper fills a **$48** call. Called away, it books stock −$200, premium +$350, total +$150. `03-Wheel-Invariants.md` says never to offer a strike below the **original** basis except a labelled repair call. `paper-lifecycle.test.ts` asserts the net-premium floor ($151.67 for a $153 assignment), so this is deliberate behaviour that contradicts the note. The trade is not a loss over the cycle.

Fix: choose one rule. To follow the note, compare `lot.entry` in `coverLots` and update that test. Otherwise amend the note.

### MATH-11 · Estimated delta shown as plain "Delta" (executed for selection and export)
- `components/wheelTerminal.js:242`, ceiling cards: `stat('Delta', fixed(row.delta, 2))`
- `components/optionChainTable.js:10`, column header `Δ`
- `components/tradePlan.js:14`, copied plan: `['Delta', ...]`
- `paperPanels.js:222`, column header `Delta`

Yahoo sends no Greeks, so the server fills them with `deltaSource:'estimated_bs'`. `selectCeilings` picked three such rows (0.430, 0.275, 0.179) even though they fail the reported-delta check. The copied plan reads `| Delta | 0.18 |`. Other views label it correctly.

Fix: reuse `estimatedDelta(row)` from `csp.js` and print `Est. Δ` at these four sites.

### MATH-15 · Open spreads are missing from ticker risk and put sizing (executed)
`public/portfolioImpact.js:47` and `public/paperSizer.js:8-9`.

```js
const same = trades.filter(t=>t.ticker === r.ticker);
```

Account holds two XYZ 100/105 bull puts marked at −$440. Reviewing a $100 XYZ put at $2.00 shows a −20% stress of **−$1,800**, the same as with no spread. At $80 the spread is worth −$1,000, so the correct figure is **−$2,360**. The panel says it includes "open options". `sizeContracts` also leaves the spread out of the 20% ticker cap. In this example the suggested size stays at 2 if only the $600 maximum loss is added. `stress()` in `paperSizer.js` does include spreads.

Fix: add each open spread's intrinsic change to the ticker stress, and its exposure to the cap.

## P2

| ID | Where | Failure | Fix | Basis |
|---|---|---|---|---|
| MATH-12 | `tradeTicket.js:52` `const midpoint = quoted ? Math.round(...)/100` | 3.05 / 3.20 gives **$3.13**, not a nickel tick. A sale should round down to $3.10. 1.00 / 1.15 gives 1.08, not 1.05 | `snapPrice((quote.bid+quote.ask)/2,quote.bid,quote.ask,'down')`. The $0.01 slider has the same gap | Executed |
| MATH-13 | `cspWorkspace.js:54`, `tradeStatsDrawer.js` `probOtm`, `1 − \|Δ\|` | 5% OTM put, 30 days, IV 300%: shows **69%**, model gives 36%. At IV 40% it is 70% against 66% | Use N(d2) when IV is known, or hide above 150% IV. Labelled an estimate today | Executed |
| MATH-14 | `wheelLedger.ts:328` `Math.max(1,...)` | A $50 gain on $5,000 opened and closed the same day shows **365%** annualized | Return null under one day | Executed |
| MATH-16 | `robinhoodChain.ts:66` `iv:numeric(...)` | An IV of 0 makes `blackScholes` throw and fails the whole chain. Other feeds use `positive()` | `iv:numeric(...)\|\|null` | Throw executed. Whether the feed sends 0 is unverified |

## Reinvestment: what exists and what does not

**Implemented here, Paper only:** pool calculation, four presets, SPY purchase, bull call and bull put verticals, IV Rank 50 to 100 gate, 2% and 20% limits, width reserve.

**Not implemented:** persistence, fees, a durable high-water mark, per-cycle allocation receipts, and automatic spread expiry (known). Anything added must satisfy:

1. Pool = closed-cycle P&L minus the earlier high-water mark, never below zero.
2. Open-roll credit, unrealized gains and released collateral never enter it.
3. Each bucket is funded once per settlement and spent once.
4. Spread max loss = width − net credit + fees, sized by rounding down.
5. Wheel collateral is never borrowed, and loss limits are aggregate.

## Edge-case test matrix

| Case | Inputs | Expected | Target file | Covered today |
|---|---|---|---|---|
| Broker kind reaches the browser | `normalizePosition` with `stock`, 200 sh, 1 short call | 1 free lot, basis 25 | `tests/cc-signals.test.ts` | No, fixtures use `equity` |
| Two strikes expire together | +200, +150, both midnight | Journal sum 350 | `tests/journal-auto.test.ts` | No |
| Split buyback, same stamp | +400, −100, −100 | 200 | same | No |
| Expiry and new put, same date | +200, then +150 open | 200 | same | No. Cycle split is covered |
| Timed put roll, then expiry | +200, −300, +350 | 250 | same | No |
| Core bucket after purchase | 10,000, 50/50, buy 5,000 | Core 0, cash 5,000 | `tests/astra-paper.test.ts` | No, only the total |
| Call buyback with shares held | 1.50 to 0.50 | Sweep 0 | same | No |
| Call roll loss, call away, open put roll | −300, +800, +200 | Sweep 500 | same | No |
| Call roll gain, call away | +100, +500 | Sweep 600 | same | No |
| Put expires OTM | 50 strike, 2.00, spot 55 | Power 100,200, realized 200 | `tests/paper-lifecycle.test.ts` | No |
| Expire refused while ITM or on the day | Spot 49, or date = expiration | false | same | No |
| Spread re-mark | 2 × 100/105 put, spot 70 | Net falls by 560 at max loss | `tests/astra-paper.test.ts` | No |
| Partial call-away below cost | 2 × $50, one $45 call | Break-even 50 | `tests/wheelLedger.test.ts` | No |
| Mixed-lot call ticket | 48 and 60 lots, $50 call at 1.50 | Max profit 350 | `tests/paper-desk.test.ts` | Review drawer only |
| Call floor rule | $50 put at 2.00, $48 call | Per owner decision | `tests/paper-lifecycle.test.ts` | Asserts net basis |
| Estimated delta label | `deltaSource:'estimated_bs'` | "Est. Δ" | `tests/wheelScore.test.ts` | No |
| Midpoint tick | 3.05 / 3.20 sale | 3.10 | `tests/spread-negotiator.test.ts` | Negotiator only |
| T = 0, ATM call | years 0 | Price 0, finite Greeks | `tests/blackScholes.test.ts` | Server throw only |
| IV 300% put | 100 / 95, 30 days | Delta −0.311, finite | same | No |
| IV zero | `contractDetails` iv 0 | Null Greeks, no throw | same | No |
| Spread in ticker stress | 2 × 100/105 put, new $100 put at 2.00 | −20% = −2,360 | `tests/portfolio-impact.test.ts` | No |
| Margin debit | Cash −5,000, BP 20,000 | Free cash and put capacity 0 | `tests/options-scanner.test.ts` | Free cash yes. Capacity not confirmed |

## Sound

- Paper cash, lot locks and realized P&L through assignment, rolls, out-of-order calls and partial releases.
- Wheel cycle netting for rolls, reordered fills and partial put assignment.
- Put sizing under margin debit, in both browser and server paths.
- Vertical pricing: buy at ask, sell at bid, integer cents, full width reserved.
- Negotiator rounding, zero-bid and crossed handling, including Astra's WIP version.
- "Realized premium · 30d" excludes stock P&L, but its tooltip says so. Dropped as a finding.

## Unverified

1. Live `positions[].kind` (MATH-01). Check the `/api/portfolio` response.
2. How often SnapTrade gives identical stamps (MATH-02). Inspect `wheel_transactions.event.date`. The timed-roll case does not depend on it.
3. Whether Robinhood sends IV 0 (MATH-16).
4. `cashReservePct` (`portfolioAnalytics.ts`) nets one account's debit against another's cash. The Balances rule forbids that for the debit display. Confirm whether the percentage is meant to be net.
5. A cycle whose assigned shares are sold as stock never closes, so a later put joins the old cycle. Documented in code. `positionsMatch` flags it while the holding is too small. Not executed.
6. Astra's new `impactAtLimit` and `rollMetrics` were read in the diff, not executed.

`paper-management.test.ts` "a hold suppresses only its exact reason" failed on an unmodified scratch copy of the working tree. It expects text starting `R5`, and Astra's WIP now puts "ITM / ATM" first. Not counted.

With the MATH-03 to MATH-06 fixes on a scratch copy, 37 of 38 tests in five Paper files passed. The one failure is that same test.

## Separate: `options-lab-claude` planned work (not counted)

Read only, not executed. Its `profitAllocator.js` keeps per-sleeve balances and a high-water mark, which avoids MATH-03. Two points before reuse:

- After allocation, a later loss blocks new money but does not reduce or freeze sleeves already funded.
- `eligibleProfit` trusts its `realized` input, so it must receive the closed-cycle total. MATH-04 and MATH-05 would carry over.
