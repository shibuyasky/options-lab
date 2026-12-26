// One Wheel Score badge and one breakdown sheet, shared by the scanner, Strategy Builder and Leaderboard.
import {badge, money, node} from '../ui.js';
import {FACTOR_LABELS, FACTOR_WEIGHTS, scoreContract} from '../lib/wheelScoreV2.js';
import {GOOD_SCORE, marketToday, scoreTier, scoreTone} from './wheelScore.js';
import {calendarDays} from './optionMath.js';

const median = values => {
  const sorted = values.filter(v => v > 0).sort((a, b) => a - b), middle = sorted.length >> 1;
  return !sorted.length ? null : sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** What the account means for one contract. `account` is paper.snapshot() or the synced summary; null when it cannot be judged. */
export function accountFit(account, {ticker, kind, spot}) {
  if (!account || account.complete === false || !Number.isFinite(account.net)) return null;
  const lot = account.holdings?.find(h => h.ticker === ticker), call = kind === 'CALL';
  if (call && !(lot?.shares >= 100)) return null; // Browsing calls without shares is not a rejected cover.
  const puts = (account.trades ?? account.shorts ?? []).filter(t => t.kind === 'PUT');
  const reserve = list => list.reduce((sum, t) => sum + t.strike * 100 * t.contracts, 0);
  return {equity: account.net, tickerExposure: (lot?.shares ?? 0) * spot + reserve(puts.filter(t => t.ticker === ticker)),
    freeCash: account.power ?? account.freeCash, openPutCollateral: reserve(puts),
    ...(call ? {strikeFloor: lot.coverBasis ?? lot.basis, coverable: (lot.available ?? lot.capacity ?? 0) >= 1} : {})};
}

/** v2 score of a site contract row. `context` holds what the row itself cannot know: volatility, earnings, dividend, account. */
export function scoreRow(row, {side = row.kind, medianIv = null, atmIv = null, volatility: reported, earnings = row.calendar, exDividend = row.exDividend, account, now = Date.now()} = {}) {
  // Simulated volatility says nothing about a real quote.
  const volatility = reported?.analyticsSource === 'simulated' && row.source !== 'simulated' ? null : reported;
  return scoreContract({kind: side, strike: row.strike, spot: row.spot, dte: calendarDays(row.expiration, now), bid: row.bid, ask: row.ask,
    delta: row.delta, gamma: row.gamma, theta: row.theta, iv: row.iv > 0 ? row.iv : null, openInterest: row.openInterest, volume: row.volume,
    ivRank: volatility?.ivRank, hv: volatility?.hv30 > 0 ? volatility.hv30 / 100 : null, chainMedianIv: medianIv,
    putSkew: side === 'PUT' && row.iv > 0 && atmIv > 0 ? row.iv - atmIv : null,
    // A simulated earnings date says nothing about a real quote.
    earningsDate: earnings?.status === 'simulated' && row.source !== 'simulated' ? null : earnings?.date, earningsExempt: earnings?.status === 'not-applicable',
    exDividendDate: exDividend?.date, dividend: exDividend?.amount, today: marketToday(now), portfolio: accountFit(account, {...row, kind: side})});
}

/** Scores every row in place as `row.v2`, comparing IV inside each ticker and expiration. */
export function scoreRows(rows, context) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.ticker + row.expiration;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const group of groups.values()) {
    const nearest = group.filter(r => r.iv > 0).sort((a, b) => Math.abs(a.strike - a.spot) - Math.abs(b.strike - b.spot))[0];
    const chain = {medianIv: median(group.map(r => r.iv)), atmIv: nearest?.iv};
    for (const row of group) row.v2 = scoreRow(row, {...chain, ...(typeof context === 'function' ? context(row) : context)});
  }
  return rows;
}

const tenth = v => v.toFixed(1) + '%';
const metricList = (m, side) => [['Est. probability of profit', m.pop === null ? null : Math.round(m.pop * 100) + '%'], ['Est. chance of touching the strike', m.probTouch === null ? null : Math.round(m.probTouch * 100) + '%'],
  [side === 'CALL' ? 'Strike + bid' : 'Breakeven if assigned', m.breakeven === null ? null : money(m.breakeven)], [side === 'CALL' ? 'Room to strike + bid' : 'Cushion to breakeven', m.cushionPct === null ? null : tenth(m.cushionPct)],
  ['Annualized at the bid', m.annualizedPct === null ? null : tenth(m.annualizedPct)], ['Spread', m.spreadPct === null ? null : tenth(m.spreadPct) + ' of mid']];

let dialog, opener;
function sheet() {
  if (dialog) return dialog;
  dialog = node('dialog', undefined, 'score-sheet');
  dialog.setAttribute('aria-labelledby', 'score-title');
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  // A live tick can redraw the badge while the sheet is open, so focus goes to its replacement.
  dialog.addEventListener('close', () => (opener?.isConnected ? opener : document.querySelector('[data-score="' + CSS.escape(opener?.dataset.score ?? '') + '"]'))?.focus({preventScroll: true}));
  document.body.append(dialog);
  return dialog;
}

