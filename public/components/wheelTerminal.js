import {node} from '../ui.js';
import {wheelDecision, closingComparison, isLastClose, termStructure, termTarget} from './wheelSearch.js';
import {sourceLabel} from './chainData.js';
import {usd} from './optionChainTable.js';
import {DELTA_BAND, earningsInWindow, explainBest, explainWorst, GOOD_SCORE, marketToday, outcomeScenarios, pickBestWorst, rateContracts, scoreTier, scoreTone} from './wheelScore.js';
import {contractPlan, copyText} from './tradePlan.js';
import {ariaSort, nextSort, sortGlyph, sortRows} from './tableSort.js';
import {CEILING_DTE, ceilingPlan, ivQuality, NEAR_ITM_PCT, rollCandidates, rollChecks, rollGuardrail, rollSources, selectCeilings} from './coveredCallPlaybook.js';

const percent = value => Number.isFinite(value) ? value.toFixed(2) + '%' : '—';
const fixed = (value, digits) => Number.isFinite(value) ? value.toFixed(digits) : '—';
const count = value => Number.isFinite(value) ? value.toLocaleString('en-US') : '—';

function scorePill(score) {
  return node('span', score + '% ' + scoreTier(score), 'wheel-score-pill wheel-score-' + scoreTone(score));
}

function stat(label, value) {
  const box = node('div', undefined, 'wheel-stat-box');
  box.append(node('span', label), node('strong', value));
  return box;
}

function verdictPanel(kind, title, row, side, chain) {
  const panel = node('section', undefined, 'wheel-verdict wheel-verdict-' + kind);
  panel.setAttribute('aria-label', title);
  const header = node('header', undefined, 'wheel-best-header');
  header.append(node('h3', title));
  panel.append(header);
  if (!row) {
    panel.append(node('p', kind === 'best'
      ? 'No target match clears the quality and quote checks for ' + chain.symbol + '.'
      : 'No priced contract stands out as a trap.'));
    return panel;
  }
  const ring = node('span', undefined, 'quality-ring wheel-score-' + scoreTone(row.score));
  ring.style.setProperty('--quality', row.score + '%');
  ring.append(node('strong', row.score + '%'));
  ring.setAttribute('aria-label', 'Wheel quality ' + row.score + '% · ' + scoreTier(row.score));
  ring.title = ring.getAttribute('aria-label');
  header.append(ring);
  const grid = node('div', undefined, 'wheel-best-grid');
  grid.append(stat('Strike & expiration', usd(row.strike) + ' · ' + row.expiration + ' · ' + row.dte + ' days'), stat('Estimated bid credit', Number.isFinite(row.premium) ? usd(row.premium) : '—'),
    stat('Term premium yield', percent(row.actual)), stat('30-day equivalent', percent(row.monthly)), stat('Delta', fixed(row.delta, 2)));
  const rationale = row.lastClose && kind === 'best'
    ? 'At the last close this bid scored ' + row.score + '% with a ' + percent(row.spread) + ' spread. Check new quotes at the open before trading.'
    : kind === 'best' ? explainBest(row, side) : explainWorst(row, side);
  const badges = [row.lastClose && {label: 'Market Closed · Last Close · ' + closeTime(row.closeAt), tone: 'warn'},
    row.practice && {label: 'Practice · Simulated Quote', tone: 'warn'}].filter(Boolean);
  if (badges.length) { const p = node('p', undefined, 'wheel-note'); p.append(...badges.map(badge)); panel.append(p); }
  panel.append(grid, node('p', rationale, 'wheel-rationale'));
  if (row.earningsFlag) {
    const p = node('p', undefined, 'wheel-note wheel-earnings');
    p.append(badge({label: row.earningsFlag.label, tone: 'warn'}), document.createTextNode(' ' + row.earningsFlag.detail));
    panel.append(p);
  }
  if(kind === 'best' && row.collateral > 0 && row.dte > 0){
    const [low,high]=termTarget(row);
    panel.append(node('p', 'Your 5–10% monthly target scales to '+usd(low)+'–'+usd(high)+' in gross credit over '+row.dte+' days on '+usd(row.collateral)+(side==='PUT'?' cash reserved.':' of covering shares.')+' The 30-day equivalent assumes the same pace and is not a forecast.'));
    panel.append(node('p', (row.provider??chain.provider)+' · '+row.source+' · quoted '+(row.quoteAt??'time unavailable')+' · bid '+usd(row.bid)+' / ask '+usd(row.ask)+'.'));
  }
  return panel;
}

function scenarioStrip(row, side, chain, below, costBasis = null) {
  const wrap = node('section', undefined, 'wheel-scenarios');
  wrap.setAttribute('aria-label', 'Outcome preview');
  const title = node('h3', 'One contract at expiration' + (below ? ' · closest eligible' : ''));
  const label = node('label', 'Stress test');
  const slider = node('input');
  slider.type = 'range';
  slider.min = '5';
  slider.max = '50';
  slider.step = '5';
  slider.value = '20';
  const output = node('output');
  label.append(slider, output);
  const header = node('header', undefined, 'wheel-best-header');
  header.append(title, label);
  const grid = node('div', undefined, 'wheel-scenario-grid');
  function draw() {
    output.textContent = '−' + slider.value + '%';
    const shock = Number(slider.value) / 100;
    const scenarios = outcomeScenarios(row, side, row.spot ?? chain.spot, shock, costBasis);
    const maximum = Math.max(1, ...scenarios.map(item => Math.abs(item.pnl)));
    grid.replaceChildren(...scenarios.map(scenario => {
      const tile = node('div', undefined, 'wheel-scenario wheel-scenario-' + (scenario.pnl >= 0 ? 'gain' : 'loss'));
      const track = node('div', undefined, 'outcome-track');
      const fill = node('i');
      fill.style.width = 50 * Math.abs(scenario.pnl) / maximum + '%';
      track.append(fill);
      const detail = side === 'PUT' && scenario.key === 'adverse' && row.spot * (1 - shock) > row.strike
        ? 'The stock stays above the strike. You retain the full credit.' : scenario.detail;
      tile.append(node('span', scenario.title), node('strong', (scenario.pnl >= 0 ? '+' : '') + usd(scenario.pnl)), track, node('p', detail));
      return tile;
    }));
  }
  slider.oninput = draw;
  draw();
  wrap.append(header, grid);
  return wrap;
}

