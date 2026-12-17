// Ticker autocomplete and "did you mean" for symbol inputs.
// Typing a company name ("anthropic") or a near-miss ticker ("APPL") resolves to the listed symbol.
import {editDistance} from './components/editDistance.js';
const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
// Shape of a real listed ticker, used when search found nothing: "BRK.B" passes, "ANTHROPIC" does not.
const plainTicker = /^[A-Z]{1,5}(?:[.-][A-Z])?$/;
const cache = new Map();
let listCount = 0;

// Instant symbol directory (public/symbols.json, rebuilt by scripts/build-symbol-directory.mjs), loaded on first use.
let directory = null, directoryRows = [];
const names = new Map();
export function loadDirectory() {
  directory ??= fetch('/symbols.json')
    .then(response => response.ok ? response.json() : Promise.reject())
    .then(rows => {
      directoryRows = (Array.isArray(rows) ? rows : []).map(([symbol, name, type]) => ({symbol, name, type: type ?? 'stock'}));
      return directoryRows;
    })
    .catch(() => { directory = null; return []; });
  return directory;
}
/** Company name for a ticker from the directory or any search answer seen this session; '' when unknown. */
export function symbolName(symbol) {
  if (names.has(symbol)) return names.get(symbol);
  return directoryRows.find(row => row.symbol === symbol)?.name ?? '';
}
const remember = matches => { for (const match of matches) if (match?.symbol && match.name && !names.has(match.symbol)) names.set(match.symbol, match.name); };

/**
 * Typeahead order: exact ticker, then ticker prefix, then company name starting with the text, then a later word in the name.
 * Case-insensitive. Ties keep input order (the directory lists larger companies first). One row per ticker.
 */
