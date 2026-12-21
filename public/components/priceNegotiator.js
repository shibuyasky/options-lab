// Limit-price strip shared by the review drawers, the Strategy Builder pick and the trade stats drawer. It only shows numbers.
import {money, node} from '../ui.js';
import {fillOdds, limitMetrics, negotiate, snapPrice, stepPrice} from './spreadNegotiator.js';
import {copyText, limitMode, limitOrderText} from './tradePlan.js';

const pct = value => Number.isFinite(value) ? value.toFixed(2) + '%' : '—';
export const signedMoney = value => (value < 0 ? '−' : '+') + money(Math.abs(value));
const oddsTone = {instant: 'positive', high: 'positive', moderate: 'positive', patient: 'warning', unlikely: 'negative'};

/** The suggested limit for a sale, or the bid when the quote cannot support one. */
export const targetPrice = row => negotiate(row).target ?? row.bid;
export const priceNote = row => 'Bid ' + money(row.bid) + ' · Target ' + money(targetPrice(row)) + '. A target is a limit to try, not a guaranteed fill.';
/** The same contract with its credit and yields restated at `price`. The quote, score and eligibility keep the bid. */
export function pricedAt(row, price) {
  if (!Number.isFinite(price)) return {...row, limit: null, premium: null, actual: null, monthly: null};
  const {total, termReturnPct, monthlyPct} = limitMetrics(price, {...row, kind: row.kind ?? 'PUT', contracts: 1});
  return {...row, limit: price, premium: row.premium == null ? null : total, actual: termReturnPct, monthly: monthlyPct};
}

/** Pricing: Target (Mid) | Bid (Instant). */
export function pricingToggle(value, onChange) {
  const box = node('div', undefined, 'pricing-toggle'), buttons = [['target', 'Target (Mid)'], ['bid', 'Bid (Instant)']].map(([key, label]) => {
    const button = node('button', label);
    button.type = 'button';
    button.dataset.pricing = key;
    button.onclick = () => { press(key); onChange(key); };
    return button;
  });
  const press = key => { for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.pricing === key)); };
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Pricing');
  box.title = 'Which price the credits and yields use. Ranking, scores and filters always use the bid.';
  box.append(node('span', 'Pricing'), ...buttons);
  press(value);
  return box;
}

/**
 * trade: {bid, ask, side, kind, spot, strike, avgCostBasis, dte, contracts, openInterest, volume}.
 * onPrice(price) runs on every change, not on creation. extra(price) adds [label, value, key] rows to the readout.
 */