/** One line of volatility context from the market overview, or null when the feed has none. Display only. */
export function ivContext(vol) {
  if (!vol || !['live', 'delayed', 'simulated'].includes(vol.analyticsSource) || !Number.isFinite(vol.iv30)) return null;
  const whole = value => Number.isFinite(value) ? String(Math.round(value)) : '—';
  const realized = Number.isFinite(vol.hv30) ? ' vs HV30 ' + vol.hv30.toFixed(1) + '%' +
    (vol.iv30 > vol.hv30 ? ' · IV above realized' : ' · IV at or below realized') : '';
  // A one-year rank needs ~252 sessions; say so when the history is shorter.
  const days = vol.ivHistoryDays > 0 && vol.ivHistoryDays < 252 ? ' · from ' + vol.ivHistoryDays + ' days of history' : '';
  return sourceLabel(vol.analyticsSource) + ' IV · Rank ' + whole(vol.ivRank) + ' · Percentile ' + whole(vol.ivPercentile) +
    ' · IV30 ' + vol.iv30.toFixed(1) + '%' + realized + days;
}

/** Term structure line (ATM IV by expiration), or null with fewer than two points. */
export function termText({points, inverted}) {
  if (points.length < 2) return null;
  const day = date => Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10));
  return 'Term structure (ATM IV): ' + points.map(p => day(p.expiration) + ' ' + (p.iv * 100).toFixed(1) + '%').join(' → ') +
    (inverted ? ' · Inverted: the front month prices an event' : ' · No inversion');
}

function sparkline(points) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const ivs = points.map(p => p.iv), low = Math.min(...ivs), span = Math.max(...ivs) - low || 1;
  svg.setAttribute('viewBox', '0 0 100 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('wheel-term-spark');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  line.setAttribute('points', points.map((p, i) => (i * 100 / (points.length - 1)).toFixed(1) + ',' + (22 - 20 * (p.iv - low) / span).toFixed(1)).join(' '));
  svg.append(line);
  return svg;
}

