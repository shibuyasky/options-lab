// Trader cockpit pieces shared by Paper and Live: Wheel lifecycle, stress panel, expiry calendar and the three roll cards.
import {badge, dateLabel, money, node, timeLabel} from '../ui.js';
import {expiryConcentration, stressPortfolio} from '../lib/portfolioStress.js';
import {optimizeRoll} from '../lib/rollOptimizer.js';
import {calendarDays, QUOTE_MAX_AGE_MS} from './optionMath.js';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const signed = value => finite(value) ? (value > 0 ? '+' : value < 0 ? '−' : '') + money(Math.abs(value)) : '—';
const whole = value => money(value).replace(/\.\d\d$/, '');
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const dayName = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC'});

export const STAGES = ['CSP Open', 'Assigned', 'CC Active', 'Closed'];
export function lifecyclePill(stage) {
  const steps = node('ol', undefined, 'life-pill');
  steps.setAttribute('aria-label', 'Wheel stage: ' + STAGES[stage]);
  STAGES.forEach((name, index) => {
    const step = node('li', name);
    if (index === stage) step.setAttribute('aria-current', 'step');
    else if (index < stage) step.dataset.done = 'true';
    steps.append(step);
  });
  return steps;
}

/**
 * One entry per ticker in Paper. The ledger keeps each lot's purchase price and the premium its own cycle collected,
 * so an earlier, finished cycle never lowers today's breakeven. `mark(trade)` returns a fresh buyback ask or null.
 */
export function paperCycles(account, mark, now = Date.now()) {
  const tickers = new Map();
  const at = ticker => tickers.get(ticker) ?? tickers.set(ticker, {ticker, trades: []}).get(ticker);
  for (const holding of account.holdings) at(holding.ticker).holding = holding;
  for (const trade of account.trades) at(trade.ticker).trades.push(trade);
  const open = [...tickers.values()].map(({ticker, holding, trades}) => {
    const puts = trades.filter(t => t.kind === 'PUT'), calls = trades.filter(t => t.kind === 'CALL');
    const collected = list => list.reduce((sum, t) => sum + t.bid * 100 * t.contracts + (t.cyclePnl ?? 0) / 100, 0);
    const shares = holding?.shares ?? 0, putShares = puts.reduce((n, t) => n + t.contracts * 100, 0);
    const premium = shares ? holding.collected + collected(calls) : collected(puts);
    const original = shares ? holding.entry : puts.reduce((sum, t) => sum + t.strike * 100 * t.contracts, 0) / putShares;
    const quote = account.market.get(ticker), fresh = quote && now - Date.parse(quote.asOf) <= QUOTE_MAX_AGE_MS;
    const marks = trades.map(mark);
    const known = marks.every(finite) && (!shares || fresh);
    return {ticker, stage: calls.length ? 2 : shares ? 1 : 0, premium, original, breakeven: original - premium / (shares || putShares),
      unrealized: known ? trades.reduce((sum, t, i) => sum + (t.bid - marks[i]) * 100 * t.contracts, shares ? shares * (quote.spot - holding.entry) : 0) : null,
      note: [shares ? shares.toLocaleString('en-US') + ' shares, P&L against original cost' : '', puts.length ? plural(putShares / 100, 'open put') : '',
        calls.length ? plural(calls.reduce((n, t) => n + t.contracts, 0), 'open call') : ''].filter(Boolean).join(' · ') +
        (shares && puts.length ? '. The new put is not in the breakeven until it closes.' : '')};
  });
  const closed = [...new Set(account.journal.map(t => t.ticker))].filter(ticker => !tickers.has(ticker)).map(ticker => ({ticker, stage: 3, original: null, breakeven: null, unrealized: null,
    premium: account.journal.filter(t => t.ticker === ticker).reduce((sum, t) => sum + t.bid * 100 * t.contracts -
      (['Closed', 'Rolled', 'Expired'].includes(t.settlement?.type) ? t.settlement.amount : 0), 0), note: 'All finished trades'}));
  return {open, closed};
}

export function lifecycleCard({ticker, stage, premium, original, breakeven, unrealized, note}) {
  const card = node('article', undefined, 'life-card'), facts = node('dl');
  card.dataset.ticker = ticker;
  const heading = node('header');
  heading.append(node('h3', ticker), lifecyclePill(stage));
  for (const [label, value, tone] of [['Unrealized P&L', signed(unrealized), unrealized > 0 ? 'positive' : unrealized < 0 ? 'negative' : ''],
    ['Premium collected', signed(premium)], ['Original cost basis', finite(original) ? money(original) : '—'], ['Net wheel breakeven', finite(breakeven) ? money(breakeven) : '—']]) {
    const pair = node('div'), figure = node('dd', value);
    if (tone) figure.dataset.tone = tone;
    if (value === '—' && stage !== 3) figure.title = 'Unknown: needs a fresh quote or a synced cost.';
    pair.append(node('dt', label), figure);
    facts.append(pair);
  }
  card.append(heading, facts);
  if (note) card.append(node('small', note));
  return card;
}

