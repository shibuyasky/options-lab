# Astra review and QA

## Review through c488eb7

- Kept confirmed-fill sync (ddd3fb3), wide journal (a54533b), sorting (3a1121a), handoff history (8689a3f), hardening (169ae89 / 2dbec92) and ticket layout (033e3f7). The Alpaca polling guard, Radar double-429 rejection, incomplete multi-account balances, tape limits, BRK.B mapping and extended-hours changes survived review. Excluded rate-limited scan survivors and restored reconnect guidance when disabled account detail fails.
- Paper management now uses the symbol mark and original timestamp for modeled repricing. Reported fills still require fresh quotes. Corrected the Robinhood equity cutoff while retaining ETF late trading and five seconds of clock tolerance.
- Integrated the chart (9731c6a), self-hosted typography (001666b) and chart palette (c488eb7). The revised shell combines account KPIs and actions, adds FIFO stock sales, quantity sizing, spread budgets, stress scenarios, strike alignment, expected move and keyboard actions. Fixed autocomplete swallowing Escape.

## Verification and limits

Typecheck and build passed. 355 tests passed, two Postgres journal tests skipped without TEST_DATABASE_URL. Desktop and mobile audits passed 48 checks each. Full QA passed 49 checkpoints per viewport. The local paper agent passed stock round trips, allocation selection, four modeled fills and four journal reconciliations across 1440 and 390. Multi-contract locks and vertical settlement have separate unit coverage. The browser fixtures sample workflows and visible DOM geometry. They cannot establish every dialog permutation, canvas rendering detail or live provider behavior.

Static Inter 400/500/600 is self-hosted because variable 5.3.2 was unavailable offline. Allocation presets illustrate cash and ETF targets. Spread fills consume closed-profit risk capacity, use entry liquidation marks until restaged and lack automatic expiry. No persistent distribution high-water ledger. Verify signed-in market-hours marks, stale-provider recovery and Neon sslmode=verify-full before release.

Baseline fixture findings include repeats across checkpoints. At 1024 the ticket overflow assertion stopped the run after 42 checks. Other widths completed 48.

|Width|Baseline|Final errors|
|---|---:|---:|
|1920|2080|0|
|1440|2085|0|
|1024|1890|0|
|390|2094|0|

<details><summary>All baseline findings grouped by checkpoint and message</summary>

