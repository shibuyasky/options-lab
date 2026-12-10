import {currency} from './formatters.js';

const byId = id => document.getElementById(id);
const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 2});
const quotePrice = new Intl.NumberFormat('en-US', {maximumFractionDigits: 8});
const money = value => currency(value, 'USD');

function node(tag, label) {
  const element = document.createElement(tag);
  if (label !== undefined) element.textContent = label;
  return element;
}

function action(label, callback) {
  const button = node('button', label);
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
      status.textContent = '';
    },
    async run(message, work) {
      if (fields.disabled) return;
      const {signal} = controller;
      fields.disabled = true;
      status.textContent = message;
      try {
        const result = await work(signal);
        if (!signal.aborted) status.textContent = result ?? '';
      } catch (error) {
        if (!signal.aborted) status.textContent = error.message;
      } finally {
        if (!signal.aborted) fields.disabled = false;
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
    rules.replaceChildren(node('h3', 'Alert rules'));
    if (!data.rules.length) rules.append(node('p', 'No alert rules yet.'));
    for (const rule of data.rules) {
      const threshold = rule.kind === 'expiration' ? `Within ${rule.daysBefore} days of expiration` :
        `${rule.optionType} at ${quotePrice.format(rule.strike)} · ${rule.thresholdPercent}% minimum ITM`;
      const state = rule.triggeredAt ? 'Triggered' : rule.enabled ? 'Enabled' : 'Paused';
      const row = node('article');
      row.className = 'phase-entry';
      row.append(node('h4', `${rule.ticker} · ${rule.expiration}`), node('p', `${threshold} · ${state}`));
      const controls = node('div');
      controls.className = 'builder-actions';
      if (!rule.triggeredAt) {
        controls.append(action(rule.enabled ? 'Pause' : 'Resume', () => request.run('Updating rule…', async signal => {
          await api(`alerts/${rule.id}`, 'PATCH', signal, {enabled: !rule.enabled});
          await refresh(signal);
          return 'Rule updated.';
        })));
      }
      controls.append(action('Remove', () => request.run('Removing rule…', async signal => {
        await api(`alerts/${rule.id}`, 'DELETE', signal);
        await refresh(signal);
        return 'Rule removed.';
      })));
      row.append(controls);
      rules.append(row);
    }
    history.replaceChildren(data.history.length ? table('Alert history',
      ['Raised', 'Ticker', 'Trigger', 'Expiration', 'Days left', 'Spot'],
      data.history.map(event => [new Date(event.triggeredAt).toLocaleString(), event.ticker,
        event.kind === 'expiration' ? 'Expiration' : `${event.optionType} ITM at ${quotePrice.format(event.strike)}`,
        event.expiration, event.daysToExpiration, event.spot === null ? '—' : quotePrice.format(event.spot)])) :
      node('p', 'No alerts have triggered yet.'));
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
    load: () => request.run('Loading alerts…', refresh),
    reset() { request.reset(); form.reset(); toggleFields(); rules.replaceChildren(); history.replaceChildren(); },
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
    list.replaceChildren(node('h3', 'Recent notes'));
    if (!data.length) list.append(node('p', 'No trade notes yet.'));
    for (const entry of data) {
      const heading = [entry.ticker, entry.strategy, entry.tradedOn].filter(Boolean).join(' · ');
      const article = node('article');
      article.className = 'phase-entry';
      const note = node('p', entry.note);
      note.className = 'journal-note';
      article.append(node('h4', heading || new Date(entry.createdAt).toLocaleDateString()), note);
      if (entry.tags.length) {
        const tags = node('ul');
        tags.className = 'journal-tags';
        tags.setAttribute('aria-label', 'Tags');
        tags.append(...entry.tags.map(tag => node('li', tag)));
        article.append(tags);
      }
      const controls = node('div');
      controls.className = 'builder-actions';
      controls.append(action('Edit', () => edit(entry)), action('Delete', () => {
        if (fields.disabled || !window.confirm('Delete this trade note?')) return;
        void request.run('Deleting note…', async signal => {
          await api(`journal/${entry.id}`, 'DELETE', signal);
          if (signal.aborted) return;
          if (editing === entry.id) clearForm();
          await refresh(signal);
          return 'Note deleted.';
        });
      }));
      article.append(controls);
      list.append(article);
    }
  }

  cancel.addEventListener('click', clearForm);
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
  return {load: () => request.run('Loading notes…', refresh), reset() { request.reset(); clearForm(); list.replaceChildren(); }};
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
  const canvas = node('canvas');
  canvas.width = 720;
  canvas.height = 210;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Account equity from ${points[0].date} to ${points.at(-1).date}, ` +
    `${money(points[0].equity)} to ${money(points.at(-1).equity)}`);
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  const values = points.map(point => point.equity);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const x = index => 18 + index * 684 / (points.length - 1);
  const y = value => low === high ? 105 : 174 - (value - low) * 130 / (high - low);
  context.fillStyle = '#b3c2d7';
  context.font = '15px system-ui';
  context.fillText(money(high), 18, 30);
  if (low !== high) context.fillText(money(low), 18, 196);
  context.strokeStyle = '#9ddbd2';
  context.lineWidth = 2.5;
  context.beginPath();
  context.moveTo(x(0), y(values[0]));
  for (let index = 1; index < values.length; index++) context.lineTo(x(index), y(values[index]));
  context.stroke();
  return canvas;
}

function setupBacktest(api, table) {
  const form = byId('backtest-form');
  const status = byId('backtest-status');
  const results = byId('backtest-results');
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
    const summary = node('dl');
    summary.className = 'payoff-metrics';
    const ratio = value => value === null ? '—' : percent.format(value);
    for (const [label, value] of [['Total return', ratio(metrics.totalReturn)], ['Win rate', ratio(metrics.winRate)],
      ['Max drawdown', ratio(metrics.maxDrawdown)], ['Sharpe-style ratio', metrics.sharpeRatio?.toFixed(2) ?? '—'],
      ['Ending equity', money(metrics.endingEquity)], ['Settled trades', trades.length]]) {
      const item = node('div');
      item.append(node('dt', label), node('dd', value));
      summary.append(item);
    }
    results.replaceChildren(summary, node('h3', 'Equity curve'), equityChart(equityCurve));
    if (openTrade) results.append(node('p', `Open ${openTrade.kind.toLowerCase()} marked at the last close · ${money(openTrade.pnl)} P&L.`));
    if (endingShares) results.append(node('p', `Shares held at the last close: ${endingShares}.`));
    if (trades.length) {
      const detail = node('details');
      detail.append(node('summary', 'Settled trades'), table('Trade results',
        ['Opened', 'Settled', 'Option', 'Short strike', 'Long strike', 'Outcome', 'P&L'], trades.map(trade => [
          trade.openedOn, trade.closedOn, trade.kind, money(trade.shortStrike),
          trade.longStrike === null ? '—' : money(trade.longStrike), trade.outcome.replaceAll('-', ' '), money(trade.pnl),
        ])));
      results.append(detail);
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    results.replaceChildren();
    const {strategy, shortDelta, dte, initialCapital, spreadType, spreadWidth, csv} = form.elements;
    void request.run('Running backtest…', async signal => {
      const body = {strategy: strategy.value, shortDelta: shortDelta.valueAsNumber, dte: dte.valueAsNumber,
        initialCapital: initialCapital.valueAsNumber, bars: parseBacktestCsv(csv.value)};
      if (body.strategy === 'credit-spread') Object.assign(body, {spreadType: spreadType.value, spreadWidth: spreadWidth.valueAsNumber});
      const {data} = await api('backtest', 'POST', signal, body);
      if (signal.aborted) return;
      render(data);
      return `Simulated ${data.equityCurve.length} daily bars.`;
    });
  });
  return {reset() { request.reset(); form.reset(); showSpread(); results.replaceChildren(); }};
}

export function setupWorkspaceTabs(api, table) {
  const tabs = [...document.querySelectorAll('.workspace-tabs [role="tab"]')];
  const panels = tabs.map(tab => byId(tab.getAttribute('aria-controls')));
  const tools = [null, setupAlerts(api, table), setupJournal(api), setupBacktest(api, table)];
  function select(index, load = true) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    if (load) void tools[index]?.load?.();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', event => {
      const next = {ArrowLeft: (index - 1 + tabs.length) % tabs.length, ArrowRight: (index + 1) % tabs.length,
        Home: 0, End: tabs.length - 1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(next);
      tabs[next].focus();
    });
  });
  return {reset() { tools.forEach(tool => tool?.reset()); select(0, false); }};
}
