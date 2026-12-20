---
title: Paper review and management history
updated: 2026-12-17
tags: [options-lab, archive]
---
[[../04-Known-Issues-and-Changelog]]

## 2026-12-14 · Claude · Real practice spot and ticker autocomplete
- Practice chains take spot from the delayed `market/tape` quote (OSCR showed a hashed $296.00 instead of ~$23.56). No spot means "Unable to fetch spot price for X", never an invented price. Paper uses session state for quote labels and symbol search, so a signed-in user no longer sees "Sign in for quotes". `public/symbols.json` (rebuild: `node scripts/build-symbol-directory.mjs`) holds 4.3k Nasdaq-screener stocks and 61 ETFs. It gives instant matches from 1 character, ranked exact ticker > ticker prefix > company name, merged with server search after 130 ms. It covers Finder, Overview, Chain, Watchlist and Ctrl+K. The company name shows beside the ticker in the price bar and review drawer.
- Unit tests cover the ranking (oscar→OSCR, apple→AAPL) and spot anchoring. Both audits run the Paper session check and Oscar→OSCR $23.56 with 0 px overflow at 1440 and 390. The local paper agent uses fixed fixture spots.
- Open: the directory is a snapshot, so newer listings rely on server search (signed in). The exchange tag shows Stock/ETF only, because the screener export has no exchange field.
## 2026-12-14 · Codex · Preview brokerage and Paper hardening
- Disabled SnapTrade links reuse their authorization ID. Empty or pending syncs preserve snapshots. Direct Paper opens before Live data loads. Rolls rank by distance to 30 DTE then strike, with a reversible top-ten limit.
- Typecheck and build passed. Tests passed 305 with one database skip. Playwright launched local Chrome after raw CDP startup timed out. Both audits passed 42/42 and the local Paper agent reconciled four rolls and closes.
- Preview logs showed two sync 503s, a duplicate-user registration error and five successful syncs. No disabled token was confirmed. Repair used fixtures. Connector preflight passed on port 49176.
## 2026-12-14 · Claude · Phase 3 decision metrics and Portfolio Impact
- `5017197` (finishing Codex's uncommitted work) and `a1c383d`. Radar rows, mobile cards and the review drawer show holding-period return with DTE beside the 30-day yield, capital committed, spread and liquidity confidence, with Practice model labels. Portfolio Impact covers post-assignment concentration, all simultaneous put cash and −10%/−20% stress for the ticker. Paper stress stays separate from `stressShortPuts`, which never prices simulated quotes.
- Typecheck and build passed, 296 tests passed and 1 skipped. Both local audits passed 39 checks each. The local paper agent verified 4 fills with no findings. At 1440 and 390×844 there was 0 px overflow, and stress, put cash, rolls and closes matched hand math. Preview `dpl_kJEG6SH6vzKi1MNiDadQpMLpuDKz` (`a1c383d`) is on the [fixed alias](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#finder).
- Open — Stress covers the selected ticker only. The paper agent does not exercise rolls or the Needs Attention queue. Verify reported and last-close liquidity labels signed in on Preview.
## 2026-12-14 · Codex · Phase 2 paper management
- Added triggered alerts, exposure, buybacks and linked atomic rolls. Open option P&L uses the last ask.
- Typecheck and build passed, 290 tests passed and 1 skipped. Local 390×844 put and call rolls reconciled. Playwright startup recovered both audits with 39 checks each and the paper agent verified 4 fills. Check authorized quotes and manual dividend inputs on [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper).
## 2026-12-14 · Codex · Phase 1 polish D1-D4
- Changed FIFO payoff basis, live expiry, mobile scan focus, source tags and post-assignment guidance.
- Typecheck and build passed, 287 tests passed, 1 skipped. Playwright launch recovered Chrome startup timeouts, 39 checks per width passed and 4 local fills reconciled. Verify signed-in feeds on [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#paper).
## 2026-12-14 · Codex · Phase 1 contract review
- Changed — Radar, Finder and Chain share one paper review drawer with a payoff slider. Radar switches to cards below 640 px.
- Evidence — Typecheck and build passed, 285 tests passed, 0 failed, 1 skipped. Local Chrome via Playwright passed 39 checks per width after direct launch timeouts. Four paper fills reconciled and 390×844 Radar had 0 px overflow.
- Open — Verify authorized live and last-close handoffs on [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app/#finder) and test a physical phone.

## 2026-12-14 · Codex · IV-hist
- `cfc6295` persists daily IV30 in one Redis batch per overview, skips healthy SnapTrade authorization lookups and resumes Radar after throttling.
- Typecheck and build passed. Tests passed 308 with one Postgres skip. Both browser audits passed 43 checks and Paper reconciled at both sizes. Preview market probe returned 3,541 symbols.
- History-based IV Rank needs 20 prior observed trading days per ticker and a non-flat range. SnapTrade portal sign-in remains interactive. The health probe logged a pg SSL mode warning.