export function lifecycleSection({open, closed}) {
  const box = node('div', undefined, 'life-grid');
  if (!open.length) box.append(node('p', 'No open Wheel cycle. Sell a cash-secured put to start one.'));
  box.append(...open.map(lifecycleCard));
  const parts = [node('h2', 'Wheel Lifecycle'), box];
  if (closed.length) {
    const done = node('details'), grid = node('div', undefined, 'life-grid');
    grid.append(...closed.map(lifecycleCard));
    done.append(node('summary', 'Closed tickers (' + closed.length + ')'), grid);
    parts.push(done);
  }
  return parts;
}

export function paperPositions(account, now = Date.now()) {
  const spot = ticker => account.market.get(ticker)?.spot ?? null;
  return [...account.holdings.map(h => ({type: 'stock', ticker: h.ticker, shares: h.shares, spot: spot(h.ticker)})),
    ...account.trades.map(t => ({type: 'option', ticker: t.ticker, kind: t.kind, strike: t.strike, expiration: t.expiration, dte: calendarDays(t.expiration, now),
      contracts: t.contracts, mark: finite(t.mark) ? t.mark : null, spot: spot(t.ticker)}))];
}

const bar = (share, tone, title) => {
  const fill = node('i');
  fill.className = 'stress-fill ' + tone;
  fill.style.setProperty('--share', Math.min(1, Math.max(0, share)));
  fill.title = title;
  return fill;
};
/** Four market drops: change in account value, and the cash that put assignment would take. `notes` are extra limits to state. */
export function stressView({cash, positions, notes = []}) {
  const wrap = node('div', undefined, 'stress-view');
  wrap.append(node('h3', 'Value at expiration after the drop'));
  if (!positions.length) {
    wrap.append(node('p', 'No open position to stress.'), ...notes.map(text => node('small', text)));
    return wrap;
  }
  const {scenarios, missing, assumptions} = stressPortfolio({cash: finite(cash) ? cash : NaN, positions}), known = finite(cash);
  const biggest = Math.max(1, ...scenarios.map(s => Math.abs(s.equityChange)));
  const most = Math.max(1, ...scenarios.map(s => s.assignmentCash), known ? cash : 0);
  const table = node('table', undefined, 'stress-table'), head = table.createTHead().insertRow(), body = table.createTBody();
  table.append(node('caption', 'Account change and put assignment cash after a market drop', 'sr-only'));
  for (const title of ['Drop', 'Change in account value', 'Cash if puts are assigned', 'After assignment']) { const cell = node('th', title); cell.scope = 'col'; head.append(cell); }
  for (const s of scenarios) {
    const row = body.insertRow(), drop = '−' + Math.round(-s.shockPct * 100) + '%', name = node('th', drop);
    name.scope = 'row';
    row.dataset.status = s.status;
    row.append(name);
    const change = signed(s.equityChange) + (s.equityChangePct === null ? '' : ' (' + (s.equityChangePct > 0 ? '+' : s.equityChangePct < 0 ? '−' : '') + Math.abs(s.equityChangePct).toFixed(1) + '%)');
    const equity = row.insertCell(), track = node('div', undefined, 'stress-track stress-both');
    equity.dataset.label = 'Account value';
    track.append(bar(Math.abs(s.equityChange) / biggest, s.equityChange < 0 ? 'loss' : 'gain', drop + ' drop: ' + change));
    equity.append(node('span', change), track);
    const need = row.insertCell(), needTrack = node('div', undefined, 'stress-track');
    need.dataset.label = 'Assignment cash';
    needTrack.append(bar(s.assignmentCash / most, 'need', plural(s.putsItm, 'put') + ' in the money: ' + money(s.assignmentCash)));
    if (known) {
      const mark = node('b');
      mark.style.setProperty('--share', Math.max(0, cash) / most);
      mark.title = 'Cash available ' + money(cash);
      needTrack.append(mark);
    }
    need.append(node('span', whole(s.assignmentCash) + ' · ' + plural(s.putsItm, 'put') + (s.callsItm ? ' · ' + plural(s.callsItm, 'call') + ' called' : '')), needTrack);
    const verdict = row.insertCell();
    verdict.dataset.label = 'After assignment';
    verdict.append(!known ? badge('Cash balance unknown', 'warning') : s.status === 'deficit' ? badge('▲ Deficit: short ' + whole(-s.cashAfter), 'negative') : badge('✓ Surplus: ' + whole(s.cashAfter) + ' left', 'positive'));
  }
  wrap.append(table);
  const short = known && scenarios.find(s => s.status === 'deficit');
  if (short) {
    const warning = node('p', 'Warning: a ' + Math.round(-short.shockPct * 100) + '% drop would need ' + money(-short.cashAfter) + ' more cash than you hold to take every assignment.', 'stress-warning');
    wrap.append(warning);
  }
  wrap.append(node('small', known ? '┃ marks the ' + money(cash) + ' of cash available before assignment. A small drop can show a gain, because sold options lose their time value.' : 'The cash balance is unknown, so assignment cannot be checked.'));
  if (missing.length) wrap.append(node('p', 'Without a full price: ' + missing.join(', ') + '.', 'stress-missing'));
  const model = node('details'), list = node('ul');
  list.append(...[...assumptions, ...notes].map(text => node('li', text)));
  model.append(node('summary', 'What this assumes'), list);
  wrap.append(model);
  return wrap;
}

