import {latestRequest} from './lib/safeFetch.js';
import {badge, busy, confirmAction, dateLabel, emptyState, feedback, journalSortSelect, metricGrid, money, node, number, skeleton, timeLabel} from './ui.js';
import {checkMarketRules, describeMarketRule, marketAlertStore, marketConditions, readMarketRule} from './marketAlerts.js';
import {backtestChart} from './backtestChart.js';
import {createTradingChart} from './components/tradingChart.js';
import {marketDay} from './components/optionMath.js';

const byId = id => document.getElementById(id);
const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 2});
const quotePrice = new Intl.NumberFormat('en-US', {maximumFractionDigits: 8});

function action(label, callback, className) {
  const button = node('button', label, className);
  button.type = 'button';
  button.addEventListener('click', callback);
  return button;
}

function setConditionalFields(section, show) {
  section.hidden = !show;
  section.disabled = !show;
}

function setupRequests(fields, status, extra = []) {
  const lock = disabled => { fields.disabled = disabled; for (const control of extra) control.disabled = disabled; };
  const requests = latestRequest();
  let reading = false;
  return {
    get reading() { return reading; },
    reset() {
      requests.cancel();
      reading = false;
      lock(false);
      feedback(status);
    },
    async run(message, work, read = false) {
      if (fields.disabled && !(read && reading)) return;
      reading = read;
      const task = requests.start();
      const {signal} = task;
      lock(true);
      feedback(status, message, 'loading');
      const trigger = document.activeElement;
      try {
        const result = await work(signal);
        if (task.current()) feedback(status, result, 'success');
      } catch (error) {
        if (!task.ignore(error)) feedback(status, error.message, 'error');
        else if (task.current()) feedback(status);
      } finally {
        if (task.current()) {
          reading = false;
          lock(false);
          // A disabled control drops focus: give it back unless it was hidden meanwhile.
          if (document.activeElement === document.body && (fields.contains(trigger) || extra.includes(trigger)) && !trigger.hidden) trigger.focus({preventScroll: true});
        }
      }
    },
  };
}

