import {badge, busy, confirmAction, dateLabel, emptyState, feedback, metricGrid, money, node, number, skeleton, timeLabel} from './ui.js';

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
  const request = setupRequests(byId('alert-fields'), status);
  const toggleFields = () => {
    const expiration = form.elements.kind.value === 'expiration';
    byId('alert-expiration-fields').hidden = !expiration;
    form.elements.daysBefore.disabled = !expiration;
    setConditionalFields(byId('alert-itm-fields'), !expiration);
  };
  form.elements.kind.addEventListener('change', toggleFields);

  async function refresh(signal) {
    const {data} = await api('alerts', 'GET', signal);
    if (signal.aborted) return;
    const restoreFocus = rules.contains(document.activeElement);
    const heading = node('h2', 'Alert rules');
    heading.tabIndex = -1;
    rules.replaceChildren(heading);
    if (!data.rules.length) rules.append(emptyState('No alert rules yet', 'Add an expiration or in-the-money rule to monitor a contract.', 'h3'));
    const entries = node('div', undefined, 'entry-list');
    for (const rule of data.rules) {
      const threshold = rule.kind === 'expiration' ? `Within ${rule.daysBefore} days of expiration` :
        `${rule.optionType === 'CALL' ? 'Call' : 'Put'} at $${quotePrice.format(rule.strike)} · ${rule.thresholdPercent}% minimum in the money`;
      const state = rule.triggeredAt ? 'Triggered' : rule.enabled ? 'Enabled' : 'Paused';
      const row = node('article');
      row.className = 'phase-entry';
      const heading = node('div', undefined, 'entry-heading');
      heading.append(node('h3', rule.ticker + ' · ' + dateLabel(rule.expiration)),
        badge(state, rule.triggeredAt ? 'warning' : rule.enabled ? 'positive' : ''));
      row.append(heading, node('p', threshold, 'builder-note'));
      const controls = node('div');
      controls.className = 'builder-actions';
      if (!rule.triggeredAt) {
        controls.append(action(rule.enabled ? 'Pause' : 'Resume', () => request.run('Updating rule…', async signal => {
          await api(`alerts/${rule.id}`, 'PATCH', signal, {enabled: !rule.enabled});
          await refresh(signal);
          return 'Rule updated.';
        })));
      }
      controls.append(action('Remove', async () => {
        if (!await confirmAction({title: 'Remove alert rule?',
          description: 'This rule will stop monitoring ' + rule.ticker + '.', label: 'Remove rule'})) return;
        await request.run('Removing rule…', async signal => {
          await api('alerts/' + rule.id, 'DELETE', signal);
          await refresh(signal);
          return 'Rule removed.';
        });
      }, 'button-danger'));
      row.append(controls);
      entries.append(row);
    }
    if (entries.childElementCount) rules.append(entries);
    if (restoreFocus) heading.focus({preventScroll: true});
    history.replaceChildren(data.history.length ? table('Alert history',
      ['Raised', 'Ticker', 'Trigger', 'Expiration', 'Days left', 'Spot'],
      data.history.map(event => [timeLabel(event.triggeredAt), event.ticker,
        event.kind === 'expiration' ? 'Expiration' : `${event.optionType === 'CALL' ? 'Call' : 'Put'} in the money at $${quotePrice.format(event.strike)}`,
        dateLabel(event.expiration), number(event.daysToExpiration), event.spot === null ? '—' : '$' + quotePrice.format(event.spot)]),
      {numeric: [4, 5]}) : emptyState('No alert history yet', 'Triggered alerts will appear here after you check your rules.'));
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const {ticker, expiration, kind, daysBefore, optionType, strike, thresholdPercent} = form.elements;
    const condition = kind.value === 'expiration' ? {daysBefore: daysBefore.valueAsNumber} :
      {optionType: optionType.value, strike: strike.valueAsNumber, thresholdPercent: thresholdPercent.valueAsNumber};
    const body = {ticker: ticker.value, expiration: expiration.value, kind: kind.value, ...condition};
    void request.run('Adding rule…', async signal => {
      await api('alerts', 'POST', signal, body);
      if (signal.aborted) return;
      form.reset();
      toggleFields();
      await refresh(signal);
      return 'Rule added.';
    });
  });
  byId('check-alerts').addEventListener('click', () => request.run('Checking alerts…', async signal => {
    const {data} = await api('alerts/check', 'POST', signal);
    await refresh(signal);
    const skipped = data.missingQuotes.length ? ` Quotes unavailable for ${data.missingQuotes.join(', ')}.` : '';
    return `${data.triggered} new ${data.triggered === 1 ? 'alert' : 'alerts'}.${skipped}`;
  }));
  return {
    load: () => request.run('Loading alerts…', async signal => {
      if (!rules.childElementCount) rules.append(node('h2', 'Alert rules'), skeleton());
      busy(rules, true);
      try { await refresh(signal); } finally {
        if (!signal.aborted) {
          const pending = rules.querySelector('.skeleton');
          if (pending) pending.replaceWith(emptyState('Rules unavailable', 'Select Alerts again to reload.', 'h3'));
          busy(rules, false);
        }
      }
    }),
    reset() { request.reset(); form.reset(); toggleFields(); rules.replaceChildren(); history.replaceChildren(); busy(rules, false); },
  };
}

