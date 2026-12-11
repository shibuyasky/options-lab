import {node} from '../ui.js';
import {usd} from './optionChainTable.js';
import {explainBest, explainWorst, GOOD_SCORE, outcomeScenarios, pickBestWorst, rateContracts, scoreTier, scoreTone} from './wheelScore.js';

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
      ? 'No contract scores ' + GOOD_SCORE + '% or higher and passes every quote check for ' + chain.symbol + '.'
      : 'No priced contract stands out as a trap.'));
    return panel;
  }
  header.append(scorePill(row.score));
  const grid = node('div', undefined, 'wheel-best-grid');
  grid.append(stat('Strike', usd(row.strike) + ' · ' + row.expiration), stat('Credit', Number.isFinite(row.premium) ? usd(row.premium) : '—'),
    stat('Contract return', percent(row.actual)), stat('30-day return', percent(row.monthly)), stat('Delta', fixed(row.delta, 2)));
  panel.append(grid, node('p', kind === 'best' ? explainBest(row, side) : explainWorst(row, side), 'wheel-rationale'));
  return panel;
}

function scenarioStrip(row, side, chain, below) {
  const scenarios = outcomeScenarios(row, side, chain.spot);
  const wrap = node('section', undefined, 'wheel-scenarios');
  wrap.setAttribute('aria-label', 'Outcome preview');
  wrap.append(node('h3', 'One contract at expiration' + (below ? ' · top-ranked contract, below ' + GOOD_SCORE + '%' : '')));
  const grid = node('div', undefined, 'wheel-scenario-grid');
  for (const scenario of scenarios) {
    const tile = node('div', undefined, 'wheel-scenario wheel-scenario-' + (scenario.pnl >= 0 ? 'gain' : 'loss'));
    tile.append(node('span', scenario.title), node('strong', (scenario.pnl >= 0 ? '+' : '') + usd(scenario.pnl)), node('p', scenario.detail));
    grid.append(tile);
  }
  wrap.append(grid);
  return wrap;
}

const guideColumns = [
  ['Expiration', r => r.expiration], ['Strike', r => usd(r.strike)], ['Bid', r => Number.isFinite(r.bid) ? usd(r.bid) : '—'],
  ['Credit', r => Number.isFinite(r.premium) ? usd(r.premium) : '—'], ['Delta', r => fixed(r.delta, 2)],
  ['Contract return', r => percent(r.actual)], ['30-day return', r => percent(r.monthly)],
];
// Delta stays in column 5 in both views (scripts/audit-site.mjs reads it).
const fullColumns = [
  ['Expiration', r => r.expiration], ['Strike', r => usd(r.strike)], ['Bid', r => Number.isFinite(r.bid) ? usd(r.bid) : '—'],
  ['Ask', r => Number.isFinite(r.ask) ? usd(r.ask) : '—'], ['Delta', r => fixed(r.delta, 2)], ['Gamma', r => fixed(r.gamma, 4)],
  ['Theta', r => fixed(r.theta, 3)], ['Vega', r => fixed(r.vega, 3)], ['IV', r => Number.isFinite(r.iv) ? (r.iv * 100).toFixed(1) + '%' : '—'],
  ['Spread', r => percent(r.spread)], ['OI', r => count(r.openInterest)], ['Volume', r => count(r.volume)],
  ['Contract return', r => percent(r.actual)], ['30-day return', r => percent(r.monthly)], ['Quote time', r => r.quoteAt ?? '—'],
];

function rankedTable(rows, proMode) {
  const columns = proMode ? fullColumns : guideColumns;
  const table = node('table', undefined, 'wheel-ranked-table');
  const head = table.createTHead().insertRow();
  for (const [title] of columns) head.append(node('th', title));
  head.append(node('th', 'Score'), node('th', 'Notes'));
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const [, value] of columns) tr.insertCell().textContent = value(row);
    tr.insertCell().append(scorePill(row.score));
    tr.insertCell().textContent = row.reasons.join('. ') || row.status;
  }
  return table;
}

export function setupWheelTerminal(root) {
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
  controls.append(fileLabel, symbols, message);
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
  }

  function render(chain) {
    snapshot = chain;
    chain = imported.get(symbols.value) ?? chain;
    syncControls();
    card.replaceChildren();
    if (!chain) { card.textContent = 'Search a ticker to rank its contracts.'; return; }
    const rows = rateContracts(chain, side);
    const {best, worst} = pickBestWorst(rows);
    const label = side === 'PUT' ? 'cash-secured put' : 'covered call';
    card.append(node('strong', best ? 'Best ' + label + ' for ' + chain.symbol + ' · ' + usd(best.strike) + ' strike'
      : 'No qualifying ' + label + ' for ' + chain.symbol + ' on ' + chain.expiration, 'wheel-headline'));
    if (chain.dataSource === 'manual') card.append(node('p', rows.length + ' contracts inspected · ' +
      rows.filter(r => r.reasons.some(reason => reason.includes('20 minutes'))).length + ' stale or missing quote times.'));
    const duel = node('div', undefined, 'wheel-duel');
    duel.append(verdictPanel('best', '#1 Best contract & why', best, side, chain), verdictPanel('worst', '#1 Contract to avoid & why', worst, side, chain));
    card.append(duel);
    const preview = best ?? rows.find(r => Number.isFinite(r.premium) && r.bid > 0);
    if (preview) card.append(scenarioStrip(preview, side, chain, !best));
    if (side === 'CALL') card.append(node('p', 'Covered-call outcomes are measured against today\'s share price, not your cost basis.', 'wheel-note'));

    const visible = goodOnly ? rows.filter(r => r.score >= GOOD_SCORE && !r.reasons.length) : rows;
    card.append(node('p', goodOnly ? 'Showing ' + visible.length + ' Good contracts (≥' + GOOD_SCORE + '%) of ' + rows.length + '.'
      : 'Showing all ' + rows.length + ' contracts, each % rated.', 'wheel-note'));
    if (visible.length) card.append(rankedTable(visible, proMode));
    else card.append(node('p', Array.from(new Set(rows.flatMap(r => r.reasons))).join('. ') || 'No contracts meet the ' + GOOD_SCORE + '% bar.'));
    card.append(node('p', chain.provider + ' · ' + chain.dataSource + ' · Score out of 100: delta band 35 (best at 0.15–0.30), 30-day return 45 ' +
      '(best at 5–10%), liquidity 20 (spread, open interest, volume). Contracts that fail a quote check score at most 44. Delta is a rough guide to assignment risk, not a probability.', 'wheel-note'));
  }
  puts.onclick = () => { side = 'PUT'; render(snapshot); };
  calls.onclick = () => { side = 'CALL'; render(snapshot); };
  filter.onclick = () => { goodOnly = !goodOnly; render(snapshot); };
  if (guideView) guideView.onclick = () => { proMode = false; render(snapshot); };
  if (fullView) fullView.onclick = () => { proMode = true; render(snapshot); };
  return render;
}
