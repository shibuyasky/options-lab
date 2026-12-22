import {strikeWindow} from './strikeWindow.js';
import {node, timeLabel} from '../ui.js';
import {contractKey, expectedMove, quotedPrice, sourceLabel} from './chainData.js';
import {calendarDays} from './optionMath.js';
import {estimatedDelta} from '../csp.js';

export const usd = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'}).format;
const decimal = new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format;
const integer = new Intl.NumberFormat('en-US').format;
const shortDate = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: '2-digit', timeZone: 'UTC'}).format;
const display = (value, format) => Number.isFinite(value) ? format(value) : '—';
const metrics = [['volume', 'Vol'], ['openInterest', 'OI'], ['iv', 'IV'], ['delta', 'Δ'], ['theta', 'Θ']];

export function expirationPills(target, dates, active, spot, fallbackIv, onSelect, showAll = false) {
  const previousScroll = target.scrollLeft;
  const focusedDate = target.contains(document.activeElement) ? document.activeElement.dataset.expiration : null;
  const buttons = dates.map(({date, days, iv}) => {
    const selected = date === active;
    const move = expectedMove(spot, iv ?? fallbackIv, days);
    const pill = node('button', undefined, 'lab-expiry');
    pill.type = 'button';
    pill.dataset.expiration = date;
    pill.setAttribute('aria-pressed', String(selected));
    pill.title = iv == null && move !== null ? 'Implied move estimated using available near-the-money IV' : 'One standard deviation implied move';
    // Same browser-side calendar count as the Wheel verdict, so a cached chain never shows a different day count.
    pill.append(node('strong', shortDate(new Date(date))), node('span', Math.max(0, calendarDays(date, Date.now())) + ' DTE'),
      node('small', move === null ? 'Move —' : (iv == null ? '≈ ±' : '±') + usd(move)));
    pill.addEventListener('click', () => onSelect(date));
    return pill;
  });
  if (showAll) {
    const all = node('button', undefined, 'lab-expiry');
    all.type = 'button';
    all.dataset.expiration = '';
    all.setAttribute('aria-pressed', String(!active));
    all.append(node('strong', 'All in range'), node('small', dates.length + ' dates'));
    all.addEventListener('click', () => onSelect(null));
    buttons.unshift(all);
  }
  target.replaceChildren(...buttons);
  target.scrollLeft = previousScroll;
  buttons.find(button => button.dataset.expiration === focusedDate)?.focus({preventScroll: true});
  const selected = buttons.find(button => button.dataset.expiration === (active ?? ''));
  if (selected && target.clientWidth && (selected.offsetLeft < target.scrollLeft ||
      selected.offsetLeft + selected.offsetWidth > target.scrollLeft + target.clientWidth)) {
    target.scrollLeft = selected.offsetLeft - target.clientWidth / 2 + selected.offsetWidth / 2;
  }
}

function quoteCell(contract, side, buttons, onQuote) {
  const cell = node('td', undefined, 'lab-quote-cell');
  const price = quotedPrice(contract, side);
  if (price === null) {
    cell.textContent = display(side === 'sell' ? contract?.bid : contract?.ask, decimal);
    return cell;
  }
  const control = node('button', decimal(price), 'lab-quote');
  control.type = 'button';
  control.dataset.side = side;
  control.dataset.key = contractKey(contract);
  control.setAttribute('aria-label', (side === 'sell' ? 'Sell' : 'Buy') + ' ' + usd(contract.strike) +
    ' ' + contract.kind.toLowerCase() + ' at ' + usd(price));
  control.title = control.getAttribute('aria-label');
  control.addEventListener('click', () => onQuote(contract, side));
  buttons.push({control, side, key: contractKey(contract)});
  cell.append(control);
  return cell;
}

function metricCell(contract, name, depthMax) {
  const value = contract?.[name];
  const depth = name === 'volume' || name === 'openInterest';
  const format = depth ? integer : name === 'iv' ? n => (n * 100).toFixed(1) + '%' : decimal;
  const cell = node('td', undefined, depth ? 'lab-depth' : undefined);
  if (depth && Number.isFinite(value)) cell.style.setProperty('--depth', (100 * Math.sqrt(value / depthMax[name])) + '%');
  const estimated = (name === 'delta' || name === 'theta') && Number.isFinite(value) && estimatedDelta(contract);
  cell.append(node('span', display(value, format) + (estimated ? ' est.' : '')));
  return cell;
}

