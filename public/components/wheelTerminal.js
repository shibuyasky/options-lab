import {node} from '../ui.js';
import {wheelDecision, closingComparison, termTarget} from './wheelSearch.js';
import {usd} from './optionChainTable.js';
import {earningsInWindow, explainBest, explainWorst, GOOD_SCORE, marketToday, outcomeScenarios, pickBestWorst, rateContracts, scoreTier, scoreTone} from './wheelScore.js';
import {contractPlan, copyText} from './tradePlan.js';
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
  const historical = chain.dataSource === 'close';
  const rationale = historical && kind === 'best'
    ? 'At the close, this bid was ' + row.status.toLowerCase() + ' for your 5–10% target. Spread ' + percent(row.spread) + '. Check new quotes at the open.'
    : kind === 'best' ? explainBest(row, side) : explainWorst(row, side);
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

function badge(info) {
  return node('span', info.label, 'wheel-score-pill wheel-score-' + info.tone);
}

function ceilingCard(ceiling, chain, costBasis, selected) {
  const card = node('section', undefined, 'wheel-ceiling wheel-ceiling-' + ceiling.key + (selected ? ' wheel-ceiling-selected' : ''));
  card.setAttribute('aria-label', ceiling.label);
  card.dataset.ceiling = ceiling.key;
  const header = node('header', undefined, 'wheel-best-header');
  header.append(node('h4', ceiling.label + ' · Δ≈' + ceiling.targetDelta.toFixed(2)));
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

const ivText = r => {
  if (!Number.isFinite(r.iv)) return '—';
  const info = ivQuality(r.iv);
  return (r.iv * 100).toFixed(1) + '%' + (info ? ' · ' + info.label : '');
};

const guideColumns = [
  ['Expiration', r => r.expiration], ['Strike', r => usd(r.strike)], ['Bid', r => Number.isFinite(r.bid) ? usd(r.bid) : '—'],
  ['Credit', r => Number.isFinite(r.premium) ? usd(r.premium) : '—'], ['Delta', r => fixed(r.delta, 2)],
  ['Contract return', r => percent(r.actual)], ['30-day return', r => percent(r.monthly)],
];
// Delta stays in column 5 in both views (scripts/audit-site.mjs reads it).
const fullColumns = [
  ['Expiration', r => r.expiration], ['Strike', r => usd(r.strike)], ['Bid', r => Number.isFinite(r.bid) ? usd(r.bid) : '—'],
  ['Ask', r => Number.isFinite(r.ask) ? usd(r.ask) : '—'], ['Delta', r => fixed(r.delta, 2)], ['Gamma', r => fixed(r.gamma, 4)],
  ['Theta', r => fixed(r.theta, 3)], ['Vega', r => fixed(r.vega, 3)], ['IV', ivText],
  ['Spread', r => percent(r.spread)], ['OI', r => count(r.openInterest)], ['Volume', r => count(r.volume)],
  ['Contract return', r => percent(r.actual)], ['30-day return', r => percent(r.monthly)], ['Quote time', r => r.quoteAt ?? '—'],
];

function rankedTable(rows, proMode, side) {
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
    const guardrail = side === 'CALL' ? rollGuardrail(row) : null;
    tr.insertCell().textContent = [row.earningsFlag ? row.earningsFlag.label + ' (' + row.earningsFlag.date + ')' : null, guardrail?.label, ...row.reasons].filter(Boolean).join('. ') || row.status;
  }
  return table;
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
  let costBasis = null, ceilingKey = 'medium';
  const rollState = {open: false, key: null};
  basisInput.oninput = () => {
    const value = Number(basisInput.value);
    costBasis = basisInput.value !== '' && Number.isFinite(value) && value > 0 ? value : null;
    render(snapshot);
  };
  const imports = node('details', undefined, 'wheel-imports');
  imports.append(node('summary', 'Quote snapshot'), fileLabel, symbols, message);
  controls.append(basisLabel, imports);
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

  let search;
  function render(chain, searchResult = search) {
    if (!chain && snapshot) symbols.value = '';
    search = searchResult;
    snapshot = chain;
    const manual = imported.get(symbols.value);
    chain = manual ?? chain;
    syncControls();
    card.replaceChildren();
    if (!chain) {
      card.textContent = search?.loading ? 'Loading option quotes…' : search?.failure
        ? 'No ranking available. ' + search.failure : 'Search a ticker to rank its contracts.';
      return;
    }
    if(!manual && search?.loading){card.append(node('p','Comparing listed expirations through 45 days…'));return;}
    if(!manual && search?.error){card.append(node('p','Could not load the expiration calendar. Refresh the option chain to retry.'));return;}
    const history = chain.dataSource === 'close';
    const chains = manual || !search ? [chain] : search.chains;
    const rated = history ? closingComparison(chains,side,costBasis) : wheelDecision(chains, side, Date.now(), costBasis);
    const rows = rated.rows.sort((a,b)=>b.score-a.score || a.gap-b.gap);
    // Simulated earnings dates are only meaningful next to a simulated chain; never flag a real quote with one.
    const earnings = !manual && /^\d{4}-\d\d-\d\d$/.test(search?.earnings?.date ?? '') && (['estimated', 'confirmed'].includes(search.earnings.status) ||
      (search.earnings.status === 'simulated' && chain.dataSource === 'simulated')) ? search.earnings : null;
    const from = history && chain.reviewAt ? marketToday(Date.parse(chain.reviewAt)) : marketToday();
    for (const row of rows) row.earningsFlag = earningsInWindow(row.expiration, earnings, from);
    const best = rated.match;
    const worst = rows.findLast(r=>r!==best && r!==rated.closest && r.bid>0 && (r.reasons.length || r.score<GOOD_SCORE)) ?? null;
    const label = side === 'PUT' ? 'cash-secured put' : 'covered call';
    if(chain.dataSource==='simulated')card.append(node('p','Practice chain · sign in to scan brokerage-market quotes. Simulated bids cannot qualify for a Wheel recommendation.','wheel-note'));
    if(history) card.append(node('strong','Market closed · Robinhood historical review · '+new Date(chain.reviewAt).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET. No live recommendation.','wheel-headline'));
    card.append(node('strong', best ? (history ? 'Highest rated at close · ' : 'Best ') + label + ' for ' + chain.symbol + ' · ' + usd(best.strike) + ' strike'
      : 'No qualifying ' + label + ' for ' + chain.symbol + ' in the scanned dates', 'wheel-headline'));
    if(!manual && search)card.append(node('p',search.chains.length+' of '+search.total+' listed expirations checked · 0–45 days'+(search.missing.length?' · Partial scan. Missing '+search.missing.join(', '):''),'wheel-note'));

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
    duel.append(verdictPanel('best', !best ? rated.closest ? 'Closest eligible · misses target or quality' : 'No eligible contract' : history ? 'Historical target match' : '#1 Best contract',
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
        (costBasis ? 'Strikes below your '+usd(costBasis)+' basis are excluded from target matches.' : 'Enter your cost basis to exclude lower strikes.'), 'wheel-note'));
      card.append(playbookPanel(rows, chain, costBasis, ceilingKey, key => {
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
      const more=node('details');more.append(node('summary','Compare ranked alternatives ('+visible.length+')'));
      more.addEventListener('toggle',()=>{if(more.open && !more.querySelector('table'))more.append(rankedTable(visible,false,side));});
      card.append(more);
    } else if (visible.length) card.append(rankedTable(visible, proMode, side));
    else card.append(node('p', Array.from(new Set(rows.flatMap(r => r.reasons))).join('. ') || 'No contracts meet the ' + GOOD_SCORE + '% bar.'));
    const scoring = node('details', undefined, 'wheel-method');
    scoring.append(node('summary', chain.provider + ' · ' + chain.dataSource + ' · How scoring works'),
      node('p', 'Delta contributes 35 points, 30-day premium yield 45, and liquidity 20. Failed quote checks cap the score at 44. Delta is a rough guide to assignment risk.'));
    card.append(scoring);
  }
  puts.onclick = () => { side = 'PUT'; render(snapshot); };
  calls.onclick = () => { side = 'CALL'; render(snapshot); };
  filter.onclick = () => { goodOnly = !goodOnly; render(snapshot); };
  if (guideView) guideView.onclick = () => { proMode = false; render(snapshot); };
  if (fullView) fullView.onclick = () => { proMode = true; render(snapshot); };
  render.resetBasis = () => {
    basisInput.value = '';
    costBasis = null;
    symbols.value = '';
  };
  return render;
}