const closeTime = iso => new Date(iso).toLocaleString('en-US', {timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) + ' ET';
function badge(info) {
  return node('span', info.label, 'wheel-score-pill wheel-score-' + info.tone);
}

function ceilingCard(ceiling, chain, costBasis, selected) {
  const card = node('section', undefined, 'wheel-ceiling wheel-ceiling-' + ceiling.key + (selected ? ' wheel-ceiling-selected' : ''));
  card.setAttribute('aria-label', ceiling.label);
  card.dataset.ceiling = ceiling.key;
  const header = node('header', undefined, 'wheel-best-header');
  header.append(node('h4', ceiling.label + ' · Δ≈' + ceiling.targetDelta.toFixed(2)));
  // Non-blocking: the Low ceiling deliberately sits outside the |Δ| ≤ 0.30 Wheel rule to maximize income.
  if (ceiling.targetDelta > DELTA_BAND.high) header.append(badge({label: 'Above ' + DELTA_BAND.high.toFixed(2) + ' safety band · max income', tone: 'warn'}));
  card.append(header);
  const row = ceiling.row;
  if (!row) {
    card.append(node('p', ceiling.belowBasis
      ? 'Only strikes below your ' + usd(costBasis) + ' cost basis trade near this delta. They are excluded so assignment cannot lock in a loss.'
      : 'No out-of-the-money call with ' + CEILING_DTE.min + '–' + CEILING_DTE.max + ' DTE and a bid trades near this delta.', 'wheel-note'));
    return card;
  }
  const plan = ceilingPlan(row, {costBasis, spot: chain.spot});
  if (plan.iv) header.append(badge(plan.iv));
  if (Number.isFinite(plan.breakEven) && Number.isFinite(plan.fomo)) {
    const scale = node('div', undefined, 'ceiling-scale');
    const levels = [['Break-even', plan.breakEven], ['Strike', row.strike], ['FOMO', plan.fomo]];
    const floor = Math.min(...levels.map(([,price]) => price));
    const span = Math.max(...levels.map(([,price]) => price)) - floor || 1;
    for (const [name, price] of levels) {
      const marker = node('i');
      marker.style.left = (price - floor) * 100 / span + '%';
      marker.title = name + ' ' + usd(price);
      scale.append(marker);
    }
    card.append(scale);
  }
  const grid = node('div', undefined, 'wheel-best-grid');
  grid.append(stat('Strike', usd(row.strike) + ' · ' + row.dte + ' DTE' + (plan.monthly ? ' · Monthly' : '')), stat('Delta', fixed(row.delta, 2)),
    stat('Credit / share', plan.premium !== null ? usd(plan.premium) : '—'),
    stat('Effective break-even' + (plan.basisSource === 'spot' ? ' (today’s price)' : ''), plan.breakEven !== null ? usd(plan.breakEven) : '—'),
    stat('FOMO point', plan.fomo !== null ? usd(plan.fomo) : '—'), stat('Upside to strike', percent(plan.upsidePct)));
  card.append(grid, node('p', row.expiration + ' · ' + ceiling.hint + (plan.iv ? ' ' + plan.iv.detail : ' IV not reported.'), 'wheel-rationale'));
  if (row.earningsFlag) { header.append(badge({label: row.earningsFlag.label, tone: 'warn'})); card.append(node('p', row.earningsFlag.detail, 'wheel-note')); }
  if (row.reasons?.length) card.append(node('p', 'Quote check: ' + row.reasons.join('. ') + '.', 'wheel-note'));
  return card;
}

function playbookPanel(rows, chain, costBasis, selectedKey, onSelect, rollState, onRollChange) {
  const wrap = node('section', undefined, 'wheel-playbook');
  wrap.setAttribute('aria-label', 'Covered Call Ceiling & Roll Playbook');
  wrap.append(node('h3', 'Covered Call Ceiling & Roll Playbook · ' + CEILING_DTE.min + '–' + CEILING_DTE.max + ' DTE, monthly expirations preferred'));
  // Never offer a ceiling that would lock in a loss against the original share cost basis.
  const protectedBasis = Number.isFinite(costBasis) && costBasis > 0;
  const unfiltered = selectCeilings(rows);
  const ceilings = protectedBasis ? selectCeilings(rows.filter(row => row.strike >= costBasis))
    .map((ceiling, i) => ({...ceiling, belowBasis: !ceiling.row && Boolean(unfiltered[i].row)})) : unfiltered;
  const picker = node('div', undefined, 'wheel-ceiling-switch');
  picker.setAttribute('role', 'group');
  picker.setAttribute('aria-label', 'Ceiling');
  for (const ceiling of ceilings) {
    const button = node('button', ceiling.label.replace(' ceiling', ''));
    button.type = 'button';
    button.id = 'wheel-ceiling-pick-' + ceiling.key;
    button.setAttribute('aria-pressed', String(ceiling.key === selectedKey));
    button.classList.toggle('button-primary', ceiling.key === selectedKey);
    button.onclick = () => onSelect(ceiling.key);
    picker.append(button);
  }
  wrap.append(picker);
  const grid = node('div', undefined, 'wheel-ceiling-grid');
  for (const ceiling of ceilings) grid.append(ceilingCard(ceiling, chain, costBasis, ceiling.key === selectedKey));
  wrap.append(grid);
  const chosen = ceilings.find(ceiling => ceiling.key === selectedKey);
  if (chosen?.row) {
    const strip = scenarioStrip(chosen.row, 'CALL', chain, false, costBasis);
    strip.querySelector('h3').textContent = chosen.label + ' · one contract at expiration';
    wrap.append(strip);
  }
  wrap.append(node('p', 'Effective break-even = cost basis − premium. FOMO point = strike + premium: above it, keeping the shares would have paid more than the call. ' +
    (Number.isFinite(costBasis) && costBasis > 0 ? 'Using your cost basis of ' + usd(costBasis) + '.' : 'Enter your cost basis above; break-even uses today’s price until you do.'), 'wheel-note'));
  const checks = rollChecks(rows);
  const roll = node('div', undefined, 'wheel-roll-checks');
  roll.append(node('h4', 'ITM roll guardrails'));
  if (!checks.length) roll.append(node('p', 'No call in this chain is in the money, so there is nothing to roll.', 'wheel-note'));
  else {
    const list = node('ul');
    for (const {row, guardrail} of checks.slice(0, 6)) {
      const item = node('li');
      item.append(badge(guardrail), node('span', ' ' + usd(row.strike) + ' · ' + row.expiration + ' — ' + guardrail.detail));
      list.append(item);
    }
    roll.append(list);
    if (checks.length > 6) roll.append(node('p', (checks.length - 6) + ' more in-the-money calls flagged; switch to Show all to see them in the table.', 'wheel-note'));
  }
  wrap.append(roll, rollComparator(rows, chain, rollState, onRollChange));
  return wrap;
}

const sourceKey = row => (row.ticker ?? '') + '|' + row.expiration + '|' + row.strike;
const signedUsd = value => (value < 0 ? '−' : '+') + usd(Math.abs(value));

/** Roll up-and-out comparator: pick the short call you hold, see later 21-45 DTE calls at the same or a higher strike. */
function rollComparator(rows, chain, state, onChange) {
  const spot = Number.isFinite(chain.spot) ? chain.spot : null;
  const sources = rollSources(rows, spot);
  const drawer = node('details', undefined, 'wheel-roll-compare');
  drawer.open = state.open;
  drawer.addEventListener('toggle', () => { state.open = drawer.open; });
  drawer.append(node('summary', 'Compare roll candidates (' + sources.length + ' in or near the money)'));
  if (!sources.length) {
    drawer.append(node('p', 'No call is in the money or within ' + NEAR_ITM_PCT + '% of the stock price with an ask to buy it back.', 'wheel-note'));
    return drawer;
  }
  const current = sources.find(row => sourceKey(row) === state.key) ?? sources[0];
  const select = node('select');
  select.id = 'wheel-roll-source';
  for (const row of sources) select.add(new Option(usd(row.strike) + ' call · ' + row.expiration + ' · ' + row.dte + ' DTE · ask ' + usd(row.ask), sourceKey(row)));
  select.value = sourceKey(current);
  select.onchange = () => { state.key = select.value; onChange(); };
  const label = node('label', 'Short call you hold ', 'wheel-file');
  label.htmlFor = select.id;
  label.append(select);
  drawer.append(label);
  const notice = {close: 'Closing quotes: plan only. Re-check bid and ask at the open before rolling.', simulated: 'Simulated practice quotes, not market prices.',
    manual: 'Imported snapshot quotes: check their quote times before rolling.'}[chain.dataSource];
  if (notice) drawer.append(node('p', notice, 'wheel-note'));
  const {candidates, warnings} = rollCandidates(current, rows, {spot});
  for (const warning of warnings) {
    const p = node('p', undefined, 'wheel-note');
    p.append(badge({label: {wait: 'Wait', down: 'No roll-downs', debit: 'Debit only', 'no-quote': 'No quote', 'source-quote': 'Check buy-back quote'}[warning.key], tone: warning.tone}), document.createTextNode(' ' + warning.detail));
    drawer.append(p);
  }
  if (!candidates.length) {
    drawer.append(node('p', 'No later ' + CEILING_DTE.min + '–' + CEILING_DTE.max + ' DTE call at ' + usd(current.strike) + ' or higher has a bid in the scanned expirations.', 'wheel-note'));
    return drawer;
  }
  const table = node('table', undefined, 'wheel-ranked-table wheel-roll-table');
  const head = table.createTHead().insertRow();
  for (const title of ['New call', 'Sell (bid)', 'Buy back (ask)', 'Net / contract', 'Strike gain', 'Upside', 'FOMO point', 'Annualized', 'Quote check']) head.append(node('th', title));
  const body = table.createTBody();
  for (const item of candidates) {
    const tr = body.insertRow();
    tr.className = 'wheel-roll-' + item.kind;
    for (const value of [usd(item.strike) + ' · ' + item.expiration + ' · ' + item.dte + 'd', usd(item.credit), usd(item.buyBack),
      signedUsd(item.netContract) + ' ' + item.kind, '+' + usd(item.strikeGain), percent(item.upsidePct), item.fomo === null ? '—' : usd(item.fomo),
      percent(item.annualizedPct), item.issues.length ? item.issues.join('. ') : 'OK']) tr.insertCell().textContent = value;
  }
  const scroll = node('div', undefined, 'wheel-table-scroll');
  scroll.append(table);
  drawer.append(scroll, node('p', 'Net = new bid − buy-back ask, per contract. Annualized = net ÷ stock price × 365 ÷ extra days held. Strikes below ' +
    usd(current.strike) + ' are never offered: rolling down for cash locks in the loss on your shares.', 'wheel-note'));
  return drawer;
}

const finiteOrNull = value => Number.isFinite(value) ? value : null;
/** "3:59 PM ET", with the date when the quote is not from today (New York calendar). */
export function quoteTimeLabel(iso, now = Date.now()) {
  const at = Date.parse(iso ?? '');
  if (!Number.isFinite(at)) return '—';
  const zone = {timeZone: 'America/New_York'};
  const day = value => new Date(value).toLocaleDateString('en-CA', zone);
  const time = new Date(at).toLocaleTimeString('en-US', {...zone, hour: 'numeric', minute: '2-digit'});
  return (day(at) === day(now) ? '' : new Date(at).toLocaleDateString('en-US', {...zone, month: 'short', day: 'numeric'}) + ', ') + time + ' ET';
}

function ivCell(row) {
  if (!Number.isFinite(row.iv)) return '—';
  const info = ivQuality(row.iv);
  const pill = node('span', (row.iv * 100).toFixed(1) + '%' + (info ? ' · ' + info.label.replace(/ IV \(/, ' (') : ''), 'wheel-iv-pill' + (info ? ' wheel-score-' + info.tone : ''));
  if (info) pill.title = info.detail;
  return pill;
}

function notesCell(row, side, compact) {
  const guardrail = side === 'CALL' ? rollGuardrail(row) : null;
  const notes = [row.repair ? 'Repair call · below original basis, at or above adjusted break-even' : null,
    row.earningsFlag ? row.earningsFlag.label + ' (' + row.earningsFlag.date + ')' : null, guardrail?.label, ...row.reasons].filter(Boolean);
  if (!compact) return notes.join('. ') || '—';
  if (!notes.length) return '—';
  if (notes.length === 1 && notes[0].length <= 40) return node('span', notes[0], 'wheel-note-chip');
  const more = node('details', undefined, 'wheel-note');
  more.append(node('summary', notes[0] + ' +' + (notes.length - 1), 'wheel-note-chip'));
  const list = node('ul');
  for (const note of notes) list.append(node('li', note));
  more.append(list);
  return more;
}

// [key, title, display, sort value, numeric]. Sorting always uses the sort value, never the formatted text.
// Delta stays in column 5 (index 4) in both views: scripts/audit-site.mjs reads it.
const col = (key, title, display, value, numeric = true) => ({key, title, display, value, numeric});
const money = key => r => Number.isFinite(r[key]) ? usd(r[key]) : '—';
const expirationCol = col('expiration', 'Expiration', r => r.expiration, r => r.expiration, false);
const strikeCol = col('strike', 'Strike', r => usd(r.strike), r => finiteOrNull(r.strike));
const deltaCol = col('delta', 'Delta', r => fixed(r.delta, 2), r => finiteOrNull(r.delta));
const guideColumns = [
  expirationCol, strikeCol, col('bid', 'Bid', money('bid'), r => finiteOrNull(r.bid)),
  col('premium', 'Credit', money('premium'), r => finiteOrNull(r.premium)), deltaCol,
  col('actual', 'Contract return', r => percent(r.actual), r => finiteOrNull(r.actual)),
  col('monthly', '30-day return', r => percent(r.monthly), r => finiteOrNull(r.monthly)),
];
const fullColumns = [
  expirationCol, strikeCol, col('bid', 'Bid', money('bid'), r => finiteOrNull(r.bid)),
  col('ask', 'Ask', money('ask'), r => finiteOrNull(r.ask)), deltaCol,
  col('gamma', 'Gamma', r => fixed(r.gamma, 4), r => finiteOrNull(r.gamma)),
  col('theta', 'Theta', r => fixed(r.theta, 3), r => finiteOrNull(r.theta)),
  col('vega', 'Vega', r => fixed(r.vega, 3), r => finiteOrNull(r.vega)),
  col('iv', 'IV', ivCell, r => finiteOrNull(r.iv)),
  col('spread', 'Spread', r => percent(r.spread), r => finiteOrNull(r.spread)),
  col('openInterest', 'OI', r => count(r.openInterest), r => finiteOrNull(r.openInterest)),
  col('volume', 'Volume', r => count(r.volume), r => finiteOrNull(r.volume)),
  col('actual', 'Contract return', r => percent(r.actual), r => finiteOrNull(r.actual)),
  col('monthly', '30-day return', r => percent(r.monthly), r => finiteOrNull(r.monthly)),
];
// Beside the score so its freshness can be audited: feed · stock quote time / option quote time. Sorts on the option time.
const feedCol = col('quoteAt', 'Feed · stock / option time',
  r => (r.feed ?? '—') + ' · ' + quoteTimeLabel(r.stockAt) + ' / ' + quoteTimeLabel(r.quoteAt),
  r => Number.isFinite(Date.parse(r.quoteAt ?? '')) ? Date.parse(r.quoteAt) : null, false);
const scoreCol = col('score', 'Score', r => scorePill(r.score), r => finiteOrNull(r.score));
// Number.isFinite first: null >= 0 is true in JS, and an unknown distance is never "inside".
export const insideMove = r => Number.isFinite(r.sigma) && r.sigma >= 0 && r.sigma < 1;
const moveCol = col('sigma', 'Move (1σ)', r => !Number.isFinite(r.sigma) ? '—' : r.sigma < 0 ? 'ITM' :
  r.sigma.toFixed(1) + 'σ' + (insideMove(r) ? ' · inside' : ''), r => finiteOrNull(r.sigma));
moveCol.hint = 'Strike distance from spot in one-standard-deviation expected moves to expiration (spot × ATM IV × √(DTE/365)). ' +
  'Inside = the strike sits within the move options are pricing. Informational: it never changes the score.';

/** Columns for a view, exported for tests: every sortable column has a value accessor. */
export const rankedColumns = proMode => [...(proMode ? fullColumns : guideColumns), moveCol, feedCol, scoreCol];

function rankedTable(rows, proMode, side, sort, onSort) {
  const columns = rankedColumns(proMode);
  const table = node('table', undefined, 'wheel-ranked-table' + (proMode ? ' wheel-full-table' : ''));
  const head = table.createTHead().insertRow();
  for (const column of columns) {
    const th = node('th');
    th.scope = 'col';
    th.setAttribute('aria-sort', ariaSort(sort, column.key));
    if (column.numeric) th.classList.add('num');
    if (column.hint) th.title = column.hint;
    const button = node('button', undefined, 'wheel-sort');
    button.type = 'button';
    button.dataset.sort = column.key;
    button.append(document.createTextNode(column.title + ' '), node('span', sortGlyph(sort, column.key), 'wheel-sort-glyph'));
    button.querySelector('span').setAttribute('aria-hidden', 'true');
    button.setAttribute('aria-label', 'Sort by ' + column.title + (sort?.key === column.key ? ', currently ' + ariaSort(sort, column.key) : ''));
    button.onclick = () => onSort(column.key);
    th.append(button);
    head.append(th);
  }
  const notesHead = node('th', 'Notes');
  notesHead.scope = 'col';
  head.append(notesHead);
  const body = table.createTBody();
  const active = sort && columns.find(column => column.key === sort.key);
  for (const row of active ? sortRows(rows, active.value, sort.dir) : rows) {
    const tr = body.insertRow();
    if (insideMove(row)) tr.classList.add('wheel-inside-move');
    for (const column of columns) {
      const cell = tr.insertCell();
      const content = column.display(row);
      if (typeof content === 'string') cell.textContent = content; else cell.append(content);
      if (column.numeric) cell.className = 'num';
      if (column.key === 'quoteAt') cell.title = 'Stock ' + (row.stockAt ?? 'time unavailable') + ' · option ' + (row.quoteAt ?? 'time unavailable');
    }
    const notes = notesCell(row, side, proMode);
    if (typeof notes === 'string') tr.insertCell().textContent = notes; else tr.insertCell().append(notes);
  }
  if (!proMode) return table;
  const scroll = node('div', undefined, 'table-scroll wheel-full-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Full chain and Greeks, scrolls horizontally');
  scroll.append(table);
  return scroll;
}

export function setupWheelTerminal(root, inspect) {
  const find = id => root.querySelector('#wheel-' + id);
  const card = find('best-card'), puts = find('cat-csp'), calls = find('cat-cc'), filter = find('only-good');
  const guideView = find('view-guide'), fullView = find('view-full');
  let side = 'PUT', goodOnly = true, proMode = false, snapshot;
  const controls = find('terminal-controls');
  const picker = node('input'); picker.type = 'file'; picker.accept = '.json';
  const fileLabel = node('label', 'Robinhood quote snapshot ', 'wheel-file'); fileLabel.append(picker);
  const symbols = node('select'); symbols.setAttribute('aria-label', 'Wheel quote source');
  symbols.add(new Option('Use current chain', ''));
  const message = node('span'); message.setAttribute('role', 'status');
  const basisInput = node('input'); basisInput.type = 'number'; basisInput.min = '0'; basisInput.step = '0.01'; basisInput.inputMode = 'decimal';
  basisInput.placeholder = 'e.g. 182.50';
  const basisLabel = node('label', 'Cost basis / share ', 'wheel-file'); basisLabel.append(basisInput);
  const premiumInput = node('input'); premiumInput.type = 'number'; premiumInput.min = '0'; premiumInput.step = '0.01'; premiumInput.inputMode = 'decimal';
  premiumInput.placeholder = 'e.g. 4.20';
  const premiumLabel = node('label', 'Net premium collected / share ', 'wheel-file'); premiumLabel.append(premiumInput);
  premiumLabel.title = 'Optional. With shares below cost basis, allows a repair call down to the adjusted break-even (basis − premium).';
  let costBasis = null, premium = null, ceilingKey = 'medium';
  const rollState = {open: false, key: null};
  // Survives every re-render, including 60-second background refreshes.
  let sort = null, sortFor = null, lastTable = null;
  const openPanels = new Set();
  basisInput.oninput = () => {
    const value = Number(basisInput.value);
    costBasis = basisInput.value !== '' && Number.isFinite(value) && value > 0 ? value : null;
    render(snapshot);
  };
  premiumInput.oninput = () => {
    const value = Number(premiumInput.value);
    premium = premiumInput.value !== '' && Number.isFinite(value) && value > 0 ? value : null;
    render(snapshot);
  };
  const imports = node('details', undefined, 'wheel-imports');
  imports.append(node('summary', 'Quote snapshot'), fileLabel, symbols, message);
  controls.append(basisLabel, premiumLabel, imports);
  let imported = new Map();
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    try {
      if (file.size > 5000000) throw Error('Maximum snapshot size is 5 MB.');
      const data = JSON.parse(await file.text());
      if (data.format !== 'options-lab-quotes-v1' || !Array.isArray(data.rows) || data.rows.length > 15000) throw Error('Unsupported quote snapshot.');
      const groups = new Map();
      for (const row of data.rows) {
        if (!row || !['PUT', 'CALL'].includes(row.kind) || !/^\w[\w.-]{0,14}$/.test(row.ticker) || !Number.isFinite(row.spot) || row.spot <= 0 ||
          !Number.isFinite(row.strike) || row.strike <= 0 || !/^\d{4}-\d\d-\d\d$/.test(row.expiration)) throw Error('Invalid quote record.');
        const group = groups.get(row.ticker) ?? {symbol: row.ticker, provider: 'Imported Robinhood snapshot', dataSource: 'manual', spot: row.spot, expiration: '0–45 DTE', calls: [], puts: []};
        if (group.spot !== row.spot) throw Error('Inconsistent spot prices.');
        group[row.kind === 'PUT' ? 'puts' : 'calls'].push(row);
        groups.set(row.ticker, group);
      }
      if (!groups.size) throw Error('Snapshot is empty.');
      imported = groups;
      symbols.length = 1; for (const key of groups.keys()) symbols.add(new Option(key, key));
      symbols.selectedIndex = 1; message.textContent = data.rows.length + ' quote records loaded locally.'; render(snapshot);
    } catch (error) { message.textContent = error.message; }
  };
  symbols.onchange = () => render(snapshot);

  function syncControls() {
    for (const [button, on] of [[puts, side === 'PUT'], [calls, side === 'CALL'], [guideView, !proMode], [fullView, proMode]]) {
      if (!button) continue;
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('button-primary', on);
    }
    filter.setAttribute('aria-pressed', String(goodOnly));
    basisLabel.hidden = side !== 'CALL';
  }

  let search, expiryTimer;
  function render(chain, searchResult = search) {
    clearTimeout(expiryTimer);
    if (!chain && snapshot) symbols.value = '';
    search = searchResult;
    snapshot = chain;
    const manual = imported.get(symbols.value);
    chain = manual ?? chain;
    syncControls();
    // Remember what the user had open and where they were, so a refresh never collapses or jumps the page.
    for (const panel of card.querySelectorAll('details[data-panel]')) if (panel.open) openPanels.add(panel.dataset.panel); else openPanels.delete(panel.dataset.panel);
    const scrollY = window.scrollY;
    const tableKey = [chain?.symbol, side, proMode].join('|');
    if (sortFor !== [chain?.symbol, side].join('|')) { sort = null; sortFor = [chain?.symbol, side].join('|'); }
    const tableScroll = tableKey === lastTable ? card.querySelector('.wheel-full-scroll') : null;
    const shock = tableKey === lastTable ? card.querySelector('.wheel-scenarios input')?.value : null;
    lastTable = tableKey;
    const tableLeft = tableScroll?.scrollLeft ?? 0, tableTop = tableScroll?.scrollTop ?? 0;
    const focused = card.contains(document.activeElement) ? document.activeElement : null;
    const panelKey = focused?.closest('details')?.dataset.panel;
    const selector = focused?.id ? '#' + CSS.escape(focused.id)
      : focused?.dataset.sort ? '[data-sort="' + CSS.escape(focused.dataset.sort) + '"]'
      : panelKey && focused.matches('summary') ? '[data-panel="' + CSS.escape(panelKey) + '"] > summary'
      : ['.wheel-roll-compare > summary','.copy-plan','.inspect-wheel','.wheel-scenarios input','.wheel-full-scroll']
        .find(key => focused?.matches(key));
    card.replaceChildren();
    queueMicrotask(() => {
      if (Math.abs(window.scrollY - scrollY) > 1) window.scrollTo({top: scrollY, behavior: 'instant'});
      const next = card.querySelector('.wheel-full-scroll');
      if (next) { next.scrollLeft = tableLeft; next.scrollTop = tableTop; }
      const slider = card.querySelector('.wheel-scenarios input');
      if (slider && shock && slider.value !== shock) {
        slider.value = shock;
        slider.dispatchEvent(new Event('input'));
      }
      if (focused && document.activeElement === document.body) {
        const control = selector && card.querySelector(selector);
        (control || filter).focus({preventScroll: true});
      }
    });
    if (!chain) {
      card.textContent = search?.loading ? 'Loading option quotes…' : search?.failure
        ? 'No ranking available. ' + search.failure : 'Search a ticker to rank its contracts.';
      return;
    }
    if(!manual && search?.loading){card.append(node('p','Comparing listed expirations through 45 days…'));return;}
    if(!manual && search?.error){card.append(node('p','Could not load the expiration calendar. Refresh the option chain to retry.'));return;}
    const history = isLastClose(chain);
    const chains = manual || !search ? [chain] : search.chains;
    const now = Date.now();
    const gate = {ivRank: search?.volatility?.ivRank ?? null, premium};
    const rated = history ? closingComparison(chains,side,costBasis,gate) : wheelDecision(chains, side, now, costBasis, gate);
    // Expire a recommendation even when a background request stalls or fails.
    if (chain.dataSource === 'live') {
      let nextExpiry = Infinity;
      for (const row of rated.rows) {
        if (Number.isFinite(row.freshUntil)) nextExpiry = Math.min(nextExpiry, row.freshUntil + 1);
      }
      if (Number.isFinite(nextExpiry)) expiryTimer = setTimeout(()=>render(snapshot),Math.max(1,nextExpiry-now));
    }
    const rows = rated.rows.sort((a,b)=>b.score-a.score || a.gap-b.gap);
    const chainFor = new Map(chains.map(c => [c.expiration, c]));
    for (const row of rows) {
      const source = chainFor.get(row.expiration) ?? chain;
      row.feed = row.provider ?? source.provider;
      row.stockAt = source.asOf;
    }
    // Simulated earnings dates are only meaningful next to a simulated chain; never flag a real quote with one.
    const earnings = !manual && /^\d{4}-\d\d-\d\d$/.test(search?.earnings?.date ?? '') && (['estimated', 'confirmed'].includes(search.earnings.status) ||
      (search.earnings.status === 'simulated' && chain.dataSource === 'simulated')) ? search.earnings : null;
    const reviewAt = history ? rated.reviewAt : null;
    const from = reviewAt ? marketToday(Date.parse(reviewAt)) : marketToday();
    for (const row of rows) row.earningsFlag = earningsInWindow(row.expiration, earnings, from);
    const best = rated.match;
    const worst = rows.findLast(r=>r!==best && r!==rated.closest && r.bid>0 && (r.reasons.length || r.score<GOOD_SCORE)) ?? null;
    const label = side === 'PUT' ? 'cash-secured put' : 'covered call';
    if(chain.dataSource==='simulated')card.append(node('p','Practice · Simulated Quote · modeled bids and delta for practice only. Sign in for brokerage-market quotes.','wheel-note'));
    if(history) card.append(node('strong','Market Closed · Last Close · '+(reviewAt ? closeTime(reviewAt) : 'close time unavailable')+'. Re-check bid and ask at the open.','wheel-headline'));
    card.append(node('strong', best ? (history ? 'Best at last close · ' : 'Best ') + label + ' for ' + chain.symbol + ' · ' + usd(best.strike) + ' strike'
      : 'No qualifying ' + label + ' for ' + chain.symbol + ' in the scanned dates', 'wheel-headline'));
    if(!manual && search)card.append(node('p',search.chains.length+' of '+search.total+' listed expirations checked · 0–45 days'+(search.missing.length?' · Partial scan. Missing '+search.missing.join(', '):''),'wheel-note'));
    if (!manual && search) {
      // Volatility context: informational only, never part of the score or the pick.
      // A close review uses its own clock, as scoring does; today's IV rank would not belong next to a past close.
      const vol = history ? null : ivContext(search.volatility);
      const term = termStructure(search.chains, reviewAt ? Date.parse(reviewAt) : now), shape = termText(term);
      if (vol || shape) {
        const strip = node('div', undefined, 'wheel-iv-strip');
        if (vol) strip.append(node('p', vol, 'wheel-note'));
        if (shape) { const p = node('p', shape, 'wheel-note' + (term.inverted ? ' wheel-term-inverted' : '')); p.prepend(sparkline(term.points)); strip.append(p); }
        card.append(strip);
      }
    }

    if (earnings && rows.some(row => row.earningsFlag)) card.append(node('p', 'Earnings ' + ({simulated: '(simulated) ', confirmed: 'on '}[earnings.status] ?? 'expected ') + earnings.date +
      ': ' + rows.filter(row => row.earningsFlag).length + ' of ' + rows.length + ' contracts span the report and are badged. Scores are unchanged; weigh the gap risk yourself.', 'wheel-note'));
    else if (!manual && search?.earnings && !earnings && search.earnings.status !== 'not-applicable') card.append(node('p', 'Earnings date unavailable for ' + chain.symbol + '. Check the next report date before selling.', 'wheel-note'));
    if (chain.dataSource === 'manual') card.append(node('p', rows.length + ' contracts inspected · ' +
      rows.filter(r => r.reasons.some(reason => reason.includes('20 minutes'))).length + ' stale or missing quote times.'));
    const duel = node('div', undefined, 'wheel-duel');
    if (!best && !rated.closest) {
      const counts = new Map();
      for (const row of rows) for (const reason of row.reasons) counts.set(reason,(counts.get(reason)??0)+1);
      card.append(node('p', rows.length ? 'Why no match? ' + [...counts].sort((a,b)=>b[1]-a[1]).slice(0,3)
        .map(([reason,n])=>n+' of '+rows.length+' · '+reason).join(' / ') :
        'No usable '+label+' quotes returned. Check the feed and retry during regular market hours.', 'wheel-note'));
    }
    if (rated.gateNote) card.append(node('p', 'No pick · ' + rated.gateNote + '. The Wheel picks only when IV Rank is 30–70; contracts are still scored below.', 'wheel-note'));
    if (rated.ivWarning) { const p = node('p', undefined, 'wheel-note'); p.append(badge({label: rated.ivWarning, tone: 'warn'}), document.createTextNode(' The pick is the top score; check the volatility regime yourself.')); card.append(p); }
    duel.append(verdictPanel('best', !best ? rated.closest ? (rated.gateNote ? 'Highest score · no pick: ' + rated.gateNote : 'Closest eligible · misses quality') : 'No eligible contract' : history ? '#1 Eligible contract · Last Close' : '#1 Best contract',
      best ?? rated.closest, side, chain), verdictPanel('worst', '#1 Trap to avoid', worst, side, chain));
    const preview = best ?? rated.closest;
    if (preview) {
      const copy = node('button', 'Copy trade plan (Markdown)', 'copy-plan');
      copy.type = 'button';
      const note = node('span', '', 'copy-plan-status');
      note.setAttribute('role', 'status');
      copy.onclick = async () => {
        const ok = await copyText(contractPlan(preview, {side, symbol: chain.symbol, dataSource: chain.dataSource, provider: chain.provider, costBasis: side === 'CALL' ? costBasis : null}));
        note.textContent = ok ? ' Copied.' : ' Copy failed. Your browser blocked clipboard access.';
      };
      duel.firstElementChild.append(copy, note);
    }
    if (preview && !manual && !history) {
      const button = node('button', 'Inspect payoff ↗', 'inspect-wheel');
      button.type = 'button';
      button.onclick = () => inspect(preview, side, costBasis);
      duel.firstElementChild.append(button);
    }
    if (!worst) duel.classList.add('no-trap');
    card.append(duel);
    if (preview) card.append(scenarioStrip(preview, side, {...chain,spot:preview.spot}, !best, costBasis));
    if (side === 'CALL') {
      card.append(node('p', 'Covered-call yields use the stock price at the quote time. Verify 100 uncommitted shares per contract. ' +
        (costBasis ? 'Strikes below your '+usd(costBasis)+' basis are excluded' + (premium ? ', except repair calls at or above the '+usd(costBasis-premium)+' adjusted break-even while shares are below basis.' : '. Add net premium collected to allow a repair call when shares are below basis.') : 'Enter your cost basis to exclude lower strikes.'), 'wheel-note'));
      const playbookRows = chain.dataSource === 'live' && !history ? rows.filter(row => row.freshUntil >= now) : rows;
      card.append(playbookPanel(playbookRows, chain, costBasis, ceilingKey, key => {
        ceilingKey = key;
        render(snapshot);
        card.querySelector('#wheel-ceiling-pick-' + key)?.focus();
      }, rollState, () => {
        render(snapshot);
        card.querySelector('#wheel-roll-source')?.focus();
      }));
    }

    const visible = goodOnly ? rows.filter(r => r.score >= GOOD_SCORE && !r.reasons.length) : rows;
    card.append(node('p', goodOnly ? 'Showing ' + visible.length + ' Good contracts (≥' + GOOD_SCORE + '%) of ' + rows.length + '.'
      : 'Showing all ' + rows.length + ' contracts, each % rated.', 'wheel-note'));
    if (visible.length && !proMode && goodOnly) {
      const more=node('details');more.dataset.panel='ranked';more.append(node('summary','Compare ranked alternatives ('+visible.length+')'));
      more.addEventListener('toggle',()=>{if(more.open)openPanels.add('ranked');else openPanels.delete('ranked');if(more.open && !more.querySelector('table'))more.append(rankedTable(visible,false,side,sort,onSort));});
      if(openPanels.has('ranked')){more.open=true;more.append(rankedTable(visible,false,side,sort,onSort));}
      card.append(more);
    } else if (visible.length) card.append(rankedTable(visible, proMode, side, sort, onSort));
    else card.append(node('p', Array.from(new Set(rows.flatMap(r => r.reasons))).join('. ') || 'No contracts meet the ' + GOOD_SCORE + '% bar.'));
    const scoring = node('details', undefined, 'wheel-method');
    scoring.dataset.panel = 'method';
    scoring.open = openPanels.has('method');
    scoring.append(node('summary', chain.provider + ' · ' + chain.dataSource + ' · How scoring works'),
      node('p', 'Delta contributes 35 points, 30-day premium yield 45, and liquidity 20. Failed quote checks cap the score at 44. Delta is a rough guide to assignment risk.'));
    card.append(scoring);
  }
  function onSort(key) {
    sort = nextSort(sort, key);
    render(snapshot);
  }
  puts.onclick = () => { side = 'PUT'; render(snapshot); };
  calls.onclick = () => { side = 'CALL'; render(snapshot); };
  filter.onclick = () => { goodOnly = !goodOnly; render(snapshot); };
  if (guideView) guideView.onclick = () => { proMode = false; render(snapshot); };
  if (fullView) fullView.onclick = () => { proMode = true; render(snapshot); };
  render.resetBasis = () => {
    basisInput.value = '';
    premiumInput.value = '';
    premium = null;
    costBasis = null;
    symbols.value = '';
  };
  return render;
}
