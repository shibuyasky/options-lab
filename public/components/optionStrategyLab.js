import {readPrefs, savePrefs} from '../builderPrefs.js';
import {preferredStrikeLimit, strikePills, windowLabel} from './strikeWindow.js';
import {latestRequest} from '../lib/safeFetch.js';
import {cardDetails, decisionPanel} from '../contractReview.js';
import {setupWheelTerminal} from './wheelTerminal.js';
import {wheelDecision, closingComparison, isLastClose, finderHorizon, scanWheelDates, toggleWeek, withFreshChain} from './wheelSearch.js';
import {parseWatchlist, radarRank, radarRequests, readIvRanks, scanRadar} from './wheelRadar.js';
import {confirmAction, dateLabel, feedback, node, timeLabel} from '../ui.js';
import {rowScoreButton} from './scoreBreakdown.js';
import {chainIv, contractKey, expectedMove, findContract, loadChain, makeLeg, quotedPrice} from './chainData.js';
import {chainSource, expirationPills, renderChainTable, usd} from './optionChainTable.js';
import {calendarDays, expiryDays, marketDay, quotesFresh} from './optionMath.js';
import {setupPayoffChart} from './payoffChart.js';
import {loadDirectory, symbolName, tickerForm} from '../tickerSuggest.js';
import {analyzeStrategy} from './strategyAnalytics.js';
import {presets, selectPreset} from './strategyPresets.js';
import {renderLegs, renderMetrics} from './strategyTray.js';

const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
const dayMs = 86_400_000;
const quoteTtl = 30_000;
const maxLegs = 20;

