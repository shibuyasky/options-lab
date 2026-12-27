import {strategyChip} from './strategyHeader.js';
import {readPrefs, savePrefs} from '../builderPrefs.js';
import {contractCompare} from './contractCompare.js';
import {eventGuard} from '../eventGuard.js';
import {node} from '../ui.js';
import {builderComparison, byWheelScore, IV_RANK_UNAVAILABLE, isLastClose, termStructure, selectedChains} from './wheelSearch.js';
import {rowScoreButton} from './scoreBreakdown.js';
import {sourceLabel} from './chainData.js';
import {usd} from './optionChainTable.js';
import {DELTA_BAND, earningsInWindow, explainBest, explainWorst, GOOD_SCORE, marketToday, outcomeScenarios, scoreTone} from './wheelScore.js';
import {estimatedDelta, quoteBadge} from '../csp.js';
import {probOtm, PROB_OTM_NOTE} from './optionMath.js';
import {pricedAt, priceNegotiator, priceNote, pricingToggle, targetPrice} from './priceNegotiator.js';
import {qualified, renderStrikeLadder, shortDay} from './strikeLadder.js';
import {contractPlan, copyText} from './tradePlan.js';
import {ariaSort, nextSort, sortGlyph, sortRows} from './tableSort.js';
import {CEILING_DTE, ceilingPlan, dividendGuardrail, NEAR_ITM_PCT, rollCandidates, rollChecks, rollGuardrail, rollSources, selectCeilings} from './coveredCallPlaybook.js';

const percent = value => Number.isFinite(value) ? value.toFixed(2) + '%' : '—';
const fixed = (value, digits) => Number.isFinite(value) ? value.toFixed(digits) : '—';

function stat(label, value) {
  const box = node('div', undefined, 'wheel-stat-box');
  box.append(node('span', label), node('strong', value));
  return box;
}

/** What the strike means for the cost basis: calls against the entered cost, puts against the price paid if assigned. */
function basisCheck(row, side, costBasis) {
  if (side === 'PUT') return usd(row.strike - (row.limit ?? row.bid)) + ' net if assigned';
  if (!(costBasis > 0)) return 'Enter your cost basis';
  const gap = row.strike - costBasis;
  return (gap < 0 ? '−' : '+') + usd(Math.abs(gap)) + (gap < 0 ? ' below ' : ' above ') + usd(costBasis);
}

/** `limit` is the price shown; onLimit(price) keeps a price the user picked. The badge, score and rationale stay on the bid. */
function bestPanel(title, row, side, chain, costBasis, limit, onLimit) {
  const panel = node('section', undefined, 'wheel-verdict wheel-verdict-best');
  panel.setAttribute('aria-label', title);
  const header = node('header', undefined, 'wheel-best-header');
  header.append(node('h3', title));
  panel.append(header);
  if (!row) {
    panel.append(node('p', 'No target match clears the quality and quote checks for ' + chain.symbol + '.'));
    return panel;
  }
  const estimated = row.deltaSource === 'estimated_bs', quote = quoteBadge(row);
  const badges = node('span', undefined, 'wheel-badges');
  badges.append(strategyChip(side));
  if (row.lastClose) badges.append(badge({label: 'Market Closed · Last Close · ' + closeTime(row.closeAt), tone: 'warn'}));
  else if (row.practice) badges.append(badge({label: 'Practice · Simulated Quote', tone: 'warn'}));
  else {
    const source = badge({label: quote.text, tone: quote.tone === 'positive' ? 'good' : 'warn'});
    source.title = quote.title;
    badges.append(source);
  }
  if (row.repair) badges.append(badge({label:'Repair call',tone:'warn'}));
  if (row.researchOnly) badges.append(badge({label:'Research only',tone:'warn'}));
  if (estimated) {
    const label = badge({label: 'Est. Δ', tone: 'warn'});
    label.title = row.provider + ' sends no Greeks. This delta is Black-Scholes from its implied volatility, not a broker Greek.';
    badges.append(label);
  }
  const score = row.v2.wheelScore, ring = rowScoreButton(row, {side, css: 'score-open quality-ring wheel-score-' + scoreTone(score), text: ''});
  ring.style.setProperty('--quality', score + '%');
  ring.append(node('strong', String(score)));
  header.append(badges, ring);
  const grid = node('div', undefined, 'wheel-best-grid');
  const quoted = {...row, kind: side, spot: row.spot ?? chain.spot}, summary = node('summary'), chance = probOtm(quoted);
  function drawStats(price) {
    const r = pricedAt(quoted, price);
    grid.replaceChildren(stat('Strike & expiration', usd(row.strike) + ' · ' + row.expiration + ' · ' + row.dte + ' days'),
      stat('Upfront credit · at ' + usd(price), Number.isFinite(r.premium) ? usd(r.premium) : '—'), stat('Term premium yield', percent(r.actual)), stat('30-day equivalent', percent(r.monthly)),
      stat((estimated ? 'Est. Δ' : 'Delta') + ' · Prob. OTM', fixed(row.delta, 2) + ' · ' + (chance === null ? '—' : Math.round(chance) + '%')),
      stat('Cost basis check', basisCheck(r, side, costBasis)));
    for (const box of [...grid.children].slice(1, 4)) box.title = priceNote(row);
    grid.children[4].title = PROB_OTM_NOTE;
    summary.textContent = 'Negotiate price · Bid ' + usd(row.bid) + ' · ' + (price === targetPrice(row) ? 'Target ' : 'Your limit ') + usd(price);
  }
  drawStats(limit);
  const price = node('details');
  price.dataset.panel = 'price';
  price.append(summary, priceNegotiator({...quoted, avgCostBasis: side === 'CALL' ? costBasis : null}, {price: limit, onPrice(value) { drawStats(value); onLimit(value); }}).root);
  panel.append(node('small',chain.symbol+' · '+percent(100*(side==='CALL'?1:-1)*(row.strike/quoted.spot-1))+' OTM','contract-facts'),grid);
  if (!row.practice) panel.append(eventGuard(row));
  if (row.practice && row.earningsFlag) {
    const p = node('p', undefined, 'wheel-note wheel-earnings');
    p.append(badge({label: row.earningsFlag.label, tone: 'warn'}), document.createTextNode(' ' + row.earningsFlag.date + '. Expect a larger move and wider quotes.'));
    panel.append(p);
  }
  const more = node('details');
  more.dataset.panel = 'contract';
  more.append(node('summary', 'Contract details'), node('p', row.practice
    ? 'Practice model · Simulated volume, open interest and spread cannot verify market liquidity.'
    : row.lastClose ? 'At the last close this bid had a strict score of ' + row.score + ' with a ' + percent(row.spread) + ' spread. Check new quotes at the open before trading.'
    : explainBest(row, side), 'wheel-rationale'));
  if (row.lowVolume) more.append(node('p', 'Low recent volume: ' + (row.volume ?? 'no') + ' contracts reported today. Check the bid before selling.', 'wheel-note'));
  more.append(node('p', row.provider + ' · ' + row.source + ' · quoted ' + (row.quoteAt ? closeTime(row.quoteAt) : 'with the chain at ' + closeTime(row.asOf)) +
    ' · bid ' + usd(row.bid) + ' / ask ' + usd(row.ask) + '.', 'wheel-note'));
  // Closed, the two share one row so the cards stay above the fold.
  const extras = node('div', undefined, 'wheel-extras');
  extras.append(price, more);
  panel.append(extras);
  return panel;
}

