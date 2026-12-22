# options-wheel-engine

Node.js 22+ ESM library for replaying a wheel strategy and evaluating option scenarios. Zero runtime dependencies. No network, storage, provider credentials or order submission.

From the repository root run `npm ci`, then `npm test -w options-wheel-engine`. To run the examples before publication, use Node inside this package after building it. The package resolves its own name.

## Replay one account

```js
import {reconcileWheelCycles, wheelMetrics} from 'options-wheel-engine';

const contract = {kind: 'PUT', strike: 100, multiplier: 100, expiration: '2026-03-20'};
const put = {id: 'open-1', ticker: 'XYZ', currency: 'USD', date: '2026-03-02',
  action: 'open', contract, contracts: 1, netPremium: 200};
const [cycle] = reconcileWheelCycles([
  put,
  {...put, id: 'assign-1', date: contract.expiration, action: 'assign', netPremium: 0}
]);
console.log(cycle.shares, cycle.shareCost); // 100, 10000
console.log(wheelMetrics(cycle, Date.parse('2026-03-23T15:00Z')).adjustedCostBasis); // 98
```

Supply normalized `WheelEvent` records with consistent ticker and currency casing. Use a date or ISO time with UTC offset. Midnight UTC is a date-only broker convention. Premium is the signed total for the fill after fees. Use positive contract counts for opens, closes, assignments and expirations. The last occurrence of an ID wins. A replacement marked `voided: true` cancels the fill. Invalid quantities and ambiguous timestamps raise a RangeError.

Use `action: 'close'` for a buyback, `'expire'` for expiration, and a new `'open'` with `kind: 'CALL'` for a covered call. Only shares assigned within the cycle supply coverage. Supply the same nonempty `comboId` on linked close and replacement legs. Same-session matched quantities of the same kind and multiplier roll together. Other fills retain independent exposure. The ledger follows short puts through assignment. It does not reconstruct unrelated stock purchases.

Multiple assigned lots pool at weighted average cost. A partial call-away realizes stock P&L against that average. Break-even deducts net premium and realized stock P&L from remaining cost. Numbers use JavaScript floating point and are designed for analysis.

## Market time

```js
import {calendarDte, chainDte, sessionHours} from 'options-wheel-engine';

const now = Date.parse('2026-11-27T18:00:00Z'); // 13:00 ET
console.log(calendarDte('2026-11-27', now)); // 0
console.log(sessionHours(Date.parse('2026-11-27'))?.close); // 13
console.log(chainDte('2026-11-27', now, 'SPY') * 1440); // 15 minutes
```

Times are epoch milliseconds. Pass UTC midnight for the session date to `sessionHours`. Regular equity options close at 16:00 ET, eligible ETFs at 16:15. Early closes move those times to 13:00 and 13:15. Integer and fractional DTE return NaN for non-session expirations. These rules cover standard modern US sessions, without unscheduled closures or instrument-specific overrides. Verify exceptional dates against [NYSE](https://www.nyse.com/trade/hours-calendars) and eligible symbols against [Nasdaq](https://www.nasdaqtrader.com/Trader.aspx?id=optionshours).

## Payoff and estimated marks

```js
import {optionPayoff, optionProfit, estimateMark} from 'options-wheel-engine';

console.log(optionPayoff('CALL', 105, 100)); // 5 per share
console.log(optionProfit('CALL', 'short', 105, 100, 2)); // -3 per share
const mark = estimateMark(
  {kind: 'CALL', strike: 100, bid: 2, ask: 2.2, delta: 0.5, gamma: 0.1},
  {isRealtime: false, anchorSpotPrice: 100, yearsAtAnchor: 0.1, yearsNow: 0.1,
    anchorSessionDate: '2026-03-02', sessionDate: '2026-03-02'},
  101
);
console.log(mark?.method, mark?.mark); // delta_gamma 2.65
```

For small moves through 2.5%, use reported delta and nonnegative gamma, plus daily theta when time elapsed. Larger moves or missing Greeks use a zero-dividend Black–Scholes fallback with a fixed 4% rate and decimal IV (or implied IV from the midpoint). Estimated marks are tick-rounded and bounded by intrinsic value and spot for calls or strike for puts. Estimated absolute delta is clipped to 0.01–0.99.

Pass both session dates and calendar DTE when available. Cross-session, under-one-day, crossed and excessively wide positive-bid inputs return null for estimation. A zero bid remains zero. Real-time input passes through without estimation. The caller owns freshness checks. Never use estimates as fills or settlement prices.

[MIT](LICENSE) · [Source and issues](https://github.com/shibuyasky/options-lab)
