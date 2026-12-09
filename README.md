# Options Lab Phase 3 offline engine

**UNVERIFIED CANDIDATE. Phase 2 OPEN. Phase 3 offline development only.**

See [Windows acceptance guide](PHASE2-VERIFICATION.md) for setup and signoff.
The workspace supports analysis accounts, strategy drafts, manual snapshots and
journaling. The manual research interface is under `/research/`.

## Offline paper engine

Phase 2 stays OPEN while the Windows acceptance guide's live checks are pending.
The offline engine is an in-memory library. The HTTP API still exposes the
Phase 2 workspace and keeps order submission disabled.

Run all tests with Node 22 or newer, without installing dependencies:

```powershell
node --experimental-strip-types --test tests/*.test.ts
```

Create a fixture market and paper account, register a versioned strategy with
server-owned risk limits, then call `sync`, `scan`, `queue` and `submit` or
`approve` on `PaperTradingEngine`. `settle` takes a fixture expiration price
and records assignment or expiration, updates the Wheel state, and journals the
account's recovery P&L. Amounts use USD cents, and the simulator uses 100-share
contracts, single-leg cash-secured puts and covered calls, bid-side opening
fills, and a fixed 20:00 UTC fixture expiration. It does not model early
assignment, fees, real exchange calendars, or persisted account state.
Call collateral uses the highest original basis across held lots and call-away
realized P&L uses FIFO. Scoped automation uses UTC-day gross realized losses
plus adverse marks on open short options since entry. Existing share lots and
put assignments continue to carry their original costs even when premium is
collected.

Paper, approval-required, and scoped automation can reach the in-memory
broker. Analysis-only ends at the proposal. SnapTrade and Alpaca are typed
skeletons and have no provider transport.

## API contracts
All POST requests require application/json and exact APP_ORIGIN. All routes except session creation require a session. Responses are JSON; successful domain reads/writes use {data:...}. GET list routes return at most 100 records. No pagination yet.

| Method | Path | Body |
|---|---|---|
| GET | /api/brokers/accounts | — |
| POST | /api/brokers/accounts | {label} (manual analysis account only) |
| GET | /api/brokers/connections | — |
| GET | /api/strategies/list | — |
| POST | /api/strategies/create | {accountId,name,rules:{template,description}} |
| POST | /api/strategies/version | {strategyId,rules:{template,description}} |
| GET | /api/portfolio/snapshots | — |
| POST | /api/portfolio/snapshots | {accountId,observedAt,equity,cash,realizedPnl,marginDebit,currency:'USD'} |
| GET | /api/journal/list | — |
| POST | /api/journal/create | {accountId,note} |
| GET | /api/opportunities/list | — |
| GET | /api/orders/list | — |
| GET | /api/risk/status | — |

IDs are UUIDs; money fields are decimal strings, observedAt is canonical UTC ISO with milliseconds. Strategy drafts cannot enable execution. Broker connect, market quotes and order submit return 409 by design. Domain routes share a transport dispatcher; six domain service modules separate persistence operations.