~~~text
Failed sync keeps the last synced holdings and shows the reason | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Failed sync keeps the last synced holdings and shows the reason | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Failed sync keeps the last synced holdings and shows the reason | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Failed sync keeps the last synced holdings and shows the reason | small eyebrow Portfolio | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | clip sr-only Find a Wheel contract | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font strong $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font strong $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | wrap h3 Synced holdings | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | clip h3 Synced holdings | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | heavy strong AMD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small small Shock USD (****hock) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font td -1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font td $2.40 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font span -$180.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font span $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small button Manage | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small button Roll | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small button Close | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small button Hedge | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | heavy strong NVDA | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small small Test USD (****ture) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font td $48.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font span $5,500.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font span $700.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | small button Sell CC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | clip sr-only At a 10% drop, 1 of 1 short puts are in the m | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font dd 1 of 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font dd $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font dd -$800.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font td $52.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font td 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font td $49.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Failed sync keeps the last synced holdings and shows the reason | numeric font td $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-portfolio | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-portfolio | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-portfolio | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Open tab-portfolio | small eyebrow Portfolio | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | clip sr-only Find a Wheel contract | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font strong $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font strong $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | wrap h3 Synced holdings | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | clip h3 Synced holdings | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | heavy strong AMD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small small Shock USD (****hock) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font td -1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font td $2.40 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font span -$180.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font span $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small button Manage | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small button Roll | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small button Close | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small button Hedge | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | heavy strong NVDA | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small small Test USD (****ture) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font td $48.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font span $5,500.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font span $700.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | small button Sell CC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | clip sr-only At a 10% drop, 1 of 1 short puts are in the m | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font dd 1 of 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font dd $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font dd -$800.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font td $52.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font td 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font td $49.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-portfolio | numeric font td $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-scanner | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-scanner | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-scanner | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-scanner | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Open tab-insights | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-insights | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-insights | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-insights | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-insights | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Open tab-strategy | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-strategy | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-strategy | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-strategy | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Open tab-strategy | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy strong All in range | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small small 2 dates | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy strong Dec 31, 26 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy strong Jan 15, 27 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-move Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font strong 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font strong $50.00 Â· 2027-01-15 Â· 30 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font strong $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font strong 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font strong -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | ISO p Audit fixture Â· live Â· quoted 2026-12-16T19:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font strong +$250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font strong -$350.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-chain-date Dec 31, 2026 Â· 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | clip sr-only NVDA option chain for 2026-12-31 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-quote 2.70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-leg-count 0 legs | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Net credit / debit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-theory-label T+0 theoretical | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span Target date â€” | {'1024': 1, '1440': 1, '1920': 1}
Open tab-strategy | small lab-target-value â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small span Implied volatility shift 0.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Open tab-strategy | small lab-iv-value 0.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-strategy | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-wheel | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-wheel | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-wheel | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Open tab-wheel | numeric font dd 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font dd 0 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy strong CSP open | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy strong Assigned shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy strong CC open | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy strong Called away / rolled | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font dd $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font dd $57.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font dd $2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy h4 Breakeven ladder | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy strong $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy strong âˆ’$2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy strong $57.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | heavy strong $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font dd $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font dd 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-wheel | numeric font dd 40% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-ticket | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-ticket | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-ticket | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-ticket | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Open tab-ticket | numeric font dd 100 shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-alerts | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-alerts | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-alerts | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-alerts | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Open tab-journal | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-journal | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-journal | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-journal | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-journal | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Open tab-journal | numeric font dd 1 | {'1024': 1, '1440': 1}
Open tab-journal | numeric font dd 100% | {'1024': 1, '1440': 1}
Open tab-journal | numeric font dd $125.00 | {'1024': 1, '1440': 1}
Open tab-journal | numeric font journal-facts Sold to open (paper) Â· 1 Ã— put Â· strike $50.0 | {'1024': 1, '1440': 1}
Open tab-journal | small h4 Options Lab Advice | {'1024': 1, '1440': 1}
Open tab-backtest | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Open tab-backtest | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Open tab-backtest | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Open tab-backtest | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Open tab-backtest | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small account-age Synced just now Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small active-symbol MSFT | {'1024': 1, '1440': 1, '1920': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small market-heading Market snapshot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small market-source Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | numeric font market-price $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 1m | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 5m | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 15m | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 30m | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 1h | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 4h | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 1D | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 1W | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 1M | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Candles | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Heikin Ashi | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill OHLC Bars | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Line | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Area | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill S&R | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Trades | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Strikes | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill EMA 20/50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill VWAP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Magnet | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Measure | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill Reset | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | tall cell td  | {'1024': 1, '1440': 1, '1920': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | tall cell td a#tv-attr-logo{--fill:#131722;--stroke:#fff;p | {'1024': 1, '1440': 1, '1920': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 5D | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 3M | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 6M | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill YTD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 1Y | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-pill 5Y | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small tc-source Audit fixture Â· Delayed Â· 5m bars Â· as of 2:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small account-age Synced 3s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small active-symbol MSFT | {'1024': 1, '1440': 1, '1920': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | wrap td 2026-12-31 / 15 | {'1024': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | wrap td 2027-01-15 / 30 | {'1024': 1, '390': 1}
Wheel Radar | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | tall cell th NVDA | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | tall cell td $50.00 | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | tall cell td Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | tall cell td 5.00% | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | numeric font td 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | tall cell td 0.25 | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | numeric font td 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | tall cell td 100 | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | tall cell td In target Â· live quoteLive Â· 30 DTE Â· Credit  | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | heavy strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small chip Capital committed Â· Paper only | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small chip Liquidity: High | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy strong All in range | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small small 2 dates | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy strong Dec 31, 26 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy strong Jan 15, 27 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-move Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font strong 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font strong $50.00 Â· 2027-01-15 Â· 30 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font strong $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font strong 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font strong -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | ISO p Audit fixture Â· live Â· quoted 2026-12-16T19:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font strong +$250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font strong -$350.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-chain-date Dec 31, 2026 Â· 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | clip sr-only NVDA option chain for 2026-12-31 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-quote 2.70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-leg-count 0 legs | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Net credit / debit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-theory-label T+0 theoretical | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span Target date â€” | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | small lab-target-value â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small span Implied volatility shift 0.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar | small lab-iv-value 0.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | tall cell th AAA | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell td $50.00 | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell td Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell td 5.00% | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | numeric font td 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | tall cell td 0.25 | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | numeric font td 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | tall cell td 100 | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | tall cell td In target Â· live quoteLive Â· 30 DTE Â· Credit  | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | heavy strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small chip Capital committed Â· Paper only | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small chip Liquidity: High | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | tall cell th BBB | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell th CCC | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell th DDD | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell th EEE | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell th FFF | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell th GGG | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell th HHH | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell th III | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | tall cell th JJJ | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | heavy strong All in range | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small small 2 dates | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | heavy strong Dec 31, 26 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | heavy strong Jan 15, 27 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-move Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font strong 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font strong $50.00 Â· 2027-01-15 Â· 30 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font strong $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font strong 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font strong -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | ISO p Audit fixture Â· live Â· quoted 2026-12-16T19:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font strong +$250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font strong -$350.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-chain-date Dec 31, 2026 Â· 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | clip sr-only NVDA option chain for 2026-12-31 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-quote 2.70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-leg-count 0 legs | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Net credit / debit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-theory-label T+0 theoretical | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span Target date â€” | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | small lab-target-value â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small span Implied volatility shift 0.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Wheel Radar market scan | small lab-iv-value 0.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel Radar market scan | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | tall cell th KKK | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | tall cell td $50.00 | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | tall cell td Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | tall cell td 5.00% | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font td 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | tall cell td 0.25 | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font td 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | tall cell td 100 | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | tall cell td In target Â· live quote Â· IV Rank unavailable  | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small chip Capital committed Â· Paper only | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small chip Liquidity: High | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy strong All in range | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small small 2 dates | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy strong Dec 31, 26 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy strong Jan 15, 27 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-move Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font strong 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font strong $50.00 Â· 2027-01-15 Â· 30 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font strong $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font strong 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font strong -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | ISO p Audit fixture Â· live Â· quoted 2026-12-16T19:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font strong +$250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font strong -$350.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-chain-date Dec 31, 2026 Â· 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | clip sr-only NVDA option chain for 2026-12-31 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-quote 2.70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-leg-count 0 legs | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Net credit / debit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-theory-label T+0 theoretical | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span Target date â€” | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-target-value â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small span Implied volatility shift 0.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-iv-value 0.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | tall cell th KKK | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | tall cell td $50.00 | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | tall cell td Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | tall cell td 5.00% | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font td 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | tall cell td 0.25 | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font td 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | tall cell td 100 | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | tall cell td In target Â· live quote Â· IV Rank unavailable  | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small chip Capital committed Â· Paper only | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small chip Liquidity: High | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy strong All in range | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small small 2 dates | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy strong Dec 31, 26 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy strong Jan 15, 27 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-move Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong $60.00 Â· 2026-12-31 Â· 15 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong $275.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong 10.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | ISO p Audit fixture Â· live Â· quoted 2026-12-16T19:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong +$275.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong +$775.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong -$825.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy h4 Low ceiling Â· Î”â‰ˆ0.45 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy h4 Medium ceiling Â· Î”â‰ˆ0.28 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong $60.00 Â· 30 DTE Â· Monthly | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong $2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong $52.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong $62.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font strong 9.09% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy h4 High ceiling Â· Î”â‰ˆ0.16 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-chain-date Dec 31, 2026 Â· 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | clip sr-only NVDA option chain for 2026-12-31 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-quote 2.70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-leg-count 0 legs | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Net credit / debit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-theory-label T+0 theoretical | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span Target date â€” | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-target-value â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small span Implied volatility shift 0.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-iv-value 0.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | tall cell th KKK | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | tall cell td $50.00 | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | tall cell td Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | tall cell td 5.00% | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | numeric font td 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | tall cell td 0.25 | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | numeric font td 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | tall cell td 100 | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | tall cell td In target Â· live quote Â· IV Rank unavailable  | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | heavy strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small chip Capital committed Â· Paper only | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small chip Liquidity: High | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy strong All in range | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small small 2 dates | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy strong Dec 31, 26 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy strong Jan 15, 27 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-move Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font strong 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font strong $50.00 Â· 2027-01-15 Â· 30 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font strong $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font strong 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font strong -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | ISO p Audit fixture Â· live Â· quoted 2026-12-16T19:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font strong +$250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font strong -$350.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small wheel-sort-glyph â†• | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small wheel-sort-glyph â†‘ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-chain-date Dec 31, 2026 Â· 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | clip sr-only NVDA option chain for 2026-12-31 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-quote 2.70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font span âˆ’1 SD $50.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font span +1 SD $59.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-leg-count 0 legs | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Net credit / debit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-theory-label T+0 theoretical | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span Target date â€” | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | small lab-target-value â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small span Implied volatility shift 0.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Sortable ranked columns and preserved state across re-renders | small lab-iv-value 0.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Sortable ranked columns and preserved state across re-renders | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | tall cell th KKK | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | tall cell td $50.00 | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | tall cell td Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | tall cell td 5.00% | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font td 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | tall cell td 0.25 | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font td 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | tall cell td 100 | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | tall cell td In target Â· live quote Â· IV Rank unavailable  | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small chip Capital committed Â· Paper only | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small chip Liquidity: High | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy strong All in range | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small small 2 dates | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy strong Dec 31, 26 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy strong Jan 15, 27 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-move Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong $60.00 Â· 2027-01-15 Â· 30 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong $275.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | ISO p Audit fixture Â· live Â· quoted 2026-12-16T19:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong +$275.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong +$1,275.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong -$825.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy h4 Low ceiling Â· Î”â‰ˆ0.45 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy h4 Medium ceiling Â· Î”â‰ˆ0.28 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong $60.00 Â· 30 DTE Â· Monthly | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong $2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong $47.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong $62.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font strong 9.09% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy h4 High ceiling Â· Î”â‰ˆ0.16 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small wheel-sort-glyph â†• | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-chain-date Jan 15, 2027 Â· 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | clip sr-only NVDA option chain for 2027-01-15 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span âˆ’1 SD $49.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font span âˆ’1 SD $49.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-quote 2.55 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span +1 SD $61.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | numeric font span +1 SD $61.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-leg-count 0 legs | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Net credit / debit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-theory-label T+0 theoretical | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span Target date â€” | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-target-value â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small span Implied volatility shift 0.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-iv-value 0.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | tall cell th KKK | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | tall cell td $50.00 | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | tall cell td Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | tall cell td 5.00% | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | numeric font td 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | tall cell td 0.25 | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | numeric font td 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | tall cell td 100 | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | tall cell td In target Â· live quote Â· IV Rank unavailable  | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | heavy strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small chip Capital committed Â· Paper only | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small chip Liquidity: High | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-move Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 56% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $110.00 Â· 2027-01-19 Â· 34 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $310.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 2.97% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 2.62% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | ISO p Imported Robinhood snapshot Â· manual Â· quoted | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | wrap p Imported Robinhood snapshot Â· manual Â· quoted | {'1024': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 35% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $100.00 Â· 2026-12-22 Â· 6 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $480.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 4.59% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 22.97% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 0.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong +$310.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong +$6,310.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong -$1,780.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy h4 Low ceiling Â· Î”â‰ˆ0.45 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $105.00 Â· 34 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 0.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $5.60 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $44.40 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $110.60 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 0.48% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy h4 Medium ceiling Â· Î”â‰ˆ0.28 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $110.00 Â· 34 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $3.10 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $46.90 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong $113.10 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font strong 5.26% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy h4 High ceiling Â· Î”â‰ˆ0.16 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-chain-date Jan 15, 2027 Â· 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | clip sr-only NVDA option chain for 2027-01-15 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small span âˆ’1 SD $49.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font span âˆ’1 SD $49.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-quote 2.55 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small span +1 SD $61.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | numeric font span +1 SD $61.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-leg-count 0 legs | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Net credit / debit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-theory-label T+0 theoretical | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small span Target date â€” | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | small lab-target-value â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small span Implied volatility shift 0.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Earnings badges, copy trade plan and roll comparator | small lab-iv-value 0.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Earnings badges, copy trade plan and roll comparator | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1, '1440': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Portfolio market shock toggle | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Portfolio market shock toggle | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1}
Portfolio market shock toggle | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Portfolio market shock toggle | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Portfolio market shock toggle | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Portfolio market shock toggle | small eyebrow Portfolio | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | clip sr-only Find a Wheel contract | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font strong $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font strong $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | wrap h3 Synced holdings | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | clip h3 Synced holdings | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | heavy strong AMD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small small Shock USD (****hock) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font td -1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font td $2.40 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font span -$180.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font span $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small button Manage | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small button Roll | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small button Close | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small button Hedge | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | heavy strong NVDA | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small small Test USD (****ture) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font td $48.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font span $5,500.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font span $700.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | small button Sell CC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | clip sr-only At a 20% drop, 1 of 1 short puts are in the m | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font dd 1 of 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font dd $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font dd -$1,900.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font td $52.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font td 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font td $44.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Portfolio market shock toggle | numeric font td $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Wheel ledger breakeven ladder | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | small account-age Synced 4s ago Â· Broker 1d ago | {'1024': 1}
Wheel ledger breakeven ladder | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Wheel ledger breakeven ladder | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Wheel ledger breakeven ladder | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Wheel ledger breakeven ladder | numeric font dd 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font dd 0 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy strong CSP open | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy strong Assigned shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy strong CC open | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy strong Called away / rolled | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font dd $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font dd $57.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font dd $2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy h4 Breakeven ladder | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy strong $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy strong âˆ’$2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy strong $57.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | heavy strong $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font dd $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font dd 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | numeric font dd 40% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small account-age Synced 5s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small eyebrow Portfolio | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | clip sr-only Find a Wheel contract | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font strong $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font strong $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | wrap h3 Synced holdings | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | clip h3 Synced holdings | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | heavy strong AMD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small small Shock USD (****hock) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font td -1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font td $2.40 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font span -$180.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font span $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small button Manage | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small button Roll | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small button Close | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small button Hedge | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | heavy strong NVDA | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small small Test USD (****ture) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font td $48.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font span $5,500.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font span $700.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small button Sell CC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | clip sr-only At a 20% drop, 1 of 1 short puts are in the m | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font dd 1 of 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font dd $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font dd -$1,900.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font td $52.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font td 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font td $44.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | numeric font td $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small account-age Synced 5s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | wrap td 2026-12-31 / 15 | {'1024': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | wrap td 2027-01-15 / 30 | {'1024': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small account-age Synced 5s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small account-age Synced 5s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small eyebrow Options terminal | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | clip sr-only Underlying ticker | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | tall cell th KKK | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | tall cell td $50.00 | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | tall cell td Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | tall cell td 5.00% | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font td 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | tall cell td 0.25 | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font td 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | tall cell td 100 | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font td 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | tall cell td In target Â· live quote Â· IV Rank unavailable  | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong 5.00% over 30 DTE Â· 5.00% / 30d | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font chip Score 100/100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small chip Capital committed Â· Paper only | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font chip Spread $0.05 (1.98% of mid) | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small chip Liquidity: High | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy strong |Î”| 0.15â€“0.30 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy strong 30â€“70 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy strong All in range | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small small 2 dates | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy strong Dec 31, 26 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span 15 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font small Â±$4.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy strong Jan 15, 27 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font small â‰ˆ Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt ATM IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-iv 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt 1 SD expected move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-move Â±$6.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-source Live Â· Audit fixture Â· Dec 16, 2026, 2:24 PM | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong $60.00 Â· 2027-01-15 Â· 30 days | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong $275.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong 5.00% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | ISO p Audit fixture Â· live Â· quoted 2026-12-16T19:2 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font output âˆ’20% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong +$275.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong +$1,475.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong -$825.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy h4 Low ceiling Â· Î”â‰ˆ0.45 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy h4 Medium ceiling Â· Î”â‰ˆ0.28 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong $60.00 Â· 30 DTE Â· Monthly | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong $2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong $45.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong $62.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font strong 9.09% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy h4 High ceiling Â· Î”â‰ˆ0.16 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small wheel-sort-glyph â†• | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-chain-date Jan 15, 2027 Â· 30 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-center Center on spot | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span Bid Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy strong Sell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span Ask Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy strong Buy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-itm-key In the money | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | clip sr-only NVDA option chain for 2027-01-15 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-calls Calls | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-strike Strike | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-puts Puts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small th Vol | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small th OI | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small th IV | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small th Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small th Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small th Bid | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small th Ask | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-strike USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span âˆ’1 SD $49.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font span âˆ’1 SD $49.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-strike 50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-quote 2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-quote 2.55 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font span -0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font span 38.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font span 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font span 50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font span Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font span 0.25 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-quote 2.75 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-quote 2.80 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-strike 60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span +1 SD $61.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font span +1 SD $61.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-leg-count 1 leg | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-clear Clear strategy | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small button Cash-Secured Put | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small button Covered Call | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small button Bull Put Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small button Bear Call Spread | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small button Iron Condor | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small button Collar | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small button Long Strangle | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Net credit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Max profit | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Max loss | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd $4,750.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Break-even | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd $47.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt POP | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd 90.7% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Collateral | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd $5,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Annualized ROC | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd 60.7% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Net Î” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd +25.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Net Î˜ | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd +2.41 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Net Vega | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font dd -3.98 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-valuation Expiration Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-legend-expiry Expiration P/L | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-theory-label Target date | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-legend-band 1 SD move | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font text -$200 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font text $0 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font text $200 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | numeric font lab-chart-spot-label Spot $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span Target date Jan 12, 2027 Â· 3.0 DTE | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-target-value Jan 12, 2027 Â· 3.0 DTE | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small span Implied volatility shift +10.0 pts | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-iv-value +10.0 pts | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-chart-model European pricing Â· 100 shares per contract Â·  | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-stock-toggle Add shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-leg-field SideBuySell | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-leg-field Qty | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-leg-field ExpiryDec 31, 2026Jan 15, 2027 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-leg-field Strike$50.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-leg-field TypeCallPut | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small lab-leg-field Limit / sh | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small account-age Synced 5s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font dd 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font dd 0 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy strong CSP open | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy strong Assigned shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy strong CC open | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy strong Called away / rolled | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font dd $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font dd $57.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font dd $2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy h4 Breakeven ladder | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy strong $60.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy strong âˆ’$2.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy strong $57.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | heavy strong $55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font dd $250.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font dd 100 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | numeric font dd 40% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small account-age Synced 5s ago Â· Broker 1d ago | {'1024': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | numeric font dd 100 shares | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small account-age Synced 6s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small account-age Synced 6s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font dd 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font dd 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font dd $125.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | numeric font journal-facts Sold to open (paper) Â· 1 Ã— put Â· strike $50.0 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small h4 Options Lab Advice | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small account-age Synced 6s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Trade journal: advice next to an inline note, filters and note save | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Trade journal: advice next to an inline note, filters and note save | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | small account-age Synced 7s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Trade journal: advice next to an inline note, filters and note save | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font dd 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font dd 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font dd $125.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | numeric font journal-facts Sold to open (paper) Â· 1 Ã— put Â· strike $50.0 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal: advice next to an inline note, filters and note save | small h4 Options Lab Advice | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small account-mode Broker account Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small account-age Synced 7s ago Â· Broker 1d ago | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font account-net $7,315.50 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font account-collateral $5,200.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font account-free $10,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font account-power $13,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font account-premium $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small active-symbol NVDA | {'1024': 1, '1440': 1, '1920': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small eyebrow Workspace | {'1024': 1, '1440': 1, '1920': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font dd 1 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font dd 100% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font dd $125.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | numeric font journal-facts Sold to open (paper) Â· 1 Ã— put Â· strike $50.0 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small h4 Options Lab Advice | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | small command-shortcut Ctrl K | {'1024': 1, '1440': 1, '1920': 1}
Direct #paper load opens the Paper workspace and mode | small span Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | heavy mode-paper Paper | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | heavy mode-live Live | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | clip role member | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | small account-mode Demo / Practice Balance | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | small account-age Simulated Â· USD | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | numeric font account-net $100,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | numeric font account-power $100,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | numeric font account-pnl $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | numeric font account-theta $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | small eyebrow Watchlist | {'1024': 1, '1440': 1, '1920': 1}
Direct #paper load opens the Paper workspace and mode | numeric font watch-price 55.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | small watch-change â€” | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | numeric font dd $0.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | numeric font dd $100,000.00 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | numeric font dd 0 | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | numeric font dd 0.0% | {'1024': 1, '1440': 1, '1920': 1, '390': 1}
Direct #paper load opens the Paper workspace and mode | wrap dd $100,000.00 | {'1024': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | Paper tickets horizontal overflow
+ actual - expected

  [
    false,
    false,
+   true,
-   false,
    0
  ]
 | {'1024': 1}
Portfolio market shock toggle | small account-age Synced 5s ago Â· Broker 1d ago | {'1440': 1, '1920': 1, '390': 1}
Wheel ledger breakeven ladder | small account-age Synced 5s ago Â· Broker 1d ago | {'1440': 1, '1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small account-age Synced 6s ago Â· Broker 1d ago | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small command-shortcut Ctrl K | {'1440': 1, '1920': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small span Live | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | heavy mode-paper Paper | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | heavy mode-live Live | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | clip role member | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small account-mode Demo / Practice Balance | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small account-age Simulated Â· USD | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font account-net $100,000.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font account-power $100,000.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font account-pnl $0.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font account-theta $0.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small eyebrow Watchlist | {'1440': 1, '1920': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font watch-price 55.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small watch-change â€” | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dd $0.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dd $100,000.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dd 0 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dd 0.0% | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td $0.35 / $0.37Spread $0.02 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td $35.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td $5,400.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td 2 | {'1440': 1, '1920': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td 0.65% / 9.72% | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font span -0.293modeled | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small chip modeled | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td 100 | {'1440': 1, '1920': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small chip Practice Â· Simulated Quote | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | tall cell td IV Rank unknown Â· Practice gateCapital commit | {'1440': 1, '1920': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small chip IV Rank unknown Â· Practice gate | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small chip Capital committed 5.40% | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font chip Capital committed 5.40% | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small chip Spread $0.02 (5.56% of mid) | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font chip Spread $0.02 (5.56% of mid) | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small chip Modeled Â· Liquidity: High | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small dt NVDA after assignment | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dd 5.50% | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small dt All put assignments | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dd $5,400.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small dt âˆ’10% NVDA | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dt âˆ’10% NVDA | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dd -$415.00 (-0.41%) | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small dt âˆ’20% NVDA | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dt âˆ’20% NVDA | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font dd -$965.00 (-0.96%) | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font small Warnings at 25% concentration or under 10% eq | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font small Volume 1618 Â· OI 8294 Â· Modeled inputs cannot | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td $0.33 / $0.35Spread $0.02 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td $33.00 | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font td 0.61% / 9.17% | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font span -0.285modeled | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small chip Spread $0.02 (5.88% of mid) | {'1440': 1, '1920': 1, '390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font chip Spread $0.02 (5.88% of mid) | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small command-shortcut Ctrl K | {'1440': 1, '1920': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small span Live | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | heavy mode-paper Paper | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | heavy mode-live Live | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | clip role member | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small account-mode Demo / Practice Balance | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small account-age Simulated Â· USD | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font account-net $99,998.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font account-power $94,635.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font account-pnl -$2.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font account-theta +$15.94 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small eyebrow Watchlist | {'1440': 1, '1920': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small active-symbol NVDA | {'1440': 1, '1920': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font watch-price 55.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small watch-change â€” | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small market-heading Market snapshot | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small market-source Live | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font market-price $55.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 1m | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 5m | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 15m | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 30m | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 1h | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 4h | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 1D | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 1W | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 1M | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Candles | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Heikin Ashi | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill OHLC Bars | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Line | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Area | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill S&R | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Trades | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Strikes | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill EMA 20/50 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill VWAP | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Vol | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Magnet | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Measure | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill Reset | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | tall cell td  | {'1440': 1, '1920': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 5D | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 3M | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 6M | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill YTD | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 1Y | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-pill 5Y | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small tc-source Audit fixture Â· Delayed Â· 5m bars Â· as of 2:2 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font dd $0.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font dd $94,635.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font dd 0 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font dd 5.4% | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font dd $100,035.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font dd $5,400.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font dd $99,998.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font dd -$2.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td $0.35 / $0.37Spread $0.02 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td $35.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td $5,400.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td 2 | {'1440': 1, '1920': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td 0.65% / 9.72% | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font span -0.293modeled | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small chip modeled | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td 100 | {'1440': 1, '1920': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small chip Practice Â· Simulated Quote | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td $0.33 / $0.35Spread $0.02 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td $33.00 | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td 0.61% / 9.17% | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font span -0.285modeled | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small chip IV Rank unknown Â· Practice gate | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small chip Capital committed 5.40% | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font chip Capital committed 5.40% | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small chip Spread $0.02 (5.88% of mid) | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font chip Spread $0.02 (5.88% of mid) | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small chip Modeled Â· Liquidity: High | {'1440': 1, '1920': 1, '390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font td $54.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small command-shortcut Ctrl K | {'1440': 1, '1920': 1}
Ticker autocomplete | small span Live | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy mode-paper Paper | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy mode-live Live | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | clip role member | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small account-mode Demo / Practice Balance | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small account-age Simulated Â· USD | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font account-net $99,998.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font account-power $94,635.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font account-pnl -$2.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font account-theta +$15.94 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small eyebrow Watchlist | {'1440': 1, '1920': 1}
Ticker autocomplete | small active-symbol NVDA | {'1440': 1, '1920': 1}
Ticker autocomplete | numeric font watch-price 55.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small watch-change â€” | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small eyebrow Options terminal | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | clip sr-only Underlying ticker | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small ticker-suggest-tag Stock | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | clip sr-only 1 suggestion available | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong |Î”| 0.15â€“0.30 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong 30â€“70 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong All in range | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small small 7 dates | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong Dec 18, 26 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small span 2 DTE | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small small Â±$1.91 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font small Â±$1.91 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong Dec 24, 26 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small span 8 DTE | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small small Â±$3.79 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font small Â±$3.79 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong Dec 31, 26 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small span 15 DTE | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small small Â±$5.27 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font small Â±$5.27 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong Jan 8, 27 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small span 23 DTE | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small small Â±$6.58 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font small Â±$6.58 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong Jan 15, 27 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small span 30 DTE | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small small Â±$7.58 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font small Â±$7.58 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong Jan 22, 27 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small span 37 DTE | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small small Â±$8.47 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font small Â±$8.47 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | heavy strong Jan 29, 27 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small span 44 DTE | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small small Â±$9.29 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font small Â±$9.29 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font lab-spot $55.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small dt ATM IV | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font lab-iv 47.1% | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small dt 1 SD expected move | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font lab-move Â±$5.27 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | small lab-source Simulated Â· Preview model Â· Dec 16, 2026, 2:2 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong 100% | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong $54.00 Â· 2026-12-18 Â· 2 days | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong $35.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong 0.65% | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong 9.72% | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong -0.29 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | ISO p Preview model Â· simulated Â· quoted 2026-12-16 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong 33% | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong $67.00 Â· 2026-12-18 Â· 2 days | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong $1,176.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong 17.55% | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong 263.28% | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong -1.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font output âˆ’20% | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong +$35.00 | {'1440': 1, '1920': 1, '390': 1}
Ticker autocomplete | numeric font strong -$965.00 | {'1440': 1, '1920': 1, '390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small account-age Synced 4s ago Â· Broker 1d ago | {'1920': 1}
Earnings badges, copy trade plan and roll comparator | small account-age Synced 5s ago Â· Broker 1d ago | {'1920': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small account-age Synced 5s ago Â· Broker 1d ago | {'1920': 1, '390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small account-age Synced 6s ago Â· Broker 1d ago | {'1920': 1}
Failed sync keeps the last synced holdings and shows the reason | small dt Net liquidity | {'390': 1}
Failed sync keeps the last synced holdings and shows the reason | small dt CSP collateral | {'390': 1}
Failed sync keeps the last synced holdings and shows the reason | small power-label Cash after CSPs / Buying power | {'390': 1}
Failed sync keeps the last synced holdings and shows the reason | small dt Active cycles Â· Ledger | {'390': 1}
Failed sync keeps the last synced holdings and shows the reason | small dt Realized premium Â· 30d | {'390': 1}
Open tab-portfolio | small dt Net liquidity | {'390': 1}
Open tab-portfolio | small dt CSP collateral | {'390': 1}
Open tab-portfolio | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-portfolio | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-portfolio | small dt Realized premium Â· 30d | {'390': 1}
Open tab-scanner | small dt Net liquidity | {'390': 1}
Open tab-scanner | small dt CSP collateral | {'390': 1}
Open tab-scanner | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-scanner | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-scanner | small dt Realized premium Â· 30d | {'390': 1}
Open tab-insights | small dt Net liquidity | {'390': 1}
Open tab-insights | small dt CSP collateral | {'390': 1}
Open tab-insights | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-insights | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-insights | small dt Realized premium Â· 30d | {'390': 1}
Open tab-strategy | small dt Net liquidity | {'390': 1}
Open tab-strategy | small dt CSP collateral | {'390': 1}
Open tab-strategy | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-strategy | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-strategy | small dt Realized premium Â· 30d | {'390': 1}
Open tab-wheel | small dt Net liquidity | {'390': 1}
Open tab-wheel | small dt CSP collateral | {'390': 1}
Open tab-wheel | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-wheel | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-wheel | small dt Realized premium Â· 30d | {'390': 1}
Open tab-wheel | small span 1 | {'390': 1}
Open tab-wheel | small strong CSP open | {'390': 1}
Open tab-wheel | small span 2 | {'390': 1}
Open tab-wheel | small strong Assigned shares | {'390': 1}
Open tab-wheel | small span 3 | {'390': 1}
Open tab-wheel | small strong CC open | {'390': 1}
Open tab-wheel | small span 4 | {'390': 1}
Open tab-wheel | small strong Called away / rolled | {'390': 1}
Open tab-ticket | small dt Net liquidity | {'390': 1}
Open tab-ticket | small dt CSP collateral | {'390': 1}
Open tab-ticket | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-ticket | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-ticket | small dt Realized premium Â· 30d | {'390': 1}
Open tab-alerts | small dt Net liquidity | {'390': 1}
Open tab-alerts | small dt CSP collateral | {'390': 1}
Open tab-alerts | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-alerts | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-alerts | small dt Realized premium Â· 30d | {'390': 1}
Open tab-journal | small dt Net liquidity | {'390': 1}
Open tab-journal | small dt CSP collateral | {'390': 1}
Open tab-journal | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-journal | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-journal | small dt Realized premium Â· 30d | {'390': 1}
Open tab-backtest | small dt Net liquidity | {'390': 1}
Open tab-backtest | small dt CSP collateral | {'390': 1}
Open tab-backtest | small power-label Cash after CSPs / Buying power | {'390': 1}
Open tab-backtest | small dt Active cycles Â· Ledger | {'390': 1}
Open tab-backtest | small dt Realized premium Â· 30d | {'390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small dt Net liquidity | {'390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small dt CSP collateral | {'390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small power-label Cash after CSPs / Buying power | {'390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small dt Active cycles Â· Ledger | {'390': 1}
Market Snapshot TradingView chart: crosshair HUD, intervals, chart types, overlays and no overflow | small dt Realized premium Â· 30d | {'390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small dt Net liquidity | {'390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small dt CSP collateral | {'390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small power-label Cash after CSPs / Buying power | {'390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small dt Active cycles Â· Ledger | {'390': 1}
Reject a stale stock and expire aging option picks in #csp-workspace | small dt Realized premium Â· 30d | {'390': 1}
Wheel Radar | small dt Net liquidity | {'390': 1}
Wheel Radar | small dt CSP collateral | {'390': 1}
Wheel Radar | small power-label Cash after CSPs / Buying power | {'390': 1}
Wheel Radar | small dt Active cycles Â· Ledger | {'390': 1}
Wheel Radar | small dt Realized premium Â· 30d | {'390': 1}
Wheel Radar | heavy th NVDA | {'390': 1}
Wheel Radar | heavy th STALE | {'390': 1}
Wheel Radar market scan | small dt Net liquidity | {'390': 1}
Wheel Radar market scan | small dt CSP collateral | {'390': 1}
Wheel Radar market scan | small power-label Cash after CSPs / Buying power | {'390': 1}
Wheel Radar market scan | small dt Active cycles Â· Ledger | {'390': 1}
Wheel Radar market scan | small dt Realized premium Â· 30d | {'390': 1}
Wheel Radar market scan | heavy th AAA | {'390': 1}
Wheel Radar market scan | heavy th BBB | {'390': 1}
Wheel Radar market scan | heavy th CCC | {'390': 1}
Wheel Radar market scan | heavy th DDD | {'390': 1}
Wheel Radar market scan | heavy th EEE | {'390': 1}
Wheel Radar market scan | heavy th FFF | {'390': 1}
Wheel Radar market scan | heavy th GGG | {'390': 1}
Wheel Radar market scan | heavy th HHH | {'390': 1}
Wheel Radar market scan | heavy th III | {'390': 1}
Wheel Radar market scan | heavy th JJJ | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Net liquidity | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt CSP collateral | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small power-label Cash after CSPs / Buying power | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Active cycles Â· Ledger | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | small dt Realized premium Â· 30d | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· csp | heavy th KKK | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Net liquidity | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt CSP collateral | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small power-label Cash after CSPs / Buying power | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Active cycles Â· Ledger | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | small dt Realized premium Â· 30d | {'390': 1}
Option Chain: Wheel terminal CSP/CC, Plain English/Full Chain and Good Contracts Only Â· cc | heavy th KKK | {'390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Net liquidity | {'390': 1}
Sortable ranked columns and preserved state across re-renders | small dt CSP collateral | {'390': 1}
Sortable ranked columns and preserved state across re-renders | small power-label Cash after CSPs / Buying power | {'390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Active cycles Â· Ledger | {'390': 1}
Sortable ranked columns and preserved state across re-renders | small dt Realized premium Â· 30d | {'390': 1}
Sortable ranked columns and preserved state across re-renders | heavy th KKK | {'390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Net liquidity | {'390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt CSP collateral | {'390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small power-label Cash after CSPs / Buying power | {'390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Active cycles Â· Ledger | {'390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | small dt Realized premium Â· 30d | {'390': 1}
Covered Call Ceiling switch (Low/Medium/High) and cost basis | heavy th KKK | {'390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Net liquidity | {'390': 1}
Earnings badges, copy trade plan and roll comparator | small dt CSP collateral | {'390': 1}
Earnings badges, copy trade plan and roll comparator | small power-label Cash after CSPs / Buying power | {'390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Active cycles Â· Ledger | {'390': 1}
Earnings badges, copy trade plan and roll comparator | small dt Realized premium Â· 30d | {'390': 1}
Earnings badges, copy trade plan and roll comparator | heavy th KKK | {'390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small dt Net liquidity | {'390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small dt CSP collateral | {'390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small power-label Cash after CSPs / Buying power | {'390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small dt Active cycles Â· Ledger | {'390': 1}
Manage a short option: 50% take-profit and 21 DTE alerts prefilled | small dt Realized premium Â· 30d | {'390': 1}
Portfolio market shock toggle | small dt Net liquidity | {'390': 1}
Portfolio market shock toggle | small dt CSP collateral | {'390': 1}
Portfolio market shock toggle | small power-label Cash after CSPs / Buying power | {'390': 1}
Portfolio market shock toggle | small dt Active cycles Â· Ledger | {'390': 1}
Portfolio market shock toggle | small dt Realized premium Â· 30d | {'390': 1}
Wheel ledger breakeven ladder | small dt Net liquidity | {'390': 1}
Wheel ledger breakeven ladder | small dt CSP collateral | {'390': 1}
Wheel ledger breakeven ladder | small power-label Cash after CSPs / Buying power | {'390': 1}
Wheel ledger breakeven ladder | small dt Active cycles Â· Ledger | {'390': 1}
Wheel ledger breakeven ladder | small dt Realized premium Â· 30d | {'390': 1}
Wheel ledger breakeven ladder | small span 1 | {'390': 1}
Wheel ledger breakeven ladder | small strong CSP open | {'390': 1}
Wheel ledger breakeven ladder | small span 2 | {'390': 1}
Wheel ledger breakeven ladder | small strong Assigned shares | {'390': 1}
Wheel ledger breakeven ladder | small span 3 | {'390': 1}
Wheel ledger breakeven ladder | small strong CC open | {'390': 1}
Wheel ledger breakeven ladder | small span 4 | {'390': 1}
Wheel ledger breakeven ladder | small strong Called away / rolled | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-portfolio | small dt Realized premium Â· 30d | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-scanner | small dt Realized premium Â· 30d | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-insights | small dt Realized premium Â· 30d | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | small dt Realized premium Â· 30d | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-strategy | heavy th KKK | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small dt Realized premium Â· 30d | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small span 1 | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small strong CSP open | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small span 2 | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small strong Assigned shares | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small span 3 | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small strong CC open | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small span 4 | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-wheel | small strong Called away / rolled | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-ticket | small dt Realized premium Â· 30d | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-alerts | small dt Realized premium Â· 30d | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-journal | small dt Realized premium Â· 30d | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small dt Net liquidity | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small dt CSP collateral | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small power-label Cash after CSPs / Buying power | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small dt Active cycles Â· Ledger | {'390': 1}
Every workspace tab renders cleanly and arrow keys move between tabs Â· tab-backtest | small dt Realized premium Â· 30d | {'390': 1}
Trade journal: advice next to an inline note, filters and note save | small dt Net liquidity | {'390': 1}
Trade journal: advice next to an inline note, filters and note save | small dt CSP collateral | {'390': 1}
Trade journal: advice next to an inline note, filters and note save | small power-label Cash after CSPs / Buying power | {'390': 1}
Trade journal: advice next to an inline note, filters and note save | small dt Active cycles Â· Ledger | {'390': 1}
Trade journal: advice next to an inline note, filters and note save | small dt Realized premium Â· 30d | {'390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small dt Net liquidity | {'390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small dt CSP collateral | {'390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small power-label Cash after CSPs / Buying power | {'390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small dt Active cycles Â· Ledger | {'390': 1}
Trade journal sort resets to page 1, keeps the source filter and survives a note save | small dt Realized premium Â· 30d | {'390': 1}
Direct #paper load opens the Paper workspace and mode | small dt Net liquidity | {'390': 1}
Direct #paper load opens the Paper workspace and mode | small power-label Buying power | {'390': 1}
Direct #paper load opens the Paper workspace and mode | small dt Daily P&L | {'390': 1}
Direct #paper load opens the Paper workspace and mode | small dt Î²-Weighted Î” | {'390': 1}
Direct #paper load opens the Paper workspace and mode | small dt Daily Theta $ | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small dt Net liquidity | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small power-label Buying power | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small dt Daily P&L | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small dt Î²-Weighted Î” | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small dt Daily Theta $ | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | heavy td NVDA Â· PUT Â· Dec 18 Â· $54.00 Â· Practice model | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | heavy review-mobile Â· Practice model Â· 2 DTE | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small td $0.35 / $0.37Spread $0.02 | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | numeric font review-mobile Spread $0.02 | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | heavy td AMD Â· PUT Â· Dec 18 Â· $54.00 Â· Practice model  | {'390': 1}
Paper tickets: full width, compact source times, no overflow or crushed cells | small td $0.33 / $0.35Spread $0.02 | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small dt Net liquidity | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small power-label Buying power | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small dt Daily P&L | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small dt Î²-Weighted Î” | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small dt Daily Theta $ | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | heavy td NVDA Â· PUT Â· Dec 18 Â· $54.00 Â· Practice model | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | heavy review-mobile Â· Practice model Â· 2 DTE | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small td $0.35 / $0.37Spread $0.02 | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | numeric font review-mobile Spread $0.02 | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | heavy td AMD Â· PUT Â· Dec 18 Â· $54.00 Â· Practice model  | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | small td $0.33 / $0.35Spread $0.02 | {'390': 1}
A confirmed Paper fill appears as a trade marker and strike line on its ticker chart | wrap td Sold cash-secured put Â· 2026-12-18 | {'390': 1}
Ticker autocomplete | small dt Net liquidity | {'390': 1}
Ticker autocomplete | small power-label Buying power | {'390': 1}
Ticker autocomplete | small dt Daily P&L | {'390': 1}
Ticker autocomplete | small dt Î²-Weighted Î” | {'390': 1}
Ticker autocomplete | small dt Daily Theta $ | {'390': 1}
Reject a stale stock and expire aging option picks in #research-csp | wrap td 2026-12-31 / 15 | {'390': 1}
Reject a stale stock and expire aging option picks in #research-csp | wrap td 2027-01-15 / 30 | {'390': 1}
~~~
</details>