function runnerUps(rows, side, review, priced) {
  const panel = node('section', undefined, 'wheel-verdict wheel-runners');
  panel.append(node('h3', 'Runner-ups'));
  if (!rows.length) panel.append(node('p', 'No other contract passes the same checks.'));
  for (const row of rows) {
    const line = node('div', undefined, 'wheel-runner');
    line.append(node('strong', (row.repair ? 'Repair call · ' : '') + (row.researchOnly ? 'Research · ' : '') + usd(row.strike) + ' · ' + shortDay(row.expiration)),
      node('span', usd(priced(row).premium) + ' · ' + percent(priced(row).monthly) + ' / 30d · ' + (row.deltaSource === 'estimated_bs' ? 'Est. Δ ' : 'Δ ') + fixed(row.delta, 2)));
    line.firstChild.prepend(strategyChip(side),' ');
    line.title = priceNote(row);
    if (review) {
      const button = node('button', 'Review');
      button.type = 'button';
      button.dataset.row = row.expiration + '/' + row.strike;
      button.setAttribute('aria-label', 'Review ' + usd(row.strike) + (side === 'PUT' ? ' put ' : ' call ') + row.expiration);
      button.onclick = () => review(row);
      line.append(button);
    }
    panel.append(line);
  }
  return panel;
}

function trapPanel(row, side) {
  const panel = node('section', undefined, 'wheel-verdict wheel-verdict-worst');
  panel.append(node('h3', '#1 Trap to avoid'), ...(row ? [strategyChip(side)] : []), node('p', row ? explainWorst(row, side, true) : 'No priced contract stands out as a trap.'));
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
  grid.append(stat('Strike', usd(row.strike) + ' · ' + row.dte + ' DTE' + (plan.monthly ? ' · Monthly' : '')), stat(estimatedDelta(row) ? 'Est. Δ' : 'Delta', fixed(row.delta, 2)),
    stat('Credit / share', plan.premium !== null ? usd(plan.premium) : '—'),
    stat('Effective break-even' + (plan.basisSource === 'spot' ? ' (today’s price)' : ''), plan.breakEven !== null ? usd(plan.breakEven) : '—'),
    stat('FOMO point', plan.fomo !== null ? usd(plan.fomo) : '—'), stat('Upside to strike', percent(plan.upsidePct)));
  card.append(grid, node('p', row.expiration + ' · ' + ceiling.hint + (plan.iv ? ' ' + plan.iv.detail : ' IV not reported.'), 'wheel-rationale'));
  if (row.earningsFlag) { header.append(badge({label: row.earningsFlag.label, tone: 'warn'})); card.append(node('p', row.earningsFlag.detail, 'wheel-note')); }
  if (row.reasons?.length) card.append(node('p', 'Quote check: ' + row.reasons.join('. ') + '.', 'wheel-note'));
  return card;
}

function playbookPanel(rows, chain, costBasis, selectedKey, onSelect, rollState, onRollChange, heldCalls = []) {
  const wrap = node('section', undefined, 'wheel-playbook');
  wrap.setAttribute('aria-label', 'Covered Call Ceiling & Roll Playbook');
  wrap.append(node('h3', 'Covered Call Ceiling & Roll Playbook · ' + CEILING_DTE.min + '–' + CEILING_DTE.max + ' DTE, monthly expirations preferred'));
  // Never offer a ceiling that would lock in a loss against the original share cost basis.
  const protectedBasis = Number.isFinite(costBasis) && costBasis > 0;
  for (const held of heldCalls) {
    const row = rows.find(r => r.expiration === held.expiration && r.strike === held.strike) ?? {...held,spot:chain.spot};
    const warning = dividendGuardrail(row,rollState.dividend ?? row.exDividend ?? chain.exDividend,marketToday());
    if (!warning) continue;
    const line = node('p',undefined,'wheel-note');
    line.append(badge(warning),document.createTextNode(' ' + usd(held.strike) + ' · ' + held.expiration + ' · ' + warning.detail));
    wrap.append(line);
  }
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
  wrap.append(rollComparator(rows, chain, rollState, onRollChange, heldCalls));
  return wrap;
}

const sourceKey = row => (row.ticker ?? '') + '|' + row.expiration + '|' + row.strike;
const signedUsd = value => (value < 0 ? '−' : '+') + usd(Math.abs(value));

/**
 * The short call to plan for: one the user holds on this ticker, else the highest strike at or below the stock price
 * (at the money or slightly in the money; deep-ITM calls are rarely the one held), nearest expiry; else the closest OTM.
 */
export function defaultRollSource(sources, spot, held = []) {
  const mine = sources.find(row => held.some(h => h.strike === row.strike && h.expiration === row.expiration));
  if (mine) return mine;
  const itm = sources.filter(row => row.strike <= spot).sort((a, b) => b.strike - a.strike || a.dte - b.dte);
  return itm[0] ?? [...sources].sort((a, b) => a.strike - b.strike || a.dte - b.dte)[0];
}

/** One plain-English sentence on the roll for the selected call. */
export function rollTakeaway(candidates) {
  const clean = candidates.filter(item => !item.issues.length);
  const credit = clean.find(item => item.kind === 'credit');
  if (credit) return 'You can roll up and out to the ' + usd(credit.strike) + ' call (' + credit.expiration + ') for a ' + signedUsd(credit.netContract) + ' net credit.';
  if (!candidates.length) return 'No later call at this strike or higher has a bid, so there is no roll to compare.';
  if (!clean.length) return 'Every roll quote fails a quote check. Re-check bids and asks before deciding.';
  const cheapest = clean.reduce((best, item) => item.net > best.net ? item : best);
  return 'Rolling this call costs at least ' + usd(-cheapest.netContract) + ' — it may be better to let the shares be called away.';
}