export function priceNegotiator(trade, {price, onPrice = () => {}, extra = () => []} = {}) {
  const plan = negotiate(trade), {bid, ask} = trade, sell = plan.side === 'sell_to_open', contracts = trade.contracts ?? 1;
  const root = node('section', undefined, 'negotiator');
  root.setAttribute('aria-label', sell ? 'Price negotiator' : 'Buyback price negotiator');
  const heading = node('header'), odds = node('span', undefined, 'badge');
  odds.dataset.stat = 'odds';
  odds.title = 'Rule of thumb from where this limit sits between the bid and the ask. It is not a measured probability.';
  heading.append(node('h3', sell ? 'Negotiate your price' : 'Negotiate the buyback' + ' · Target ' + money(plan.target)));
  root.append(heading);
  if (!plan.ok) {
    root.append(...plan.warnings.map(text => node('p', text, 'negotiator-warning')));
    return {root, price: null, ok: false};
  }
  const quality = node('span', 'Spread quality: ' + plan.quality.label + ' · ' + plan.spreadPct.toFixed(0) + '%', 'badge');
  quality.dataset.tone = {good: 'positive', warn: 'warning', bad: 'negative'}[plan.quality.tone];
  heading.append(quality, odds);

  let current = snapPrice(price ?? plan.target, bid, ask);
  const at = value => ask > bid ? 100 * (value - bid) / (ask - bid) : 50;
  const bar = node('div', undefined, 'negotiator-bar'), marker = node('i'), tag = node('strong');
  marker.setAttribute('aria-hidden', 'true');
  for (const rung of plan.rungs) {
    const tick = node('span');
    tick.style.left = at(rung.price) + '%';
    bar.append(tick);
  }
  bar.append(marker, tag);
  const ends = node('div', undefined, 'negotiator-ends');
  ends.append(node('span', 'Bid ' + money(bid)), node('span', 'Ask ' + money(ask)));

  const slider = node('input'), field = node('input');
  slider.type = 'range';
  field.type = 'number';
  for (const input of [slider, field]) Object.assign(input, {min: bid, max: ask, step: .01});
  slider.setAttribute('aria-label', 'Limit price between the bid and the ask');
  field.setAttribute('aria-label', 'Limit price per share');
  field.inputMode = 'decimal';
  slider.disabled = field.disabled = ask === bid;
  slider.oninput = () => set(slider.valueAsNumber);
  // Snap a typed price when it is committed, so typing "0.4" on the way to "0.45" is not corrected mid-word.
  field.onchange = () => set(Number.isFinite(field.valueAsNumber) ? field.valueAsNumber : current);
  const step = (text, label, direction) => {
    const button = node('button', text);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.onclick = () => set(stepPrice(current, direction, bid, ask));
    return button;
  };
  const less = step('−', 'Lower the limit one tick', -1), more = step('+', 'Raise the limit one tick', 1);
  const stepper = node('div', undefined, 'negotiator-stepper');
  bar.append(slider);
  stepper.append(less, field, more);

  const chips = node('div', undefined, 'negotiator-chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Suggested prices');
  for (const [key, label, value] of [['fast', 'Fast', plan.natural], ['target', 'Sweet Spot', plan.target], ['stretch', sell ? 'Stretch' : 'Patient', plan.start]]) {
    const chip = node('button', label + ' ' + money(value));
    chip.type = 'button';
    chip.dataset.price = key;
    chip.dataset.value = value;
    chip.onclick = () => set(value);
    chips.append(chip);
  }

  const readout = node('dl', undefined, 'review-metrics');
  const details = node('details'), ladder = node('ul');
  details.append(node('summary', 'Price ladder and fill notes'));
  for (const rung of plan.rungs) ladder.append(node('li', rung.label + ' · ' + money(rung.price) + ' · ' + rung.note + ' · Fill odds: ' + rung.odds.label));
  details.append(ladder, ...plan.warnings.map(text => node('p', text)));
  // One click copies the order line at the current limit, ready to paste into a broker ticket by hand.
  const copy = node('button', 'Copy limit order', 'negotiator-copy');
  copy.type = 'button';
  copy.hidden = !(trade.ticker && trade.expiration && Number.isFinite(trade.strike));
  copy.onclick = async () => {
    const text = limitOrderText({sell, contracts, ticker: trade.ticker, expiration: trade.expiration, strike: trade.strike, kind: trade.kind,
      limit: current, mode: limitMode(current, {bid, ask, target: plan.target})});
    copy.textContent = await copyText(text) ? 'Copied ✓' : 'Copy failed';
    copy.dataset.copied = text;
    setTimeout(() => { copy.textContent = 'Copy limit order'; }, 2000);
  };
  details.append(node('p', plan.playbook, 'negotiator-playbook'));
  root.append(bar, ends, chips, stepper, readout, copy, details);

  function draw() {
    const m = limitMetrics(current, trade), likely = fillOdds(current, bid, ask, plan.side);
    marker.style.left = at(current) + '%';
    tag.style.left = '50%';
    tag.textContent = 'Your limit ' + money(current);
    slider.value = current;
    slider.setAttribute('aria-valuetext', money(current) + ', fill odds ' + likely.label);
    field.value = current.toFixed(2);
    less.disabled = current <= bid;
    more.disabled = current >= ask;
    for (const chip of chips.children) chip.setAttribute('aria-pressed', String(Number(chip.dataset.value) === current));
    odds.textContent = 'Est. fill odds: ' + likely.label;
    odds.dataset.tone = oddsTone[likely.key];
    const gain = m.extraDollarsVsNatural ? signedMoney(m.extraDollarsVsNatural) + (m.pctBoostVsNatural === null ? '' : ' (' + (sell ? '+' : '−') + m.pctBoostVsNatural.toFixed(0) + '% vs ' + (sell ? 'Bid' : 'Ask') + ')') : '';
    const lines = sell ? [['Upfront credit', money(m.total), 'credit', gain], [trade.kind === 'CALL' ? 'Coverage needed' : 'Collateral', trade.kind === 'CALL' ? contracts*100 + ' shares' : money(trade.strike*contracts*100), 'coverage'],
      ['Term return / 30d pace', pct(m.termReturnPct), 'term'],
      ['Effective breakeven', money(m.breakeven), 'breakeven'],
      ...(trade.kind === 'PUT' ? [] : [['Max total profit if called away', money(m.maxProfit), 'max-profit']])] :
      [['Cost to close', money(m.total), 'cost', gain && 'Saves ' + gain.slice(1)], ...extra(current)];
    readout.replaceChildren(...lines.map(([label, value, key, boost]) => {
      const pair = node('div'), dd = node('dd', value);
      dd.dataset.stat = key;
      pair.append(node('dt', label + (contracts > 1 && (key === 'credit' || key === 'cost') ? ' · ' + contracts + ' contracts' : '')), dd);
      if (key === 'term') {
        const pace = node('span', pct(m.monthlyPct));
        pace.dataset.stat = 'pace';
        dd.append(' / ', pace);
      }
      if (boost) {
        const badge = node('span', boost, 'badge');
        badge.dataset.tone = 'positive';
        badge.dataset.stat = 'boost';
        pair.append(badge);
      }
      return pair;
    }));
    if (sell && trade.kind !== 'PUT') readout.title = 'Breakeven and max profit use ' + m.basisSource + '. Before fees.';
  }
  function set(value) {
    const next = snapPrice(value, bid, ask);
    const changed = next !== null && next !== current;
    if (next !== null) current = next;
    draw();
    if (changed) onPrice(current);
  }
  draw();
  return {root, copy, get price() { return current; }, ok: true};
}
