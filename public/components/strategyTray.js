import {dateLabel, node} from '../ui.js';
import {usd} from './optionChainTable.js';

const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 1}).format;
const signed = new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero'}).format;
const cash = value => value === Infinity ? 'Unlimited' : Number.isFinite(value) ? usd(value) : '—';

function picker(values, current) {
  const select = node('select');
  for (const [value, label] of values) select.add(new Option(label, value));
  select.value = String(current);
  return select;
}

function numeric(value, min, max, step) {
  const input = node('input');
  input.type = 'number';
  input.min = min;
  input.max = max;
  input.step = step;
  input.value = value ?? '';
  input.required = true;
  return input;
}

function field(label, key, input, leg, edit) {
  const container = node('label', label, 'lab-leg-field');
  input.dataset.field = key;
  input.addEventListener('change', () => {
    if (input.validity.valid) edit(leg.id, key, input.type === 'number' ? input.valueAsNumber : input.value);
    else if (input.type === 'number') input.value = leg[key] ?? '';
  });
  if (input.type === 'number') input.addEventListener('input', () => {
    if (input.validity.valid) edit(leg.id, key, input.valueAsNumber);
  });
  container.append(input);
  return container;
}

export function renderLegs(target, legs, dates, chains, pending, edit, remove) {
  const active = target.contains(document.activeElement) ? document.activeElement : null;
  const activeId = active?.closest('[data-leg]')?.dataset.leg;
  const activeField = active?.dataset.field;
  const rows = legs.map((leg, index) => {
    const group = node('div', undefined, 'lab-leg');
    group.dataset.leg = leg.id;
    group.dataset.side = leg.side;
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Leg ' + (index + 1));
    const chain = chains.get(leg.expiration);
    const contracts = chain ? (leg.kind === 'CALL' ? chain.calls : chain.puts) : [leg];
    const dateChoices = [...new Set([...dates.map(item => item.date), leg.expiration])].sort();
    const strikeChoices = [...new Set([...contracts.map(contract => contract.strike), leg.strike])].sort((a, b) => a - b);
    const expiry = picker(dateChoices.map(date => [date, dateLabel(date)]), leg.expiration);
    const strike = picker(strikeChoices.map(price => [price, usd(price)]), leg.strike);
    const kind = picker([['CALL', 'Call'], ['PUT', 'Put']], leg.kind);
    for (const control of [expiry, strike, kind]) control.disabled = pending.has(leg.id);
    const dismiss = node('button', '×', 'lab-remove');
    dismiss.type = 'button';
    dismiss.title = 'Remove leg ' + (index + 1);
    dismiss.setAttribute('aria-label', dismiss.title);
    dismiss.addEventListener('click', () => remove(leg.id));
    group.append(field('Side', 'side', picker([['buy', 'Buy'], ['sell', 'Sell']], leg.side), leg, edit),
      field('Qty', 'qty', numeric(leg.qty, 1, 1000, 1), leg, edit),
      field('Expiry', 'expiration', expiry, leg, edit), field('Strike', 'strike', strike, leg, edit),
      field('Type', 'kind', kind, leg, edit), field('Limit / sh', 'limit', numeric(leg.limit, 0, 1_000_000, 'any'), leg, edit), dismiss);
    return group;
  });
  target.replaceChildren(...rows);
  rows.find(row => row.dataset.leg === activeId)?.querySelector('[data-field="' + activeField + '"]')?.focus({preventScroll: true});
}

export function renderMetrics(target, analytics) {
  const {netCredit, maxProfit, maxLoss, breakEvens = [], ranges = [], pop, collateral, roc, greeks} = analytics ?? {};
  const breaks = [...breakEvens.map(usd), ...ranges.map(({from, to}) => usd(from) + '–' + (to === Infinity ? '∞' : usd(to)))];
  const greek = key => Number.isFinite(greeks?.[key]) ? signed(greeks[key]) : '—';
  const metrics = [
    [netCredit > 0 ? 'Net credit' : netCredit < 0 ? 'Net debit' : 'Net credit / debit',
      analytics ? usd(Math.abs(netCredit)) : '—', netCredit > 0 ? 'gain' : netCredit < 0 ? 'loss' : ''],
    ['Max profit', cash(maxProfit), 'gain'], ['Max loss', cash(maxLoss), 'loss'],
    ['Break-even', breaks.join(' / ') || (analytics?.expiration ? 'None' : '—')],
    ['POP', Number.isFinite(pop) ? percent(pop) : '—', '', 'Modeled probability of strictly positive payoff at the first expiration.'],
    ['Collateral', cash(collateral), '', 'Estimated capital at risk. Cash-secured puts use full strike collateral and stock uses at least its cost.'],
    ['Annualized ROC', Number.isFinite(roc) ? percent(roc) : '—', '', 'Maximum profit divided by estimated capital, annualized over the first expiration.'],
    ['Net Δ', greek('delta'), '', 'Delta in equivalent shares.'],
    ['Net Θ', greek('theta'), '', 'Change in USD per day.'],
    ['Net Vega', greek('vega'), '', 'Change in USD per one percentage point of implied volatility.'],
  ];
  target.replaceChildren(...metrics.map(([label, value, direction, title]) => {
    const metric = node('div');
    if (title) metric.title = title;
    const reading = node('dd', value);
    if (direction && value !== '—') reading.dataset.direction = direction;
    metric.append(node('dt', label), reading);
    return metric;
  }));
}