const rollStatus = item => item.issues.length ? 'Check quote' : item.kind === 'debit' ? 'Costs money' : 'Good roll';
const th = (title, tip) => { const cell = node('th', title); if (tip) cell.title = tip; return cell; };

/** Roll tools in one accordion: collapsed unless the user holds a short call on this ticker. */
function rollComparator(rows, chain, state, onChange, held) {
  const spot = Number.isFinite(chain.spot) ? chain.spot : null;
  const sources = rollSources(rows, spot);
  // A held call is always listed, even outside the near-the-money shortlist.
  for (const h of held) {
    const row = rows.find(r => h.strike === r.strike && h.expiration === r.expiration &&
      (!h.reviewRoll || h.provider === r.provider && h.source === r.source) && r.ask > 0);
    if (row && !sources.includes(row)) sources.push(row);
  }
  const drawer = node('details', undefined, 'wheel-roll-compare');
  drawer.open = state.open ?? held.length > 0;
  drawer.addEventListener('toggle', () => { state.open = drawer.open; });
  drawer.append(node('summary', 'Already holding a short call? Compare roll options'));
  if (rollChecks(rows).length) drawer.append(node('p', 'Tip: Deep in-the-money calls have little time value left and may be assigned early.', 'wheel-note wheel-roll-tip'));
  if (!sources.length) {
    drawer.append(node('p', 'No call is in the money or within ' + NEAR_ITM_PCT + '% of the stock price with an ask to buy it back.', 'wheel-note'));
    return drawer;
  }
  const current = sources.find(row => sourceKey(row) === state.key) ?? defaultRollSource(sources, spot, held);
  const position = held.find(h => h.reviewRoll && h.strike === current.strike && h.expiration === current.expiration &&
    h.provider === current.provider && h.source === current.source);
  const {candidates, warnings} = rollCandidates(current, rows, {spot});
  drawer.append(node('p', rollTakeaway(candidates), 'wheel-roll-takeaway'));
  const select = node('select');
  select.id = 'wheel-roll-source';
  for (const row of sources) select.add(new Option(usd(row.strike) + ' call · ' + row.expiration + ' · ' + row.dte + ' DTE · ask ' + usd(row.ask), sourceKey(row)));
  select.value = sourceKey(current);
  select.onchange = () => { state.key = select.value; onChange(); };
  const label = node('label', 'Short call you hold ', 'wheel-file');
  label.htmlFor = select.id;
  label.append(select);
  drawer.append(label);
  // The only red alert: the call the user selected.
  const guard = rollGuardrail(current);
  const dividend = dividendGuardrail(current,state.dividend ?? current.exDividend ?? chain.exDividend,marketToday());
  if (dividend && !held.some(h => h.expiration === current.expiration && h.strike === current.strike)) {
    const p = node('p',undefined,'wheel-note');
    p.append(badge(dividend),document.createTextNode(' ' + dividend.detail));
    drawer.append(p);
  }
  if (guard && !(guard.key === 'wait' && dividend?.tone === 'bad')) {
    const p = node('p', undefined, 'wheel-note');
    p.append(badge(guard), document.createTextNode(' ' + guard.detail));
    drawer.append(p);
  }
  const form = node('form',undefined,'wheel-radar-form');
  const exDate = node('input'), amount = node('input');
  exDate.type = 'date';
  amount.type = 'number';
  amount.min = '0.0001';
  amount.step = 'any';
  exDate.required = amount.required = true;
  exDate.value = state.dividend?.date ?? '';
  amount.value = state.dividend?.amount ?? '';
  for (const [text,input] of [['Manual ex-date',exDate],['Cash dividend / share ($)',amount]]) {
    const field = node('label',text);
    field.append(input);
    form.append(field);
  }
  const apply = node('button','Check dividend');
  apply.type = 'submit';
  form.append(apply);
  form.onsubmit = event => {
    event.preventDefault();
    state.dividend = {date:exDate.value,amount:amount.valueAsNumber};
    position?.checkDividend(current,state.dividend);
    onChange();
  };
  if (state.dividend) {
    const clear = node('button','Clear manual dividend');
    clear.type = 'button';
    clear.onclick = () => { state.dividend = null; position?.checkDividend(current,null); onChange(); };
    form.append(clear);
  }
  drawer.append(form);
  const notice = {close: 'Closing quotes: plan only. Re-check bid and ask at the open before rolling.', simulated: 'Simulated practice quotes, not market prices.',
    manual: 'Imported snapshot quotes: check their quote times before rolling.'}[chain.dataSource];
  if (notice) drawer.append(node('p', notice, 'wheel-note'));
  for (const warning of warnings.filter(w => w.key !== 'debit' && !(w.key === 'wait' && dividend?.tone === 'bad'))) {
    const p = node('p', undefined, 'wheel-note');
    p.append(badge({label: {wait: 'Wait', down: 'No roll-downs', 'no-quote': 'No quote', 'source-quote': 'Check buy-back quote'}[warning.key], tone: warning.tone}), document.createTextNode(' ' + warning.detail));
    drawer.append(p);
  }
  if (!candidates.length) return drawer;
  const table = node('table', undefined, 'wheel-ranked-table wheel-roll-table');
  table.createTHead().insertRow().append(th('New Call', 'The later call you would sell: strike · expiration · days left'),
    th('Net Credit / Cost', 'Per contract: new call bid − buy-back ask. A credit pays you; a cost you pay.'),
    th('New Strike Change', 'How much higher the new strike is: more room before shares are called away.'),
    th('Max Profit Price', 'New strike + new premium. Above this stock price, keeping the shares would have paid more.'),
    th('Status', 'Good roll = net credit with clean quotes · Costs money = net debit · Check quote = a quote check failed'));
  const body = table.createTBody();
  for (const item of candidates) {
    const tr = body.insertRow();
    tr.className = 'wheel-roll-' + item.kind;
    for (const value of [usd(item.strike) + ' · ' + item.expiration + ' · ' + item.dte + 'd',
      signedUsd(item.netContract) + ' ' + (item.kind === 'credit' ? 'credit' : 'cost'), '+' + usd(item.strikeGain),
      item.fomo === null ? '—' : usd(item.fomo), rollStatus(item)]) tr.insertCell().textContent = value;
    if (item.issues.length) tr.cells[4].title = item.issues.join('. ');
    if (position && !item.issues.length && ['simulated','live'].includes(current.source)) {
      const review = node('button','Review paper roll');
      review.type = 'button';
      review.onclick = () => position.reviewRoll(current,item.row);
      tr.cells[4].append(review);
    }
  }
  const scroll = node('div', undefined, 'wheel-table-scroll');
  scroll.append(table);
  const advanced = node('details', undefined, 'wheel-roll-more');
  advanced.open = Boolean(state.advanced);
  advanced.addEventListener('toggle', () => { state.advanced = advanced.open; });
  advanced.append(node('summary', 'Show advanced numbers'));
  const raw = node('table', undefined, 'wheel-roll-advanced');
  raw.createTHead().insertRow().append(th('New Call'), th('Sell (bid)'), th('Buy back (ask)'), th('Upside', 'New strike vs. today’s stock price'),
    th('Annualized', 'Net ÷ stock price × 365 ÷ extra days held'));
  for (const item of candidates) {
    const tr = raw.createTBody().insertRow();
    for (const value of [usd(item.strike) + ' · ' + item.expiration, usd(item.credit), usd(item.buyBack), percent(item.upsidePct), percent(item.annualizedPct)]) tr.insertCell().textContent = value;
  }
  const rawScroll = node('div', undefined, 'wheel-table-scroll');
  rawScroll.append(raw);
  advanced.append(rawScroll);
  drawer.append(scroll, advanced, node('p', 'Strikes below ' + usd(current.strike) + ' are never offered: rolling down for cash locks in the loss on your shares.', 'wheel-note'));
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
/** One time when stock and option quotes share a minute, otherwise "stock → option". Exact ISO stays in title/data attributes. */
export function feedTimes(stockAt, optionAt, now = Date.now()) {
  const stock = quoteTimeLabel(stockAt, now), option = quoteTimeLabel(optionAt, now);
  return stock === option ? option : stock + ' → ' + option;
}

// Roll guardrails show only for the call picked in the roll tools, never on every in-the-money row.
const notesText = row => [row.repair ? 'Repair call · below original basis, at or above adjusted break-even' : null,
  row.earningsFlag ? row.earningsFlag.label + ' (' + row.earningsFlag.date + ')' : null, ...row.reasons].filter(Boolean).join('. ') || '—';

// [key, title, display, sort value, numeric]. Sorting always uses the sort value, never the formatted text.
// Delta stays in column 5 (index 4): scripts/audit-site.mjs reads it. The full chain with Greeks lives in the Option Chain view.
const col = (key, title, display, value, numeric = true) => ({key, title, display, value, numeric});
const money = key => r => Number.isFinite(r[key]) ? usd(r[key]) : '—';
const expirationCol = col('expiration', 'Expiration', r => r.expiration, r => r.expiration, false);
const strikeCol = col('strike', 'Strike', r => usd(r.strike), r => finiteOrNull(r.strike));
const deltaCol = col('delta', 'Delta', r => (r.deltaSource === 'estimated_bs' ? 'Est. ' : '') + fixed(r.delta, 2), r => finiteOrNull(r.delta));
const guideColumns = [
  expirationCol, strikeCol, col('bid', 'Bid', money('bid'), r => finiteOrNull(r.bid)),
  col('premium', 'Credit', money('premium'), r => finiteOrNull(r.premium)), deltaCol,
  col('actual', 'Contract return', r => percent(r.actual), r => finiteOrNull(r.actual)),
  col('monthly', '30-day return', r => percent(r.monthly), r => finiteOrNull(r.monthly)),
];
// Beside the score so its freshness can be audited: feed · stock quote time / option quote time. Sorts on the option time.
const feedCol = col('quoteAt', 'Source',
  r => (r.feed ?? '—') + ' · ' + feedTimes(r.stockAt, r.quoteAt),
  r => Number.isFinite(Date.parse(r.quoteAt ?? '')) ? Date.parse(r.quoteAt) : null, false);
const scoreCol = col('score', 'Score', r => rowScoreButton(r, {tier: true}), r => finiteOrNull(r.v2?.wheelScore));
// Number.isFinite first: null >= 0 is true in JS, and an unknown distance is never "inside".
export const insideMove = r => Number.isFinite(r.sigma) && r.sigma >= 0 && r.sigma < 1;
const moveCol = col('sigma', 'Move (1σ)', r => !Number.isFinite(r.sigma) ? '—' : r.sigma < 0 ? 'ITM' :
  r.sigma.toFixed(1) + 'σ' + (insideMove(r) ? ' · inside' : ''), r => finiteOrNull(r.sigma));
moveCol.hint = 'Strike distance from spot in one-standard-deviation expected moves to expiration (spot × ATM IV × √(DTE/365)). ' +
  'Inside = the strike sits within the move options are pricing. Informational: it never changes the score.';

/** Ranked-table columns, exported for tests: every sortable column has a value accessor. */
export const rankedColumns = () => [...guideColumns, moveCol, feedCol, scoreCol];

let selectedLevel;
export function alignStrike(tr,row) {
  if (row) {
    tr.dataset.levelSymbol=row.ticker;
    tr.dataset.levelKind=row.kind;
    tr.dataset.levelStrike=row.strike;
  }
  const {levelSymbol,levelKind,levelStrike}=tr.dataset;
  tr.querySelector('.strike-alignment')?.remove();
  const level=selectedLevel;
  if (!level || levelSymbol!==level.symbol || levelKind!==level.kind) return;
  const put=level.kind==='PUT';
  if (put ? Number(levelStrike)<=level.price : Number(levelStrike)>=level.price) {
    tr.cells[0].append(node('span',(put?'Below Support ':'Above Resistance ')+usd(level.price),'chip strike-alignment'));
  }
}
if (typeof document!=='undefined') document.addEventListener('strikelevel',event=>{
  selectedLevel=event.detail;
  document.querySelectorAll('tr[data-level-symbol]').forEach(tr=>alignStrike(tr));
});

function rankedTable(rows, sort, onSort) {
  const columns = rankedColumns();
  const table = node('table', undefined, 'wheel-ranked-table');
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
      if (column.key === 'quoteAt') {
        cell.title = 'Stock ' + (row.stockAt ?? 'time unavailable') + ' · option ' + (row.quoteAt ?? 'time unavailable');
        cell.dataset.asOf = row.stockAt ?? '';
        cell.dataset.optionTime = row.quoteAt ?? '';
      }
    }
    tr.insertCell().append(strategyChip(row.kind),' ',notesText(row));
    alignStrike(tr,row);
  }
  return table;
}