export function rankMatches(query, entries, limit = 8) {
  const text = String(query ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return [];
  const upper = text.toUpperCase(), lower = text.toLowerCase();
  const seen = new Set(), scored = [];
  entries.forEach((entry, order) => {
    if (!entry?.symbol || seen.has(entry.symbol)) return;
    const name = String(entry.name ?? '').toLowerCase();
    const score = entry.symbol === upper ? 0 : entry.symbol.startsWith(upper) ? 1 :
      name.startsWith(lower) ? 2 : (' ' + name.replace(/[^a-z0-9& ]/g, ' ')).includes(' ' + lower) ? 3 : -1;
    if (score < 0) return;
    seen.add(entry.symbol);
    scored.push({entry, score, order});
  });
  return scored.sort((a, b) => a.score - b.score || a.order - b.order).slice(0, limit).map(item => item.entry);
}
/**
 * Near misses for a typo ("figre", "nvida"), compared with the ticker and with the start of the company name.
 * Best first: closest match, then tickers and names that both fit, then a dropped letter ("fgr"), then directory order.
 */
export function fuzzyMatches(query, entries, limit = 8) {
  const text = String(query ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (text.length < 3) return [];
  const slack = text.length < 5 ? 1 : 2, count = text.split(' ').length;
  const near = (word, allowed) => Math.abs(word.length - text.length) > allowed ? Infinity : editDistance(word, text);
  const scored = [];
  entries.forEach((entry, order) => {
    const symbol = entry.symbol.toLowerCase();
    const bySymbol = near(symbol, slack);
    const byName = text.length < 4 ? Infinity : near(String(entry.name ?? '').toLowerCase().replace(/[^a-z0-9& ]/g, '').split(' ').slice(0, count).join(' '), slack);
    const distance = Math.min(bySymbol, byName);
    if (distance > slack) return;
    const dropped = symbol.length > text.length && symbol[0] === text[0] && symbol.at(-1) === text.at(-1);
    scored.push({entry, order, score: distance - (bySymbol <= slack && byName <= slack ? .5 : 0) - (dropped ? .25 : 0)});
  });
  return scored.sort((a, b) => a.score - b.score || a.order - b.order).slice(0, limit).map(item => item.entry);
}
/** Direct matches first, then typo matches in the remaining rows. */
export function suggestMatches(query, entries, limit = 8) {
  const direct = rankMatches(query, entries, limit);
  if (direct.length >= limit) return direct;
  const seen = new Set(direct.map(match => match.symbol));
  // Entries can repeat a symbol when the directory and the server both return it.
  return [...direct, ...fuzzyMatches(query, entries, 2 * limit).filter(match => !seen.has(match.symbol) && seen.add(match.symbol))].slice(0, limit);
}
/** Directory matches available right now (empty until the directory has loaded). */
export const localMatches = (query, limit) => suggestMatches(query, directoryRows, limit);

export async function lookupSymbols(query, signal, {typeahead = false} = {}) {
  // The search API requires sign-in. Paper hides the Live workspace, so read the session controls instead.
  if (globalThis.document && globalThis.document.getElementById('session-controls')?.hidden !== false) return null;
  const q = String(query ?? '').trim().replace(/\s+/g, ' ');
  if (!q) return null;
  const key = (typeahead ? 't:' : 's:') + q.toUpperCase();
  if (cache.has(key)) return cache.get(key);
  const params = new URLSearchParams({q});
  if (typeahead) params.set('mode', 'typeahead');
  const response = await fetch('/api/market/symbols?' + params, {credentials: 'same-origin', cache: 'no-store', signal});
  if (!response.ok) return null;
  const data = await response.json();
  if (!data || !Array.isArray(data.suggestions)) return null;
  // Only cache answers from a working search, so a brief outage is not remembered.
  if (data.available) {
    remember(data.suggestions);
    if (data.best) remember([data.best]);
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    cache.set(key, data);
  }
  return data;
}

/**
 * Decides which ticker the text means.
 * Returns {symbol, name, corrected} to open, {suggestions} when the user must choose, or {error}.
 * When search is unavailable or finds nothing, a ticker-shaped entry is used as typed.
 */
export async function resolveTicker(text, signal) {
  const raw = String(text ?? '').trim();
  const typed = raw.toUpperCase();
  if (!raw) return {error: 'Enter a stock ticker or company name.'};
  let result = null;
  try { result = await lookupSymbols(raw, signal); } catch (error) { if (signal?.aborted) throw error; }
  if (!result?.available) {
    // Signed out or search down: the local directory still resolves tickers and company names.
    const local = rankMatches(raw, await loadDirectory(), 5);
    if (local[0]?.symbol === typed) return {symbol: typed, name: local[0].name, corrected: false};
    // "oscar" names a company; "NVD" is only a ticker prefix, so a ticker-shaped entry without name hits is used as typed.
    const named = local.filter(match => !match.symbol.startsWith(typed));
    if (named.length === 1) return {symbol: named[0].symbol, name: named[0].name, corrected: true};
    if (named.length) return {suggestions: named};
    if (tickerPattern.test(typed) && !/\s/.test(raw)) return {symbol: typed, name: null, corrected: false};
    if (local.length) return {suggestions: local};
    return {error: 'No listed stock or ETF matches “' + raw + '”.'};
  }
  if (result.best) return {symbol: result.best.symbol, name: result.best.name, corrected: result.best.symbol !== typed};
  if (result.suggestions.length) return {suggestions: result.suggestions};
  if (plainTicker.test(typed)) return {symbol: typed, name: null, corrected: false};
  return {error: 'No listed stock or ETF matches “' + raw + '”.'};
}

/**
 * Adds a suggestion list under a ticker input.
 * onPick(symbol, match) runs when a suggestion is chosen.
 */
export function attachTickerSuggest(input, {onPick} = {}) {
  const id = 'ticker-suggest-' + (++listCount);
  const list = document.createElement('ul');
  list.id = id;
  list.className = 'ticker-suggest';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  // The list goes beside the <label>, never inside it, so the field's accessible name stays "Ticker".
  const anchor = input.closest('label') ?? input;
  anchor.parentElement.classList.add('ticker-suggest-host');
  anchor.after(list);
  const status = document.createElement('span');
  status.className = 'sr-only';
  status.setAttribute('role', 'status');
  list.after(status);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', id);
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  // Company names need spaces; the old 15-character limit was for tickers only.
  input.maxLength = 40;
  let items = [], active = -1, timer, request, closeTimer;

  let generation = 0;
  function cancel() {
    generation++;
    clearTimeout(timer);
    request?.abort();
  }
  function close() {
    cancel();
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function highlight(index) {
    active = index;
    [...list.querySelectorAll('[role="option"]')].forEach((option, i) => option.setAttribute('aria-selected', String(i === index)));
    if (index >= 0) input.setAttribute('aria-activedescendant', id + '-' + index);
    else input.removeAttribute('aria-activedescendant');
  }
  function pick(match) {
    cancel();
    input.value = match.symbol;
    input.setCustomValidity('');
    remember([match]);
    close();
    onPick?.(match.symbol, match);
  }
  function show(matches, heading = '') {
    clearTimeout(closeTimer);
    items = matches;
    list.replaceChildren();
    if (heading) {
      const title = document.createElement('li');
      title.className = 'ticker-suggest-heading';
      title.setAttribute('role', 'presentation');
      title.textContent = heading;
      list.append(title);
    }
    matches.forEach((match, index) => {
      const option = document.createElement('li');
      option.id = id + '-' + index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      const symbol = document.createElement('strong');
      symbol.textContent = match.symbol;
      const name = document.createElement('span');
      name.textContent = match.name;
      const tag = document.createElement('small');
      tag.className = 'ticker-suggest-tag';
      tag.textContent = match.exchange ?? (match.type === 'etf' ? 'ETF' : 'Stock');
      option.append(symbol, name, tag);
      // Keep focus in the input so the list does not close before the click lands.
      option.addEventListener('mousedown', event => event.preventDefault());
      option.addEventListener('click', () => pick(match));
      list.append(option);
    });
    list.hidden = !matches.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    status.textContent = matches.length ? matches.length + ' suggestion' + (matches.length === 1 ? '' : 's') + ' available' : '';
    highlight(-1);
  }

  input.addEventListener('focus', () => void loadDirectory());
  input.addEventListener('input', () => {
    cancel();
    const text = input.value.trim();
    if (!text) { close(); return; }
    // Instant: the local directory answers every keystroke, one letter included.
    const version = generation;
    const local = localMatches(text);
    if (local.length) show(local);
    else if (!directoryRows.length) void loadDirectory().then(() => {
      if (version === generation && input.value.trim() === text && document.activeElement === input) show(localMatches(text));
    });
    else show([]);
    // The server covers listings newer than the directory. One letter is left to the directory to spare the shared rate limit.
    if (text.length < 2) return;
    timer = setTimeout(async () => {
      request = new AbortController();
      try {
        const result = await lookupSymbols(text, request.signal, {typeahead: true});
        // Drop late answers: the user kept typing, submitted, or left the field.
        if (version !== generation || input.value.trim() !== text || document.activeElement !== input) return;
        if (result?.available) {
          const merged = suggestMatches(text, [...localMatches(text, 20), ...result.suggestions]);
          if (merged.length) show(merged); else close();
        }
      } catch { /* Typing again aborts the previous lookup. */ }
    }, 130);
  });
  input.addEventListener('keydown', event => {
    if (list.hidden) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      highlight((active + step + items.length) % items.length);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      pick(items[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });
  input.addEventListener('blur', () => { cancel(); closeTimer = setTimeout(close, 120); });
  return {showSuggestions: show, close, cancel};
}

/**
 * Wires a ticker form: on submit the text is resolved, then onTicker(symbol) runs once.
 * An exact ticker or unique company name opens directly (with a note when it was a name); otherwise "Did you mean" opens.
 * note(text) shows or clears a message; it is only cleared if this form set it.
 */
export function tickerForm(form, input, onTicker, {note} = {}) {
  let request, noted = false;
  const say = text => {
    if (!text && !noted) return;
    noted = Boolean(text);
    note?.(text);
  };
  const suggest = attachTickerSuggest(input, {onPick: (symbol, match) => { request?.abort(); form.removeAttribute('aria-busy'); say(''); onTicker(symbol, match); }});
  input.addEventListener('input', () => input.setCustomValidity(''));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    suggest.cancel();
    request?.abort();
    request = new AbortController();
    const signal = request.signal;
    const typed = input.value.trim();
    form.setAttribute('aria-busy', 'true');
    let resolved;
    try { resolved = await resolveTicker(typed, signal); } catch { return; }
    finally { if (!signal.aborted) form.removeAttribute('aria-busy'); }
    // Ignore the answer if a newer submit or a picked suggestion replaced it, or the text changed meanwhile.
    if (signal.aborted || input.value.trim() !== typed) return;
    if (resolved.symbol) {
      suggest.close();
      input.value = resolved.symbol;
      say(resolved.corrected ? 'Showing ' + resolved.symbol + (resolved.name ? ' · ' + resolved.name : '') + ' for “' + typed + '”.' : '');
      if (resolved.name) remember([resolved]);
      onTicker(resolved.symbol, resolved);
    } else if (resolved.suggestions) {
      // The submit button may hold focus; return it to the field so arrow keys work in the list.
      input.focus();
      suggest.showSuggestions(resolved.suggestions, 'Did you mean…');
      say('No exact match for “' + typed + '”. Pick a suggestion.');
    } else {
      input.setCustomValidity(resolved.error);
      input.reportValidity();
      say(resolved.error);
    }
  });
  return suggest;
}