function setupJournal(api) {
  const form = byId('journal-form');
  const fields = byId('journal-fields');
  const status = byId('journal-status');
  const list = byId('journal-entries');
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
    form.elements.tags.value = entry.tags.join('\n');
    byId('journal-form-title').textContent = 'Edit trade note';
    cancel.hidden = false;
    form.elements.note.focus();
  }

  async function refresh(signal) {
    const {data} = await api('journal', 'GET', signal);
    if (signal.aborted) return;
    const restoreFocus = list.contains(document.activeElement);
    const heading = node('h2', 'Recent notes');
    heading.tabIndex = -1;
    list.replaceChildren(heading);
    if (!data.length) list.append(emptyState('No trade notes yet', 'Save a note to start building your journal.', 'h3'));
    const entries = node('div', undefined, 'entry-list');
    for (const entry of data) {
      const heading = [entry.ticker, entry.strategy, entry.tradedOn && dateLabel(entry.tradedOn)].filter(Boolean).join(' · ');
      const article = node('article');
      article.className = 'phase-entry';
      const note = node('p', entry.note);
      note.className = 'journal-note';
      article.append(node('h3', heading || timeLabel(entry.createdAt)), note);
      if (entry.tags.length) {
        const tags = node('ul');
        tags.className = 'journal-tags';
        tags.setAttribute('aria-label', 'Tags');
        tags.append(...entry.tags.map(tag => node('li', tag, 'badge')));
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
    const {ticker, strategy, tradedOn, note, tags} = form.elements;
    const body = {ticker: ticker.value.trim() || null, strategy: strategy.value.trim() || null,
      tradedOn: tradedOn.value || null, note: note.value, tags: tags.value.split(/\r?\n/).map(tag => tag.trim()).filter(Boolean)};
    void request.run('Saving note…', async signal => {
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
    reset() { request.reset(); clearForm(); list.replaceChildren(); busy(list, false); },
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

function equityChart(points) {
  const chart = node('div', undefined, 'chart-scroll');
  chart.tabIndex = 0;
  chart.setAttribute('role', 'region');
  chart.setAttribute('aria-label', 'Equity chart');
  const canvas = node('canvas');
  chart.append(canvas);
  const width = 840, height = 280, left = 104, right = 810, top = 20, bottom = 230;
  const resolution = Math.min(2, devicePixelRatio || 1);
  canvas.width = width * resolution;
  canvas.height = height * resolution;
  canvas.setAttribute('role', 'img');
  const start = points[0], end = points.at(-1);
  const values = points.map(point => point.equity);
  const low = Math.min(...values), high = Math.max(...values);
  canvas.setAttribute('aria-label', 'Simulated equity from ' + dateLabel(start.date) + ' to ' + dateLabel(end.date) +
    ', starting at ' + money(start.equity) + ' and ending at ' + money(end.equity) +
    '. Range ' + money(low) + ' to ' + money(high) + '.');
  const context = canvas.getContext('2d');
  if (!context) return chart;
  context.scale(resolution, resolution);
  const size = high === low ? Math.max(1, high * .01) : (high - low) * .08;
  const min = low - size, max = high + size;
  const x = index => left + index * (right - left) / Math.max(1, points.length - 1);
  const y = value => bottom - (value - min) * (bottom - top) / (max - min);
  const tokens = getComputedStyle(document.documentElement);
  const accent = tokens.getPropertyValue('--accent').trim();
  context.fillStyle = tokens.getPropertyValue('--muted').trim();
  context.strokeStyle = tokens.getPropertyValue('--line').trim();
  context.font = '17px system-ui';
  context.textAlign = 'right';
  const label = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2});
  for (let tick = 0; tick <= 4; tick++) {
    const value = min + (max - min) * tick / 4;
    const position = y(value);
    context.beginPath();
    context.moveTo(left, position);
    context.lineTo(right, position);
    context.stroke();
    context.fillText(label.format(value), left - 12, position + 5);
  }
  context.fillText(dateLabel(end.date), right, 258);
  context.textAlign = 'left';
  context.fillText(dateLabel(start.date), left, 258);

  const trace = () => {
    context.beginPath();
    context.moveTo(x(0), y(start.equity));
    for (let index = 1; index < values.length; index++) context.lineTo(x(index), y(values[index]));
  };
  trace();
  context.lineTo(x(values.length - 1), bottom);
  context.lineTo(left, bottom);
  context.closePath();
  context.fillStyle = tokens.getPropertyValue('--positive-bg').trim();
  context.fill();
  trace();
  context.strokeStyle = accent;
  context.lineWidth = 3;
  context.stroke();
  return chart;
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

  function render({metrics, equityCurve, trades, openTrade, endingShares}) {
    const ratio = value => value == null ? '—' : percent.format(value);
    const tone = value => value > 0 ? 'positive' : value < 0 ? 'negative' : '';
    const summary = metricGrid([['Total return', ratio(metrics.totalReturn), tone(metrics.totalReturn)],
      ['Win rate', ratio(metrics.winRate)], ['Max drawdown', ratio(metrics.maxDrawdown)],
      ['Sharpe-style ratio', metrics.sharpeRatio?.toFixed(2) ?? '—'], ['Ending equity', money(metrics.endingEquity)],
      ['Settled trades', number(trades.length)]]);
    const equity = node('section', undefined, 'surface');
    equity.append(node('h2', 'Simulated equity'), equityChart(equityCurve));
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
  return {reset() { tools.forEach(tool => tool.reset()); select(0, false); }};
}