/** ticket: the contract under review. Its row is marked, and kept even when it falls outside the strike window. */
export function renderChainTable(target, chain, move, onQuote, limit = 'all', ticket = null) {
  const calls = new Map(chain.calls.map(contract => [contract.strike, contract]));
  const puts = new Map(chain.puts.map(contract => [contract.strike, contract]));
  // Only the ATM-centered window is drawn; the full chain stays loaded for legs, scoring and rolls.
  const span = strikeWindow([...calls.keys(), ...puts.keys()], chain.spot, limit);
  const marked = ticket && (ticket.kind === 'CALL' ? calls : puts).has(ticket.strike) ? ticket.strike : null;
  const strikes = marked === null || span.strikes.includes(marked) ? span.strikes : [...span.strikes, marked].sort((a, b) => a - b);
  const buttons = [];
  const depthMax = {volume: 1, openInterest: 1};
  for (const contract of [...chain.calls, ...chain.puts]) {
    for (const name of Object.keys(depthMax)) depthMax[name] = Math.max(depthMax[name], contract[name] ?? 0);
  }
  const table = node('table', undefined, 'lab-chain-table');
  table.append(node('caption', chain.symbol + ' option chain for ' + chain.expiration, 'sr-only'));
  const head = table.createTHead();
  const group = head.insertRow();
  for (const [label, span, css] of [['Calls', 7, 'lab-calls'], ['Strike', 1, 'lab-strike'], ['Puts', 7, 'lab-puts']]) {
    const th = node('th', label, css);
    th.colSpan = span;
    th.scope = span === 1 ? 'col' : 'colgroup';
    group.append(th);
  }
  const columns = head.insertRow();
  for (const label of [...metrics.map(([, label]) => label), 'Bid', 'Ask', 'USD', 'Bid', 'Ask',
    ...[...metrics].reverse().map(([, label]) => label)]) {
    const th = node('th', label, label === 'USD' ? 'lab-strike' : undefined);
    th.scope = 'col';
    th.title = {Vol: 'Volume', OI: 'Open interest', IV: 'Implied volatility', 'Δ': 'Delta', 'Θ': 'Daily theta',
      Bid: 'Bid · Sell', Ask: 'Ask · Buy'}[label] ?? '';
    columns.append(th);
  }
  const body = table.createTBody();
  let spotRow, ticketRow;
  const markers = [
    ...(move === null ? [] : [[Math.max(0, chain.spot - move), '−1 SD'], [chain.spot + move, '+1 SD']]),
    [chain.spot, 'Spot'],
  ].sort(([a], [b]) => a - b);
  function marker(price, label) {
    const row = body.insertRow();
    row.className = label === 'Spot' ? 'lab-spot-row' : 'lab-boundary';
    const cell = row.insertCell();
    cell.colSpan = 15;
    cell.append(node('span', label + ' ' + usd(price)));
    if (label === 'Spot') spotRow = row;
  }
  for (const strike of strikes) {
    while (markers.length && markers[0][0] <= strike) marker(...markers.shift());
    const row = body.insertRow();
    const call = calls.get(strike), put = puts.get(strike);
    const callCells = [...metrics.map(([name]) => metricCell(call, name, depthMax)),
      quoteCell(call, 'sell', buttons, onQuote), quoteCell(call, 'buy', buttons, onQuote)];
    const putCells = [quoteCell(put, 'sell', buttons, onQuote), quoteCell(put, 'buy', buttons, onQuote),
      ...[...metrics].reverse().map(([name]) => metricCell(put, name, depthMax))];
    if (call && strike < chain.spot) callCells.forEach(cell => cell.classList.add('lab-itm-call'));
    if (put && strike > chain.spot) putCells.forEach(cell => cell.classList.add('lab-itm-put'));
    const strikeCell = node('th', decimal(strike), 'lab-strike');
    strikeCell.scope = 'row';
    row.append(...callCells, strikeCell, ...putCells);
    if (strike === marked) {
      ticketRow = row;
      row.className = 'lab-ticket-row';
      strikeCell.title = 'Contract under review';
    }
  }
  for (const [price, label] of markers) marker(price, label);
  if (!strikes.length) {
    const empty = body.insertRow().insertCell();
    empty.colSpan = 15;
    empty.textContent = 'No option contracts are available for this expiration.';
  }
  target.replaceChildren(table);
  return {
    span,
    sync(legs) {
      const selected = new Map(legs.map(leg => [contractKey(leg), leg.side]));
      for (const {control, side, key} of buttons) control.setAttribute('aria-pressed', String(selected.get(key) === side));
    },
    /** Jump to ATM. reveal() prefers the contract under review. */
    reveal() { this.center(ticketRow); },
    center(row = spotRow) {
      if (!row || !target.clientHeight) return;
      const viewport = target.getBoundingClientRect();
      const center = row.getBoundingClientRect();
      target.scrollTop += center.top - viewport.top - (viewport.height - center.height) / 2;
      const strike = table.querySelector('.lab-strike').getBoundingClientRect();
      target.scrollLeft += strike.left - viewport.left - (viewport.width - strike.width) / 2;
    },
  };
}

export function chainSource(chain) {
  return [sourceLabel(chain.dataSource), chain.provider, chain.asOf && timeLabel(chain.asOf)].filter(Boolean).join(' · ');
}
