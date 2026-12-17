import {node, money, timeLabel} from '../ui.js';
import {loadChain} from './chainData.js';
import {readIvRanks} from './wheelRadar.js';
import {marketDay} from './optionMath.js';
import {CC_RULES, MAX_WATCH, rankCalls, scanCcSignals, scoreLabel} from './ccSignals.js';

const SETTINGS = 'options-lab.cc-alerts', SNOOZED = 'options-lab.cc-snoozed', NOTIFIED = 'options-lab.cc-notified';
const SCAN_MS = 100_000, HIDDEN_SCAN_MS = 300_000;
const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
// [key, label, min, max, step]
const thresholds = [['greenDay','Green day at least (%)',.5,20,.1],['nearDay','Near resistance, up at least (%)',.1,20,.1],
  ['ivRank','High IV Rank from',0,100,1],['ivDay','High IV, up at least (%)',.1,20,.1]];
const channelNames = {email:'Email', push:'Phone push (ntfy)', webhook:'Discord / Slack'};
const outcomes = {sent:'sent', failed:'failed', off:'not configured', duplicate:'already sent'};

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage can be disabled: the setting lasts for this page. */ }
}

/** Stored or typed settings, with anything out of range replaced by its default. */
export function ccSettings(raw) {
  const settings = {browser: raw?.browser === true, belowBasis: raw?.belowBasis === true,
    watch: [...new Set((Array.isArray(raw?.watch) ? raw.watch : []).filter(t => tickerPattern.test(t)))].slice(0, MAX_WATCH)};
  for (const [key,,min,max] of thresholds) {
    const value = raw?.[key];
    settings[key] = Number.isFinite(value) && value >= min && value <= max ? value : CC_RULES[key];
  }
  return settings;
}

/** A per-day ticker list, so "today" resets at midnight in New York. */
export function dailyTickers(key, clock = Date.now) {
  let memory = read(key);
  const today = () => memory.day === marketDay(clock()) && Array.isArray(memory.tickers) ? memory.tickers : [];
  return {
    has: ticker => today().includes(ticker),
    add(ticker) { write(key, memory = {day: marketDay(clock()), tickers: [...new Set([...today(), ticker])]}); },
    clear() { write(key, memory = {}); },
    get size() { return today().length; },
  };
}

const button = (text, action, className) => {
  const b = node('button', text, className);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
};
export const sourceBadge = signal => signal.practice ? 'Practice · Modeled' : signal.source === 'live' ? 'Live quotes' : 'Delayed quotes';
const contractText = c => money(c.strike) + ' call · ' + c.expiration + ' · ' + c.dte + ' DTE';
const contractStats = c => ['Bid ' + money(c.bid), 'Δ ' + c.delta.toFixed(2), c.monthly.toFixed(2) + '% / 30d', scoreLabel(c.score)];

/**
 * context() → {mode, lots, authorized, live}: `authorized` reads real chains, otherwise chains are modeled; `live` is the
 * signed-in session, which alone may read IV Rank and the delivery channels. canFill(row) is the Paper fill gate, null outside Paper.
 */