const VIEW_KEY = 'options-lab.strategy-view';
export function setupWheelTerminal(root, inspect, shortCalls = () => [], review, {onWeek, openChart, account} = {}) {
  const find = id => root.querySelector('#wheel-' + id);
  const view = find('view'), compare = find('compare'), strikesPane = find('strikes'), strikeCount = find('strike-count');
  const selections = new Map();
  const panes = {picks: find('best-card'), ladder: strikesPane, payoff: compare}, tabs = [...root.querySelectorAll('.wheel-tabs [role=tab]')];
  const capButtons = [...root.querySelectorAll('#wheel-delta-caps button')], strikeState = {qualified: false};
  const prefs = readPrefs();
  let maxDelta = .40, relaxed = false, strikes = null, basisEdited = false, pricing = prefs.pricingMode ?? 'target', chosen = null;
  // The first toolbar row has room. The filter row below does not, and a third row would push the cards off screen.
  find('terminal-controls').querySelector('.wheel-mode-switch').after(pricingToggle(pricing, value => { pricing = value; savePrefs({pricingMode: value}); chosen = null; render(snapshot); }));
  const card = find('best-card'), puts = find('cat-csp'), calls = find('cat-cc'), filter = find('only-good');
  let side = prefs.strategy === 'cc' ? 'CALL' : 'PUT', goodOnly = true, snapshot;
  const controls = find('terminal-controls');
  const picker = node('input'); picker.type = 'file'; picker.accept = '.json';
  const fileLabel = node('label', 'Robinhood quote snapshot ', 'wheel-file'); fileLabel.append(picker);
  const symbols = node('select'); symbols.setAttribute('aria-label', 'Wheel quote source');
  symbols.add(new Option('Use current chain', ''));
  const message = node('span'); message.setAttribute('role', 'status');
  const basisInput = node('input'); basisInput.id = 'wheel-cost-basis'; basisInput.type = 'number'; basisInput.min = '0'; basisInput.step = '0.01'; basisInput.inputMode = 'decimal';
  basisInput.placeholder = 'e.g. 182.50';
  const basisLabel = node('label', 'Cost basis / share ', 'wheel-file'); basisLabel.append(basisInput);
  const premiumInput = node('input'); premiumInput.type = 'number'; premiumInput.min = '0'; premiumInput.step = '0.01'; premiumInput.inputMode = 'decimal';
  premiumInput.placeholder = 'e.g. 4.20';
  const premiumLabel = node('label', 'Net premium collected / share ', 'wheel-file'); premiumLabel.append(premiumInput);
  premiumLabel.title = 'Optional. With shares below cost basis, allows a repair call down to the adjusted break-even (basis − premium).';
  let syncedBasis = null, costBasis = null, premium = null, ceilingKey = 'medium';
  const rollState = {open: null, key: null, advanced: false};
  // Survives every re-render, including 60-second background refreshes.
  let sort = null, sortFor = null, lastTable = null;
  const openPanels = new Set();
  basisInput.oninput = () => {
    basisEdited = true;
    const value = Number(basisInput.value);
    costBasis = Math.max(syncedBasis ?? 0, Number.isFinite(value) ? value : 0) || null;
    render(snapshot);
  };
  premiumInput.oninput = () => {
    const value = Number(premiumInput.value);
    premium = premiumInput.value !== '' && Number.isFinite(value) && value > 0 ? value : null;
    render(snapshot);
  };
  const imports = node('details', undefined, 'wheel-imports');
  imports.append(node('summary', 'More inputs'), premiumLabel, fileLabel, symbols, message);
  const holdingChip = node('span', undefined, 'wheel-rule-pill');
  holdingChip.id = 'wheel-holding';
  holdingChip.hidden = true;
  holdingChip.title = 'From your synced portfolio. Calls already open keep their shares locked.';
  controls.append(basisLabel, holdingChip);
  controls.querySelector('.pricing-toggle').after(imports);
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
    for (const [button, on] of [[puts, side === 'PUT'], [calls, side === 'CALL']]) {
      if (!button) continue;
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('button-primary', on);
    }
    filter.setAttribute('aria-pressed', String(goodOnly));
    for (const button of capButtons) button.setAttribute('aria-pressed', String(Number(button.dataset.cap) === maxDelta));
    basisLabel.hidden = side !== 'CALL';
  }

  /** Top Picks, Strike Ladder or Payoff & Compare. Kept for this browser session. */
  function show(name) {
    if (!panes[name]) name = 'picks';
    root.dataset.view = name;
    for (const tab of tabs) {
      const on = tab.dataset.view === name;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    for (const [key, pane] of Object.entries(panes)) pane.hidden = key !== name;
    try { sessionStorage.setItem(VIEW_KEY, name); } catch { /* Storage can be blocked; the tab still works. */ }
    drawStrikes();
    root.dispatchEvent(new Event('viewchange'));
  }
  /** A tab the user picked. On phones the filters fill the screen, so the ladder and the chart scroll into view. */
  function pick(name) {
    show(name);
    if (name !== 'picks' && matchMedia('(max-width: 767px)').matches) tabs[0].parentElement.scrollIntoView({block: 'start', behavior: 'instant'});
  }
  for (const [i, tab] of tabs.entries()) {
    tab.onclick = () => pick(tab.dataset.view);
    tab.onkeydown = event => {
      const next = {ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      pick(target.dataset.view);
      target.focus({preventScroll: true});
    };
  }
  // Only the open tab draws its table: SPY can list thousands of contracts.
  function drawStrikes() {
    strikeCount.textContent = strikes ? '(' + strikes.rows.length.toLocaleString('en-US') + ')' : '';
    if (strikesPane.hidden) return;
    if (strikes) renderStrikeLadder(strikesPane, {...strikes, state: strikeState, onReview: row => review?.(row)});
    else strikesPane.replaceChildren(node('p', card.textContent || 'Search a ticker to see its strikes.', 'wheel-note'));
  }

  let search, expiryTimer;
  function render(chain, searchResult = search) {
    clearTimeout(expiryTimer);
    if (!chain && snapshot) symbols.value = '';
    search = searchResult;
    snapshot = chain;
    const manual = imported.get(symbols.value);
    root.querySelector('.lab-expiry-bar').hidden = Boolean(manual);
    controls.querySelector('.finder-horizon').hidden = Boolean(manual);
    find('horizon-badge').hidden = Boolean(manual) || !(search?.horizon > 45);
    chain = manual ?? chain;
    syncControls();
    // Remember what the user had open and where they were, so a refresh never collapses or jumps the page.
    for (const panel of view.querySelectorAll('details[data-panel]')) if (panel.open) openPanels.add(panel.dataset.panel); else openPanels.delete(panel.dataset.panel);
    const scrollY = window.scrollY;
    const tableKey = [chain?.symbol, side].join('|');
    if (sortFor !== tableKey) { sort = null; relaxed = false; sortFor = tableKey; }
    const shock = tableKey === lastTable ? compare.querySelector('.wheel-scenarios input')?.value : null;
    lastTable = tableKey;
    const focused = view.contains(document.activeElement) ? document.activeElement : null;
    const panelKey = focused?.closest('details')?.dataset.panel;
    const selector = focused?.id ? '#' + CSS.escape(focused.id)
      : focused?.dataset.sort ? '[data-sort="' + CSS.escape(focused.dataset.sort) + '"]'
      : focused?.dataset.score ? '[data-score="' + CSS.escape(focused.dataset.score) + '"]'
      : focused?.dataset.row ? '[data-row="' + CSS.escape(focused.dataset.row) + '"]'
      : panelKey && focused.matches('summary') ? '[data-panel="' + CSS.escape(panelKey) + '"] > summary'
      : ['.wheel-roll-compare > summary','.copy-plan','.review-wheel','.chart-wheel','.inspect-wheel','.wheel-scenarios input','.negotiator input[type=range]','.negotiator input[type=number]']
        .find(key => focused?.matches(key));
    card.replaceChildren();
    compare.replaceChildren();
    strikes = null;
    delete card.dataset.ivRank;
    queueMicrotask(() => {
      // A paper roll can switch tabs before this refresh finishes.
      const visible = view.getClientRects().length > 0;
      if (visible && Math.abs(window.scrollY - scrollY) > 1) window.scrollTo({top: scrollY, behavior: 'instant'});
      const slider = compare.querySelector('.wheel-scenarios input');
      if (slider && shock && slider.value !== shock) {
        slider.value = shock;
        slider.dispatchEvent(new Event('input'));
      }
      if (visible && focused && document.activeElement === document.body) {
        const control = selector && [...view.querySelectorAll(selector)].find(item => item.getClientRects().length);
        // On phones the filter waits behind the Filters button.
        (control || (filter.offsetWidth ? filter : document.getElementById('lab-filters'))).focus({preventScroll: true});
      }
    });
    if (!chain) {
      card.textContent = search?.loading ? 'Loading option quotes…' : search?.failure
        ? 'No ranking available. ' + search.failure : 'Search a ticker to rank its contracts.';
      drawStrikes();
      return;
    }
    const horizon = manual ? 45 : search?.horizon ?? 45;
    if(!manual && search?.loading){card.append(node('p','Comparing listed expirations through '+horizon+' days…'));drawStrikes();return;}
    if(!manual && search?.limited)card.append(node('p','Quote rate limit reached. Wait a minute before refreshing the scan.','wheel-note'));
    if(!manual && search?.error){card.append(node('p','Could not load the expiration calendar. Refresh the option chain to retry.'));drawStrikes();return;}
    const history = isLastClose(chain);
    const chains = manual || !search ? [chain] : selectedChains(search.chains, search.week);
    const now = Date.now();
    // Practice chains keep the 0.30 rules of the Paper desk. Real feeds use the chosen cap and label estimated deltas.
    const builder = manual || chain.dataSource === 'simulated' ? null : {maxDelta, relaxed};
    find('delta-caps').hidden = !builder;
    find('delta-rule').hidden = Boolean(builder);
    const gate = {ivRank: search?.volatility?.ivRank ?? null, premium, horizon,
      scoring: {volatility: search?.volatility, ...(manual ? {} : {earnings: search?.earnings, exDividend: search?.exDividend ?? chain.exDividend}), account: account?.()}};
    if (!manual && Number.isFinite(gate.ivRank)) card.dataset.ivRank = String(gate.ivRank);
    const rated = builderComparison(chains,side,now,costBasis,gate,builder);
    // Expire a recommendation even when a background request stalls or fails.
    if (history || ['live', 'delayed'].includes(chain.dataSource)) {
      let nextExpiry = Infinity;
      for (const row of rated.rows) {
        if (row.freshUntil >= now) nextExpiry = Math.min(nextExpiry, row.freshUntil + 1);
      }
      if (Number.isFinite(nextExpiry)) expiryTimer = setTimeout(()=>render(snapshot),Math.max(1,nextExpiry-now));
    }
    const rows = rated.rows.sort(byWheelScore);
    const chainFor = new Map(chains.map(c => [c.expiration, c]));
    const annotated = builder ? [...rows, ...rated.strictRows] : rows;
    for (const row of annotated) {
      const source = chainFor.get(row.expiration) ?? chain;
      row.feed = row.provider ?? source.provider;
      row.stockAt = source.asOf;
      row.exDividend ??= source.exDividend ?? (!manual ? search?.exDividend : null);
    }
    // Simulated earnings dates are only meaningful next to a simulated chain; never flag a real quote with one.
    const earnings = !manual && /^\d{4}-\d\d-\d\d$/.test(search?.earnings?.date ?? '') && (['estimated', 'confirmed'].includes(search.earnings.status) ||
      (search.earnings.status === 'simulated' && chain.dataSource === 'simulated')) ? search.earnings : null;
    const reviewAt = history ? rated.reviewAt : null;
    // From 4 to 8 PM the chain is not "closed" yet, but its quotes are already the last close.
    const closedAt = reviewAt ?? rows.find(row => row.lastClose)?.closeAt, closed = history || Boolean(closedAt);
    const from = reviewAt ? marketToday(Date.parse(reviewAt)) : marketToday();
    for (const row of annotated) {
      row.calendar = search?.earnings;
      row.earningsFlag = earningsInWindow(row.expiration, earnings, from);
    }
    const best = rated.match;
    const worst = rows.findLast(r=>r!==best && r!==rated.closest && r.bid>0 && (r.reasons.length || r.score<GOOD_SCORE)) ?? null;
    const label = side === 'PUT' ? 'cash-secured put' : 'covered call';
    if(chain.dataSource==='simulated')card.append(node('p','Practice · Simulated Quote · modeled bids and delta for practice only.','wheel-note'));
    if(closed && !best && !rated.closest) card.append(node('strong','Market Closed · Last Close · '+(closedAt ? closeTime(closedAt) : 'close time unavailable')+'. Re-check bid and ask at the open.','wheel-headline'));
    const headline = node('div', undefined, 'wheel-summary');
    card.append(headline);
    headline.append(node('strong', best ? (closed ? 'Best at last close · ' : 'Best ') + label + ' for ' + chain.symbol + ' · ' + usd(best.strike) + ' strike'
      : 'No qualifying ' + label + ' for ' + chain.symbol + ' in the scanned dates', 'wheel-headline'));
    const ivUnknown = rated.ivWarning === IV_RANK_UNAVAILABLE;
    if (rated.ivWarning && !ivUnknown) { const p = node('p', undefined, 'wheel-note'); p.append(badge({label: rated.ivWarning, tone: 'warn'}), document.createTextNode(' A warning only: it does not change the pick.')); card.append(p); }
    if (chain.dataSource === 'manual') card.append(node('p', rows.length + ' contracts inspected · ' +
      rows.filter(r => r.reasons.some(reason => reason.includes('20 minutes'))).length + ' stale or missing quote times.'));
    if (relaxed) {
      const p = node('p', 'Relaxed filters · Includes wide spreads and low open interest. ', 'wheel-note');
      p.append(relaxButton('Restore filters', () => { relaxed = false; }));
      headline.append(p);
    }
    const preview = best ?? rated.closest;
    if (!preview) card.append(whyNone(rows, label, builder));
    const title = !preview ? 'No eligible contract' : !best ? 'Best available · strict gate below ' + GOOD_SCORE
      : relaxed && best.researchOnly ? 'Best available · relaxed filters' : best.researchOnly ? 'Best research match' : 'Best qualifying contract' + (closed ? ' · Last Close' : '');
    const priced = row => pricedAt({...row, kind: side, spot: row.spot ?? chain.spot}, pricing === 'bid' ? row.bid : targetPrice(row));
    // A price the user picked survives a refresh while it still sits inside the new quote.
    const pickKey = preview && [chain.symbol, side, preview.expiration, preview.strike].join('|');
    if (chosen && !(chosen.key === pickKey && chosen.price >= preview.bid && chosen.price <= preview.ask)) chosen = null;
    const main = bestPanel(title, preview, side, chain, costBasis, chosen?.price ?? (preview && priced(preview).limit), price => { chosen = {key: pickKey, price}; });
    if (preview) {
      const actions = node('footer', undefined, 'wheel-actions');
      const action = (text, run, css) => {
        const button = node('button', text, css);
        button.type = 'button';
        button.onclick = run;
        actions.append(button);
      };
      if (!manual && review && preview.bid > 0) action('Review Ticket', () => review(chosen || pricing === 'bid' ? {...preview, limit: chosen?.price ?? preview.bid} : preview), 'button-primary review-wheel');
      if (!manual && openChart) action('Open Chart', () => openChart(chain.symbol,{...preview,kind:side,limit:chosen?.price ?? priced(preview).limit},costBasis), 'chart-wheel');
      if (!manual && !history && !preview.reviewOnly) action('Inspect payoff ↗', () => inspect(preview, side, costBasis), 'inspect-wheel');
      const note = node('span', '', 'copy-plan-status');
      note.setAttribute('role', 'status');
      if (best && !preview.reviewOnly) action('Copy trade plan', async () => {
        const ok = await copyText(contractPlan(preview, {side, symbol: chain.symbol, dataSource: chain.dataSource, provider: chain.provider, costBasis: side === 'CALL' ? costBasis : null}));
        note.textContent = ok ? ' Copied.' : ' Copy failed. Your browser blocked clipboard access.';
      }, 'copy-plan');
      actions.append(note);
      main.querySelector('.wheel-extras').before(actions);
    }
    const top = node('div', undefined, 'wheel-top'), beside = node('div', undefined, 'wheel-beside');
    beside.append(runnerUps(rows.filter(row => row !== preview && !row.reasons.length && row.dte > 0 && (!goodOnly || row.score >= GOOD_SCORE)).slice(0, 3), side, manual ? null : row => review(pricing === 'bid' ? {...row, limit: row.bid} : row), priced),
      trapPanel(worst, side));
    top.append(main, beside);
    card.append(top);

    const context = node('details', undefined, 'wheel-method');
    context.dataset.panel = 'context';
    const facts = [ivUnknown ? 'IV Rank unknown' : rated.ivWarning, earnings && rows.some(row => row.earningsFlag) && 'earnings ahead', search?.missing?.length && 'partial scan'].filter(Boolean);
    context.append(node('summary', 'Scan details · ' + chain.provider + ' · ' + chain.dataSource + (facts.length ? ' · ' + facts.join(' · ') : '')));
    if (ivUnknown) { const p = node('p', undefined, 'wheel-note'); p.append(badge({label: rated.ivWarning, tone: 'warn'}), document.createTextNode(' The pick is the top score; check the volatility regime yourself.')); context.append(p); }
    if(!manual && search)context.append(node('p',search.chains.length+' of '+search.total+' listed expirations checked · 0–'+horizon+' days · '+(search.week || 'All in range')+(search.missing.length?' · Partial scan. Missing '+search.missing.join(', '):''),'wheel-note'));
    if (!manual && search) {
      // Volatility context: informational only, never part of the score or the pick.
      // A close review uses its own clock, as scoring does; today's IV rank would not belong next to a past close.
      const vol = history ? null : ivContext(search.volatility);
      const term = termStructure(search.chains, reviewAt ? Date.parse(reviewAt) : now, horizon), shape = termText(term);
      if (vol || shape) {
        const strip = node('div', undefined, 'wheel-iv-strip');
        if (vol) strip.append(node('p', vol, 'wheel-note'));
        if (shape) { const p = node('p', shape, 'wheel-note' + (term.inverted ? ' wheel-term-inverted' : '')); p.prepend(sparkline(term.points)); strip.append(p); }
        context.append(strip);
      }
    }
    if (earnings && rows.some(row => row.earningsFlag)) context.append(node('p', 'Earnings ' + ({simulated: '(simulated) ', confirmed: 'on '}[earnings.status] ?? 'expected ') + earnings.date +
      ': ' + rows.filter(row => row.earningsFlag).length + ' of ' + rows.length + ' contracts span the report and are badged. Scores are unchanged; weigh the gap risk yourself.', 'wheel-note'));
    else if (!manual && search?.earnings && !earnings && search.earnings.status !== 'not-applicable') context.append(node('p', 'Earnings date unavailable for ' + chain.symbol + '. Check the next report date before selling.', 'wheel-note'));
    if (side === 'CALL') context.append(node('p', 'Covered-call yields use the stock price at the quote time. Verify 100 uncommitted shares per contract. ' +
      (costBasis ? 'Strikes below your '+usd(costBasis)+' basis are excluded' + (premium ? ', except repair calls at or above the '+usd(costBasis-premium)+' adjusted break-even while shares are below basis.' : '. Add net premium collected under More inputs to allow a repair call when shares are below basis.') : 'Enter your cost basis to exclude lower strikes.'), 'wheel-note'));
    context.append(node('p', 'The strict gate decides what qualifies: delta 35 points, 30-day premium yield 45, liquidity 20. The Wheel Score on each badge only orders the contracts that pass. Failed quote checks cap the gate at 44. Delta is a rough guide to assignment risk.' +
      (rows.some(row => row.deltaSource === 'estimated_bs') ? ' Est. Δ is Black-Scholes from the feed’s implied volatility, because ' + chain.provider + ' sends no Greeks.' : ''), 'wheel-note'));
    card.append(context);

    const eligible = rows.filter(row=>!row.reasons.length && row.dte > 0 && row.bid > 0 && row.ask >= row.bid && row.spot > 0);
    if (eligible.length) {
      const key = chain.symbol+'|'+side;
      if (!selections.has(key)) selections.set(key,[]);
      const contracts = [preview,...eligible.filter(row=>row!==preview)].filter(Boolean).map(row=>row===preview && chosen ? pricedAt(row,chosen.price) : priced(row));
      compare.append(contractCompare(contracts,costBasis,selections.get(key)));
    }
    if (preview) compare.append(scenarioStrip(preview, side, {...chain,spot:preview.spot}, !best, costBasis));
    const visible = goodOnly ? rows.filter(qualified) : rows;
    compare.append(node('p', goodOnly ? 'Showing ' + visible.length + ' Good contracts (≥' + GOOD_SCORE + '%) of ' + rows.length + '.'
      : 'Showing all ' + rows.length + ' contracts, each % rated. Select a score to see its five factors.', 'wheel-note'));
    if (visible.length && goodOnly) {
      const more=node('details');more.dataset.panel='ranked';more.append(node('summary','Compare ranked alternatives ('+visible.length+')'));
      more.addEventListener('toggle',()=>{if(more.open)openPanels.add('ranked');else openPanels.delete('ranked');if(more.open && !more.querySelector('table'))more.append(rankedTable(visible,sort,onSort));});
      if(openPanels.has('ranked')){more.open=true;more.append(rankedTable(visible,sort,onSort));}
      compare.append(more);
    } else if (visible.length) compare.append(rankedTable(visible, sort, onSort));
    else compare.append(node('p', Array.from(new Set(rows.flatMap(r => r.reasons))).join('. ') || 'No contracts meet the strict gate of ' + GOOD_SCORE + '.', 'wheel-note'));
    if (side === 'CALL') {
      const playbookRows = rated.strictRows.filter(row => chain.dataSource !== 'live' || row.freshUntil >= now);
      if (rollState.symbol !== chain.symbol) {
        rollState.symbol = chain.symbol;
        rollState.dividend = null;
        rollState.key = null;
      }
      compare.append(playbookPanel(playbookRows, chain, costBasis, ceilingKey, key => {
        ceilingKey = key;
        render(snapshot);
        compare.querySelector('#wheel-ceiling-pick-' + key)?.focus();
      }, rollState, () => {
        render(snapshot);
        compare.querySelector('#wheel-roll-source')?.focus();
      }, shortCalls(chain.symbol)));
    }
    for (const panel of card.querySelectorAll('details[data-panel]')) panel.open = openPanels.has(panel.dataset.panel);
    strikes = {rows, side, spot: chain.spot, dates: manual ? [...new Set(rows.map(row => row.expiration))].sort() : (search?.chains ?? [chain]).map(c => c.expiration),
      week: manual ? null : search?.week ?? null, onWeek: manual ? null : onWeek};
    drawStrikes();
  }
  function relaxButton(text, change) {
    const button = node('button', text, 'relax-wheel');
    button.type = 'button';
    button.onclick = () => { change(); render(snapshot); };
    return button;
  }
  /** Why nothing is eligible, with the one click that helps when a filter, not the quote, is the cause. */
  function whyNone(rows, label, builder) {
    const counts = new Map();
    for (const row of rows) for (const reason of row.reasons) counts.set(reason,(counts.get(reason)??0)+1);
    const box = node('p', rows.length ? 'Why no match? ' + [...counts].sort((a,b)=>b[1]-a[1]).slice(0,3)
      .map(([reason,n])=>n+' of '+rows.length+' · '+reason).join(' / ') + ' ' :
      'No usable '+label+' quotes returned. Check the feed and retry during regular market hours.', 'wheel-note');
    const near = builder ? rows.filter(row => row.relaxable && !row.reasons.some(reason => /cost basis|break-even/.test(reason))) : [];
    if (!relaxed && near.some(row => !row.failed.includes('maxDelta'))) box.append(relaxButton('Show best available contracts', () => { relaxed = true; }));
    else if (maxDelta < .40 && near.some(row => Math.abs(row.delta) <= .40)) box.append(relaxButton('Use |Δ| 0.15–0.40', () => { maxDelta = .40; }));
    return box;
  }
  function onSort(key) {
    sort = nextSort(sort, key);
    render(snapshot);
  }
  puts.onclick = () => { side = 'PUT'; savePrefs({strategy: 'csp'}); render(snapshot); };
  calls.onclick = () => { side = 'CALL'; savePrefs({strategy: 'cc'}); render(snapshot); };
  for (const button of capButtons) button.onclick = () => { maxDelta = Number(button.dataset.cap); render(snapshot); };
  filter.onclick = () => { goodOnly = !goodOnly; render(snapshot); };
  render.resetRoll = () => { rollState.key = null; rollState.open = null; };
  render.resetBasis = () => {
    rollState.dividend = null;
    render.resetRoll();
    basisInput.value = '';
    premiumInput.value = '';
    premium = null;
    syncedBasis = null;
    costBasis = null;
    basisEdited = false;
    symbols.value = '';
  };
  /** Synced shares of the ticker on screen ({shares, capacity, basis}), or null without a synced portfolio. Never overwrites a typed basis. */
  render.setHolding = holding => {
    holdingChip.hidden = !holding;
    syncedBasis = holding?.basis > 0 ? holding.basis : null;
    if (holding) holdingChip.textContent = holding.shares.toLocaleString('en-US') + ' sh' + (holding.shares > 0 ? ' · ' + holding.capacity + (holding.capacity === 1 ? ' CC' : ' CCs') + ' available' : ' held') +
      (syncedBasis ? ' · Basis ' + usd(syncedBasis) : holding.shares ? ' · Basis unknown' : '');
    const basis = Math.max(syncedBasis ?? 0, basisEdited ? Number(basisInput.value) : 0) || null;
    if (basis === costBasis) return;
    if (!basisEdited) basisInput.value = basis ?? '';
    costBasis = basis;
    if (snapshot) render(snapshot);
  };
  render.show = show;
  let saved = null;
  try { saved = sessionStorage.getItem(VIEW_KEY); } catch { /* Storage can be blocked. */ }
  show(saved);
  return render;
}