function setupAlerts(api, table) {
  const form = byId('alert-form');
  const status = byId('alerts-status');
  const rules = byId('alert-rules');
  const history = byId('alert-history');
  const banners = byId('alert-banners');
  const request = setupRequests(byId('alert-fields'), status);
  const store = marketAlertStore();
  let serverRules = [];
  let serverHistory = [];
  const toggleFields = () => {
    const {kind, expiration, daysBefore, thresholdPercent, marketThreshold} = form.elements;
    const condition = marketConditions[kind.value];
    byId('alert-expiration-fields').hidden = daysBefore.disabled = kind.value !== 'expiration';
    byId('alert-itm-fields').hidden = thresholdPercent.disabled = kind.value !== 'itm';
    expiration.closest('label').hidden = expiration.disabled = kind.value === 'iv-rank';
    setConditionalFields(byId('alert-contract-fields'), ['itm', 'delta', 'profit'].includes(kind.value));
    setConditionalFields(byId('alert-profit-fields'), kind.value === 'profit');
    byId('alert-market-threshold').hidden = marketThreshold.disabled = !condition;
    if (!condition) return;
    byId('alert-threshold-label').textContent = condition.label + ' threshold ≥' + (condition.unit ? ' (' + condition.unit + ')' : '');
    marketThreshold.min = condition.min;
    marketThreshold.max = condition.max;
    marketThreshold.value = condition.initial;
  };
  form.elements.kind.addEventListener('change', toggleFields);

  async function refresh(signal) {
    const {data} = await api('alerts', 'GET', signal);
    if (signal.aborted) return;
    serverRules = data.rules;
    serverHistory = data.history;
    render();
  }

  function render() {
    let localRules = [];
    let storageError;
    try { localRules = store.read(); } catch { storageError = 'Browser-saved market rules are unavailable.'; }
    const restoreFocus = rules.contains(document.activeElement);
    const heading = node('h2', 'Alert rules');
    heading.tabIndex = -1;
    rules.replaceChildren(heading);
    if (storageError) rules.append(node('p', storageError, 'builder-note'));
    const allRules = [...serverRules, ...localRules];
    if (!allRules.length) rules.append(emptyState('No alert rules yet', 'Choose a condition and add a rule to start monitoring.', 'h3'));
    const entries = node('div', undefined, 'entry-list');
    const active = [];
    for (const rule of allRules) {
      const local = Object.hasOwn(marketConditions, rule.kind);
      const threshold = local ? describeMarketRule(rule) : rule.kind === 'expiration' ? `DTE ≤ ${rule.daysBefore} days` :
        `${rule.optionType === 'CALL' ? 'Call' : 'Put'} at $${quotePrice.format(rule.strike)} · ${rule.thresholdPercent}% minimum in the money`;
      const state = rule.triggeredAt ? 'Triggered' : rule.enabled ? 'Enabled' : 'Paused';
      const title = [rule.ticker, rule.expiration && dateLabel(rule.expiration),
        local && rule.optionType && rule.optionType + ' ' + money(rule.strike)].filter(Boolean).join(' · ');
      const row = node('article', undefined, 'phase-entry');
      const heading = node('div', undefined, 'entry-heading');
      heading.append(node('h3', title),
        badge(state, rule.triggeredAt ? 'warning' : rule.enabled ? 'positive' : ''));
      row.append(heading, node('p', threshold, 'builder-note'));
      if (local && rule.checkedAt) {
        const reading = rule.value === null ? 'Market reading unavailable' : describeMarketRule(rule, rule.value);
        row.append(node('p', reading + ' · ' + timeLabel(rule.checkedAt), 'builder-note'));
      }
      if (rule.triggeredAt) {
        const banner = node('article', undefined, 'trigger-banner');
        const reading = local && Number.isFinite(rule.value) ? ' · ' + describeMarketRule(rule, rule.value) : '';
        banner.append(badge('Triggered', 'warning'), node('strong', title),
          node('span', threshold + reading + ' · ' + timeLabel(rule.triggeredAt)));
        active.push(banner);
      }
      const controls = node('div');
      controls.className = 'builder-actions';
      if (!rule.triggeredAt || local) {
        const label = rule.triggeredAt ? 'Rearm' : rule.enabled ? 'Pause' : 'Resume';
        controls.append(action(label, () => request.run('Updating rule…', async signal => {
          if (local) {
            store.update(items => items.map(item => item.id === rule.id ? {...item, enabled: label !== 'Pause',
              ...(label === 'Rearm' ? {triggeredAt: null, checkedAt: null, value: null} : {})} : item));
            render();
          } else {
            await api(`alerts/${rule.id}`, 'PATCH', signal, {enabled: !rule.enabled});
            await refresh(signal);
          }
          return 'Rule updated.';
        })));
      }
      controls.append(action('Remove', async () => {
        if (!await confirmAction({title: 'Remove alert rule?',
          description: 'This rule will stop monitoring ' + rule.ticker + '.', label: 'Remove rule'})) return;
        await request.run('Removing rule…', async signal => {
          if (local) {
            store.update(items => items.filter(item => item.id !== rule.id));
            render();
          } else {
            await api('alerts/' + rule.id, 'DELETE', signal);
            await refresh(signal);
          }
          return 'Rule removed.';
        });
      }, 'button-danger'));
      row.append(controls);
      entries.append(row);
    }
    if (entries.childElementCount) rules.append(entries);
    if (restoreFocus) heading.focus({preventScroll: true});
    banners.replaceChildren(...active);
    history.replaceChildren(serverHistory.length ? table('Server alert history',
      ['Raised', 'Ticker', 'Trigger', 'Expiration', 'Days left', 'Spot'],
      serverHistory.map(event => [timeLabel(event.triggeredAt), event.ticker,
        event.kind === 'expiration' ? 'Expiration' : `${event.optionType === 'CALL' ? 'Call' : 'Put'} in the money at $${quotePrice.format(event.strike)}`,
        dateLabel(event.expiration), number(event.daysToExpiration), event.spot === null ? '—' : '$' + quotePrice.format(event.spot)]),
      {numeric: [4, 5]}) : emptyState('No alert history yet', 'Triggered alerts will appear here after you check your rules.'));
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const {ticker, expiration, kind, daysBefore, optionType, strike, thresholdPercent} = form.elements;
    const local = Object.hasOwn(marketConditions, kind.value);
    void request.run('Adding rule…', async signal => {
      let message = 'Rule added.';
      if (local) {
        const rule = readMarketRule(form);
        const pairDte = kind.value === 'profit' && form.elements.alsoDte.checked && !serverRules.some(other =>
          other.kind === 'expiration' && other.ticker === rule.ticker && other.expiration === rule.expiration && other.daysBefore === 21);
        // Fail on unusable browser storage before writing the server rule, so neither half is left alone.
        store.update(items => items);
        if (pairDte) {
          await api('alerts', 'POST', signal, {ticker: rule.ticker, expiration: rule.expiration, kind: 'expiration', daysBefore: 21});
          message = 'Rules added: profit target and 21 DTE.';
        }
        store.update(items => [...items, rule]);
        if (pairDte) await refresh(signal); else render();
      } else {
        const condition = kind.value === 'expiration' ? {daysBefore: daysBefore.valueAsNumber} :
          {optionType: optionType.value, strike: strike.valueAsNumber, thresholdPercent: thresholdPercent.valueAsNumber};
        await api('alerts', 'POST', signal, {ticker: ticker.value, expiration: expiration.value, kind: kind.value, ...condition});
        await refresh(signal);
      }
      if (signal.aborted) return;
      form.reset();
      toggleFields();
      return message;
    });
  });
  byId('check-alerts').addEventListener('click', () => request.run('Checking alerts…', async signal => {
    const checkLocal = async () => {
      const readings = await checkMarketRules(store.read(), api, signal);
      if (signal.aborted || !readings.size) return {count: 0, unavailable: 0};
      let count = 0;
      store.update(items => items.map(rule => {
        const result = readings.get(rule.id);
        if (!result || !rule.enabled || rule.triggeredAt) return rule;
        if (result.triggeredAt) count++;
        return {...rule, ...result};
      }));
      render();
      return {count, unavailable: [...readings.values()].filter(reading => reading.value === null).length};
    };
    const checkServer = async () => {
      const {data} = await api('alerts/check', 'POST', signal);
      await refresh(signal);
      return data;
    };
    const [local, server] = await Promise.allSettled([checkLocal(), checkServer()]);
    const count = (local.value?.count ?? 0) + (server.value?.triggered ?? 0);
    const message = [`${count} new ${count === 1 ? 'alert' : 'alerts'}.`];
    if (local.value?.unavailable) message.push(`Market readings unavailable for ${local.value.unavailable} browser rules.`);
    if (server.value?.missingQuotes.length) message.push(`Quotes unavailable for ${server.value.missingQuotes.join(', ')}.`);
    if (local.status === 'rejected') message.push('Browser rule check failed. ' + local.reason.message);
    if (server.status === 'rejected') message.push('Server rule check failed. ' + server.reason.message);
    if (local.status === 'rejected' || server.status === 'rejected') throw new Error(message.join(' '));
    return message.join(' ');
  }));
  return {
    /** Prefill a 50% take-profit rule (plus 21 DTE) for a short option position; returns the control to focus. */
    manage(position) {
      const {kind, ticker, expiration, optionType, strike, positionSide, entryPrice, marketThreshold, alsoDte} = form.elements;
      kind.value = 'profit';
      toggleFields();
      ticker.value = position.ticker;
      expiration.value = position.expiry;
      optionType.value = position.optionKind;
      strike.value = String(position.strike);
      positionSide.value = 'short';
      const basis = Math.abs(position.basis), mark = Math.abs(position.value / (position.units * position.size));
      // Brokers differ on per-share vs per-contract cost; leave a 20x outlier blank for the user to enter.
      const plausible = basis > 0 && Number.isFinite(basis) && !(mark > 0 && basis > mark * 20);
      entryPrice.value = plausible ? basis.toFixed(2) : '';
      marketThreshold.value = '50';
      alsoDte.checked = true;
      return entryPrice.value ? form.querySelector('button[type="submit"]') : entryPrice;
    },
    setUser: userId => store.setUser(userId),
    load: () => request.run('Loading alerts…', async signal => {
      render();
      busy(rules, true);
      try { await refresh(signal); } finally {
        if (!signal.aborted) {
          busy(rules, false);
        }
      }
    }),
    reset() {
      request.reset();
      store.setUser();
      serverRules = [];
      serverHistory = [];
      form.reset();
      toggleFields();
      for (const target of [rules, history, banners]) target.replaceChildren();
      busy(rules, false);
    },
  };
}

