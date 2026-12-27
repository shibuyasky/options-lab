---
title: latest-change-report
updated: 2026-12-27
owner: Claude
tags: [options-lab, handoff]
---

# Position sizer and allocator, and the December 25 truthful-data work

Source: the backup commit `891e3d3` (2026-12-16 code). 6.4 already had a sizer, an allocator, share lots and vertical spreads, so only the missing parts were ported, into the existing modules. Live since 2026-12-27 with the owner's approval: `options-44japr96q` (`32711ac`), undo `options-bpffarjvg` (`3d1513f`, without the December 25 work) or `options-hvpjb7j0w`. The release also brings the compact phone layout, the owner's Robinhood quotes row and the paper-bot code (bots stay off) to the live site.

`feat/astra-truthful-data` (three commits of 2026-12-25) is merged with its history. It is on Preview and on the live site. Neon was not touched. The report for the compact phone layout is the [previous version of this file](https://github.com/shibuyasky/options-lab/blob/20d3fcd/docs/obsidian/research/latest-change-report.md).

## What moved and where to find it

| Feature | Old location | New location | What changed |
|---|---|---|---|
| Suggested shares | Not there | Paper → **Trade Desk** → Stocks, after **Max** | New button, for example "Suggested 300 sh · 3 CC lots". It keeps the ticker within 20% of net and leaves 10% of net in cash. |
| Suggested contracts | Paper ticket | Same | The note now shows the share of net for that size and for one more, for example "1 = 11.8% of net · 2 = 23.6% of net". |
| Rec. qty for spreads | Trade Desk → Options & Spreads | Same | Counts spreads you already have open. Before, it could suggest a size that the order then refused. |
| Bucket quantities | Paper → **Profit Reinvestment** | Same | Same fix. A bucket shows what is free after open spreads, and names what is short: this bucket, realized profit or cash. |
| Bull put bucket | Same | Same | Says why it is blocked: IV Rank unknown, IV Rank under 50, or shares over 20% of net. The Crisis Magnet warning also counts shares you hold. |
| T-bill rate | "Illustrative annual rate" | Same | Names its source and date, and says it is never added to P&L. |

From December 25:

| Feature | Old location | New location | What changed |
|---|---|---|---|
| Market prices | Overview and ticker strip | Same | When the first two sources do not answer, real delayed Yahoo prices are used before simulated ones. Before this release the live site showed SPY at $616.67 when the delayed price was $740.23. |
| Scanner yield | Cards, table, review | Same | If the target price moves a contract into another yield band, both yields show, for example "10.40% at target · 10.00% at the bid". |
| Max contracts | Scanner cards | Same | Adds a guide that keeps the ticker within 20% of the account. On phones it reads "guide: 4" under the quantity. |
| Score | Score breakdown | Same | Real contracts ignore simulated volatility. |
| Practice fees | Trade Journal, "$0.00" | Same | "Not simulated · about $0.65 per contract". On phones it has its own row. |
| Leaderboard days | "DTE at snapshot" | Same | Days left today; hover for the original. A repeated click no longer restarts a loading request. |

Not ported from the sizer backup: the backup's own ledger and saved plan (6.4 has newer versions), and its Repair Call flag, because 6.4 does not sell calls below cost.

## How Kevin can personally test it

1. Open https://optionslab-preview.vercel.app/#paper and choose **Trade Desk** → **Stocks**.
2. Enter `COIN` and click **Get quote**. **Suggested** appears after **Max**. Click it: the share count fills in, and Ticker weight stays at or under 20%.
3. Choose **Sell**. **Suggested** disappears.
4. Open **Profit Reinvestment**, tick **Preview with $2,500 sample profit** and choose **Balanced Hybrid**. Each bucket shows its quantity; the bull put bucket gives its reason if it is blocked.
5. Untick the sample. Buckets that cannot afford one unit say "Need $… more in this bucket" or name another limit.
6. Open a put ticket from **Market Scanner**. Beside **Suggested**, read the share of net for this size and the next.

7. Open **Options Scanner**, enter `NVDA` and scan. Read **Max contracts** for the 20% guide.
8. Open **Trade Journal** and read **Commissions / fees**.

Every step also works on https://options-lab-one.vercel.app/#paper.

## AI agent trading verification

| Check | Result | Detail |
|---|---|---|
| `npm run typecheck`, `npm run build` | PASS | |
| `npm test` | PASS | Merged code: app 720 passed, 0 failed, 35 skipped (need a database; no SQL changed). Wheel engine 12 passed. Sizer alone: 712. Three sizer tests are new; one fills spreads until the ledger refuses, and checks that the suggestion agrees |
| `npm run audit:site` | PASS | 0 errors, on the sizer alone and on the merged code |
| `npm run audit:mobile` | PASS | 0 errors at 390 and 360. Tallest card 199 px, limit 200 |
| `npm run agent:paper-trade -- --local` | PASS | 1440, 390, 360: shares, covered call, put, winning close, spread, journal, CSV, reconciled to the cent. The first run failed: its search for "100 sh · 1 CC lot" also matched the new button. The search is now exact |
| `npm run qa:full` | PASS | 115 checks on four desktop widths, 121 on two phones, 475 account checks, 0 errors. The first sizer run stopped at 1280 on a 4-second click limit; a rerun of the same code passed |
| Live site, signed out | PASS | Health ok; desktop and phone audits 0 errors; the overview is as close to the tape as on Preview. The paper agent did not run there |
| Preview `options-c3983nym1`, signed out | PASS | Health ok; both audits and the paper agent 0 errors. Overview against tape: SPY 0.05%, QQQ 0.16%, NVDA 0.69% and KO 0.00% apart, with the market closed |

**Fixed on the way:** the December 25 text had never been seen in a browser. On phones the fee note took a 252 px column and Scanner cards reached 218 px.

Rerun: `npm run agent:paper-trade -- --local`, `npm run qa:full`.

**Not tested:** a signed-in Live session, a real phone, and spreads on market-hours quotes.

## Data source and sign-in requirements

Everything here works signed out, on delayed or simulated quotes. Signed-out trades reset on reload; sign in to keep them. IV Rank needs a sign-in, so signed-out visitors see the bull put bucket blocked as unknown on reported quotes. Live holdings need SnapTrade. Every fill is a Paper simulation; no broker order is ever sent.