export function setupOptionStrategyLab(root, {api, onSymbol, onStage, referenceSpot, paperDesk, shortCalls, onInspect = () => {}, availableCash = () => null, holding = () => null, openChart, account}) {
  const read = id => root.querySelector('#lab-' + id);
  const ladder = read('ladder'), expiry = read('expirations'), presetBar = read('presets');
  const sheet=read('sheet'), chainPanel=ladder.closest('.lab-chain');
  const expand=read('expand'), collapse=read('collapse');
  // Move the existing ladder so the sheet keeps selection, expiry, quote updates and keyboard bindings.
  expand.onclick = () => {
    sheet.append(chainPanel);
    expand.hidden=true;
    collapse.hidden=false;
    sheet.showModal();
    table?.center();
  };
  collapse.onclick = () => sheet.close();
  sheet.onclose = () => {
    sheet.after(chainPanel);
    expand.hidden=false;
    collapse.hidden=true;
    expand.focus({preventScroll:true});
  };
  matchMedia('(max-width: 767px)').addEventListener('change',()=>sheet.close());
  window.addEventListener('hashchange',()=>sheet.close());
  function selectChainSide(kind) {
    ladder.dataset.kind = kind;
    for (const button of read('side').children) button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
  }
  for (const button of read('side').children) button.onclick = () => selectChainSide(button.dataset.kind);
  const stage = read('stage'), status = read('status'), strategyStatus = read('strategy-status');
  const date = read('target-date'), iv = read('iv-shift'), stockToggle = read('stock-toggle');
  const drawChart = setupPayoffChart(read('chart'), read('tooltip'), read('chart-placeholder'));
  const drafts = new Map();
  const prefs = readPrefs();
  let mode = 'preview', symbol = prefs.ticker ?? 'SPY', opened = false, sampleAvailable = true;
  read('symbol').value = symbol;
  read('symbol-label').textContent = symbol;
  const selections = latestRequest();
  let chain, table, analytics, context, nextId = 0, refreshError = false, requestedPreset, requestedExpiry, followed;
  const renderWheel = setupWheelTerminal(root, inspectWheel, shortCalls, openReview, {onWeek: pickWeek, openChart, account});
  // Live is review only: the drawer can never confirm a fill from here.
  function openReview(row) {
    const lot = mode === 'live' ? holding(row.ticker) : null;
    paperDesk.openReview(mode === 'live' ? {...row, reviewOnly: true, liveShares: lot?.shares, heldBasis: lot?.basis,
      needsCoverage: row.kind === 'CALL' && !(lot?.capacity > 0)} : row);
  }
  const syncHolding = () => renderWheel.setHolding(mode === 'live' ? holding(symbol) : null);
  const horizonField = root.querySelector('#wheel-horizon');
  const horizonBadge = root.querySelector('#wheel-horizon-badge');
  const main = root.closest('main');
  // A saved DTE preset is restored only if the page still offers it.
  if (prefs.dtePreset && [...horizonField.options].some(o => Number(o.value) === prefs.dtePreset)) horizonField.value = String(prefs.dtePreset);
  let horizon = finderHorizon(Number(horizonField.value)), week = null;
  if (horizon !== 45) { horizonBadge.hidden = false; horizonBadge.textContent = 'Custom horizon · 0–' + horizon + ' DTE'; }
  let draft = newDraft();

  function newDraft() {
    return {legs: [], stock: {shares: 0, basis: 0}, chains: new Map(), expiration: null, preset: null, pending: new Map()};
  }

  const presetButtons = presets.map(([key, label]) => {
    const button = node('button', label);
    button.type = 'button';
    button.addEventListener('click', () => applyPreset(key));
    return {key, button};
  });
  presetBar.append(...presetButtons.map(({button}) => button));

  function allDates() {
    const known = new Map(chain?.expirations.map(item => [item.date, item]) ?? []);
    for (const [key, snapshot] of draft.chains) {
      const item = snapshot.expirations.find(expiration => expiration.date === key);
      if (item && (!known.has(key) || item.iv != null)) known.set(key, {...known.get(key), ...item});
    }
    return [...known.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  function updateSliders() {
    const days = analytics?.firstDays ?? 0;
    const remaining = days * Number(date.value) / 100;
    const elapsed = days - remaining;
    const shift = Number(iv.value);
    const earliest = analytics && draft.chains.get(analytics.firstExpiry);
    const now = Date.parse(earliest?.retrievedAt ?? chain?.retrievedAt);
    const target = analytics ? (remaining === 0 ? analytics.firstExpiry : marketDay(now + elapsed * dayMs)) : null;
    const targetLabel = target ? dateLabel(target) + ' · ' + (remaining < 1 && remaining > 0 ? remaining.toFixed(2) : remaining.toFixed(1)) + ' DTE' : '—';
    const ivLabel = (shift > 0 ? '+' : '') + shift.toFixed(1) + ' pts';
    read('target-value').textContent = targetLabel;
    read('iv-value').textContent = ivLabel;
    date.setAttribute('aria-valuetext', targetLabel);
    iv.setAttribute('aria-valuetext', ivLabel);
    date.disabled = iv.disabled = !analytics?.theoretical;
    read('theory-label').textContent = elapsed > .0001 ? 'Target date' : 'T+0 theoretical';
    const first = allDates().find(item => item.date === analytics?.firstExpiry);
    const move = expectedMove(chain?.spot, first?.iv ?? (chain && chainIv(chain)), days);
    drawChart(analytics, chain?.spot, move, elapsed, shift);
  }

  function singleSell() {
    const [leg] = draft.legs;
    return draft.legs.length === 1 && leg.side === 'sell' && leg.qty === 1 && !draft.pending.size &&
      leg.bid > 0 && draft.chains.has(leg.expiration) ? leg : null;
  }
  read('review').onclick = () => {
    const leg = singleSell();
    if (!leg) return;
    const snapshot = draft.chains.get(leg.expiration);
    const decision = isLastClose(snapshot) ? closingComparison([snapshot],leg.kind) : wheelDecision([snapshot],leg.kind);
    const row = decision.rows.find(r => contractKey(r) === contractKey(leg));
    if (row && row.bid > 0) openReview(row);
    else feedback(strategyStatus,'This quote is unavailable. Refresh the chain.', 'error');
  };

  function updateAnalytics() {
    read('review').hidden = !singleSell();
    const first = [...draft.legs].sort((a, b) => a.days - b.days)[0];
    const firstChain = draft.chains.get(first?.expiration) ?? chain;
    analytics = chain && analyzeStrategy(draft.legs, draft.stock, chain.spot, firstChain && chainIv(firstChain));
    renderMetrics(read('metrics'), analytics);
    read('valuation').textContent = analytics?.mixed ?
      'First expiry ' + dateLabel(analytics.firstExpiry) + '. Later legs retain theoretical value.' :
      analytics ? 'Expiration ' + dateLabel(analytics.firstExpiry) : '';
    read('chart-model').textContent = analytics && !analytics.theoretical ?
      'Theoretical curve needs implied volatility for every leg.' : 'European pricing · 100 shares per contract · 4% risk-free rate · Excludes fees and dividends';
    stage.disabled = !analytics || draft.pending.size > 0 || chain?.dataSource === 'close';
    updateSliders();
  }

  function renderTray() {
    const dates = allDates();
    for (const {key, button} of presetButtons) {
      button.disabled = !chain;
      button.setAttribute('aria-pressed', String(draft.preset === key));
    }
    renderLegs(read('legs'), draft.legs, dates, draft.chains, draft.pending, editLeg, removeLeg);
    read('leg-count').textContent = draft.legs.length + (draft.legs.length === 1 ? ' leg' : ' legs');
    read('legs-empty').hidden = draft.legs.length > 0;
    read('clear').disabled = !draft.legs.length && !draft.stock.shares;
    stockToggle.disabled = !chain;
    stockToggle.textContent = draft.stock.shares ? 'Remove shares' : 'Add shares';
    read('stock-fields').hidden = !draft.stock.shares;
    read('stock-shares').value = draft.stock.shares;
    read('stock-basis').value = draft.stock.basis;
    table?.sync(draft.legs);
    updateAnalytics();
  }

  function renderFinder() {
    const scan = context?.wheelScan;
    renderWheel(chain, scan ? {...scan, horizon, week} : null);
  }

  function renderExpirations() {
    const finder = mode === 'live' || main?.dataset.stack !== 'chain';
    const dates = finder ? (context?.calendar ?? chain?.expirations ?? []).filter(item => {
      const days = calendarDays(item.date, Date.now());
      return days >= 0 && days <= horizon;
    }) : allDates();
    expirationPills(expiry, dates, finder ? week : chain?.expiration, chain?.spot, chain && chainIv(chain), date => {
      if (!finder) return void pickExpiration(date);
      pickWeek(toggleWeek(week, date));
    }, finder);
  }
  function pickWeek(date) {
    week = date;
    renderExpirations();
    renderFinder();
    if (week) void pickExpiration(week, Boolean(context.wheelScan?.missing?.includes(week)));
    else if (root.dataset.loading && chain) {
      selections.cancel();
      requestedExpiry = chain.expiration;
      clearLoading();
      feedback(status);
    }
  }
  root.addEventListener('viewchange', () => table?.center());
  main?.addEventListener('stackchange', renderExpirations);
  main?.addEventListener('stackchange', () => { if (opened) followTicket(); });
  horizonField.addEventListener('change', () => {
    horizon = finderHorizon(Number(horizonField.value));
    savePrefs({dtePreset: Number(horizonField.value)});
    horizonBadge.hidden = horizon === 45;
    horizonBadge.textContent = horizonBadge.hidden ? '' : 'Custom horizon · 0–' + horizon + ' DTE';
    week = null;
    if (!context) return;
    context.discovery?.controller.abort();
    context.discovery = null;
    context.wheelScan = {loading:true};
    renderExpirations();
    renderFinder();
    void pickExpiration(null, false, {resize:true});
  });

  // The company name appears once the symbol directory (or a search answer) knows it. CSS spaces it: a "·" would lead a wrapped line.
  function showCompany() {
    const shown = symbol, name = symbolName(shown);
    read('company').textContent = name;
    if (!name) void loadDirectory().then(() => { if (symbol === shown && symbolName(shown)) read('company').textContent = symbolName(shown); });
  }

  // silent: a background refresh. Keep the ladder where the user scrolled it and never re-center.
  function renderMarket({silent = false} = {}) {
    const keep = silent && !ladder.hidden ? {top: ladder.scrollTop, left: ladder.scrollLeft, y: window.scrollY,
      focus: ladder.contains(document.activeElement) ? document.activeElement.dataset : null} : null;
    renderFinder();
    read('symbol-label').textContent = symbol;
    showCompany();
    read('spot').textContent = chain ? usd(chain.spot) : '—';
    const active = chain?.expirations.find(item => item.date === chain.expiration);
    const atmIv = active?.iv ?? (chain && chainIv(chain));
    const move = expectedMove(chain?.spot, atmIv, chain?.days);
    read('iv').textContent = atmIv > 0 ? (atmIv * 100).toFixed(1) + '%' : '—';
    read('move').textContent = move === null ? '—' : '±' + usd(move);
    read('chain-date').textContent = active ? symbol + ' · ' + dateLabel(active.date) + ' · ' + Math.max(0, calendarDays(active.date, Date.now())) + ' DTE' : 'Choose an expiration';
    read('source').textContent = chain ? chainSource(chain) : 'Option quotes';
    read('source').dataset.source = chain?.dataSource ?? '';
    renderExpirations();
    read('ladder-empty').hidden = Boolean(chain);
    ladder.hidden = !chain;
    read('center').disabled = !chain;
    const limit = preferredStrikeLimit();
    const ticket = paperDesk.review.selectedContract;
    table = chain ? renderChainTable(ladder, chain, move, toggleQuote, limit,
      ticket?.ticker === symbol && ticket.expiration === chain.expiration ? ticket : null) : null;
    read('strike-window').replaceChildren(...(table ? [strikePills(limit, () => renderMarket()),
      node('span', windowLabel(table.span), 'lab-strike-count')] : []));
    if (!chain) ladder.replaceChildren();
    if (keep && table) {
      ladder.scrollTop = keep.top;
      ladder.scrollLeft = keep.left;
      if (Math.abs(window.scrollY - keep.y) > 1) window.scrollTo({top: keep.y, behavior: 'instant'});
      if (keep.focus?.key) [...ladder.querySelectorAll('.lab-quote')].find(button =>
        button.dataset.key === keep.focus.key && button.dataset.side === keep.focus.side)?.focus({preventScroll: true});
    } else table?.reveal();
    renderTray();
  }

  function setUpdating(on) {
    const pill = read('source');
    if (on) { pill.dataset.updating = 'true'; pill.setAttribute('aria-busy', 'true'); }
    else { delete pill.dataset.updating; pill.removeAttribute('aria-busy'); }
  }

  async function getChain(expiration, force = false, selection) {
    const session = context;
    const key = expiration ?? '';
    const cached = session.cache?.get(key);
    if (!force && cached && quotesFresh(cached, Date.now()) && Date.now() - Date.parse(cached.retrievedAt) < quoteTtl && expiryDays(cached.expiration, Date.now()) > 0) return cached;
    // Discovery and draft legs can share a read. A user selection owns its cancellation.
    if (!selection && session.inFlight.has(key)) return session.inFlight.get(key);
    const current = draft;
    const signal = AbortSignal.any([selection?.signal ?? session.controller.signal, AbortSignal.timeout(30_000)]);
    const pending = loadChain({api, mode:session.reported ? 'live' : mode, symbol, expiration, referenceSpot: session.spot, signal}).then(data => {
      signal.throwIfAborted();
      const existing = session.cache?.get(data.expiration);
      if (!existing || Date.parse(existing.retrievedAt) <= Date.parse(data.retrievedAt)) {
        current.chains.set(data.expiration, data);
        session.cache ??= new Map();
        session.cache.set(key, data);
        session.cache.set(data.expiration, data);
      }
      return data;
    }).finally(() => { if (!selection) session.inFlight.delete(key); });
    if (!selection) session.inFlight.set(key, pending);
    return pending;
  }

  async function pickExpiration(expiration, force = false, {silent = false, resize = false} = {}) {
    const call = selections.start(context.controller.signal);
    if (!force && chain?.expiration === expiration && chain) {
      if (root.dataset.loading) {
        clearLoading();
        feedback(status);
        requestedExpiry = expiration;
      }
      return call;
    }
    requestedExpiry = expiration;
    const wasStarter = draft.preset !== null && draft.starter === draft.preset;
    root.dataset.loading = 'true';
    // A background refresh keeps everything on screen and only marks the source pill as updating.
    // Quotes already past the freshness limit get the normal loading state, never a quiet "Updating…".
    silent &&= quotesFresh(chain, Date.now());
    if (silent) setUpdating(true);
    else {
      ladder.setAttribute('aria-busy', 'true');
      feedback(status, 'Loading option quotes…', 'loading');
    }
    if (!chain) renderWheel(null, {loading:true});
    try {
      const snapshot = await getChain(expiration, force, call);
      if (!call.current()) return;
      chain = snapshot;
      const session = context;
      // A kept scan gets this expiration's fresh chain now, so rankings are never a refresh behind.
      // A chain from another feed cannot be mixed in: drop the scan and rescan.
      const swapped = withFreshChain(session.wheelScan, snapshot);
      if (swapped !== session.wheelScan) {
        session.wheelScan = swapped ?? {loading:true};
        if (!swapped) session.discovery = null;
      }
      // Delayed quotes change slowly: a background refresh rescans every expiration every 5 minutes, not every minute.
      // The selected expiration still refreshes each minute through withFreshChain. Live feeds keep 30 s (picks expire in 2 min).
      const rescanAfter = silent && snapshot.dataSource === 'delayed' ? 300_000 : quoteTtl;
      if (!session.discovery || Date.now() - session.discovery.started > rescanAfter && !session.discovery.pending) {
        const discovery = {started:Date.now(),pending:true,controller:new AbortController(),horizon};
        const scanSignal = AbortSignal.any([session.controller.signal,discovery.controller.signal]);
        session.discovery = discovery;
        // On a background refresh keep the last completed scan visible until the new one lands.
        if (!(silent && session.wheelScan?.chains)) session.wheelScan = {loading:true};
        // A request for one expiration can return a shortened calendar. Discover all dates first.
        void (async () => {
          let result;
          try {
            const first = expiration && snapshot.provider !== 'Robinhood' ? await getChain(null, true) : snapshot;
            scanSignal.throwIfAborted();
            session.calendar = first.expirations;
            renderExpirations();
            // Get the regime before fan-out. Reuse it across quick horizon changes.
            const info = {earnings:{date:null,status:'unavailable'}};
            if (resize && session.overview && Date.now() - session.overview.at < quoteTtl) {
              Object.assign(info, session.overview.info);
            } else if (mode === 'live') {
              try {
                const quote = (await api('market/overview?includeClosed=true&symbols=' + encodeURIComponent(snapshot.symbol), 'GET', scanSignal)).quotes?.[0];
                scanSignal.throwIfAborted();
                if (quote?.symbol === snapshot.symbol) {
                  info.earnings = quote.earnings ?? info.earnings;
                  info.exDividend = quote.exDividend;
                  const {ivRank, ivPercentile, iv30, hv30, ivHistoryDays, analyticsSource} = quote;
                  info.volatility = {ivRank, ivPercentile, iv30, hv30, ivHistoryDays, analyticsSource};
                  session.overview = {at:Date.now(),info};
                }
              } catch (error) {
                scanSignal.throwIfAborted();
                if (error.status === 429) throw error;
              }
            }
            result = await scanWheelDates(first, date => date === snapshot.expiration ? snapshot : getChain(date, !resize), scanSignal, discovery.horizon);
            Object.assign(result, info);
          } catch (error) {
            if (scanSignal.aborted || error?.name === 'AbortError') return;
            result = {error:true,limited:error.status === 429};
          }
          finally { discovery.pending = false; }
          if (context === session && session.discovery === discovery && !session.controller.signal.aborted) {
            // A refresh that landed while this scan ran is newer than the chain the scan captured.
            session.wheelScan = withFreshChain(result, chain) ?? {error:true};
            if (session.wheelScan.error) session.discovery = null;
            renderFinder();
            renderExpirations();
          }
        })();
      }
      draft.expiration = chain.expiration;
      // Every leg uses the same valuation timestamp even if its entry quotes came from another snapshot.
      const now = Date.parse(chain.retrievedAt);
      draft.legs = draft.legs.map(leg => ({...leg, days: expiryDays(leg.expiration, now)}));
      renderMarket({silent});
      // A background refresh only clears its own earlier failure, never an unrelated message.
      if (!silent || refreshError) feedback(status);
      refreshError = false;
      const starter = !requestedPreset || wasStarter;
      const selected = requestedPreset ?? (sampleAvailable && !draft.legs.length ? 'iron-condor' : null);
      requestedPreset = null;
      sampleAvailable = false;
      if (selected) {
        applyPreset(selected);
        if (starter) draft.starter = draft.preset;
      }
      return call;
    } catch (error) {
      if (call.ignore(error)) {
        if (call.current() && !silent) feedback(status);
        return;
      }
      // Keep quotes only if they stay fresh until the next 60-second refresh; otherwise clear them as before.
      if (silent && quotesFresh(chain, Date.now(), 60_000)) {
        refreshError = true;
        feedback(status, 'Background refresh failed: ' + error.message + ' Quotes shown were fetched at ' + timeLabel(chain.retrievedAt) + '.', 'error');
      } else {
        // Practice chains can fail too (no real spot), so never leave another ticker's chain on screen.
        {
          chain=null;
          context.discovery=null;
          context.wheelScan={failure:error.message};
          renderMarket();
        }
        feedback(status, error.message, 'error');
      }
    } finally {
      if (call.current()) clearLoading();
    }
  }

  function clearLoading() {
    delete root.dataset.loading;
    ladder.setAttribute('aria-busy', 'false');
    setUpdating(false);
  }

  function resetContext() {
    week = null;
    context?.controller.abort();
    selections.cancel();
    draft.pending.clear();
    chain = null;
    requestedExpiry = requestedPreset = null;
    context = {controller: new AbortController(), inFlight: new Map(), spot: referenceSpot(symbol)};
    clearLoading();
    feedback(status);
    feedback(strategyStatus);
    date.value = 100;
    iv.value = 0;
  }

  function setSymbol(next) {
    if (next === symbol) {
      if (opened && !root.dataset.loading) read('refresh').click();
      return;
    }
    paperDesk.review.clear();
    resetContext();
    renderWheel.resetBasis();
    symbol = next;
    savePrefs({ticker: symbol});
    read('symbol').value = symbol;
    if (!drafts.has(symbol)) drafts.set(symbol, newDraft());
    draft = drafts.get(symbol);
    context.spot = referenceSpot(symbol);
    syncHolding();
    if (opened) {
      renderMarket();
      void pickExpiration(draft.expiration, true);
    }
  }

  // Wheel Radar: rank in-target puts across a watchlist. Analysis only; picks expire with their 2-minute quote window.
  const radarForm = root.querySelector('#wheel-radar-form'), radarStatus = root.querySelector('#wheel-radar-status');
  const radarResults = root.querySelector('#wheel-radar-results');
  let radarScan, radarTimer, notes = [];
  const radarText = {pick: 'In target · live quote', none: 'No contract in target', stale: 'Not ranked · needs live quotes under 2 minutes old',
    error: 'Not ranked · quotes unavailable', partial: 'Not ranked · some expirations did not load',
    limited: 'Not ranked · rate limited, scan again shortly'};
  function stopRadar() {
    radarScan?.abort();
    clearTimeout(radarTimer);
  }
  function renderRadar(results) {
    clearTimeout(radarTimer);
    const now = Date.now(), ranked = radarRank(results, now);
    const table = node('table');
    table.append(node('caption', 'Wheel Radar: cash-secured puts by 30-day yield'));
    const head = node('tr');
    for (const label of ['Ticker', 'Put', 'Expiration', '30-day yield', '|Δ|', 'Wheel Score', 'Status']) head.append(Object.assign(node('th', label), {scope: 'col'}));
    table.append(node('thead'), node('tbody'));
    table.tHead.append(head);
    for (const item of ranked) {
      const row = item.row;
      const cells = [item.ticker, row ? usd(row.strike) : '—', row ? dateLabel(row.expiration) : '—',
        row ? row.monthly.toFixed(2) + '%' : '—', row ? Math.abs(row.delta).toFixed(2) : '—', row ? rowScoreButton(row) : '—',
        item.status === 'gated' ? 'No pick · ' + item.note : radarText[item.status] + (item.note ? ' · ' + item.note : '')];
      const tr = node('tr');
      tr.dataset.status = item.status;
      cells.forEach((value, i) => {
        const cell = node(i ? 'td' : 'th');
        cell.append(value);
        if (!i) cell.scope = 'row';
        if (i >= 3 && i <= 5) cell.dataset.align = 'number';
        tr.append(cell);
      });
      if (row) {
        const action = node('button','Review trade','button-primary');
        action.type = 'button';
        action.onclick = () => paperDesk.openReview(row);
        const details = node('details');
        details.append(node('summary','Metrics'),decisionPanel(row),cardDetails(row));
        tr.lastElementChild.append(node('span','Live · '+row.dte+' DTE · Credit '+usd(row.bid*100)+' · Reserve '+usd(row.strike*100)+
          ' · Δ '+row.delta.toFixed(3),'review-mobile'),details,action);
      }
      table.tBodies[0].append(tr);
    }
    radarResults.className = 'table-scroll';
    radarResults.replaceChildren(table);
    const picks = ranked.filter(item => item.status === 'pick').length;
    feedback(radarStatus, [`${picks} of ${ranked.length} tickers have an in-target put.`, ...notes].join(' '), 'success');
    // Re-rank when the earliest pick's quote leaves the 2-minute window, so a stale pick never stays on screen.
    const expires = Math.min(...ranked.filter(item => item.status === 'pick').map(item => item.row.freshUntil));
    if (Number.isFinite(expires)) radarTimer = setTimeout(() => renderRadar(results), Math.max(0, expires - Date.now()));
  }
  function revealRadar() {
    if (matchMedia('(width < 640px)').matches) radarResults.querySelector('button')?.closest('tr')?.scrollIntoView({block:'start'});
  }
  // The overview endpoint accepts 10 symbols per call; a longer list used to fail as a whole and leave every IV Rank unknown.
  const cooldown = {resumeAt:0};
  radarForm.addEventListener('submit', event => {
    event.preventDefault();
    marketQueue = [];
    marketRanks = undefined;
    radarBack.hidden = radarMore.hidden = true;
    void runRadar(radarForm.elements.tickers.value);
  });
  async function runRadar(text, extraNotes = [], screenedRanks) {
    stopRadar();
    radarResults.replaceChildren();
    radarResults.className = '';
    const {tickers, invalid, dropped} = parseWatchlist(text);
    if (!tickers.length) return feedback(radarStatus, 'Enter at least one valid ticker.', 'error');
    if (mode === 'paper') {
      await paperDesk.scan(tickers, radarResults, radarStatus);
      return revealRadar();
    }
    if (mode !== 'live') return feedback(radarStatus, 'Sign in for live brokerage quotes to run the Radar.', 'error');
    const controller = radarScan = new AbortController();
    const results = [];
    feedback(radarStatus, `Scanning 0 of ${tickers.length} tickers…`, 'loading');
    try {
      // The Wheel picks only at IV Rank 30–70, and flags unknown values.
      const ivRanks = screenedRanks ?? await readIvRanks(tickers, controller.signal, api, cooldown);
      await scanRadar(tickers, (ticker, expiration) => loadChain({api, mode: 'live', symbol: ticker, expiration,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])}), controller.signal, result => {
        if (controller.signal.aborted) return;
        results.push(result);
        feedback(radarStatus, `Scanning ${results.length} of ${tickers.length} tickers…`, 'loading');
      }, ivRanks, cooldown);
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== 'AbortError') feedback(radarStatus, 'Radar scan failed. Try again.', 'error');
      return;
    }
    if (controller.signal.aborted) return;
    notes = [...extraNotes];
    if (invalid.length) notes.push('Skipped invalid: ' + invalid.join(', ') + '.');
    if (dropped) notes.push('Only the first 20 tickers were scanned.');
    renderRadar(results);
    revealRadar();
  }

  // Market scan funnel: screener (small cap and up, priced so one put fits in cash) → IV Rank 30–70 → Radar chains 10 at a time.
  // shortcut: 10 per batch fits the 60 requests/min API limit and the 2-minute quote window; raise both together to widen it.
  const MARKET_BATCH = 10;
  const marketRank = root.querySelector('#wheel-radar-rank'), radarMarket = root.querySelector('#wheel-radar-market');
  const radarMore = root.querySelector('#wheel-radar-more');
  const radarBack = document.createElement('button');
  radarBack.type = 'button';
  radarBack.textContent = 'Back';
  radarBack.hidden = true;
  radarMore.before(radarBack);
  let marketQueue = [], marketNote = '', marketRanks, offset = 0;
  async function scanMarketBatch(start) {
    offset = start;
    const batch = marketQueue.slice(start,start+MARKET_BATCH);
    const remaining = marketQueue.length-start-batch.length;
    radarBack.hidden = !start;
    radarMore.hidden = !remaining;
    radarMore.textContent = 'Scan next ' + Math.min(MARKET_BATCH, remaining);
    radarForm.elements.tickers.value = batch.join(' ');
    await runRadar(batch.join(' '), [marketNote, remaining ? remaining + ' more passed the screen.' : ''],marketRanks);
  }
  radarMarket.addEventListener('click', async () => {
    stopRadar();
    marketQueue = [];
    marketRanks = undefined;
    radarBack.hidden = radarMore.hidden = true;
    radarResults.replaceChildren();
    const controller = radarScan = new AbortController();
    const cash = availableCash();
    const rankName = marketRank.selectedOptions[0].textContent.toLowerCase();
    feedback(radarStatus, 'Screening the market…', 'loading');
    try {
      const params = new URLSearchParams({rank: marketRank.value});
      if (cash > 0) params.set('maxPrice', String(Math.floor(cash / 100)));
      const screen = await radarRequests(controller.signal, cooldown)(() => api('market/screener?' + params, 'GET', controller.signal));
      controller.signal.throwIfAborted();
      if (!screen.available) return feedback(radarStatus, screen.reason, 'error');
      if (!screen.stocks.length) return feedback(radarStatus, 'No notable stock fits ' + (cash > 0 ? 'your available cash of ' + usd(cash) : 'the screen') + '.', 'error');
      const tickers = screen.stocks.map(stock => stock.symbol);
      let survivors = tickers;
      if (mode === 'live') {
        feedback(radarStatus, `Checking IV Rank for ${tickers.length} notable stocks…`, 'loading');
        const ivRanks = await readIvRanks(tickers, controller.signal, api, cooldown);
        controller.signal.throwIfAborted();
        marketRanks = ivRanks;
        // Same gate as the Radar: a known IV Rank outside 30–70 is out; unknown stays in and is flagged on its row.
        survivors = tickers.filter(ticker => {
          const rank=ivRanks.get(ticker);
          return !rank?.rateLimited && (!Number.isFinite(rank) || (rank>=30 && rank<=70));
        });
      }
      marketNote = `Screened ${screen.universe.toLocaleString('en-US')} stocks · top ${tickers.length} ${rankName}` +
        (cash > 0 ? ` priced ≤ ${usd(Math.floor(cash / 100))}` : '') + (mode === 'live' ? ` · ${survivors.length} with IV Rank 30–70 or unknown.` : '.');
      if (!survivors.length) return feedback(radarStatus, marketNote + ' No chains to scan.', 'error');
      controller.signal.throwIfAborted();
      marketQueue = survivors;
      await scanMarketBatch(0);
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== 'AbortError') feedback(radarStatus, 'Market scan failed. Try again.', 'error');
    }
  });
  radarMore.addEventListener('click', () => void scanMarketBatch(offset+MARKET_BATCH));
  radarBack.addEventListener('click', () => void scanMarketBatch(offset-MARKET_BATCH));

  function setMode(next) {
    if (next === mode) return;
    const liveBoundary = mode === 'live' || next === 'live';
    mode = next;
    marketQueue = [];
    marketRanks = undefined;
    radarBack.hidden = radarMore.hidden = true;
    stopRadar();
    radarResults.replaceChildren();
    feedback(radarStatus);
    if (liveBoundary || context?.reported) {
      renderWheel.resetBasis();
      resetContext();
      drafts.clear();
      draft = newDraft();
      drafts.set(symbol, draft);
      sampleAvailable = false;
      opened = false;
      syncHolding();
      renderMarket();
    }
  }

  function open() {
    if (!opened) {
      opened = true;
      drafts.set(symbol, draft);
      context ??= {controller: new AbortController(), inFlight: new Map(), spot: referenceSpot(symbol)};
      if (!followTicket()) void pickExpiration(draft.expiration, true);
    }
    table?.reveal();
  }

  // An untouched example or auto-loaded ticket is not the user's work, so a reviewed contract may replace it. Any edit clears the preset.
  const hasOwnStrategy = () => Boolean(draft.legs.length || draft.stock.shares) && !(draft.preset && draft.starter === draft.preset);

  /** Opening the Paper chain shows the contract under review, once per ticket, so later expiry picks stay put. */
  function followTicket() {
    const {selectedContract: row, basis} = paperDesk.review;
    if (mode === 'live' || main?.dataset.stack !== 'chain' || !row || row === followed || row.ticker !== symbol ||
      !(expiryDays(row.expiration, Date.now()) > 0)) return false;
    followed = row;
    if (hasOwnStrategy()) {
      selectChainSide(row.kind);
      void pickExpiration(row.expiration).then(() => renderMarket());
    } else void inspectWheel(row, row.kind, basis, {follow: true});
    return true;
  }

  async function inspectWheel(row, side, basis, {follow = false} = {}) {
    if (row.ticker !== symbol) return;
    followed = row;
    const session = context;
    if (hasOwnStrategy() && !await confirmAction({
      title: 'Replace the current strategy?',
      description: 'Inspecting this contract loads its quoted bid into the payoff builder.',
      label: 'Load contract',
    })) return;
    if (session !== context) return;
    // Keep the reported feed separate from cached practice expirations.
    const reported = mode === 'paper' && row.source !== 'simulated';
    if (Boolean(context.reported) !== reported) {
      resetContext();
      context.reported = reported;
      draft.chains.clear();
      renderMarket();
    }
    const inspection = context;
    selectChainSide(side);
    onInspect();
    if (mode === 'live') renderWheel.show('payoff');
    const selection = await pickExpiration(row.expiration);
    if (!selection?.current() || inspection !== context || chain?.symbol !== row.ticker || chain.expiration !== row.expiration) return;
    if (chain.provider !== row.provider || (!row.lastClose && chain.dataSource !== row.source)) {
      feedback(status,'The quote source changed. Select the matching feed and review again.', 'error');
      return;
    }
    const contract = findContract(chain, side, row.strike);
    if (!contract || quotedPrice(contract, 'sell') === null) {
      feedback(status, 'The bid is no longer available. Refresh the chain.', 'error');
      return;
    }
    draft.pending.clear();
    draft.legs = [makeLeg(contract, 'sell', chain, ++nextId)];
    draft.stock = {shares: side === 'CALL' ? 100 : 0, basis: basis ?? chain.spot};
    draft.preset = side === 'CALL' ? 'covered-call' : 'cash-secured-put';
    draft.starter = follow ? draft.preset : null;
    date.value = 100;
    iv.value = 0;
    renderMarket();
    if (mode !== 'live' && matchMedia('(max-width: 767px)').matches) return chainPanel.scrollIntoView({block:'start', behavior:'instant'});
    if (follow) return;
    read('chart').scrollIntoView({block:'center'});
    read('chart').focus({preventScroll:true});
  }

  function applyPreset(key) {
    if (!chain) {
      open();
      requestedPreset = key;
      return;
    }
    const selection = selectPreset(key, chain);
    if (!selection) {
      feedback(strategyStatus, 'This expiration has too few quoted strikes for that preset. Try another expiration.', 'error');
      return;
    }
    draft.pending.clear();
    draft.starter = null;
    draft.legs = selection.legs.map(({contract, side}) => makeLeg(contract, side, chain, ++nextId));
    draft.stock = selection.stock;
    draft.preset = key;
    date.value = 100;
    iv.value = 0;
    feedback(strategyStatus);
    renderTray();
  }

  function removeLeg(id) {
    draft.pending.delete(id);
    draft.legs = draft.legs.filter(leg => leg.id !== id);
    draft.preset = null;
    feedback(strategyStatus);
    renderTray();
  }

  function toggleQuote(contract, side) {
    const existing = draft.legs.find(leg => contractKey(leg) === contractKey(contract));
    if (existing?.side === side) return removeLeg(existing.id);
    if (!existing && draft.legs.length >= maxLegs) return feedback(strategyStatus, 'The tray supports up to ' + maxLegs + ' legs.', 'error');
    const leg = makeLeg(contract, side, chain, existing?.id ?? ++nextId);
    if (existing) {
      draft.pending.delete(existing.id);
      leg.qty = existing.qty;
      draft.legs[draft.legs.indexOf(existing)] = leg;
    } else draft.legs.push(leg);
    draft.preset = null;
    feedback(strategyStatus);
    renderTray();
  }

  async function editLeg(id, key, value) {
    const current = draft;
    let leg = current.legs.find(item => item.id === id);
    if (!leg || leg[key] === value) return;
    feedback(strategyStatus);
    if (key === 'qty' || key === 'limit') {
      leg[key] = value;
      draft.preset = null;
      presetButtons.forEach(({button}) => button.setAttribute('aria-pressed', 'false'));
      updateAnalytics();
      return;
    }
    if (key === 'side') {
      leg.side = value;
      leg.limit = quotedPrice(leg, value);
      draft.preset = null;
      renderTray();
      return;
    }
    const expiration = key === 'expiration' ? value : leg.expiration;
    const kind = key === 'kind' ? value : leg.kind;
    const strike = key === 'strike' ? Number(value) : leg.strike;
    const token = Symbol();
    current.pending.set(id, token);
    read('review').hidden = true;
    stage.disabled = true;
    try {
      const snapshot = current.chains.get(expiration) ?? await getChain(expiration);
      if (draft !== current || current.pending.get(id) !== token) return;
      leg = current.legs.find(item => item.id === id);
      const contracts = kind === 'CALL' ? snapshot.calls : snapshot.puts;
      const contract = findContract(snapshot, kind, strike) ?? (key === 'expiration' ?
        contracts.reduce((best, item) => !best || Math.abs(item.strike - strike) < Math.abs(best.strike - strike) ? item : best, null) : null);
      if (!contract) throw new Error('That contract is unavailable for the selected expiration.');
      if (current.legs.some(item => item.id !== id && contractKey(item) === contractKey(contract))) {
        throw new Error('That contract is already in the tray. Adjust its quantity instead.');
      }
      const updated = makeLeg(contract, leg.side, snapshot, id);
      updated.days = expiryDays(updated.expiration, Date.parse(chain.retrievedAt));
      current.legs[current.legs.indexOf(leg)] = {...updated, qty: leg.qty};
      draft.preset = null;
      renderExpirations();
    } catch (error) {
      if (error?.name !== 'AbortError' && draft === current && current.pending.get(id) === token) feedback(strategyStatus, error.message, 'error');
    } finally {
      if (draft === current && current.pending.get(id) === token) {
        current.pending.delete(id);
        renderTray();
      }
    }
  }

  // Accepts tickers, company names and typos; a resolved name opens directly with a note saying so.
  tickerForm(read('symbol-form'), read('symbol'), next => {
    if (tickerPattern.test(next)) onSymbol(next);
    else feedback(status, 'Enter a ticker such as SPY or AAPL.', 'error');
  },
    {note: text => feedback(status, text, text.startsWith('Showing') ? '' : text ? 'error' : '')});
  read('prev-expiries').addEventListener('click', () => expiry.scrollBy({left: -expiry.clientWidth * .75}));
  read('next-expiries').addEventListener('click', () => expiry.scrollBy({left: expiry.clientWidth * .75}));
  read('center').addEventListener('click', () => table?.center());
  function refreshVisibleChain() {
    if (!opened || mode !== 'live' || document.hidden || !root.getClientRects().length || root.dataset.loading) return;
    const selected = requestedExpiry ?? chain?.expiration;
    void pickExpiration(selected && expiryDays(selected, Date.now()) > 0 ? selected : null, true, {silent: true});
  }
  // Match the server's one-minute options-chain cache.
  window.setInterval(refreshVisibleChain, 60_000);
  document.addEventListener('visibilitychange', refreshVisibleChain);
  read('refresh').addEventListener('click', () => {
    if (!opened) return open();
    context.spot = referenceSpot(symbol);
    if (!context.discovery?.pending) {
      context.discovery = null;
      for (const expiry of draft.chains.keys()) {
        if (!draft.legs.some(leg => leg.expiration === expiry)) draft.chains.delete(expiry);
      }
    }
    void pickExpiration(requestedExpiry ?? chain?.expiration, true);
  });
  read('clear').addEventListener('click', () => {
    draft.pending.clear();
    draft.legs = [];
    draft.stock = {shares: 0, basis: chain?.spot ?? 0};
    draft.preset = null;
    date.value = 100;
    iv.value = 0;
    feedback(strategyStatus);
    renderTray();
  });
  stockToggle.addEventListener('click', () => {
    draft.stock = draft.stock.shares ? {shares: 0, basis: chain.spot} : {shares: 100, basis: chain.spot};
    draft.preset = null;
    renderTray();
  });
  for (const key of ['shares', 'basis']) {
    const input = read('stock-' + key);
    input.addEventListener('input', () => {
      if (!input.validity.valid) return;
      draft.stock[key] = input.valueAsNumber;
      draft.preset = null;
      presetButtons.forEach(({button}) => button.setAttribute('aria-pressed', 'false'));
      updateAnalytics();
    });
    input.addEventListener('change', () => { if (!input.validity.valid) input.value = draft.stock[key]; });
  }
  stage.addEventListener('click', async () => {
    if (!analytics || draft.pending.size || chain?.dataSource === 'close') return;
    const snapshot = analytics;
    const vol=context?.overview?.info.volatility;
    const staged = {symbol, spot: chain.spot, snapshot:draft.chains.get(draft.legs[0]?.expiration),
      ivRank:vol && vol.analyticsSource!=='simulated' && Date.now()-context.overview.at<quoteTtl ? vol.ivRank : null, legs: draft.legs.map(leg => ({...leg})), stock: {...draft.stock},
      strategy: presets.find(([key]) => key === draft.preset)?.[1] ?? 'Custom strategy', analytics};
    const confirmed = await confirmAction({title: 'Stage strategy for review?',
      description: `${staged.symbol} · ${staged.strategy} · ${staged.legs.length} option legs. The staged ticket will show the leg details and estimated collateral.`,
      label: 'Stage for review'});
    if (confirmed && analytics === snapshot && !draft.pending.size) onStage(staged);
  });
  date.addEventListener('input', updateSliders);
  iv.addEventListener('input', updateSliders);
  renderMarket();
  function coveredCall(basis) {
    root.querySelector('#wheel-cat-cc').click();
    setHoldingBasis(basis);
  }
  function setHoldingBasis(basis) {
    const field = root.querySelector('#wheel-cost-basis');
    field.value = Number.isFinite(basis) && basis > 0 ? basis : '';
    field.dispatchEvent(new Event('input'));
  }
  function updateReference(ticker, price) {
    // Rebase the initial practice model once the first trade arrives. Preserve edited legs.
    if (!opened || mode === 'live' || symbol !== ticker || context.spot > 0 || !(price > 0)) return;
    if (draft.legs.length && draft.preset !== 'iron-condor') return;
    const preset = draft.preset;
    resetContext();
    context.spot = price;
    draft.chains.clear();
    requestedPreset = preset;
    void pickExpiration(draft.expiration, true);
  }
  function paperPositionChanged(ticker,basis) {
    if (mode !== 'paper' || symbol !== ticker) return;
    renderWheel.resetRoll();
    setHoldingBasis(basis);
  }
  function selectTicker(ticker) {
    if (ticker !== symbol) onSymbol(ticker);
  }
  function chartMove(symbol) {
    if (!chain || chain.symbol!==symbol || (chain.dataSource==='live' && !quotesFresh(chain,Date.now()))) return null;
    const amount=expectedMove(chain.spot,chainIv(chain),calendarDays(chain.expiration,Date.now()));
    return amount ? {spot:chain.spot,amount,expiration:chain.expiration,modeled:chain.dataSource==='simulated'} : null;
  }
  return {showView: renderWheel.show, syncHolding, chartMove, open, setMode, setSymbol, selectTicker, inspectWheel, applyPreset, coveredCall, setHoldingBasis, updateReference, paperPositionChanged};
}
