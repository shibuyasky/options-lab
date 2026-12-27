import {strategyChip} from './strategyHeader.js';
import {preferredStrikeLimit, strikePills, strikeWindow, windowLabel} from './strikeWindow.js';
import {node} from '../ui.js';
import {usd} from './optionChainTable.js';
import {rowScoreButton} from './scoreBreakdown.js';
import {GOOD_SCORE} from './wheelScore.js';

// shortcut: draws the 400 rows nearest spot, virtualize the table if users need far strikes across every expiration at once.
const MAX_ROWS = 400;
const price = value => Number.isFinite(value) ? value.toFixed(2) : '—';
const count = value => Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
const day = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'});
export const shortDay = date => day.format(new Date(date + 'T00:00:00Z'));

const blocked = [[/intrinsic/, 'ITM'], [/cost basis|break-even/, 'Below cost'], [/^Missing, crossed/, r => !(r.bid > 0) ? 'No bid' : r.ask < r.bid ? 'Crossed' : 'Wide spread'],
  [/delta|Δ/i, r => Number.isFinite(r.delta) ? 'High Δ' : 'No Δ'], [/older than|timestamp/, 'Stale quote'], [/Liquidity/, 'Low OI'], [/DTE|Expires/, 'DTE'], [/deliverable/, 'Adjusted']];
/** One short status per row: [label, tone]. The full reasons stay in the row's title. */
export function strikeStatus(row) {
  if (row.reasons.length) {
    const hit = blocked.find(([pattern]) => row.reasons.some(reason => pattern.test(reason)))?.[1] ?? 'Filtered';
    return [typeof hit === 'function' ? hit(row) : hit, 'bad'];
  }
  if (row.repair) return ['Repair call', 'warn'];
  if (row.spread > 20 || !(row.openInterest >= 10)) return ['Thin market', 'warn'];
  if (row.researchOnly) return ['Research', 'warn'];
  return row.score >= GOOD_SCORE ? ['Qualified', 'good'] : ['Gate ' + row.score, 'warn'];
}
export const qualified = row => !row.reasons.length && row.score >= GOOD_SCORE;