const journalPnlTag = /^options-lab:pnl:v1:(-?\d{1,12})$/;
const journalPnlPrefix = 'options-lab:pnl:v1:';

function journalResult(entry) {
  const stored = entry.tags.map(tag => journalPnlTag.exec(tag)).find(Boolean);
  if (stored) return Number(stored[1]);
  // Auto-tracked rows carry realized P&L only on the fill that closed the cycle.
  return Number.isFinite(entry.trade?.realizedPnl) ? Math.round(entry.trade.realizedPnl * 100) : null;
}

function setupJournal(api, onStats) {
  const form = byId('journal-form');
  const fields = byId('journal-fields');
  const status = byId('journal-status');
  const list = byId('journal-entries');
  const metrics = byId('journal-metrics');
  const cancel = byId('cancel-journal-edit');
  const busyControls = [];
  const request = setupRequests(fields, status, busyControls);
  let editing;

  function clearForm() {
    editing = undefined;
    form.reset();
    byId('journal-form-title').textContent = 'New trade note';
    cancel.hidden = true;
  }

  function edit(entry) {
    if (fields.disabled) return;
    editing = entry.id;
    for (const key of ['tradedOn', 'ticker', 'strategy', 'note']) form.elements[key].value = entry[key] ?? '';
    const pnl = journalResult(entry);
    form.elements.realizedPnl.value = pnl === null ? '' : (pnl / 100).toFixed(2);
    form.elements.tags.value = entry.tags.filter(tag => !journalPnlTag.test(tag)).join('\n');
    byId('journal-form-title').textContent = 'Edit trade note';
    cancel.hidden = false;
    form.elements.note.focus();
  }

  // Source filters and paging run on the server; the ticker search filters the entries loaded so far.
  let entriesData = [], view = 'all', sort = 'date_desc', nextCursor = null;
  let requestedView = view;
  const viewLabels = {all: 'All', auto: 'Auto-tracked', manual: 'Manual'};
  const heading = node('h2', 'Recent notes');
  heading.tabIndex = -1;
  const entries = node('div', undefined, 'entry-list');
  const filterBar = node('div', undefined, 'journal-filters');
  filterBar.setAttribute('role', 'group');
  filterBar.setAttribute('aria-label', 'Filter journal entries');
  const viewButtons = Object.entries(viewLabels).map(([key, label]) => {
    const button = node('button', label);
    button.type = 'button';
    button.dataset.view = key;
    button.setAttribute('aria-pressed', String(key === view));
    button.addEventListener('click', () => {
      if ((fields.disabled && !request.reading) || key === requestedView) return;
      void loadEntries(key, 50);
    });
    return button;
  });
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Ticker';
  search.maxLength = 15;
  search.setAttribute('aria-label', 'Filter loaded entries by ticker');
  search.addEventListener('input', renderEntries);
  const sortSelect = journalSortSelect();
  sortSelect.addEventListener('change', () => {
    if (!fields.disabled || request.reading) void loadEntries(requestedView, 50, true);
  });
  busyControls.push(sortSelect);
  filterBar.append(...viewButtons, sortSelect, search);
  const loadMore = action('Load more', () => void request.run('Loading more entries…', async signal => {
    const page = await journalPage(signal, nextCursor);
    if (signal.aborted) return;
    entriesData.push(...page.entries);
    nextCursor = page.nextCursor;
    renderEntries();
    if (!nextCursor && [loadMore, document.body].includes(document.activeElement)) heading.focus({preventScroll: true});
    loadMore.hidden = !nextCursor;
    return `Loaded ${page.entries.length} more ${page.entries.length === 1 ? 'entry' : 'entries'}${nextCursor ? '' : '; that is all of them'}.`;
  }), 'journal-load-more');
  busyControls.push(loadMore);

  async function journalPage(signal, cursor, source = view, limit = 50, order = sort) {
    const query = new URLSearchParams({source, sort: order, limit: String(limit)});
    if (cursor) query.set('cursor', cursor);
    return (await api('journal?' + query, 'GET', signal)).data;
  }

  function loadEntries(source, limit, sorting = false) {
    return request.run('Loading notes…', async signal => {
      requestedView = source;
      // Reads can supersede each other. Editing and paging stay locked until the latest result.
      sortSelect.disabled = false;
      if (!list.childElementCount) list.append(node('h2', 'Recent notes'), skeleton());
      busy(list, true);
      try {
        await refresh(signal, source, limit, sortSelect.value);
        if (signal.aborted) return;
        if (sorting) return 'Sorted by ' + sortSelect.selectedOptions[0].textContent + '.';
        return 'Showing ' + entriesData.length + (nextCursor ? '+' : '') + ' entries.';
      } catch (error) {
        if (!signal.aborted && error?.name !== 'AbortError') {
          list.querySelector('.skeleton')?.replaceWith(emptyState('Notes unavailable', 'Select Journal again to reload.', 'h3'));
        }
        throw error;
      } finally {
        if (!signal.aborted) {
          requestedView = view;
          sortSelect.value = sort;
          busy(list, false);
        }
      }
    }, true);
  }

  // Switches to `source` only once its first page has loaded, so a failed request keeps the current filter.
  // shortcut: a save or delete keeps at most 100 loaded entries (the API page cap); Load more fetches the rest.
  const keptLimit = () => Math.min(100, Math.max(50, entriesData.length));

  async function refresh(signal, source = view, limit = 50, order = sort) {
    const page = await journalPage(signal, undefined, source, limit, order);
    if (signal.aborted) return;
    const restoreFocus = list.contains(document.activeElement);
    view = source;
    sort = order;
    sortSelect.value = sort;
    for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === view));
    // Summary metrics come from the server and cover every journal row, not just the loaded page.
    const {total, auto, manual, closed, wins, netCents} = page.summary;
    metrics.replaceChildren(metricGrid([['Closed trades', number(closed)], ['Win rate', closed ? percent.format(wins / closed) : '—'],
      ['Expectancy / trade', closed ? money(netCents / closed / 100) : '—'],
      ['Net realized P&L', closed ? money(netCents / 100) : '—', netCents > 0 ? 'positive' : netCents < 0 ? 'negative' : '']]),
    node('p', `Based on realized P&L across all ${number(total)} journal ${total === 1 ? 'entry' : 'entries'}. Breakeven trades count toward the total.`, 'builder-note'));
    const counts = {all: total, auto, manual};
    for (const button of viewButtons) button.textContent = `${viewLabels[button.dataset.view]} (${number(counts[button.dataset.view])})`;
    const drafts = new Map(entriesData.filter(entry => entry.draft !== undefined).map(entry => [entry.id, entry.draft]));
    entriesData = page.entries;
    for (const entry of entriesData) if (drafts.has(entry.id)) entry.draft = drafts.get(entry.id);
    nextCursor = page.nextCursor;
    loadMore.hidden = !nextCursor;
    // Keep the filter bar attached so a pressed filter button keeps focus.
    if (list.firstChild !== heading) list.replaceChildren(heading, filterBar, entries, loadMore);
    renderEntries();
    if (restoreFocus && !list.contains(document.activeElement)) heading.focus({preventScroll: true});
  }

  function renderEntries(event) {
    // Announce counts only for ticker searches, not for every refresh.
    const ticker = search.value.trim().toUpperCase();
    const shown = entriesData.filter(entry => !ticker || (entry.ticker ?? '').startsWith(ticker));
    entries.replaceChildren(...shown.map(journalCard));
    if (event) feedback(status, `Showing ${shown.length} of ${entriesData.length} loaded entries.`);
    if (!entriesData.length) entries.append(view === 'all' ? emptyState('No trade notes yet',
      'Paper submissions and synced brokerage trades appear here automatically. You can also save a note by hand.', 'h3') :
      emptyState(`No ${viewLabels[view].toLowerCase()} entries`, 'Choose All to see every entry.', 'h3', ['Show all entries', () => void loadEntries('all', 50)]));
    else if (!shown.length) entries.append(emptyState('No matching entries',
      nextCursor ? 'Change the ticker search or load more entries.' : 'Change the ticker search.', 'h3',
      ['Clear search', () => { search.value = ''; renderEntries(); search.focus(); }]));
  }

  function journalCard(entry) {
    const auto = entry.source === 'proposal' || entry.source === 'broker';
    const trade = entry.trade, advice = entry.advice;
    const pnl = journalResult(entry);
    const article = node('article', undefined, 'phase-entry journal-card');
    const left = node('div', undefined, 'journal-trade');
    const header = node('div', undefined, 'entry-heading');
    header.append(node('h3', [entry.ticker, entry.tradedOn && dateLabel(entry.tradedOn)].filter(Boolean).join(' · ') || timeLabel(entry.createdAt)));
    const badges = node('div', undefined, 'journal-badges');
    badges.append(badge({proposal: 'Paper', broker: 'Broker'}[entry.source] ?? 'Manual', auto ? 'positive' : ''));
    if (entry.strategy) badges.append(node('span', entry.strategy, 'badge journal-strategy'));
    if (pnl !== null) badges.append(badge('Realized ' + money(pnl / 100), pnl > 0 ? 'positive' : pnl < 0 ? 'negative' : ''));
    header.append(badges);
    left.append(header);
    if (trade) {
      const facts = [trade.action, trade.side === 'SHARES' ? Number.isFinite(trade.shares) && `${trade.shares} shares` + (Number.isFinite(trade.price) ? ' @ ' + money(trade.price) : '') :
        trade.contracts && `${trade.contracts} × ${trade.side === 'PUT' ? 'put' : 'call'}`,
        Number.isFinite(trade.strike) && 'strike ' + money(trade.strike), trade.expiration && 'exp ' + dateLabel(trade.expiration),
        Number.isFinite(trade.credit) && 'credit ' + money(trade.credit),
        Number.isFinite(trade.monthlyYieldPct) && trade.monthlyYieldPct.toFixed(2) + '% / 30d',
        Number.isFinite(trade.delta) && 'Δ ' + trade.delta.toFixed(2)].filter(Boolean);
      left.append(node('p', facts.join(' · '), 'journal-facts'));
    }
    if (advice) {
      const box = node('section', undefined, 'journal-advice');
      box.dataset.tone = advice.tone ?? 'info';
      box.setAttribute('aria-label', 'Options Lab advice');
      box.append(node('h4', 'Options Lab Advice'), node('p', advice.verdict, 'journal-verdict'));
      // Phones show the verdict and open the reasons on request.
      const why = node('details');
      why.open = !matchMedia('(max-width: 767px)').matches;
      why.append(node('summary', 'Why and what next'));
      const items = [...(advice.takeaways ?? []), ...(advice.warnings ?? []).map(text => '⚠ ' + text)];
      if (items.length) {
        const ul = node('ul');
        ul.append(...items.map(text => node('li', text)));
        why.append(ul);
      }
      if (advice.nextStep) why.append(node('p', 'Next: ' + advice.nextStep, 'journal-next'));
      if (why.childElementCount > 1) box.append(why);
      left.append(box);
    }
    const userTags = (entry.tags ?? []).filter(tag => !journalPnlTag.test(tag));
    if (userTags.length) {
      const tags = node('ul', undefined, 'journal-tags');
      tags.setAttribute('aria-label', 'Tags');
      tags.append(...userTags.map(tag => node('li', tag, 'badge')));
      left.append(tags);
    }
    // Right column: the user's own note, editable in place.
    const right = node('div', undefined, 'journal-mine');
    const label = node('label', 'My note');
    const area = node('textarea');
    area.setAttribute('aria-label', 'My note for ' + ([entry.ticker, entry.tradedOn && dateLabel(entry.tradedOn)].filter(Boolean).join(' ') || 'this entry'));
    area.name = 'inlineNote';
    area.rows = 5;
    area.maxLength = 4000;
    area.value = entry.draft ?? entry.note ?? '';
    // Keep unsaved text when filters or a refresh rebuild the cards.
    area.addEventListener('input', () => { entry.draft = area.value; });
    area.placeholder = auto ? 'Your thesis, emotions or lessons for this trade.' : '';
    label.append(area);
    const controls = node('div', undefined, 'builder-actions');
    const save = action('Save note', () => {
      const note = area.value;
      if (!auto && !note.trim()) { feedback(status, 'A manual note cannot be empty.', 'error'); area.focus(); return; }
      void request.run('Saving note…', async signal => {
        const {data: saved} = await api(`journal/${entry.id}`, 'PATCH', signal, {note});
        if (signal.aborted) return;
        Object.assign(entry, saved);
        delete entry.draft;
        area.value = entry.note ?? '';
        return 'Note saved.';
      });
    }, 'button-primary');
    controls.append(save);
    // Only an unexpired short option can still be open. The drawer says when the last sync no longer lists it.
    if (onStats && entry.source === 'broker' && trade?.action === 'Sold to open' && (trade.currency ?? 'USD') === 'USD' && trade.expiration >= marketDay(Date.now())) {
      const stats = action('Stats', () => onStats({ticker: entry.ticker, kind: trade.side, strike: trade.strike, expiration: trade.expiration, contracts: trade.contracts, entry: trade.price}));
      stats.setAttribute('aria-label', 'Stats for ' + entry.ticker + ' ' + money(trade.strike) + ' ' + dateLabel(trade.expiration));
      article.classList.add('inspectable');
      article.onclick = e => { if (!e.target.closest('button,details,a,textarea,input,select,label')) stats.click(); };
      controls.append(stats);
    }
    if (!auto) controls.append(action('Edit', () => edit(entry)));
    controls.append(action('Delete', async () => {
      if (fields.disabled || !await confirmAction({title: auto ? 'Delete tracked trade?' : 'Delete trade note?',
        description: auto ? 'This entry, its advice and your note will be removed. It is not recreated on the next sync.' :
          'This note and its tags will be removed from the journal.', label: 'Delete'})) return;
      void request.run('Deleting note…', async signal => {
        await api(`journal/${entry.id}`, 'DELETE', signal);
        if (signal.aborted) return;
        if (editing === entry.id) clearForm();
        await refresh(signal, view, keptLimit());
        return 'Note deleted.';
      });
    }, 'button-danger'));
    right.append(label, controls);
    article.append(left, right);
    return article;
  }

  cancel.addEventListener('click', () => {
    clearForm();
    form.elements.note.focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const {ticker, strategy, tradedOn, note, tags, realizedPnl} = form.elements;
    const userTags = tags.value.split(/\r?\n/).map(tag => tag.trim()).filter(Boolean);
    const pnl = realizedPnl.value === '' ? null : Math.round(realizedPnl.valueAsNumber * 100);
    const body = {ticker: ticker.value.trim() || null, strategy: strategy.value.trim() || null,
      tradedOn: tradedOn.value || null, note: note.value, tags: userTags};
    void request.run('Saving note…', async signal => {
      if (userTags.some(tag => tag.toLowerCase().startsWith(journalPnlPrefix))) throw new Error('Choose a different tag name.');
      if (pnl !== null) {
        if (userTags.length >= 12) throw new Error('Use up to 11 tags when recording realized P&L.');
        body.tags.push(journalPnlPrefix + pnl);
      }
      await api(editing ? `journal/${editing}` : 'journal', editing ? 'PATCH' : 'POST', signal, body);
      if (signal.aborted) return;
      clearForm();
      await refresh(signal, view, keptLimit());
      return 'Note saved.';
    });
  });
  return {
    load: () => loadEntries(requestedView, keptLimit()),
    reset() {
      request.reset(); clearForm(); list.replaceChildren(); metrics.replaceChildren(); busy(list, false);
      entriesData = []; nextCursor = null; requestedView = view = 'all'; search.value = '';
      sortSelect.value = sort = 'date_desc';
      for (const button of viewButtons) {
        button.textContent = viewLabels[button.dataset.view];
        button.setAttribute('aria-pressed', String(button.dataset.view === view));
      }
    },
  };
}

