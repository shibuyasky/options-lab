// Multi-ticker field: chips plus the shared autocomplete. Submitting resolves whatever is still typed.
import {attachTickerSuggest, loadDirectory, localMatches, symbolName} from './tickerSuggest.js';
import {node} from './ui.js';

export const MAX_TICKERS = 10;
const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
/** One spelling per listing: trims, uppercases, and reads BRK/B and BRK-B as BRK.B. */
export const normalizeTicker = text => String(text ?? '').trim().toUpperCase().replace(/^\$/, '').replace(/^([A-Z]{1,5})[/-]([A-Z])$/, '$1.$2');
/** Splits a comma, semicolon or space separated list into unique tickers. */
export const parseTickers = text => [...new Set(String(text ?? '').split(/[\s,;]+/).map(normalizeTicker).filter(Boolean))];

/** Decides what typed text means: {symbols} to add, or {error}. A company name or typo is never swapped in silently. */
export function readTickers(text, listed, asTyped = false) {
  const raw = String(text ?? '').trim();
  if (!raw) return {symbols: []};
  const symbols = parseTickers(raw);
  // "AAPL NVDA" is a list, "figure technology" is a name: without commas, every word must be a listed ticker.
  const list = /[,;\n]/.test(raw) || symbols.length === 1 || symbols.every(listed);
  if (list && symbols.every(symbol => tickerPattern.test(symbol))) {
    if (asTyped || symbols.length > 1 || listed(symbols[0]) || !localMatches(raw, 1).length) return {symbols};
  }
  return {error: 'No ticker “' + raw + '”. Pick a suggestion, or type a comma after it to use it as typed.'};
}

export function tickerChips(input, {onChange} = {}) {
  let symbols = [];
  const box = node('div', undefined, 'ticker-chips');
  const suggest = attachTickerSuggest(input, {onPick: symbol => { input.value = ''; add([symbol]); }});
  input.closest('label').before(box);

  function render() {
    box.replaceChildren(...symbols.map(symbol => {
      const chip = node('button', symbol + ' ×', 'ticker-chip');
      chip.type = 'button';
      chip.title = symbolName(symbol) || symbol;
      chip.setAttribute('aria-label', 'Remove ' + symbol);
      chip.onclick = () => { set(symbols.filter(other => other !== symbol)); input.focus(); };
      return chip;
    }));
    box.scrollLeft = box.scrollWidth; // One scrolling line on desktop: keep the newest chip in view.
    onChange?.(symbols);
  }
  function set(next) { symbols = [...new Set(next)]; render(); }
  function add(next) { set([...symbols, ...next]); }
  /** Adds the typed text. Returns every ticker, or throws with the suggestion list open. */
  async function commit(asTyped = false, signal) {
    suggest.cancel();
    const raw = input.value;
    if (raw.trim()) {
      await loadDirectory();
      signal?.throwIfAborted();
      if (input.value !== raw) throw new DOMException('Ticker changed', 'AbortError');
      const {symbols: typed, error} = readTickers(raw, symbol => Boolean(symbolName(symbol)), asTyped);
      if (error) {
        const matches = localMatches(raw);
        if (matches.length) { input.focus(); suggest.showSuggestions(matches, 'Did you mean…'); }
        throw Error(matches.length ? error : 'No listed stock or ETF matches “' + raw.trim() + '”.');
      }
      input.value = '';
      suggest.close();
      add(typed);
    }
    if (symbols.length > MAX_TICKERS) throw Error('Scan up to ' + MAX_TICKERS + ' tickers at a time.');
    return symbols;
  }
  input.addEventListener('keydown', event => {
    if (event.key === 'Backspace' && !input.value && symbols.length) set(symbols.slice(0, -1));
    if (event.key === ',') { event.preventDefault(); void commit(true).catch(() => {}); }
  });
  return {set, add, commit, get symbols() { return symbols; }};
}
