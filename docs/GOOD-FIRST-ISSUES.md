# Starter issue drafts

Each section is one draft for the labels `good first issue` and `help wanted`. Check the current tracker for duplicates before posting. Identifiers below refer to the 6.3 source. Reproduce with synthetic data and include a regression test or a short manual verification in the PR.

## 1. Make the first Up arrow select the last ticker suggestion

In `public/tickerSuggest.js`, inspect `attachTickerSuggest`. The initial active index is −1. Subtracting one before wrapping can skip the final item.

- [ ] With three results and no selection, ArrowUp highlights the last result. ArrowDown wraps to the first.
- [ ] Enter chooses the highlighted ticker. Escape clears the active descendant and leaves focus in the input.
- [ ] Add a keyboard case to `tests/ticker-autocomplete.test.ts` and run it with `node --experimental-strip-types --test tests/ticker-autocomplete.test.ts`.

## 2. Give the ticker suggestion list an accessible name

The dynamic listbox in `public/tickerSuggest.js` needs its own name for assistive technology. Keep each input's existing label.

- [ ] Add a descriptive name to the listbox and preserve the input's controls relationship.
- [ ] Verify two instances have unique IDs. Closing a list must clear its stale announcement.
- [ ] Inspect the accessibility tree with the menu open and closed. Check that keyboard focus stays on the input.

## 3. Reject fractional contract counts in manual scanner rows

In `public/cspWorkspace.js`, tighten `parseRows` for volume and open interest. A fractional contract count can give a misleading impression of liquidity.

- [ ] Accept zero and positive whole counts. Preserve an empty optional field as unknown.
- [ ] Reject negative and fractional counts with the column and row number. Continue accepting decimal prices.
- [ ] Add table-driven cases to `tests/options-scanner.test.ts`. Run `node --experimental-strip-types --test tests/options-scanner.test.ts`.

## 4. Reject impossible dates in scanner snapshots

The scanner's timestamp parser can accept a normalized date such as `2026-02-30T15:00:00Z`. Check the local date portion in `parseRows` in `public/cspWorkspace.js` before applying the offset.

- [ ] Reject February 30, February 29 in a non-leap year and timestamps without a time zone.
- [ ] Accept a real leap day and a valid offset crossing midnight UTC.
- [ ] Cover both groups in `tests/options-scanner.test.ts`. Keep the existing freshness gate unchanged.

## 5. Exercise unavailable watchlist storage

Add tests for `dailyTickers` in `tests/cc-signals.test.ts`. Use injected storage and an explicit clock. No browser or provider account is needed.

- [ ] Test malformed JSON and exceptions from both read and write methods. Document the expected fallback in each test name.
- [ ] Show that a duplicate ticker appears once, clearing removes it and the day rolls over at New York midnight.
- [ ] Run `node --experimental-strip-types --test tests/cc-signals.test.ts`.

## 6. Cover reversed covered-call settings ranges

Extend `tests/cc-signals.test.ts` for `ccSettings`. Overriding a pair of endpoints should leave unrelated valid preferences intact.

- [ ] With inverted delta bounds, assert both endpoints return to their `CC_RULES` defaults. Repeat for DTE.
- [ ] Show equal endpoints are allowed and a separate valid preference survives.
- [ ] Keep production thresholds unchanged. Run `node --experimental-strip-types --test tests/cc-signals.test.ts`.

## 7. Sort Paper journal dates chronologically in both directions

In `public/paperDesk.js`, compare `sortPaperJournal` branches for ascending and descending dates. Sorting display strings can put January before the preceding December.

- [ ] Use the same chronological key for both directions. Handle legacy rows without a confirmation timestamp consistently.
- [ ] Add mixed stock and option examples spanning New Year, tied times and a check that the input order is untouched.
- [ ] Run `node --experimental-strip-types --test tests/paper-desk.test.ts`.

## 8. Test that a filtered Paper journal exports only visible rows

In the existing five-fill fixture in `scripts/agents/desk-flow.mjs`, add assertions around the journal CSV download.

- [ ] Select the Sell stock strategy and verify one header plus only the matching record.
- [ ] Clear the filter and confirm all five fills are exportable again. Avoid splitting a quoted date on its comma.
- [ ] Run `npm run agent:paper-trade -- --local` with local Chromium. Keep the test entirely simulated.

## 9. Include ticker and strategy in Paper journal CSV downloads

Update the export mapping in `public/paperDesk.js` using the underlying list metadata. People importing the CSV should be able to group rows without parsing the display description.

- [ ] Append Ticker and Strategy columns without changing the table or prior column order.
- [ ] Preserve quoting of embedded quotes and commas, CRLF line endings, filter order and the `paper-journal.csv` filename.
- [ ] Verify values in `scripts/agents/desk-flow.mjs` and run `npm run agent:paper-trade -- --local`.

## 10. Add a copyable backtester CSV example

Extend the backtester section in `README.md`. Check `parseBacktestCsv` in `public/workspaceTabs.js` and `parseBars` in `src/services/backtester.ts` before writing the example.

- [ ] Include three synthetic daily rows in date, open, high, low, close, volume order with an optional header.
- [ ] Explain the 2–5,000 row and 1 MiB upload limits, unique dates, nonnegative integer volume and high/low bounds.
- [ ] Walk through a valid paste and one malformed bar. Describe the correction without implying that the sample is real market data.