function parseBacktestCsv(value) {
  const fields = ['date', 'open', 'high', 'low', 'close', 'volume'];
  const lines = value.trim().split(/\r?\n/).filter(line => line.trim());
  if (lines[0]?.replaceAll('"', '').replace(/\s/g, '').toLowerCase() === fields.join(',')) lines.shift();
  if (lines.length < 2 || lines.length > 5000) throw new Error('Provide 2 to 5,000 daily OHLCV rows.');
  return lines.map((line, index) => {
    const cells = line.split(',').map(cell => cell.trim().replace(/^"(.*)"$/, '$1'));
    if (cells.length !== fields.length || cells.some(cell => !cell.trim()) ||
        cells.slice(1).some(cell => !Number.isFinite(Number(cell)))) throw new Error(`Invalid OHLCV data row ${index + 1}.`);
    return Object.fromEntries(fields.map((field, column) => [field, column === 0 ? cells[column] : Number(cells[column])]));
  });
}

function setupBacktest(api, table) {
  const form = byId('backtest-form');
  const status = byId('backtest-status');
  const results = byId('backtest-results');
  const resultLink = byId('backtest-result-link');
  const file = byId('backtest-file');
  const request = setupRequests(byId('backtest-fields'), status);
  let priceChart;
  const dropChart = () => { priceChart?.destroy(); priceChart = null; };
  const showSpread = () => setConditionalFields(byId('backtest-spread-fields'), form.elements.strategy.value === 'credit-spread');
  form.elements.strategy.addEventListener('change', showSpread);
  file.addEventListener('change', () => request.run('Reading CSV…', async signal => {
    const selected = file.files[0];
    if (!selected) return;
    if (selected.size > 1024 * 1024) throw new Error('Select a CSV file under 1 MB.');
    const content = await selected.text();
    if (!signal.aborted) form.elements.csv.value = content;
  }));

  // Equity Curve | Underlying Chart: the Market Snapshot chart on the backtested bars, with every entry and exit marked.
  function underlyingView(bars, trades) {
    const ohlcAvailable = bars.every(b => b.high >= Math.max(b.open, b.close, b.low) && b.low <= Math.min(b.open, b.close) && b.low > 0);
    // 16:00 UTC is midday New York, so each daily bar and each date-only trade fall on the same calendar date.
    const seconds = date => Date.parse(date + 'T16:00:00Z') / 1000;
    const contract = t => (t.kind === 'CALL' ? 'Call ' : 'Put ') + money(t.shortStrike) + (t.longStrike ? ' / ' + money(t.longStrike) : '');
    const marks = trades.flatMap(t => [{tradedOn: t.openedOn, side: 'sell', label: 'Open', action: 'Opened ' + contract(t), contract: ''},
      {tradedOn: t.closedOn, side: 'buy', label: t.outcome, action: t.outcome, contract: contract(t), pnl: t.pnl}]);
    const chart = priceChart = createTradingChart({trades: () => marks, label: 'Underlying price from the backtest bars'});
    const section = node('section', undefined, 'surface backtest-price');
    section.append(node('h2', 'Underlying Chart'), chart.root);
    section.hidden = true;
    chart.show({interval: '1d', provider: 'Backtest bars', dataSource: 'uploaded', asOf: null, previousClose: null, ohlcAvailable,
      bars: bars.map(b => ({time: seconds(b.date), open: ohlcAvailable ? b.open : null, high: ohlcAvailable ? b.high : null,
        low: ohlcAvailable ? b.low : null, close: b.close, volume: b.volume}))}, 'backtest');
    return section;
  }
  function viewToggle(equity, price) {
    const box = node('div', undefined, 'tc-group backtest-view');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Backtest chart');
    const buttons = [['Equity Curve', equity], ['Underlying Chart (TradingView + Trades)', price]].map(([text, section]) => {
      const b = node('button', text, 'tc-pill');
      b.type = 'button';
      b.addEventListener('click', () => {
        for (const [other, target] of buttons) { other.setAttribute('aria-pressed', String(other === b)); target.hidden = other !== b; }
      });
      return [b, section];
    });
    buttons[0][0].setAttribute('aria-pressed', 'true');
    buttons[1][0].setAttribute('aria-pressed', 'false');
    box.append(...buttons.map(([b]) => b));
    return box;
  }

  function render({config, metrics, equityCurve, trades, openTrade, endingShares}, bars) {
    const ratio = value => value == null ? '—' : percent.format(value);
    const tone = value => value > 0 ? 'positive' : value < 0 ? 'negative' : '';
    const summary = metricGrid([['Total return', ratio(metrics.totalReturn), tone(metrics.totalReturn)],
      ['Win rate', ratio(metrics.winRate)], ['Max drawdown', ratio(metrics.maxDrawdown)],
      ['Sharpe ratio', metrics.sharpeRatio?.toFixed(2) ?? '—'], ['Ending equity', money(metrics.endingEquity)],
      ['Settled trades', number(trades.length)]]);
    const equity = backtestChart(equityCurve, config.initialCapital);
    if (openTrade) equity.append(node('p', 'Open ' + openTrade.kind.toLowerCase() + ' marked at the last close · ' + money(openTrade.pnl) + ' P&L.', 'builder-note'));
    if (endingShares) equity.append(node('p', 'Shares held at the last close: ' + number(endingShares) + '.', 'builder-note'));
    const price = underlyingView(bars, trades);
    results.replaceChildren(summary, viewToggle(equity, price), equity, price);
    if (!trades.length) {
      results.append(emptyState('No settled trades', 'No simulated trades settled during this price history.'));
      return;
    }
    const labels = {expired: 'Expired', assigned: 'Assigned', 'called-away': 'Called away', 'spread-settled': 'Spread settled'};
    const detail = node('details');
    const tradesTable = table('Settled trades', ['Opened', 'Settled', 'Option', 'Short strike', 'Long strike', 'Outcome', 'P&L'],
      trades.map(trade => [dateLabel(trade.openedOn), dateLabel(trade.closedOn), trade.kind === 'CALL' ? 'Call' : 'Put', money(trade.shortStrike),
        money(trade.longStrike), badge(labels[trade.outcome] ?? trade.outcome), money(trade.pnl)]), {numeric: [3, 4, 6]});
    tradesTable.querySelector('h2').classList.add('sr-only');
    detail.append(node('summary', 'Settled trades (' + number(trades.length) + ')'), tradesTable);
    results.append(detail);
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    const {strategy, shortDelta, dte, initialCapital, spreadType, spreadWidth, csv} = form.elements;
    void request.run('Running backtest…', async signal => {
      resultLink.hidden = true;
      dropChart();
      results.replaceChildren(skeleton());
      busy(results, true);
      try {
        const body = {strategy: strategy.value, shortDelta: shortDelta.valueAsNumber, dte: dte.valueAsNumber,
          initialCapital: initialCapital.valueAsNumber, bars: parseBacktestCsv(csv.value)};
        if (body.strategy === 'credit-spread') Object.assign(body, {spreadType: spreadType.value, spreadWidth: spreadWidth.valueAsNumber});
        const {data} = await api('backtest', 'POST', signal, body);
        if (signal.aborted) return;
        render(data, body.bars);
        resultLink.hidden = false;
        return 'Simulated ' + number(data.equityCurve.length) + ' daily bars.';
      } finally {
        if (!signal.aborted) {
          const pending = results.querySelector('.skeleton');
          if (pending) pending.replaceWith(emptyState('No simulation results', 'Review the inputs and run the backtest again.'));
          busy(results, false);
        }
      }
    });
  });
  return {reset() {
    request.reset();
    form.reset();
    showSpread();
    resultLink.hidden = true;
    dropChart();
    busy(results, false);
    results.replaceChildren(emptyState('No simulation run yet', 'Upload or paste daily prices, then run the backtest to see returns, equity, and simulated trades.'));
  }};
}

