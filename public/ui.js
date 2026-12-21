import {currency, quantity} from './formatters.js';

const calendar = new Intl.DateTimeFormat('en-US', {dateStyle: 'medium', timeZone: 'UTC'});
const localTime = new Intl.DateTimeFormat('en-US', {dateStyle: 'medium', timeStyle: 'short'});

export function money(value, code) {
  const formatted = currency(value, code);
  return formatted === '?' ? '—' : formatted;
}
export function number(value) {
  const formatted = quantity(value);
  return formatted === '?' ? '—' : formatted;
}

export function dateLabel(value) {
  const date = new Date(value ?? '');
  return Number.isFinite(date.getTime()) ? calendar.format(date) : '—';
}

export function timeLabel(value) {
  const date = new Date(value ?? '');
  return Number.isFinite(date.getTime()) ? localTime.format(date) : '—';
}

export function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function feedback(element, text = '', state = '') {
  element.dataset.state = state;
  element.textContent = text;
}

export function badge(text, tone = '') {
  const element = node('span', text, 'badge');
  element.dataset.tone = tone;
  return element;
}

/** Cash for a table cell. Negative broker cash is money owed, so it reads as a margin debit. */
export const cashCell = (value, code) => Number(value) < 0 ? badge('Margin Debit ' + money(-value, code) + ' · Available Cash ' + money(0,code), 'warning') : money(value, code);

/** recover: optional [label, onClick], a way back out of a filtered-empty view. */
export function emptyState(title, description, level = 'h2', recover) {
  const block = node('div', undefined, 'empty-state');
  block.append(node(level, title), node('p', description));
  if (recover) {
    const button = node('button', recover[0]);
    button.type = 'button';
    button.addEventListener('click', recover[1]);
    block.append(button);
  }
  return block;
}

export function skeleton() {
  const block = node('div', undefined, 'surface skeleton');
  block.setAttribute('aria-hidden', 'true');
  block.append(node('span'), node('span'), node('span'));
  return block;
}

export function busy(target, isBusy) {
  target.setAttribute('aria-busy', String(isBusy));
}

export function metricGrid(entries) {
  const list = node('dl', undefined, 'payoff-metrics');
  for (const [label, value, tone] of entries) {
    const item = node('div');
    const metric = node('dd', value);
    if (tone) metric.dataset.tone = tone;
    item.append(node('dt', label), metric);
    list.append(item);
  }
  return list;
}

export function dataTable(title, headers, rows, {level = 'h2', numeric = []} = {}) {
  const section = node('section', undefined, 'data-card');
  const scroller = node('div', undefined, 'table-scroll');
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', title);
  const table = node('table');
  table.setAttribute('aria-label', title);
  const head = table.createTHead().insertRow();
  headers.forEach((label, index) => {
    const cell = node('th', label);
    cell.scope = 'col';
    if (numeric.includes(index)) cell.dataset.align = 'number';
    head.append(cell);
  });
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    values.forEach((value, index) => {
      const cell = row.insertCell();
      if (typeof headers[index] === 'string') cell.dataset.label = headers[index];
      if (numeric.includes(index)) cell.dataset.align = 'number';
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value ?? '—';
    });
  }
  scroller.append(table);
  section.append(node(level, title), scroller);
  return section;
}

export async function confirmAction({title, description, label}) {
  const dialog = document.getElementById('confirm-dialog');
  if (dialog.open) return false;
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-description').textContent = description;
  document.getElementById('confirm-action').textContent = label;
  dialog.returnValue = 'cancel';
  const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once: true}));
  dialog.showModal();
  await closed;
  return dialog.returnValue === 'confirm';
}

/** The journal sort control, shared by the Live and Paper journals. */
export const JOURNAL_SORTS = [['date_desc', 'Date: Newest'], ['date_asc', 'Date: Oldest'], ['pnl_desc', 'Profit: Highest'],
  ['pnl_asc', 'Profit: Lowest'], ['ticker_asc', 'Ticker: A–Z'], ['strategy_asc', 'Strategy: A–Z']];
export function journalSortSelect() {
  const select = document.createElement('select');
  select.className = 'journal-sort';
  select.setAttribute('aria-label', 'Sort journal entries');
  select.append(...JOURNAL_SORTS.map(([value, label]) => new Option(label, value)));
  return select;
}
