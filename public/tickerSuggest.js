// Ticker autocomplete and "did you mean" for symbol inputs.
// Typing a company name ("anthropic") or a near-miss ticker ("APPL") resolves to the listed symbol.
const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
// Shape of a real listed ticker, used when search found nothing: "BRK.B" passes, "ANTHROPIC" does not.
const plainTicker = /^[A-Z]{1,5}(?:[.-][A-Z])?$/;
const cache = new Map();
let listCount = 0;

export async function lookupSymbols(query, signal, {typeahead = false} = {}) {
  // The search API requires a signed-in workspace. Paper accepts ticker symbols locally.
  if (globalThis.document?.getElementById('workspace')?.hidden) return null;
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
    return tickerPattern.test(typed) ? {symbol: typed, name: null, corrected: false}
      : {error: 'Symbol search is unavailable. Enter a stock ticker, such as NVDA.'};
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

  function cancel() {
    clearTimeout(timer);
    request?.abort();
  }
  function close() {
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
      name.textContent = match.name + (match.type === 'etf' ? ' · ETF' : '');
      option.append(symbol, name);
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

  input.addEventListener('input', () => {
    cancel();
    const text = input.value.trim();
    // One letter matches too much to be useful and would spend the shared quote-feed rate limit.
    if (text.length < 2) { close(); return; }
    timer = setTimeout(async () => {
      request = new AbortController();
      try {
        const result = await lookupSymbols(text, request.signal, {typeahead: true});
        // Drop late answers: the user kept typing, submitted, or left the field.
        if (input.value.trim() !== text || document.activeElement !== input) return;
        if (result?.available) show(result.suggestions);
        else close();
      } catch { /* Typing again aborts the previous lookup. */ }
    }, 350);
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
  const suggest = attachTickerSuggest(input, {onPick: symbol => { request?.abort(); form.removeAttribute('aria-busy'); say(''); onTicker(symbol); }});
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
      onTicker(resolved.symbol);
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