export function setupNotificationCenter({api, context, openReview, canFill}) {
  const el = id => document.getElementById(id);
  const bell = el('cc-bell'), count = el('cc-count'), banner = el('cc-banner'), live = el('cc-live');
  const snoozed = dailyTickers(SNOOZED), notified = dailyTickers(NOTIFIED);
  let settings = ccSettings(read(SETTINGS));
  let result = {signals: [], notes: []}, checkedAt = null, failed = false, request, expiry, queued, scannedAt = 0;

  const dialog = node('dialog', undefined, 'proposal-dialog cc-panel');
  dialog.setAttribute('aria-labelledby', 'cc-panel-title');
  const heading = node('div', undefined, 'drawer-heading'), title = node('h2', 'Covered call alerts');
  title.id = 'cc-panel-title';
  heading.append(title, button('Done', () => dialog.close()));
  const list = node('div', undefined, 'cc-list');
  const form = node('form'), saved = node('p', undefined, 'feedback');
  saved.setAttribute('role', 'status');
  const field = (label, input) => { const wrap = node('label', label + ' '); wrap.append(input); return wrap; };
  const watch = node('input');
  watch.id = 'cc-watch';
  watch.placeholder = 'FIGR, NVDA';
  watch.maxLength = 200;
  watch.autocomplete = 'off';
  const numbers = thresholds.map(([key, label, min, max, step]) => {
    const input = node('input');
    Object.assign(input, {type: 'number', min, max, step, required: true, inputMode: 'decimal'});
    return [key, input, field(label, input)];
  });
  const checkbox = label => {
    const input = node('input'), wrap = node('label', undefined, 'cc-check');
    input.type = 'checkbox';
    wrap.append(input, node('span', label));
    return [input, wrap];
  };
  const [belowBasis, belowBasisLabel] = checkbox('Allow strikes below my average cost (can lock in a loss)');
  const [browser, browserLabel] = checkbox('Browser notifications while Options Lab is open');
  const grid = node('div', undefined, 'cc-thresholds');
  grid.append(...numbers.map(([,, label]) => label));
  form.append(field('Watched CC Tickers', watch), grid, belowBasisLabel, browserLabel, node('button', 'Save settings', 'button-primary'), saved);
  const delivery = node('section', undefined, 'cc-delivery'), channels = node('ul'), tested = node('p', undefined, 'feedback');
  tested.setAttribute('role', 'status');
  const test = button('Send Test Notification', sendTest);
  delivery.append(node('h3', 'Background delivery'), channels, test, tested);
  dialog.append(heading, list, form, delivery);
  document.body.append(dialog);

  const active = () => result.signals.filter(s => !snoozed.has(s.ticker));

  function actions(signal) {
    const row = node('div', undefined, 'cc-actions');
    const open = button('Review & Open CC', () => review(signal, signal.contracts[0], open), 'button-primary');
    open.setAttribute('aria-label', 'Review & Open CC for ' + signal.ticker);
    const snooze = button('Snooze Today', () => { snoozed.add(signal.ticker); render(); });
    snooze.setAttribute('aria-label', 'Snooze ' + signal.ticker + ' today');
    row.append(open, snooze);
    return row;
  }
  function chips(contract) {
    const row = node('span', undefined, 'cc-chips');
    row.append(...contractStats(contract).map(text => node('span', text, 'chip')));
    if (canFill(contract) === false) row.append(node('span', 'Outside Paper fill limits · review only', 'chip impact-warning'));
    return row;
  }
  function summary(signal, heading) {
    const top = node('div', undefined, 'cc-summary');
    const line = node('p', undefined, 'cc-reason');
    line.append(node('strong', signal.ticker + ' ' + money(signal.price)), ' · ' + signal.reasons.join(' · '));
    const badges = node('p', undefined, 'cc-chips');
    badges.append(node('span', sourceBadge(signal), 'badge'), node('span', signal.watch ? 'Watchlist · needs 100 sh'
      : signal.capacity + (signal.capacity === 1 ? ' contract' : ' contracts') + ' unlocked', 'badge'));
    if (signal.gateNote) badges.append(node('span', signal.gateNote, 'badge'));
    else if (signal.ivWarning) badges.append(node('span', 'IV Rank unavailable', 'badge'));
    const best = node('p', undefined, 'cc-best');
    best.append(node('strong', 'Best: ' + contractText(signal.contracts[0])), chips(signal.contracts[0]));
    top.append(...(heading ? [heading] : []), line, badges, best);
    const alternates = signal.contracts.slice(1);
    if (alternates.length) {
      const details = node('details');
      details.dataset.cc = signal.ticker;
      details.append(node('summary', alternates.length + (alternates.length === 1 ? ' alternate' : ' alternates')));
      for (const contract of alternates) {
        const item = node('div', undefined, 'cc-alternate');
        const pick = button('Review', () => review(signal, contract, pick));
        pick.setAttribute('aria-label', 'Review ' + signal.ticker + ' ' + contractText(contract));
        item.append(node('span', contractText(contract)), chips(contract), pick);
        details.append(item);
      }
      top.append(details);
    }
    return top;
  }

  function render() {
    const signals = active(), [top, ...rest] = signals;
    count.hidden = !signals.length;
    count.textContent = signals.length;
    bell.setAttribute('aria-label', 'Covered call alerts, ' + signals.length + ' active');
    // A rescan must not collapse open alternates or drop keyboard focus.
    const open = new Set([...document.querySelectorAll('.cc-banner details[open], .cc-list details[open]')].map(d => d.dataset.cc));
    const focused = [banner, list].find(root => root.contains(document.activeElement));
    const focusLabel = focused && document.activeElement.getAttribute('aria-label');
    banner.hidden = !top;
    if (top) {
      const heading = node('h2', 'Open Covered Call Today');
      heading.id = 'cc-banner-title';
      const side = actions(top);
      if (rest.length) side.append(button('+' + rest.length + ' more', openPanel, 'button-quiet'));
      side.append(node('small', 'Quotes ' + timeLabel(top.asOf)));
      banner.replaceChildren(summary(top, heading), side);
    } else banner.replaceChildren();
    list.replaceChildren(...signals.map(signal => {
      const item = node('article', undefined, 'cc-item');
      item.append(summary(signal), actions(signal));
      return item;
    }));
    if (!signals.length) list.append(node('p', failed ? 'Could not check quotes. The next check runs automatically.'
      : checkedAt ? 'No covered call signal right now.' : 'Add a watched ticker, or hold 100 unlocked shares, to start.'));
    if (snoozed.size) list.append(button('Show ' + snoozed.size + ' snoozed today', () => { snoozed.clear(); render(); }, 'button-quiet'));
    if (result.notes.length) {
      const why = node('details'), items = node('ul');
      why.dataset.cc = 'notes';
      items.append(...result.notes.map(({ticker, text}) => node('li', ticker + ' · ' + text)));
      why.append(node('summary', 'Why other tickers are quiet'), items);
      list.append(why);
    }
    if (checkedAt) list.append(node('small', 'Checked ' + timeLabel(checkedAt)));
    for (const details of document.querySelectorAll('.cc-banner details, .cc-list details')) details.open = open.has(details.dataset.cc);
    if (focusLabel) [...focused.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === focusLabel)?.focus();
    const spoken = top ? 'Open covered call today: ' + signals.map(s => s.ticker).join(', ') : '';
    if (live.textContent !== spoken) live.textContent = spoken;
  }

  function chainReader(authorized, signal) {
    return (symbol, expiration) => loadChain({api, mode: authorized ? 'live' : 'paper', symbol, expiration, signal});
  }
  async function quotes(tickers, signal) {
    const rows = new Map();
    for (let i = 0; i < tickers.length; i += 16) {
      const tape = await api('market/tape?symbols=' + encodeURIComponent(tickers.slice(i, i + 16).join(',')), 'GET', signal);
      for (const q of tape.quotes ?? []) rows.set(q.symbol, {price: q.price, asOf: q.asOf,
        pctChange: q.pctChange ?? (q.previousClose > 0 ? (q.price / q.previousClose - 1) * 100 : null)});
    }
    return rows;
  }

  async function scan() {
    request?.abort();
    const {signal} = request = new AbortController();
    const {lots, authorized, live: signedIn} = context();
    scannedAt = Date.now();
    const rules = {...CC_RULES, ...settings};
    try {
      const found = await scanCcSignals({lots, watch: settings.watch, rules, signal, chain: chainReader(authorized, signal),
        quotes: tickers => quotes(tickers, signal),
        ivRanks: tickers => signedIn ? readIvRanks(tickers, signal, api) : Promise.resolve(new Map()),
        bars: async ticker => (await api('market/chart?symbol=' + encodeURIComponent(ticker) + '&interval=1d&range=6m', 'GET', signal)).bars});
      if (signal.aborted) return;
      result = found;
      failed = false;
      checkedAt = lots.length || settings.watch.length ? Date.now() : null;
      notify();
    } catch {
      if (signal.aborted) return;
      // Old signals would look current: drop them.
      result = {signals: [], notes: []};
      failed = true;
    }
    expire();
    render();
  }
  /** Contracts leave the screen when their quotes pass the freshness limit, even if the next scan stalls. */
  function expire() {
    clearTimeout(expiry);
    const deadlines = result.signals.flatMap(s => s.contracts.map(c => c.freshUntil)).filter(Number.isFinite);
    if (deadlines.length) expiry = setTimeout(() => {
      result = {...result, signals: result.signals.filter(s => s.contracts.every(c => !(c.freshUntil <= Date.now())))};
      expire();
      render();
    }, Math.max(0, Math.min(...deadlines) - Date.now()) + 50);
  }
  /** Signals from the old settings, session or holdings disappear at once. */
  function refresh() {
    request?.abort();
    clearTimeout(expiry);
    result = {signals: [], notes: []};
    checkedAt = null;
    failed = false;
    render();
    clearTimeout(queued);
    queued = setTimeout(scan, 300);
  }

  function notify() {
    if (!settings.browser || globalThis.Notification?.permission !== 'granted') return;
    for (const signal of active()) {
      if (notified.has(signal.ticker)) continue;
      try {
        const popup = new Notification('Open covered call today: ' + signal.ticker, {tag: 'cc-' + signal.ticker,
          body: [signal.reasons.join(' · '), contractText(signal.contracts[0]), sourceBadge(signal)].join('\n')});
        popup.onclick = () => { window.focus(); openPanel(); };
        notified.add(signal.ticker);
      } catch { return; /* Some mobile browsers only allow notifications from a service worker. */ }
    }
  }

  async function review(signal, contract, trigger) {
    trigger.disabled = true;
    const {authorized, lots} = context(), lot = signal.watch ? {ticker: signal.ticker, watch: true} : lots.find(l => l.ticker === signal.ticker);
    const controller = new AbortController();
    try {
      // Re-read the chain, so the drawer opens on a current quote or not at all.
      const chain = await chainReader(authorized, controller.signal)(signal.ticker, contract.expiration);
      const {contracts: fresh} = rankCalls([{...chain, calls: chain.calls.filter(c => c.strike === contract.strike)}], lot,
        {...CC_RULES, ...settings}, Date.now(), signal.ivRank);
      if (!fresh.length) throw Error();
      dialog.close();
      openReview(fresh[0]);
    } catch {
      live.textContent = signal.ticker + ' ' + contractText(contract) + ' no longer qualifies. Checking again.';
      void scan();
    } finally {
      trigger.disabled = false;
    }
  }

  async function readChannels() {
    channels.replaceChildren();
    if (!context().live) {
      channels.append(node('li', 'Sign in to see email, phone and webhook status.'));
      return;
    }
    try {
      const {data} = await api('alerts/status');
      channels.replaceChildren(...Object.entries(channelNames).map(([key, label]) => node('li', label + ' · ' + (data.channels[key] ? 'ready' : 'not configured'))),
        node('li', 'Background checks · ' + (data.background.cronSecret && data.background.tickers ? 'ready'
          : 'off (needs ' + [!data.background.cronSecret && 'CRON_SECRET', !data.background.tickers && 'ALERT_CC_TICKERS'].filter(Boolean).join(' and ') + ')')));
    } catch (error) {
      channels.replaceChildren(node('li', 'Channel status unavailable. ' + error.message));
    }
  }
  async function sendTest() {
    const parts = [];
    test.disabled = true;
    tested.textContent = 'Sending…';
    if (settings.browser && globalThis.Notification?.permission === 'granted') {
      try { new Notification('Options Lab test notification', {body: 'Covered call alerts can reach this browser.'}); parts.push('Browser: sent'); }
      catch { parts.push('Browser: not supported here'); }
    }
    if (context().live) {
      try {
        const {data} = await api('alerts/test', 'POST');
        for (const [key, label] of Object.entries(channelNames)) parts.push(label + ': ' + outcomes[data.channels[key]]);
      } catch (error) { parts.push(error.message); }
    } else parts.push('Sign in to test email, phone and webhook delivery.');
    tested.textContent = parts.join(' · ');
    test.disabled = false;
  }

  function fillForm() {
    watch.value = settings.watch.join(', ');
    for (const [key, input] of numbers) input.value = settings[key];
    belowBasis.checked = settings.belowBasis;
    browser.checked = settings.browser;
    saved.textContent = tested.textContent = '';
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const typed = watch.value.toUpperCase().split(/[\s,]+/).filter(Boolean), invalid = typed.filter(t => !tickerPattern.test(t));
    if (invalid.length || typed.length > MAX_WATCH) {
      saved.textContent = invalid.length ? 'Check these tickers: ' + invalid.join(', ') : 'Watch up to ' + MAX_WATCH + ' tickers.';
      return;
    }
    let note = 'Saved.';
    if (browser.checked && (!globalThis.Notification || await Notification.requestPermission() !== 'granted')) {
      browser.checked = false;
      note = 'Saved. Browser notifications are blocked in this browser.';
    }
    settings = ccSettings({watch: typed, belowBasis: belowBasis.checked, browser: browser.checked,
      ...Object.fromEntries(numbers.map(([key, input]) => [key, input.valueAsNumber]))});
    write(SETTINGS, settings);
    fillForm();
    saved.textContent = note;
    refresh();
  });
  function openPanel() {
    if (dialog.open) return;
    fillForm();
    render();
    dialog.showModal();
    void readChannels();
  }
  bell.addEventListener('click', openPanel);

  // A hidden tab keeps checking, slowly, only when browser notifications are on.
  setInterval(() => {
    if (Date.now() - scannedAt >= (document.hidden ? settings.browser ? HIDDEN_SCAN_MS : Infinity : SCAN_MS)) void scan();
  }, 10_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - scannedAt >= SCAN_MS) void scan(); });
  render();
  let known;
  /** Cheap to call on every sync: rescans only when the workspace, session or share lots changed. */
  function update() {
    const key = JSON.stringify(context());
    if (key === known) return;
    known = key;
    refresh();
  }
  return {update};
}
