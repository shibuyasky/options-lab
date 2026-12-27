import {userKey} from './userScope.js';
import {marketSession} from './components/sessionHours.js';
import {money} from './ui.js';
import {createTradingChart, fetchChart} from './components/tradingChart.js';
import {loadDirectory, localMatches, lookupSymbols, rankMatches, symbolName, tickerForm} from './tickerSuggest.js';

const byId = id => document.getElementById(id);
const symbols = new Map([
  ['SPY', ['SPDR S&P 500 ETF', 594.36, .48]],
  ['QQQ', ['Invesco QQQ Trust', 512.75, .72]],
  ['NVDA', ['NVIDIA', 158.75, 1.82]],
  ['AAPL', ['Apple', 231.18, .36]],
  ['TSLA', ['Tesla', 335.72, -1.24]],
  ['COIN', ['Coinbase', 238.40, -1.68]],
  ['AMD', ['Advanced Micro Devices', 146.55, .94]],
]);
const validTicker = /^[A-Z][A-Z0-9.-]{0,14}$/;
const refreshMs = 5_000;
const formatPercent = new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero'});
const formatDelta = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2, signDisplay: 'exceptZero'});
const marketTime = new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short'});
const sourceLabels = {live: 'Live', simulated: 'Simulated', delayed: 'Delayed', mixed: 'Mixed feed',
  connecting: 'Connecting', unavailable: 'Unavailable'};
const svgNS = 'http://www.w3.org/2000/svg';

const fixed = value => Number.isFinite(value) ? value.toFixed(2) : '—';
const usd = value => Number.isFinite(value) ? money(value, 'USD') : '—';
const direction = value => value > 0 ? 'up' : value < 0 ? 'down' : 'flat';
const pct = value => Number.isFinite(value) ? formatPercent.format(value) + '%' : '—';
const signedMoney = value => value > 0 ? '+' + usd(value) : usd(value);
const cents = value => Math.round(value * 100) / 100;

function chartGeometry(values, width, height, padding) {
  if(!values.length)return {line:'',low:NaN,high:NaN};
  const low = Math.min(...values), high = Math.max(...values);
  const range = high - low;
  const line = values.map((value, index) => {
    const x = index * width / Math.max(1, values.length - 1);
    const y = range ? padding + (high - value) / range * (height - 2 * padding) : height / 2;
    return (index ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
  }).join(' ');
  return {line, low, high};
}

function watchItem(symbol, onSelect) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'watch-item';
  const label = document.createElement('span');
  label.className = 'watch-symbol';
  label.textContent = symbol;
  const price = document.createElement('span');
  price.className = 'watch-price';
  const change = document.createElement('span');
  change.className = 'watch-change';
  const spark = document.createElementNS(svgNS, 'svg');
  spark.classList.add('watch-trace');
  spark.setAttribute('viewBox', '0 0 52 18');
  spark.setAttribute('preserveAspectRatio', 'none');
  spark.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svgNS, 'path');
  spark.append(path);
  button.append(label, spark, price, change);
  button.addEventListener('click', () => onSelect(symbol));
  price.addEventListener('animationend', () => { delete button.dataset.tick; });
  return {button, price, change, spark, path};
}