/** `gate` is the old strict score where it decides eligibility: {score, reasons}. `v2` null means an older formula. */
export function openBreakdown({title, side, v2, gate, score = v2?.wheelScore, missing}) {
  const box = sheet(), heading = node('header', undefined, 'drawer-heading'), close = node('button', 'Close');
  close.type = 'button';
  close.onclick = () => box.close();
  const name = node('h2', 'Wheel Score ' + (score ?? '—') + (v2 ? ' · ' + scoreTier(score) : ''));
  name.id = 'score-title';
  heading.append(name, close);
  const body = node('div', undefined, 'score-body');
  body.append(node('p', title, 'score-contract'));
  if (gate) {
    const blocked = gate.reasons ?? [], line = node('p', undefined, 'score-gate');
    line.append(badge('Strict gate ' + gate.score + ' (needs ' + GOOD_SCORE + ')', gate.score >= GOOD_SCORE && !blocked.length ? 'positive' : 'warning'),
      node('span', blocked.length ? 'Not eligible: ' + blocked.join('. ') + '.' : gate.score >= GOOD_SCORE ? 'Eligible. The Wheel Score below only orders contracts that pass.' : 'Not eligible, whatever the Wheel Score says.'));
    body.append(line);
  }
  if (!v2) body.append(node('p', missing ?? 'This row was scored with an earlier formula, so its five factors cannot be shown.', 'score-missing'));
  else {
    if (v2.disqualified.length) {
      const flags = node('div', undefined, 'score-flags');
      flags.append(...v2.disqualified.map(reason => badge('Disqualified: ' + reason, 'negative')), node('small', 'A disqualified contract scores 44 at most.'));
      body.append(flags);
    }
    const {status, label, date} = v2.earningsWarning;
    body.append(badge(label + (date ? ' · ' + date : ''), {clear: 'positive', exempt: 'neutral'}[status] ?? 'warning'));
    const factors = node('ul', undefined, 'score-factors');
    for (const key of Object.keys(FACTOR_WEIGHTS)) {
      const {score: points, weight, known, tags} = v2.factorBreakdown[key];
      const item = node('li'), track = node('div', undefined, 'score-track'), fill = node('i');
      item.dataset.factor = key;
      item.dataset.known = String(known);
      fill.style.setProperty('width', known ? points + '%' : '0');
      track.title = FACTOR_LABELS[key] + ': ' + (known ? Math.round(points) + ' of 100' : 'not known');
      track.append(fill);
      const top = node('div', undefined, 'score-line');
      top.append(node('span', FACTOR_LABELS[key]), node('small', weight ? Math.round(weight * 100) + '% of the score' : 'left out of the score'),
        node('strong', known ? String(Math.round(points)) : 'not known'));
      item.append(top, track);
      const notes = key === 'portfolioFit' && !tags.length ? known ? 'No account limit reached' : 'No account data for this contract' : tags.join(' · ');
      if (notes) item.append(node('small', notes, 'score-tags'));
      factors.append(item);
    }
    const facts = node('dl', undefined, 'score-metrics');
    for (const [term, value] of metricList(v2.metrics, side)) {
      const pair = node('div');
      pair.append(node('dt', term), node('dd', value ?? 'not known'));
      facts.append(pair);
    }
    body.append(factors, facts, node('small', 'The score sums up the quote shown. It does not predict results, and testing has not shown that it ranks contracts better than plain yield. Chances are model estimates. Always read the ticket checks.'));
  }
  box.replaceChildren(heading, body);
  box.showModal();
}

export const badgeLabel = score => 'Wheel Score ' + (score ?? 'unavailable') + '. Show the five factors';
/** The badge. `details()` is read on click, so a live tick is never explained with old numbers. */
export function scoreButton(score, details, {css = 'score-open wheel-score-pill wheel-score-' + scoreTone(score), text = String(score), id} = {}) {
  const button = node('button', text, css);
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.ariaLabel = badgeLabel(score);
  if (id) button.dataset.score = id;
  button.onclick = event => { event.stopPropagation(); opener = button; openBreakdown(details()); };
  return button;
}

const optionName = (row, side) => [row.ticker, money(row.strike), side === 'PUT' ? 'put' : 'call', row.expiration].filter(Boolean).join(' ');
/** Badge for a row already scored by scoreRows(). `gated` rows also carry the strict score that decides eligibility. */
export function rowScoreButton(row, {side = row.kind, gated = true, tier = false, ...options} = {}) {
  const score = row.v2.wheelScore;
  return scoreButton(score, () => ({title: optionName(row, side), side, v2: row.v2, gate: gated ? {score: row.score, reasons: row.reasons} : null}),
    {id: [side, row.ticker, row.expiration, row.strike].join('/'), ...(tier ? {text: score + ' ' + scoreTier(score)} : {}), ...options});
}
