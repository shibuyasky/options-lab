import {badge, busy, confirmAction, dateLabel, emptyState, feedback, metricGrid, money, node, number, skeleton, timeLabel} from './ui.js';
import {checkMarketRules, describeMarketRule, marketAlertStore, marketConditions, readMarketRule} from './marketAlerts.js';
import {backtestChart} from './backtestChart.js';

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

function setupRequests(fields, status) {
  let controller = new AbortController();
  return {
    reset() {
      controller.abort();
      controller = new AbortController();
      fields.disabled = false;
      feedback(status);
    },
    async run(message, work) {
      if (fields.disabled) return;
      const {signal} = controller;
      fields.disabled = true;
      feedback(status, message, 'loading');
      const trigger = document.activeElement;
      try {
        const result = await work(signal);
        if (!signal.aborted) feedback(status, result, 'success');
      } catch (error) {
        if (!signal.aborted) feedback(status, error.message, 'error');
      } finally {
        if (!signal.aborted) {
          fields.disabled = false;
          if (document.activeElement === document.body && fields.contains(trigger)) trigger.focus({preventScroll: true});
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
      if (local) {
        const rule = readMarketRule(form);
        store.update(items => [...items, rule]);
        render();
      } else {
        const condition = kind.value === 'expiration' ? {daysBefore: daysBefore.valueAsNumber} :
          {optionType: optionType.value, strike: strike.valueAsNumber, thresholdPercent: thresholdPercent.valueAsNumber};
        await api('alerts', 'POST', signal, {ticker: ticker.value, expiration: expiration.value, kind: kind.value, ...condition});
        await refresh(signal);
      }
      if (signal.aborted) return;
      form.reset();
      toggleFields();
      return 'Rule added.';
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
  return stored ? Number(stored[1]) : null;
}

function setupJournal(api) {
  const form = byId('journal-form');
  const fields = byId('journal-fields');
  const status = byId('journal-status');
  const list = byId('journal-entries');
  const metrics = byId('journal-metrics');
  const cancel = byId('cancel-journal-edit');
  const request = setupRequests(fields, status);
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

  async function refresh(signal) {
    const {data} = await api('journal', 'GET', signal);
    if (signal.aborted) return;
    const closed = data.map(journalResult).filter(pnl => pnl !== null);
    const net = closed.reduce((total, pnl) => total + pnl, 0);
    const rate = closed.length ? percent.format(closed.filter(pnl => pnl > 0).length / closed.length) : '—';
    metrics.replaceChildren(metricGrid([['Closed trades', number(closed.length)], ['Win rate', rate],
      ['Expectancy / trade', closed.length ? money(net / closed.length / 100) : '—'],
      ['Net realized P&L', closed.length ? money(net / 100) : '—', net > 0 ? 'positive' : net < 0 ? 'negative' : '']]),
    node('p', 'Based on realized P&L in the latest 100 journal entries. Breakeven trades count toward the total.', 'builder-note'));
    const restoreFocus = list.contains(document.activeElement);
    const heading = node('h2', 'Recent notes');
    heading.tabIndex = -1;
    list.replaceChildren(heading);
    if (!data.length) list.append(emptyState('No trade notes yet', 'Save a note to start building your journal.', 'h3'));
    const entries = node('div', undefined, 'entry-list');
    for (const entry of data) {
      const heading = [entry.ticker, entry.tradedOn && dateLabel(entry.tradedOn)].filter(Boolean).join(' · ');
      const pnl = journalResult(entry);
      const article = node('article');
      article.className = 'phase-entry';
      const note = node('p', entry.note);
      note.className = 'journal-note';
      const header = node('div', undefined, 'entry-heading');
      header.append(node('h3', heading || timeLabel(entry.createdAt)));
      if (pnl !== null) header.append(badge('Realized ' + money(pnl / 100), pnl > 0 ? 'positive' : pnl < 0 ? 'negative' : ''));
      article.append(header, note);
      const userTags = entry.tags.filter(tag => !journalPnlTag.test(tag));
      if (entry.strategy || userTags.length) {
        const tags = node('ul');
        tags.className = 'journal-tags';
        tags.setAttribute('aria-label', 'Strategy and tags');
        if (entry.strategy) tags.append(node('li', entry.strategy, 'badge journal-strategy'));
        tags.append(...userTags.map(tag => node('li', tag, 'badge')));
        article.append(tags);
      }
      const controls = node('div');
      controls.className = 'builder-actions';
      controls.append(action('Edit', () => edit(entry)), action('Delete', async () => {
        if (fields.disabled || !await confirmAction({title: 'Delete trade note?',
          description: 'This note and its tags will be removed from the journal.', label: 'Delete note'})) return;
        void request.run('Deleting note…', async signal => {
          await api(`journal/${entry.id}`, 'DELETE', signal);
          if (signal.aborted) return;
          if (editing === entry.id) clearForm();
          await refresh(signal);
          return 'Note deleted.';
        });
      }, 'button-danger'));
      article.append(controls);
      entries.append(article);
    }
    if (entries.childElementCount) list.append(entries);
    if (restoreFocus) heading.focus({preventScroll: true});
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
      await refresh(signal);
      return 'Note saved.';
    });
  });
  return {
    load: () => request.run('Loading notes…', async signal => {
      if (!list.childElementCount) list.append(node('h2', 'Recent notes'), skeleton());
      busy(list, true);
      try { await refresh(signal); } finally {
        if (!signal.aborted) {
          const pending = list.querySelector('.skeleton');
          if (pending) pending.replaceWith(emptyState('Notes unavailable', 'Select Journal again to reload.', 'h3'));
          busy(list, false);
        }
      }
    }),
    reset() { request.reset(); clearForm(); list.replaceChildren(); metrics.replaceChildren(); busy(list, false); },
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
  const showSpread = () => setConditionalFields(byId('backtest-spread-fields'), form.elements.strategy.value === 'credit-spread');
  form.elements.strategy.addEventListener('change', showSpread);
  file.addEventListener('change', () => request.run('Reading CSV…', async signal => {
    const selected = file.files[0];
    if (!selected) return;
    if (selected.size > 1024 * 1024) throw new Error('Select a CSV file under 1 MB.');
    const content = await selected.text();
    if (!signal.aborted) form.elements.csv.value = content;
  }));

  function render({config, metrics, equityCurve, trades, openTrade, endingShares}) {
    const ratio = value => value == null ? '—' : percent.format(value);
    const tone = value => value > 0 ? 'positive' : value < 0 ? 'negative' : '';
    const summary = metricGrid([['Total return', ratio(metrics.totalReturn), tone(metrics.totalReturn)],
      ['Win rate', ratio(metrics.winRate)], ['Max drawdown', ratio(metrics.maxDrawdown)],
      ['Sharpe ratio', metrics.sharpeRatio?.toFixed(2) ?? '—'], ['Ending equity', money(metrics.endingEquity)],
      ['Settled trades', number(trades.length)]]);
    const equity = backtestChart(equityCurve, config.initialCapital);
    if (openTrade) equity.append(node('p', 'Open ' + openTrade.kind.toLowerCase() + ' marked at the last close · ' + money(openTrade.pnl) + ' P&L.', 'builder-note'));
    if (endingShares) equity.append(node('p', 'Shares held at the last close: ' + number(endingShares) + '.', 'builder-note'));
    results.replaceChildren(summary, equity);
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
      results.replaceChildren(skeleton());
      busy(results, true);
      try {
        const body = {strategy: strategy.value, shortDelta: shortDelta.valueAsNumber, dte: dte.valueAsNumber,
          initialCapital: initialCapital.valueAsNumber, bars: parseBacktestCsv(csv.value)};
        if (body.strategy === 'credit-spread') Object.assign(body, {spreadType: spreadType.value, spreadWidth: spreadWidth.valueAsNumber});
        const {data} = await api('backtest', 'POST', signal, body);
        if (signal.aborted) return;
        render(data);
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
    busy(results, false);
    results.replaceChildren(emptyState('No simulation run yet', 'Upload or paste daily prices, then run the backtest to see returns, equity, and simulated trades.'));
  }};
}

export function setupWorkspaceTabs(api, table) {
  const tablist = document.querySelector('.workspace-tabs');
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(tab => byId(tab.getAttribute('aria-controls')));
  const tools = new Map([['tab-alerts', setupAlerts(api, table)], ['tab-journal', setupJournal(api)],
    ['tab-backtest', setupBacktest(api, table)]]);
  const mobile = matchMedia('(max-width: 760px)');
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
    if (load) void tools.get(tabs[index].id)?.load?.();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', event => {
      const prev = mobile.matches ? 'ArrowLeft' : 'ArrowUp';
      const next = mobile.matches ? 'ArrowRight' : 'ArrowDown';
      const destination = {[prev]: (index - 1 + tabs.length) % tabs.length, [next]: (index + 1) % tabs.length,
        Home: 0, End: tabs.length - 1}[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      setTabStop(destination);
      tabs[destination].focus();
    });
  });
  tablist.addEventListener('focusout', event => {
    if (!tablist.contains(event.relatedTarget)) setTabStop(selected);
  });
  return {
    setUser: userId => tools.get('tab-alerts').setUser(userId),
    reset() { tools.forEach(tool => tool.reset()); select(0, false); },
  };
}