export function setupWorkspaceTabs(api, table, {onStats} = {}) {
  const tablist = document.querySelector('.workspace-tabs');
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(tab => byId(tab.getAttribute('aria-controls')));
  const tools = new Map([['tab-alerts', setupAlerts(api, table)], ['tab-journal', setupJournal(api, onStats)],
    ['tab-backtest', setupBacktest(api, table)]]);
  const mobile = matchMedia('(max-width: 767px)');
  const updateOrientation = () => tablist.setAttribute('aria-orientation', mobile.matches ? 'horizontal' : 'vertical');
  mobile.addEventListener('change', updateOrientation);
  updateOrientation();
  let selected = 0;

  function setTabStop(index) {
    tabs.forEach((tab, i) => { tab.tabIndex = i === index ? 0 : -1; });
  }

  function select(index, load = true) {
    selected = index;
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      panels[i].hidden = i !== index;
    });
    setTabStop(index);
    if (load && panels[index].getBoundingClientRect().top < 0) window.scrollTo(0, 0);
    if (mobile.matches && load) tabs[index].scrollIntoView({block: 'nearest', inline: 'nearest'});
    if (load) return tools.get(tabs[index].id)?.load?.();
  }

  function bind(tab) {
    tab.addEventListener('click', () => select(tabs.indexOf(tab)));
    tab.addEventListener('keydown', event => {
      const prev = mobile.matches ? 'ArrowLeft' : 'ArrowUp';
      const next = mobile.matches ? 'ArrowRight' : 'ArrowDown';
      const visible = tabs.filter(item => item.offsetWidth);
      const i = visible.indexOf(tab);
      const target = {[prev]: visible[(i - 1 + visible.length) % visible.length], [next]: visible[(i + 1) % visible.length],
        Home: visible[0], End: visible.at(-1)}[event.key];
      const destination = target && tabs.indexOf(target);
      if (destination === undefined) return;
      event.preventDefault();
      setTabStop(destination);
      tabs[destination].focus();
    });
  }
  tabs.forEach(bind);
  tablist.addEventListener('focusout', event => {
    if (!tablist.contains(event.relatedTarget)) setTabStop(selected);
  });
  return {
    async manageAlerts(position) {
      const loading = select(tabs.findIndex(tab => tab.id === 'tab-alerts'));
      const target = tools.get('tab-alerts').manage(position);
      // Loading disables the form; move focus only once it is usable again.
      await loading;
      target.focus();
    },
    addTab(tab, panel, load) {
      tabs.push(tab);
      panels.push(panel);
      tools.set(tab.id, {load, reset() {}});
      bind(tab);
    },
    setUser: userId => tools.get('tab-alerts').setUser(userId),
    // A brokerage sync may have journaled new fills: reload the journal if it is on screen.
    journalChanged() { if (tabs[selected]?.id === 'tab-journal') void tools.get('tab-journal').load(); },
    reset() { tools.forEach(tool => tool.reset()); select(0, false); },
  };
}
