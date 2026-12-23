import {userKey} from '../userScope.js';
import {node, money, timeLabel} from '../ui.js';
import {loadChain} from './chainData.js';
import {readIvRanks, radarRequests} from './wheelRadar.js';
import {marketDay} from './optionMath.js';
import {CC_RULES, MAX_WATCH, rankCalls, scanCcSignals, scoreLabel} from './ccSignals.js';
import {rowScoreButton} from './scoreBreakdown.js';

const SETTINGS = userKey('options-lab.cc-alerts'), SNOOZED = userKey('options-lab.cc-snoozed'), NOTIFIED = userKey('options-lab.cc-notified');
const SCAN_MS = 100_000, HIDDEN_SCAN_MS = 300_000;
const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
// [key, label, min, max, step]
const thresholds = [['greenDay','Min Green Day %',.5,20,.1],['nearDay','Near resistance, up at least (%)',.1,20,.1],
  ['ivRank','High IV Rank from',0,100,1],['ivDay','High IV, up at least (%)',.1,20,.1],
  ['minDelta','Min Delta',0,.30,.01],['maxDelta','Max Delta',.01,.30,.01],
  ['minDte','Min DTE',1,45,1],['maxDte','Max DTE',1,45,1]];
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
  const repairTicker = tickerPattern.test(raw?.repairTicker) ? raw.repairTicker : '';
  const premium = Number.isFinite(raw?.premium) && raw.premium > 0 ? raw.premium : 0;
  const settings = {browser: raw?.browser === true, belowBasis: Boolean(raw?.belowBasis === true && repairTicker && premium), repairTicker, premium,
    watch: [...new Set((Array.isArray(raw?.watch) ? raw.watch : []).filter(t => typeof t === 'string' && tickerPattern.test(t)))].slice(0, MAX_WATCH)};
  for (const [key,,min,max] of thresholds) {
    const value = raw?.[key];
    settings[key] = Number.isFinite(value) && value >= min && value <= max ? value : CC_RULES[key];
  }
  for (const [min,max] of [['minDelta','maxDelta'],['minDte','maxDte']]) {
    if (settings[min] > settings[max]) Object.assign(settings, {[min]: CC_RULES[min], [max]: CC_RULES[max]});
  }
  return settings;
}

/** A per-day ticker list, so "today" resets at midnight in New York. */
export function dailyTickers(key, clock = Date.now, storage = 'localStorage') {
  let memory = {};
  try { memory = JSON.parse(globalThis[storage].getItem(key)) ?? {}; } catch { /* Per-page fallback. */ }
  const today = () => memory.day === marketDay(clock()) && Array.isArray(memory.tickers) ? memory.tickers : [];
  function save(tickers) {
    memory = {day: marketDay(clock()), tickers};
    try { globalThis[storage].setItem(key, JSON.stringify(memory)); } catch { /* Per-page fallback. */ }
  }
  return {
    has: ticker => today().includes(ticker),
    add(ticker) { save([...new Set([...today(), ticker])]); },
    clear() { save([]); },
    get size() { return today().length; },
  };
}

// One corner notification per new batch. Repeated scans and reloads share the session record.
export function nextToast(signals, shown) {
  const fresh = signals.filter(s => !shown.has(s.ticker));
  for (const s of fresh) shown.add(s.ticker);
  return fresh[0];
}


const button = (text, action, className) => {
  const b = node('button', text, className);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
};
export const sourceBadge = signal => signal.practice ? 'Practice · Modeled' : signal.source === 'live' ? 'Live quotes' : 'Delayed quotes';
const contractText = c => (c.repair ? 'Repair call · ' : '') + money(c.strike) + ' call · ' + c.expiration + ' · ' + c.dte + ' DTE';
const contractStats = c => ['Bid ' + money(c.bid) + ' / Mid ' + money((c.bid + c.ask) / 2),
  (c.practice ? 'Modeled ' : '') + 'Δ ' + c.delta.toFixed(2), c.monthly.toFixed(2) + '% / 30d'];
const availability = s => s.watch ? 'Watchlist · needs 100 sh' : s.unlockedShares + ' unlocked sh · ' +
  s.capacity + (s.capacity === 1 ? ' contract' : ' contracts') + ' available';
const move = s => (s.pctChange > 0 ? '+' : '') + s.pctChange.toFixed(2) + '%';

/**
 * context() → {mode, lots, authorized, live}: `authorized` reads real chains, otherwise chains are modeled; `live` is the
 * signed-in session, which alone may read IV Rank and the delivery channels. canFill(row) is the Paper fill gate, null outside Paper.
 */
