---
title: latest-change-report
updated: 2026-12-24
owner: Claude
tags: [options-lab, handoff]
---

# Robinhood quotes row: owner desktop only, connects by itself

Built on `feat/options-lab-6-4-overhaul` and released to Preview only: `options-juuvnhtx4` (`9ccc578`), undo `options-5mqjc8578` (`5190bcb`). Neon and Production were not touched. The report for the six strategy bots is the [previous version of this file](https://github.com/shibuyasky/options-lab/blob/db3b92b/docs/obsidian/research/latest-change-report.md); its open steps are Bots-start in [[05-Handoff-Queue]].

## What moved and where to find it

| Feature | Old location | New location | What changed |
|---|---|---|---|
| Robinhood quotes | Live → Overview, for everyone signed in, with a long warning | Live → Overview, owner's desktop only | One closed row: **Not connected**, **Connected** or **Reconnect needed**. It opens only when clicked. |
| Same row with a live server feed | Shown | Hidden | Hidden while Tradier or Alpaca gives the owner live option quotes. |
| Connecting | A click in every tab | Automatic | The page finds a running connector that holds your session on load, on return to the tab and every five minutes. |
| Scanner → Connect Robinhood quotes | Everyone signed in | Owner's desktop only | Same rule as the row. |
| Startup script | — | `scripts/install-local-quotes-autostart.ps1` | Optional and not run. See `docs/ROBINHOOD-QUOTES.md`. |

## How Kevin can personally test it

1. Open https://optionslab-preview.vercel.app/#paper on your PC, choose **Live** and sign in. **Overview** shows one line, **Robinhood quotes: Not connected**, and no warning text.
2. Open the same page on your phone. The row is not there.
3. On the PC, run `npm run quotes:local` in `C:\Users\user\projects\options-lab-v64`. Restart it if it was already running, because the old process cannot report expiry.
4. Click the row, then **Connect Robinhood quotes**, and approve at Robinhood. Allow local network access if Chrome asks. The row says **Connected**.
5. Open a new tab on the same address and choose **Live**. The row says **Connected** without a click.
6. Stop the connector, then switch to another tab and back. The row says **Not connected**, nothing opens, and scans use the server's quotes.

## AI agent trading verification

| Check | Result | Detail |
|---|---|---|
| `npm run typecheck`, `npm run build` | PASS | |
| `npm test` | PASS | App 709 passed, 0 failed, 35 skipped (need a database; no SQL changed). Wheel engine 12 passed |
| Members and phones never get the row | PASS | Browser check at six widths, plus unit tests |
| Closed by default, connects without a click, "Reconnect needed" | PASS | Browser check at 1920, 1440, 1280 and 1024, with a stand-in connector |
| Hidden with a live Tradier or Alpaca feed | PASS | Unit tests for the rule, browser check for the page. A rejected or sandbox Tradier key does not count as live |
| No Chrome permission prompt from a background check | PASS | Unit and browser check |
| `npm run audit:site`, `npm run audit:mobile` | PASS | 0 errors |
| `npm run qa:full` | PASS | 115 checks on each desktop width, 117 on each phone, 475 account checks, 0 errors. Two earlier runs timed out while other browser audits ran at the same time |
| `npm run agent:paper-trade -- --local` | PASS | 1440, 390 and 360, reconciled to the cent |
| Preview, signed out | PASS | Health ok; site audit at 1440 and 390 and the paper agent, 0 errors |

No trades belong to this change. Rerun: `npm run agent:paper-trade -- --local`, `npm run qa:full`.

**Not tested:** the real connector with a Robinhood sign-in, the signed-in row on the deployed Preview, the startup script (syntax only), and the five-minute timer. The browser checks answer for the connector with fixtures.

## Data source and sign-in requirements

- **Signed out, members and phones:** no change to quotes, and no row.
- **Owner, desktop:** the row needs your Live sign-in. Robinhood quotes also need the connector on this PC and your approval at Robinhood, again after a restart, after eight hours, or after a new Options Lab sign-in.
- **Tokens:** the Robinhood token stays in the connector's memory. The site stores only a yes/no choice for the tab.
- **Brokerage sync** through SnapTrade is separate and unchanged. The connector reads quotes and has no order route.