/** One side of the chain, strikes ascending, with a spot line between in and out of the money. Every row opens the review. */
export function renderStrikeLadder(pane, options) {
  const {rows, side, spot, dates, week, state, onWeek, onReview} = options;
  state.limit = preferredStrikeLimit(); // One choice drives both chain views.
  const previous = pane.querySelector('.strike-scroll'), key = [rows[0]?.ticker, side, week, state.qualified, state.limit].join('|');
  const keep = previous && state.key === key ? previous.scrollTop : null;
  state.key = key;
  const bar = node('div', undefined, 'strike-bar');
  const expiry = node('select');
  expiry.id = 'strike-expiration';
  expiry.setAttribute('aria-label', 'Ladder expiration');
  expiry.add(new Option('All expirations', ''));
  for (const date of dates) expiry.add(new Option(shortDay(date), date));
  expiry.value = week ?? '';
  expiry.disabled = !onWeek;
  expiry.onchange = () => onWeek(expiry.value || null);
  const choice = node('div', undefined, 'wheel-mode-switch');
  choice.setAttribute('role', 'group');
  choice.setAttribute('aria-label', 'Strikes shown');
  for (const [label, id, on] of [['All Strikes', 'strike-all', false], ['Qualified Only', 'strike-qualified', true]]) {
    const button = node('button', label, state.qualified === on ? 'button-primary' : '');
    button.type = 'button';
    button.id = id;
    button.setAttribute('aria-pressed', String(state.qualified === on));
    button.onclick = () => { state.qualified = on; renderStrikeLadder(pane, options); pane.querySelector('#' + id).focus(); };
    choice.append(button);
  }
  const jump = node('button', 'Jump to ATM');
  jump.type = 'button';
  jump.id = 'strike-atm';
  let shown = state.qualified ? rows.filter(qualified) : [...rows];
  // ATM-centered strike window (10/20/30/40/All); every expiration at a kept strike stays.
  const span = strikeWindow(shown.map(row => row.strike), spot, state.limit), inSpan = new Set(span.strikes);
  shown = shown.filter(row => inSpan.has(row.strike));
  const total = shown.length, cut = total > MAX_ROWS;
  if (cut) shown = shown.sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot)).slice(0, MAX_ROWS);
  shown.sort((a, b) => a.strike - b.strike || a.expiration.localeCompare(b.expiration));
  const pills = strikePills(state.limit, limit => { renderStrikeLadder(pane, options); pane.querySelector('[data-strikes="' + limit + '"]')?.focus(); }, 'strike-count-ladder');
  bar.append(expiry, choice, pills, jump, node('span', windowLabel(span) + ' strikes · ' + (cut ? 'nearest ' + MAX_ROWS + ' of ' : '') + total.toLocaleString('en-US') + (side === 'PUT' ? ' puts' : ' calls') +
    (cut ? '. Pick an expiration to see every strike.' : ''), 'wheel-note strike-window-note'));

  const estimated = rows.length && rows.every(row => row.deltaSource === 'estimated_bs');
  const table = node('table', undefined, 'strike-table');
  table.append(node('caption', (side === 'PUT' ? 'Cash-secured put' : 'Covered call') + ' strike ladder', 'sr-only'));
  const head = table.createTHead().insertRow();
  for (const [label, name] of [['Strike', 'strike'], ['Bid', 'bid'], ['Ask', 'ask'], ['Mid', 'mid'], [estimated ? 'Est. Δ' : 'Delta', 'delta'], ['IV', 'iv'],
    ['30d Yield', 'yield'], ['OI / Vol', 'depth'], ['Status', 'status'], ['Action', 'action']]) {
    const th = node('th', label, 'strike-' + name);
    th.scope = 'col';
    if (name === 'delta' && estimated) th.title = 'The feed sends no Greeks. Black-Scholes delta from its implied volatility.';
    head.append(th);
  }
  const body = table.createTBody();
  let spotRow;
  function drawSpot() {
    spotRow = body.insertRow();
    spotRow.className = 'strike-spot';
    const cell = spotRow.insertCell();
    cell.colSpan = 10;
    const [above, below] = side === 'PUT' ? ['OTM', 'ITM'] : ['ITM', 'OTM'];
    cell.append(node('span', '↑ ' + above), node('strong', 'Spot ' + usd(spot)), node('span', '↓ ' + below));
  }
  for (const row of shown) {
    if (!spotRow && row.strike >= spot) drawSpot();
    const tr = body.insertRow(), [label, tone] = strikeStatus(row);
    if (row.intrinsic > 0) tr.className = 'strike-itm';
    tr.title = row.reasons.join('. ');
    tr.dataset.match = String(qualified(row));
    const name = node('th', price(row.strike), 'strike-strike');
    name.scope = 'row';
    if (!week) name.append(node('small', shortDay(row.expiration)));
    if (row.earningsFlag) {
      const flag=node('small',undefined,'event-warning');flag.title='Earnings Inside DTE';
      flag.append(node('span','Earnings Inside DTE','wide-label'),node('span','ER','phone-only'));name.append(flag);
    }
    tr.append(name);
    const mid = Number.isFinite(row.bid) && Number.isFinite(row.ask) && row.bid >= 0 && row.ask >= row.bid ? (row.bid + row.ask) / 2 : null;
    for (const [field, text] of [['bid', price(row.bid)], ['ask', price(row.ask)], ['mid', price(mid)], ['delta', price(row.delta) + (!estimated && row.deltaSource === 'estimated_bs' ? ' est.' : '')], ['iv', row.iv > 0 ? (row.iv * 100).toFixed(1) + '%' : '—'],
      ['yield', Number.isFinite(row.monthly) ? row.monthly.toFixed(2) + '%' : '—'], ['depth', count(row.openInterest) + ' / ' + count(row.volume)]]) tr.append(node('td', text, 'strike-' + field));
    const otm = 100 * (side === 'PUT' ? 1 : -1) * (1 - row.strike / spot);
    if (spot > 0) tr.querySelector('.strike-delta').dataset.otm = otm.toFixed(Math.abs(otm) < 10 ? 1 : 0) + '%'; // phones show it under delta
    const status = node('td', undefined, 'strike-status'), action = node('td', undefined, 'strike-action');
    status.append(strategyChip(side), node('span', label, 'wheel-score-pill wheel-score-' + tone), rowScoreButton(row, {side}));
    const review = node('button', 'Review');
    review.type = 'button';
    review.dataset.row = row.expiration + '/' + row.strike;
    review.setAttribute('aria-label', 'Review ' + usd(row.strike) + (side === 'PUT' ? ' put ' : ' call ') + row.expiration);
    action.append(review);
    tr.append(status, action);
    // One listener on the row: a click on the button bubbles here, and the keyboard reaches the button.
    review.disabled = !(row.bid > 0 && row.ask >= row.bid && row.multiplier === 100 && row.dte > 0) || row.reasons.length > 0;
    tr.onclick = () => { if (!review.disabled) onReview(row); };
  }
  if (shown.length && !spotRow) drawSpot();
  const scroll = node('div', undefined, 'strike-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Strike ladder');
  scroll.append(shown.length ? table : node('p', state.qualified ? 'No strike passes every check. Switch to All Strikes to see why each one is out.' :
    'No contracts were returned for this expiration.', 'wheel-note'));
  function center() {
    if (!spotRow || !scroll.clientHeight) return;
    const box = scroll.getBoundingClientRect(), line = spotRow.getBoundingClientRect();
    scroll.scrollTop += line.top - box.top - (box.height - line.height) / 2;
  }
  jump.disabled = !spotRow;
  jump.onclick = center;
  pane.replaceChildren(bar, scroll);
  if (keep === null) center(); else scroll.scrollTop = keep;
}