export function setupNotificationCenter({api, context, openReview, canFill, showOpportunities}) {
  const el = id => document.getElementById(id);
  const bell = el('cc-bell'), count = el('cc-count'), live = el('cc-live');
  const snoozed = dailyTickers(SNOOZED), notified = dailyTickers(NOTIFIED);
  const shown = dailyTickers('options-lab.cc-toast', Date.now, 'sessionStorage');
  const toast = node('aside', undefined, 'cc-toast');
  toast.hidden = true;
  toast.setAttribute('aria-label', 'New covered call opportunity');
  document.body.append(toast);
  let mode = 'preview', workspace, toastTimer;
  let settings = ccSettings(read(SETTINGS));
  let result = {signals: [], notes: []}, checkedAt = null, failed = false, request, expiry, queued, scannedAt = 0, scanning = false;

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
  const [belowBasis, belowBasisLabel] = checkbox('Repair Call · allow an underwater ticker down to adjusted break-even');
  const repairTicker = node('input'), premium = node('input'), repairFields = node('div', undefined, 'cc-thresholds');
  Object.assign(premium, {type: 'number', min: .01, step: .01});
  repairFields.append(field('Repair ticker', repairTicker), field('Net premium per share ($)', premium));
  belowBasis.onchange = () => {
    repairFields.hidden = !belowBasis.checked;
    premium.disabled = repairTicker.disabled = !belowBasis.checked;
  };

  const [browser, browserLabel] = checkbox('Browser notifications while Options Lab is open');
  const grid = node('div', undefined, 'cc-thresholds');
  grid.append(...numbers.map(([,, label]) => label));
  form.append(field('Watched CC Tickers', watch), grid, node('p','Strike ≥ Cost Basis by default. Repair calls are review only.'),
    belowBasisLabel, repairFields, browserLabel, node('button', 'Save settings', 'button-primary'), saved);
  const delivery = node('section', undefined, 'cc-delivery'), channels = node('ul'), tested = node('p', undefined, 'feedback');
  tested.setAttribute('role', 'status');
  const test = button('Send Test Notification', sendTest);
  delivery.append(node('h3', 'Background delivery'), channels, test, tested);
  dialog.append(heading, list, form, delivery);
  document.body.append(dialog);

  const active = () => result.signals.filter(s => s.freshUntil > Date.now() && !snoozed.has(s.ticker));
  function dismissToast() {
    clearTimeout(toastTimer);
    toast.hidden = true;
    toast.replaceChildren();
  }
  function jump(ticker) {
    dismissToast();
    dialog.close();
    showOpportunities(mode);
    requestAnimationFrame(() => {
      const target = [...workspace.querySelectorAll('article')].find(a => a.dataset.ticker === ticker) ?? workspace;
      target.focus({preventScroll: true});
      target.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start'});
    });
  }
  function showToast(signals) {
    if (!workspace || document.hidden || document.querySelector('dialog[open]')) return;
    const signal = nextToast(signals, shown);
    if (!signal) return;
    dismissToast();
    const c = signal.contracts[0];
    const date = new Date(c.expiration).toLocaleDateString('en-US', {month:'short',day:'numeric',timeZone:'UTC'});
    const controls = node('div', undefined, 'cc-actions');
    controls.append(button('View Opportunity', () => jump(signal.ticker), 'button-primary'), button('Dismiss', dismissToast));
    toast.dataset.ticker = signal.ticker;
    toast.replaceChildren(node('strong', 'Open Covered Call Today: ' + signal.ticker + ' (' + move(signal) + ')'),
      node('span', availability(signal) + ' · Best: ' + date + ' $' + c.strike + 'C'),
      node('small', sourceBadge(signal) + (signals.length > 1 ? ' · ' + signals.length + ' opportunities' : '')), controls);
    toast.hidden = false;
    toastTimer = setTimeout(dismissToast, 15_000);
  }
  function actions(signal) {
    const row = node('div', undefined, 'cc-actions');
    const label = mode === 'live' ? 'Review CC Ticket' : 'Review & Open CC';
    const open = button(label, () => review(signal, signal.contracts[0], open), 'button-primary');
    open.setAttribute('aria-label', label + ' for ' + signal.ticker);
    const snooze = button('Snooze Today', () => { snoozed.add(signal.ticker); render(); });
    snooze.setAttribute('aria-label', 'Snooze ' + signal.ticker + ' today');
    row.append(open, snooze, node('small', 'Quotes ' + timeLabel(signal.asOf)));
    return row;
  }
  function chips(contract, signal) {
    const row = node('span', undefined, 'cc-chips');
    const score = rowScoreButton({...contract, gateNote: signal.gateNote}, {side: 'CALL', text: 'Wheel Score ' + contract.v2.wheelScore});
    score.ariaLabel += ' for ' + signal.ticker + ' ' + contractText(contract); // Focus is restored by name after a scan.
    row.append(...contractStats(contract).map(text => node('span', text, 'chip')), score, node('span', 'Strict gate · ' + scoreLabel(contract.score), 'chip'));
    if (canFill({...contract, contracts: signal.capacity}) === false) row.append(node('span', 'Outside Paper fill limits · review only', 'chip impact-warning'));
    return row;
  }
  function summary(signal) {
    const top = node('div', undefined, 'cc-summary');
    const line = node('p', undefined, 'cc-reason');
    line.append(node('span', signal.verdict, 'cc-open'), node('strong', signal.ticker + ' ' + move(signal) + ' today'),
      node('span', signal.reasons.slice(1).join(' · ')));
    const badges = node('p', undefined, 'cc-chips');
    badges.append(node('span', availability(signal), 'cc-capacity'), node('span', sourceBadge(signal), 'badge'));
    if (signal.gateNote) badges.append(node('span', signal.gateNote, 'badge'));
    else if (signal.ivWarning) badges.append(node('span', 'IV Rank unavailable', 'badge'));
    const best = node('p', undefined, 'cc-best');
    best.append(node('strong', 'Best: ' + contractText(signal.contracts[0])), chips(signal.contracts[0], signal));
    top.append(line, badges, best);
    const alternates = signal.contracts.slice(1);
    if (alternates.length) {
      const details = node('details');
      details.dataset.cc = signal.ticker;
      details.append(node('summary', '+' + alternates.length + (alternates.length === 1 ? ' alternate' : ' alternates')));
      for (const contract of alternates) {
        const item = node('div', undefined, 'cc-alternate');
        const pick = button('Review', () => review(signal, contract, pick));
        pick.setAttribute('aria-label', 'Review ' + signal.ticker + ' ' + contractText(contract));
        item.append(node('span', contractText(contract)), chips(contract, signal), pick);
        details.append(item);
      }
      top.append(details);
    }
    return top;
  }

  function render() {
    const signals = active();
    count.hidden = !signals.length;
    count.textContent = signals.length;
    bell.setAttribute('aria-label', 'Covered call alerts, ' + signals.length + ' active');
    if (!signals.some(s => s.ticker === toast.dataset.ticker)) dismissToast();
    const open = new Set([...document.querySelectorAll('.cc-workspace details[open], .cc-list details[open]')].map(d => d.dataset.cc));
    const focused = [workspace, list].find(root => root?.contains(document.activeElement));
    const focusLabel = focused && document.activeElement.getAttribute('aria-label');
    const focusedDetails = focused && document.activeElement.closest('details')?.dataset.cc;
    const waiting = result.notes.filter(s => s.verdict === 'WAIT' && !snoozed.has(s.ticker));
    const quiet = result.notes.filter(s => !s.verdict && !snoozed.has(s.ticker) && (s.capacity || s.watch));
    const empty = failed ? 'Could not check quotes. The next check runs automatically.'
      : checkedAt ? 'No covered call signal right now.' : context().lots.length || settings.watch.length
        ? 'Checking today’s quotes…' : 'Own 100 shares, or add a ticker in the bell.';
    if (workspace) {
      const head = node('div', undefined, 'cc-heading');
      head.append(node('h2', 'Covered Call Opportunities · Today'), button('CC Watchlist', openPanel, 'button-quiet'));
      workspace.replaceChildren(head);
      for (const signal of signals) {
        const item = node('article', undefined, 'cc-opportunity');
        item.tabIndex = -1;
        item.dataset.ticker = signal.ticker;
        item.append(summary(signal), actions(signal));
        workspace.append(item);
      }
      if (waiting.length) {
        const group = node('details', undefined, 'cc-waiting');
        group.dataset.cc = 'waiting';
        group.append(node('summary', 'Waiting for green day (' + waiting.length + ')'));
        for (const s of waiting) {
          const row = node('div', undefined, 'cc-reason');
          row.append(node('span', 'WAIT', 'cc-wait'), node('strong', s.ticker), node('span', availability(s)),
            node('span', s.pctChange <= 0 ? 'Wait for a green day (' + move(s) + ' today)' : s.text));
          group.append(row);
        }
        workspace.append(group);
      }
      for (const s of quiet) workspace.append(node('p', s.ticker + ' · ' + availability(s) + ' · ' + s.text, 'cc-quiet'));
      if (!signals.length && !waiting.length && !quiet.length) workspace.append(node('p', empty, 'cc-quiet'));
    }
    list.replaceChildren(...signals.map(signal => {
      const item = node('article', undefined, 'cc-item');
      item.append(node('strong', signal.ticker + ' ' + move(signal) + ' · ' + availability(signal)),
        node('span', contractText(signal.contracts[0]) + ' · ' + sourceBadge(signal)), button('View Opportunity', () => jump(signal.ticker)));
      return item;
    }));
    if (!signals.length) list.append(node('p', empty));
    if (snoozed.size) list.append(button('Show ' + snoozed.size + ' snoozed today', () => { snoozed.clear(); render(); }, 'button-quiet'));
    if (result.notes.length) {
      const why = node('details'), items = node('ul');
      why.dataset.cc = 'notes';
      items.append(...result.notes.map(({ticker, text}) => node('li', ticker + ' · ' + text)));
      why.append(node('summary', 'Why other tickers are quiet'), items);
      list.append(why);
    }
    if (checkedAt) list.append(node('small', 'Checked ' + timeLabel(checkedAt)));
    for (const details of document.querySelectorAll('.cc-workspace details, .cc-list details')) {
      details.open = open.has(details.dataset.cc);
      if (focusedDetails === details.dataset.cc && !focusLabel) details.querySelector('summary').focus({preventScroll:true});
    }
    if (focusLabel) [...focused.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === focusLabel)?.focus({preventScroll:true});
    const spoken = signals.length ? 'Open covered call today: ' + signals.map(s => s.ticker).join(', ') : '';
    if (live.textContent !== spoken) live.textContent = spoken;
    showToast(signals);
  }

  function chainReader(authorized, signal) {
    return (symbol, expiration) => loadChain({api, mode: authorized ? 'live' : 'paper', symbol, expiration, signal});
  }
  async function quotes(tickers, signal) {
    const rows = new Map();
    for (let i = 0; i < tickers.length; i += 16) {
      const tape = await api('market/tape?symbols=' + encodeURIComponent(tickers.slice(i, i + 16).join(',')), 'GET', signal)
        .catch(() => { signal.throwIfAborted(); return {}; });
      for (const q of tape.quotes ?? []) rows.set(q.symbol, {price: q.price, asOf: q.asOf, dataSource: q.dataSource ?? tape.dataSource,
        pctChange: q.pctChange ?? (q.previousClose > 0 ? (q.price / q.previousClose - 1) * 100 : null)});
    }
    return rows;
  }

  async function scan() {
    if (!workspace || scanning) return;
    request?.abort();
    const {signal} = request = new AbortController();
    scanning = true;
    const {lots, authorized, live: signedIn, pins = []} = context();
    const watchlist = [...new Set([...settings.watch,...pins])];
    scannedAt = Date.now();
    const rules = {...CC_RULES, ...settings};
    try {
      const read = chainReader(authorized, signal), retry = radarRequests(signal);
      const found = await scanCcSignals({lots, watch: watchlist, rules, signal, chain: (...args) => retry(() => read(...args)),
        quotes: tickers => quotes(tickers, signal),
        ivRanks: (tickers, marks) => signedIn ? readIvRanks(tickers, signal, api, undefined, marks) : Promise.resolve(new Map()),
        bars: async ticker => (await api('market/chart?symbol=' + encodeURIComponent(ticker) + '&interval=1d&range=6m', 'GET', signal)).bars});
      if (signal.aborted) return;
      result = found;
      failed = false;
      checkedAt = lots.length || watchlist.length ? Date.now() : null;
      notify();
    } catch {
      if (signal.aborted) return;
      // Old signals would look current: drop them.
      result = {signals: [], notes: []};
      failed = true;
    }
    scanning = false;
    expire();
    render();
  }
  /** Contracts leave the screen when their quotes pass the freshness limit, even if the next scan stalls. */
  function expire() {
    clearTimeout(expiry);
    const deadlines = result.signals.map(s => s.freshUntil);
    if (deadlines.length) expiry = setTimeout(() => {
      result = {...result, signals: result.signals.filter(s => s.freshUntil > Date.now())};
      expire();
      render();
    }, Math.max(0, Math.min(...deadlines) - Date.now()) + 50);
  }
  /** Signals from the old settings, session or holdings disappear at once. */
  function refresh() {
    request?.abort();
    scanning = false;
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
    const current = request.signal;
    try {
      const chain = await chainReader(context().authorized, current)(signal.ticker, contract.expiration);
      if (current.aborted || !active().includes(signal)) return;
      const lot = signal.watch ? {ticker: signal.ticker, watch: true} : context().lots.find(l => l.ticker === signal.ticker);
      if (!lot || (!signal.watch && lot.capacity !== signal.capacity) || chain.provider !== contract.provider ||
          chain.dataSource !== contract.source || chain.marketState === 'closed') throw Error();
      const {contracts: fresh} = rankCalls([{...chain, calls: chain.calls.filter(c => c.strike === contract.strike)}], lot,
        {...CC_RULES, ...settings}, Date.now(), signal.ivRank);
      if (!fresh.length || fresh[0].expiration !== contract.expiration) throw Error();
      dialog.close();
      dismissToast();
      openReview({...fresh[0], contracts: signal.capacity || 1, watch: signal.watch,
        liveShares: mode === 'live' ? lot.shares : undefined,
        reviewOnly: mode === 'live' || signal.watch || Boolean(fresh[0].repair)});
    } catch {
      if (current.aborted) return;
      live.textContent = signal.ticker + ' ' + contractText(contract) + ' no longer qualifies. Checking again.';
      void scan();
    } finally {
      trigger.disabled = false;
    }
  }

  async function readChannels() {
    channels.replaceChildren();
    if (!context().live) {
      channels.append(node('li', 'Email, phone and webhook alerts belong to the Live workspace.'));
      return;
    }
    try {
      const {data} = await api('alerts/status');
      channels.replaceChildren(...Object.entries(channelNames).map(([key, label]) => node('li', label + ' · ' + (data.channels[key] ? 'ready' : 'not configured'))),
        node('li', 'Background checks · ' + (data.background.cronSecret && data.background.tickers && data.background.greeksFeed !== false ? 'configured (Preview needs an external scheduler)'
          : 'off (needs ' + [!data.background.cronSecret && 'CRON_SECRET', !data.background.tickers && 'ALERT_CC_TICKERS',
            data.background.greeksFeed === false && 'an option feed with Greeks, such as a Tradier key'].filter(Boolean).join(' and ') + ')')));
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
    }
    tested.textContent = parts.join(' · ');
    test.disabled = false;
  }

  function fillForm() {
    watch.value = settings.watch.join(', ');
    for (const [key, input] of numbers) input.value = settings[key];
    belowBasis.checked = settings.belowBasis;
    repairTicker.value = settings.repairTicker;
    premium.value = settings.premium || '';
    belowBasis.onchange();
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
    const values = Object.fromEntries(numbers.map(([key, input]) => [key, input.valueAsNumber]));
    if (values.minDelta > values.maxDelta || values.minDte > values.maxDte) {
      saved.textContent = 'Keep each minimum at or below its maximum.';
      return;
    }
    const ticker = repairTicker.value.trim().toUpperCase();
    if (belowBasis.checked && (!tickerPattern.test(ticker) || !(premium.valueAsNumber > 0))) {
      saved.textContent = 'Enter the repair ticker and your net premium per share.';
      return;
    }
    let note = 'Saved.';
    if (browser.checked && (!globalThis.Notification || await Notification.requestPermission() !== 'granted')) {
      browser.checked = false;
      note = 'Saved. Browser notifications are blocked in this browser.';
    }
    settings = ccSettings({watch: typed, belowBasis: belowBasis.checked, browser: browser.checked,
      repairTicker: ticker, premium: premium.valueAsNumber, ...values});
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
  document.addEventListener('close', () => showToast(active()), true);

  // A hidden tab keeps checking, slowly, only when browser notifications are on.
  setInterval(() => {
    if (Date.now() - scannedAt >= (document.hidden ? settings.browser ? HIDDEN_SCAN_MS : Infinity : SCAN_MS)) void scan();
  }, 10_000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (Date.now() - scannedAt >= SCAN_MS) void scan();
    else render();
  });
  render();
  let known;
  /** Cheap to call on every sync: rescans only when the workspace, session or share lots changed. */
  function update() {
    const next = context().mode;
    if (mode !== next) {
      workspace?.replaceChildren();
      mode = next;
      workspace = el(mode + '-cc');
    }
    const key = JSON.stringify(context());
    if (key === known) return;
    known = key;
    refresh();
  }
  return {update};
}