export function setupTerminal({commands:quickCommands = () => [], showMarketHome, chartMove, onSymbol, onPreset, onTab, onLeaderboard, onPaperPreset, onOptionLab, onMode, onReferencePrice, presets, chartTrades, chartStrikes}) {

  const header = document.querySelector('.terminal-header');
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--header-height', header.offsetHeight + 'px');
  }).observe(header);

  const palette = byId('command-palette');
  const commandTrigger = byId('command-trigger');
  const input = byId('command-input');
  const results = byId('command-results');
  const status = byId('feed-status');
  // Honest session pill: New York time, holiday-aware, with why off-hours spreads widen.
  const sessionPill = byId('session-pill');
  const showSession = () => {
    const {state, label, title} = marketSession();
    sessionPill.dataset.state = state;
    sessionPill.lastElementChild.textContent = label;
    sessionPill.title = title;
    sessionPill.setAttribute('aria-label', label + '. ' + title);
  };
  showSession();
  setInterval(showSession, 60_000);
  const refresh = byId('refresh-toggle');
  const watch = new Map([...symbols.keys()].map(symbol => [symbol, watchItem(symbol, selectSymbol)]));
  const quotes = new Map();
  let mode = 'preview', symbol = 'SPY', source = 'simulated';
  let running = true, chosen = false;
  let inFlight, nextRun;
  let activeOption = 0;
  let focusBeforePalette;
  const isApple = /Mac|iPhone|iPad/.test(navigator.platform);
  byId('command-shortcut').textContent = isApple ? '⌘ K' : 'Ctrl K';
  commandTrigger.setAttribute('aria-keyshortcuts', isApple ? 'Meta+K' : 'Control+K');
  commandTrigger.setAttribute('aria-label', 'Open command palette');
  byId('watchlist').append(...[...watch.values()].map(item => item.button));

  const defaultSymbols = new Set(watch.keys());
  const pins = () => [...watch.keys()].filter(t=>!defaultSymbols.has(t));
  const persist=()=>{
    try{localStorage.setItem(userKey('options-watch'),JSON.stringify([...watch.keys()]));}catch{}
    byId('watchlist').dispatchEvent(new Event('pinschange'));
  };
  function add(t){if(!watch.has(t)){const item=watchItem(t,selectSymbol);watch.set(t,item);byId('watchlist').append(item.button);}}
  try{const saved=JSON.parse(localStorage.getItem(userKey('options-watch')));if(Array.isArray(saved)&&saved.length&&saved.length<=15&&saved.every(t=>validTicker.test(t))){watch.clear();byId('watchlist').replaceChildren();saved.forEach(add);symbol=saved[0];}}catch{}
  function setWatchlist(list) {
    watch.clear();
    byId('watchlist').replaceChildren();
    list.forEach(add);
    persist();
    renderWatch();
    stopPolling();
    void poll();
  }
  // Company names and typos resolve to the listed ticker before it joins the watchlist.
  const manager = byId('watch-manager'), expand = byId('balance-toggle');
  const openDrawer = field => {
    byId('watch-choices').replaceChildren(...[...watch.keys()].map(ticker => {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.textContent = ticker;
      choice.setAttribute('aria-pressed', String(chosen && ticker === symbol));
      choice.onclick = () => { manager.close(); watch.get(ticker).button.click(); };
      return choice;
    }));
    byId('watch-remove').disabled = watch.size <= 1 || !watch.has(symbol);
    byId('watch-remove').textContent = 'Remove ' + symbol;
    byId('watch-note').textContent = watch.size + ' of 15 symbols';
    expand.setAttribute('aria-expanded', 'true');
    manager.showModal();
    byId(field).focus();
  };
  byId('manage-watch').onclick = () => openDrawer('watch-ticker');
  expand.onclick = () => openDrawer('watch-done');
  manager.onclick = event => { if (event.target === manager) manager.close(); }; // the backdrop; the padding is on the children
  byId('watch-done').onclick = () => manager.close();
  manager.onclose = () => {
    expand.setAttribute('aria-expanded', 'false');
    byId('watch-edit').reset();
    byId('watch-ticker').dispatchEvent(new Event('input'));
  };
  tickerForm(byId('watch-edit'), byId('watch-ticker'), ticker => {
    if (!validTicker.test(ticker) || (!watch.has(ticker) && watch.size >= 15)) {
      byId('watch-note').textContent = 'Enter a ticker. The watchlist holds up to 15 symbols.';
      return;
    }
    add(ticker);
    persist();
    selectSymbol(ticker);
    manager.close();
  }, {note: text => { byId('watch-note').textContent = text; }});
  byId('watch-remove').onclick = () => {
    if (watch.size <= 1 || !watch.has(symbol)) return;
    watch.get(symbol).button.remove();
    watch.delete(symbol);
    persist();
    selectSymbol([...watch.keys()][0]);
    manager.close();
  };
  // Real OHLCV bars from /api/market/chart on TradingView Lightweight Charts, with confirmed trades and open strikes.
  const chart = createTradingChart({move:chartMove,fetchBars: fetchChart, trades: chartTrades, strikes: chartStrikes, label: 'Price history'});
  byId('market-price-chart').replaceWith(chart.root);
  const marketCard = byId('market-card');
  let chartSymbol = null;
  // Fetch bars only while the card is open: on open, on a symbol change, and on each poll after the cache window.
  function syncChart() {
    if (marketCard.hidden) return;
    if (chartSymbol !== symbol) void chart.load(chartSymbol = symbol);
    else chart.refresh();
  }
  new MutationObserver(syncChart).observe(marketCard, {attributes: true, attributeFilter: ['hidden']});
  function setSource(next) {
    if (source === next) return;
    source = next;
    status.dataset.source = next;
    status.lastElementChild.textContent = sourceLabels[next];
  }

  function renderSelection() {
    const quote = quotes.get(symbol);
    byId('active-symbol').textContent = symbol;
    byId('active-symbol').title = symbol;
    byId('active-symbol').hidden = !chosen;
    byId('market-symbol').textContent = symbol;
    byId('market-name').textContent = symbols.get(symbol)?.[0] ?? symbolName(symbol);
    byId('market-price').textContent = usd(quote?.price);
    const change = byId('market-change');
    change.textContent = pct(quote?.pctChange);
    change.dataset.direction = direction(quote?.pctChange);
    const chartSource = quote?.sparklineSource;
    const quoteSource = sourceLabels[quote?.dataSource ?? source];
    byId('market-source').textContent = source === 'unavailable' && quote ? 'Stale' :
      chartSource && chartSource !== quote.dataSource ? quoteSource + ' quote · ' + (sourceLabels[chartSource] ?? chartSource).toLowerCase() + ' chart' : quoteSource;
    byId('market-close').textContent = usd(quote?.previousClose);
    byId('market-low').textContent = usd(quote?.dayLow);
    byId('market-high').textContent = usd(quote?.dayHigh);
    const asOf = Date.parse(quote?.asOf);
    byId('market-time').textContent = Number.isFinite(asOf) ? marketTime.format(asOf) : '—';
    const underlying = byId('payoff-underlying');
    if (underlying) { // Only the owner's page has it.
      underlying.hidden = !chosen;
      underlying.textContent = chosen ? 'Underlying reference · ' + symbol +
        (quote ? ' · ' + usd(quote.price) + ' · ' + (source === 'unavailable' ? 'Stale' : quoteSource) : '') : '';
    }
    syncChart();
  }

  function renderWatch(flash = false) {
    for (const [ticker, {button, price, change, spark, path}] of watch) {
      const quote = quotes.get(ticker);
      const previous = Number(price.dataset.value || NaN);
      const current = quote?.price;
      const moved = Number.isFinite(previous) && Number.isFinite(current) && previous !== current;
      button.setAttribute('aria-pressed', String(ticker === symbol));
      button.title = (symbols.get(ticker)?.[0]??ticker) + ' · ' + (source === 'unavailable' ? 'Feed unavailable' : sourceLabels[quote?.dataSource ?? source]);
      price.textContent = fixed(current);
      price.dataset.value = current ?? '';
      change.textContent = pct(quote?.pctChange);
      change.dataset.direction = direction(quote?.pctChange);
      spark.dataset.trend = direction(quote?.pctChange);
      path.setAttribute('d', chartGeometry(quote?.sparkline ?? [], 52, 18, 2).line);
      if (flash && moved) button.dataset.tick = direction(current - previous);
      else delete button.dataset.tick;
    }
    renderSelection();
  }

  function updateQuotes(rows, fallbackSource) {
    for (const row of rows) quotes.set(row.symbol, row);
    const kinds = new Set(rows.map(row => row.dataSource));
    setSource(kinds.size > 1 ? 'mixed' : fallbackSource);
    renderWatch(true);
    const selected = quotes.get(symbol);
    if (mode !== 'live' && selected?.price > 0) onReferencePrice?.(symbol, selected.price);
  }

  function schedule(delay = refreshMs) {
    clearTimeout(nextRun);
    if (running && !document.hidden) nextRun = setTimeout(poll, delay);
  }

  async function poll() {
    if (!running || inFlight || document.hidden) return;
    const request = new AbortController();
    const startedAt = performance.now();
    const timeout = setTimeout(() => request.abort('timeout'), 12_000);
    let delay = refreshMs;
    inFlight = request;
    try {
      const query = new URLSearchParams({symbols: [...new Set([...watch.keys(), symbol])].join(',')});
      const response = await fetch('/api/market/tape?' + query, {cache: 'no-store', signal: request.signal});
      if (!response.ok) {
        const retry = Number(response.headers.get('Retry-After'));
        if (response.status === 429 && retry > 0) delay = Math.max(refreshMs, retry * 1_000);
        throw new Error('Market quotes unavailable');
      }
      const snapshot = await response.json();
      if (inFlight !== request) return;
      if (!Array.isArray(snapshot.quotes) || !snapshot.quotes.length || !Object.hasOwn(sourceLabels, snapshot.dataSource)) {
        throw new Error('Invalid market quote response');
      }
      for (const row of snapshot.quotes) {
        if (row.dataSource === 'live' && !row.sparkline?.length) {
          const previous = quotes.get(row.symbol);
          row.sparkline = [...(previous?.dataSource === 'live' ? previous.sparkline ?? [] : [])];
          if (row.asOf !== previous?.asOf || !row.sparkline.length) row.sparkline.push(row.price);
          row.sparkline = row.sparkline.slice(-120);
        }
      }
      quotes.clear();
      updateQuotes(snapshot.quotes, snapshot.dataSource);
    } catch {
      if (inFlight === request) {
        setSource('unavailable');
        renderWatch();
      }
    } finally {
      clearTimeout(timeout);
      if (inFlight === request) {
        inFlight = null;
        const elapsed = performance.now() - startedAt;
        schedule(delay > refreshMs ? delay : Math.max(250, delay - elapsed));
      }
    }
  }

  function stopPolling() {
    clearTimeout(nextRun);
    inFlight?.abort();
    inFlight = null;
  }

  function selectSymbol(next) {
    if (!symbols.has(next)) {
      for (const ticker of quotes.keys()) if (!symbols.has(ticker) && ticker !== next) quotes.delete(ticker);
    }
    symbol = next;
    chosen = true;
    onSymbol(symbol);
    renderWatch();
    if (!quotes.has(symbol)) {
      stopPolling();
      void poll();
    }
  }

  refresh.addEventListener('click', () => {
    running = !running;
    refresh.setAttribute('aria-pressed', String(running));
    refresh.lastElementChild.textContent = running ? 'Auto ' + refreshMs / 1000 + 's' : 'Paused';
    if (running) void poll();
    else stopPolling();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPolling();
    else void poll();
  });

  // Ticker and company matches (local directory now, server results after the pause) lead the palette.
  let remote = {query: '', matches: []}, remoteTimer, remoteRequest;
  function scheduleRemote() {
    clearTimeout(remoteTimer);
    remoteRequest?.abort();
    const query = input.value.trim();
    if (query.length < 2) return;
    remoteTimer = setTimeout(async () => {
      remoteRequest = new AbortController();
      try {
        const result = await lookupSymbols(query, remoteRequest.signal, {typeahead: true});
        if (!result?.available || !palette.open || input.value.trim() !== query) return;
        remote = {query, matches: result.suggestions};
        renderCommands();
      } catch { /* A newer keystroke aborted this lookup. */ }
    }, 130);
  }
  function matchingCommands() {
    const query = input.value.trim();
    const found = query ? rankMatches(query, [...localMatches(query, 20), ...(remote.query === query ? remote.matches : [])], 6) : [];
    const commands = found.map(match => ({label: match.symbol, detail: [match.name, match.type === 'etf' ? 'ETF' : ''].filter(Boolean).join(' · '),
      symbol: true, run: () => selectSymbol(match.symbol)}));
    for (const [ticker, [name]] of symbols) {
      if (!found.some(match => match.symbol === ticker)) commands.push({label: ticker, detail: name, terms: 'symbol ticker', run: () => selectSymbol(ticker)});
    }
    commands.unshift({label:'Open Weekly Leaderboard',detail:'Workspace',run:onLeaderboard});
    commands.push({label:'Toggle S&R',detail:'Market Snapshot',run:()=>{showMarketHome();chart.toggleLevels();}});
    if (mode==='paper') {
      for (const [label,id] of [['Scan Market','scan'],['Open Journal','journal-toggle'],['Reset Paper','reset'],['Trade Stock','stock']]) {
        commands.push({label,detail:'Paper',run:()=>{
          byId('stack-tab-paper').click();
          byId('paper-'+id).click();
          if (id==='journal-toggle') byId('paper-journal').scrollIntoView();
        }});
      }
      const buy=/^buy\s+100\s+([a-z][a-z.\-]{0,14})$/i.exec(query);
      if (buy) commands.unshift({label:query,detail:'Review simulated order',run:()=>{
        byId('stack-tab-paper').click();
        byId('paper-stock').click();
        byId('paper-stocks').click();
        byId('paper-shares').value='100';
        for(const key of ['side','unit','order']) byId('paper-'+key).selectedIndex=0;
        byId('paper-side').dispatchEvent(new Event('change'));
        byId('paper-symbol').value=buy[1].toUpperCase();
        byId('paper-lookup').requestSubmit();
      }});
    }
    commands.push({label: 'Option Chain', detail: 'Workspace', run: onOptionLab});
    for (const [key, label] of presets) {
      commands.push({label, detail: 'Strategy Builder preset', run: () => onPreset(key)});
    }
    if (mode === 'live') {
      for (const tab of document.querySelectorAll('.workspace-tabs [role="tab"]')) {
        if (tab.id==='tab-leaderboard') continue;
        commands.push({label: tab.textContent.trim(), detail: 'Workspace', run: () => onTab(tab)});
      }
    } else if (mode === 'paper') {
      commands.push({label: 'Paper portfolio', detail: 'Workspace', run: () => byId('paper-heading').focus()});
    } else {
      commands.push({label: 'Launch paper workspace', detail: 'Workspace', run: () => byId('launch-paper').click()});
    }
    if (mode !== 'live') commands.push({label: 'Covered call', detail: 'Paper strategy preset', run: onPaperPreset});
    const matches = commands.filter(command => command.symbol || [command.label, command.detail, command.terms].join(' ').toLowerCase().includes(query.toLowerCase()));
    const ticker = query.toUpperCase();
    if (validTicker.test(ticker) && !symbols.has(ticker) && !found.some(match => match.symbol === ticker)) {
      matches.push({label: 'Load ' + ticker, detail: 'Symbol', run: () => selectSymbol(ticker)});
    }
    const needle = query.toLowerCase();
    const actions = quickCommands('',mode === 'live').filter(item=>item.label.toLowerCase().includes(needle));
    const direct = matches.filter(item=>item.detail==='Workspace' && item.label.toLowerCase().startsWith(needle));
    const terms = query.match(/^(?:scan\s+|open\s+)?([a-z][a-z0-9.-]{0,14})(?:\s+(?:ccs?|chart|strategy builder))?$/i);
    const symbol = terms?.[1].toUpperCase();
    const jumps = !actions.length && !direct.length && validTicker.test(symbol ?? '') ?
      quickCommands(symbol,mode==='live').filter(item=>item.detail==='Ticker' && item.label.toLowerCase().includes(needle)) : [];
    return [...direct,...actions,...jumps,...matches.filter(item=>!direct.includes(item))];
  }

  function setActive(index, focus = false) {
    const options = [...results.querySelectorAll('button')];
    if (!options.length) return;
    activeOption = (index + options.length) % options.length;
    options.forEach((option, position) => { option.dataset.active = String(position === activeOption); });
    if (focus) options[activeOption].focus();
  }

  function renderCommands() {
    const commands = matchingCommands();
    results.replaceChildren(...commands.map(({label, detail, run}, index) => {
      const option = document.createElement('button');
      option.type = 'button';
      const title = document.createElement('span');
      const group = document.createElement('span');
      title.textContent = label;
      group.textContent = detail;
      option.append(title, group);
      option.addEventListener('focus', () => setActive(index));
      option.addEventListener('click', () => {
        closePalette();
        run();
      });
      return option;
    }));
    if (!commands.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No matching commands.';
      results.append(empty);
    }
    results.scrollTop = 0;
    setActive(0);
  }

  function closePalette() {
    palette.close();
    (focusBeforePalette?.isConnected ? focusBeforePalette : commandTrigger).focus({preventScroll: true});
  }

  function openPalette() {
    if (palette.open || document.querySelector('dialog[open]')) return;
    focusBeforePalette = document.activeElement;
    input.value = '';
    renderCommands();
    palette.showModal();
    input.focus();
    void loadDirectory().then(() => { if (palette.open && input.value.trim()) renderCommands(); });
  }

  commandTrigger.addEventListener('click', openPalette);
  byId('command-close').addEventListener('click', closePalette);
  palette.addEventListener('cancel', event => {
    event.preventDefault();
    closePalette();
  });
  input.addEventListener('input', () => { renderCommands(); scheduleRemote(); });
  palette.addEventListener('keydown', event => {
    if (event.target === input && event.key === 'Enter') {
      event.preventDefault();
      results.querySelector('[data-active="true"]')?.click();
    }
    if (event.target !== input && !results.contains(event.target)) return;
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    if (event.target === input && event.key === 'ArrowDown') setActive(activeOption, true);
    else setActive(activeOption + (event.key === 'ArrowDown' ? 1 : -1), true);
  });
  document.addEventListener('keydown', event => {
    // "/" jumps to the ticker and command search, never while typing in a field or with a dialog open.
    if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !palette.open &&
      !event.target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]') && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      openPalette();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (palette.open) closePalette();
      else openPalette();
    }
  });

  function setAccount({net, power, free, marginDebit, collateral, active, realized, pnl, delta, theta, risk, missingBeta = [], missingTheta = 0, scope = ''} = {}) {
    chart.redraw(); // Paper fills and settlements change the chart's trade markers and strike lines.
    byId('net-label').textContent = 'Net Liq' + scope;
    byId('net-label').title = 'Net liquidity' + (scope === ' · all' ? ' of all synced accounts' : scope);
    const debit = byId('account-debit');
    debit.closest('div').hidden = !(marginDebit > 0);
    debit.textContent = usd(marginDebit);
    if (mode === 'live') {
      byId('account-cycles').textContent = active ?? '—';
      byId('account-premium').textContent = usd(realized);
    }
    byId('account-free').textContent = usd(free);
    const reserved = byId('account-collateral'); // Only the owner's page has it.
    if (reserved) reserved.textContent = usd(collateral);
    for (const [key, value] of Object.entries({net, power, pnl, delta, theta})) {
      const field = byId('account-' + key);
      const signed = ['pnl', 'theta', 'delta'].includes(key);
      field.textContent = key === 'delta' && Number.isFinite(value) ? formatDelta.format(value) :
        signed ? signedMoney(value) : usd(value);
      field.dataset.direction = signed ? direction(value) : 'flat';
      field.title = Number.isFinite(value) ? '' : key === 'pnl' && mode === 'live' ?
        'The synced brokerage snapshot does not provide daily P&L.' : 'Unavailable';
    }
    if (missingBeta.length && Number.isFinite(delta)) {
      byId('account-delta').title = 'Partial estimate. Missing coverage for ' + missingBeta.join(', ') + '.';
      byId('account-delta').textContent = '≈' + formatDelta.format(delta);
    }
    if (missingTheta && Number.isFinite(theta)) {
      byId('account-theta').title = 'Partial estimate. Some option positions could not be modeled.';
      byId('account-theta').textContent = '≈' + signedMoney(theta);
    }
    byId('account-risk').textContent = (Number.isFinite(risk) ? (100 * risk).toFixed(1) + '%' : '—') + ' / ' + (Number.isFinite(theta) ? (missingTheta ? '≈' : '') + signedMoney(Math.round(theta)).replace('.00', '') : '—');
  }

  function setMode(next) {
    byId('mode-paper').setAttribute('aria-pressed', String(next !== 'live'));
    byId('mode-live').setAttribute('aria-pressed', String(next === 'live'));
    if (mode === next) return onMode(mode);
    if (palette.open) closePalette();
    stopPolling();
    mode = next;
    quotes.clear();
    const live = mode === 'live';
    byId('account-mode').textContent = live ? 'Broker account · USD' : 'Demo / Practice Balance';
    byId('account-age').textContent = live ? 'Awaiting sync' : 'Simulated · USD';
    byId('account-age').removeAttribute('data-stale');
    byId('account-age').title = '';
    byId('power-label').textContent = live ? 'Free cash / BP' : 'Free BP';
    byId('power-label').title = live ? 'Cash left after cash-secured puts / broker buying power' : 'Buying power left after reserved collateral';
    byId('account-free').hidden = !live;
    document.querySelectorAll('[data-account-live]').forEach(cell=>cell.hidden = !live);
    document.querySelectorAll('[data-account-demo]').forEach(cell=>cell.hidden = live);
    setAccount();
    setSource(mode === 'live' ? running ? 'connecting' : 'unavailable' : 'simulated');
    renderWatch();void poll();
    onMode(mode);
    if (chosen) onSymbol(symbol);
  }

  void poll();
  return {pins, setWatchlist, setMode, setAccount, selectSymbol, selectedSymbol: () => chosen ? symbol : '', watchlist: () => [...watch.keys()], quotePrice: ticker => quotes.get(ticker)?.price, redrawChart: () => chart.redraw()};
}