export function expiryCalendar(positions) {
  const wrap = node('div', undefined, 'expiry-calendar'), groups = expiryConcentration(positions);
  wrap.append(node('h3', 'Upcoming expirations'));
  if (!groups.length) wrap.append(node('p', 'No short option is open.'));
  const list = node('ul');
  for (const group of groups) {
    const item = node('li');
    item.append(node('strong', dayName(group.expiration)), badge(group.dte < 0 ? 'Expired' : group.dte === 0 ? 'Today' : plural(group.dte, 'day'), group.dte <= 3 ? 'warning' : ''),
      node('span', plural(group.contracts, 'contract') + ' · ' + group.tickers.join(', ')), node('small', group.putCollateral ? whole(group.putCollateral) + ' held for puts' : 'Covered calls only'));
    list.append(item);
  }
  if (groups.length) wrap.append(list);
  return wrap;
}

const quoteName = (candidate, kind) => money(candidate.strike) + ' ' + kind.toLowerCase() + ' · ' + dateLabel(candidate.expiration);
/** Always three cards side by side, one per style. onPick(candidate) is absent in Live, which stays review only. */
export function rollCards(held, chain, {spot, now = Date.now(), onPick}) {
  const {rollCandidates, unavailable, warnings} = optimizeRoll(held, chain, {spot, now});
  const section = node('section', undefined, 'roll-top'), grid = node('div', undefined, 'roll-cards');
  section.append(node('h3', 'Top 3 rolls'), ...warnings.map(text => node('p', text, 'roll-warning')));
  for (const [style, label] of [['defensive', 'Defend the strike'], ['time-yield', 'Collect more time'], ['repair', 'Repair the breakeven']]) {
    const card = node('div', undefined, 'roll-card'), pick = rollCandidates.find(c => c.style === style);
    card.dataset.style = style;
    card.append(node('h4', label));
    grid.append(card);
    if (!pick) { card.dataset.empty = 'true'; card.append(node('p', unavailable[style] ?? 'No roll of this kind.')); continue; }
    const twin = rollCandidates.find(c => c.style !== style && c.strike === pick.strike && c.expiration === pick.expiration && rollCandidates.indexOf(c) < rollCandidates.indexOf(pick));
    if (twin) { card.append(node('strong', quoteName(pick, held.kind)), node('p', 'The same contract as "' + twin.label + '". That is one choice, not two.', 'roll-twin')); continue; }
    const net = node('p', (pick.netCredit < 0 ? 'Net debit ' : 'Net credit ') + money(Math.abs(pick.netCredit)), 'roll-net');
    net.dataset.tone = pick.netCredit < 0 ? 'negative' : 'positive';
    const facts = node('dl');
    for (const [term, value] of [['Annualized', pick.incrementalAnnualizedPct === null ? '—' : pick.incrementalAnnualizedPct.toFixed(1) + '%'], ['New breakeven', pick.newBreakeven === null ? '—' : money(pick.newBreakeven)],
      ['Added days', '+' + pick.incrementalDte], ['Delta', pick.delta === null ? '—' : pick.delta.toFixed(2)], ['Collateral', pick.collateralDelta ? signed(pick.collateralDelta) : 'No change']]) {
      const pair = node('div');
      pair.append(node('dt', term), node('dd', value));
      facts.append(pair);
    }
    const why = node('ul');
    why.append(...pick.reasons.map(text => node('li', text)));
    card.append(node('strong', quoteName(pick, held.kind)), net, facts, why);
    if (onPick) {
      const open = node('button', 'Open roll ticket', 'button-primary');
      open.type = 'button';
      open.setAttribute('aria-label', 'Open the paper roll ticket for ' + quoteName(pick, held.kind) + ', ' + label);
      open.onclick = () => onPick(pick);
      card.append(open);
    }
  }
  section.append(grid);
  return section;
}
export const pricesAsOf = (account) => {
  const times = [...account.holdings, ...account.trades].map(p => Date.parse(account.market.get(p.ticker)?.asOf)).filter(Number.isFinite);
  return times.length ? 'Oldest stock price used: ' + timeLabel(Math.min(...times)) + '. Option marks are the last buyback asks.' : '';
};
