# Options Lab Phase 2.3

**UNVERIFIED CANDIDATE. Phase 2 OPEN. Phase 3 on hold.**

See [Windows acceptance guide](PHASE2-VERIFICATION.md) for setup and signoff.
The workspace supports analysis accounts, strategy drafts, manual snapshots and
journaling. The manual research interface is under `/research/`.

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

