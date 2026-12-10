import {currency} from './formatters.js';

const structures = {
  'covered-call': {stock: true, legs: [['Short call', 105, 2]]},
  'cash-secured-put': {legs: [['Short put', 95, 2]]},
  'bull-put-spread': {legs: [['Long put', 90, .5], ['Short put', 95, 2]]},
  'bear-call-spread': {legs: [['Short call', 105, 2], ['Long call', 110, .5]]},
  'iron-condor': {legs: [['Long put', 90, .5], ['Short put', 95, 1.5], ['Short call', 105, 1.5], ['Long call', 110, .5]]},
  'collar': {stock: true, legs: [['Long put', 95, 2], ['Short call', 105, 1.5]]},
};
const templateNumbers = ['minDte', 'maxDte', 'targetDelta', 'targetOtmPct',
  'minAnnualizedYieldPct', 'maxAssignmentRiskPct'];
const listFields = ['tickerAllowlist', 'tickerDenylist'];
const byId = id => document.getElementById(id);
const control = (form, name) => form.elements.namedItem(name);
const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 2});

async function request(path, signal, method = 'GET', body) {
  const response = await fetch('/api/strategies' + path, {
    credentials: 'same-origin', cache: 'no-store', signal, method,
    ...(method === 'GET' ? {} : {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Strategy request failed.');
  return result.data;
}

function setupTemplates(sessionSignal) {
  const picker = byId('template-picker'), refresh = byId('refresh-templates'), form = byId('template-form');
  const fields = byId('template-fields'), status = byId('template-status');
  const save = byId('save-template'), remove = byId('delete-template');
  let templates = [];

  function fillForm(template) {
    form.reset();
    if (template) {
      for (const name of ['name', ...templateNumbers]) control(form, name).value = template[name] ?? '';
      for (const name of listFields) control(form, name).value = template[name].join(', ');
    }
    save.textContent = template?.coreKey ? 'Save as new template' : 'Save template';
    remove.hidden = !template || Boolean(template.coreKey);
  }

  function showTemplates(selected = '') {
    picker.replaceChildren(new Option('New template', ''));
    for (const template of templates) {
      picker.append(new Option(template.name + (template.coreKey ? ' (core)' : ''), template.id));
    }
    picker.value = templates.some(template => template.id === selected) ? selected : '';
    fillForm(templates.find(template => template.id === picker.value));
  }

  function setBusy(busy) {
    fields.disabled = busy;
    picker.disabled = busy;
    refresh.disabled = busy;
  }

  async function run(task, message) {
    const signal = sessionSignal();
    setBusy(true);
    status.textContent = message;
    try {
      await task(signal);
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  function load() {
    return run(async signal => {
      const data = await request('', signal);
      if (signal.aborted) return;
      templates = data;
      showTemplates(picker.value);
      status.textContent = '';
    }, 'Loading templates…');
  }

  refresh.addEventListener('click', load);
  picker.addEventListener('change', () => {
    fillForm(templates.find(template => template.id === picker.value));
    status.textContent = '';
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const existing = templates.find(template => template.id === picker.value && !template.coreKey);
    const body = {name: control(form, 'name').value};
    for (const name of templateNumbers) {
      const input = control(form, name);
      body[name] = input.value === '' ? null : input.valueAsNumber;
    }
    for (const name of listFields) body[name] = control(form, name).value.split(',').map(value => value.trim()).filter(Boolean);
    void run(async signal => {
      const saved = await request(existing ? '/' + existing.id : '', signal, existing ? 'PATCH' : 'POST', body);
      if (signal.aborted) return;
      templates = [...templates.filter(template => template.id !== saved.id), saved];
      showTemplates(saved.id);
      status.textContent = 'Template saved.';
    }, 'Saving template…');
  });
  remove.addEventListener('click', () => {
    const template = templates.find(item => item.id === picker.value && !item.coreKey);
    if (!template || !window.confirm(`Delete “${template.name}”?`)) return;
    void run(async signal => {
      await request('/' + template.id, signal, 'DELETE', {});
      if (signal.aborted) return;
      templates = templates.filter(item => item.id !== template.id);
      showTemplates();
      status.textContent = 'Template deleted.';
    }, 'Deleting template…');
  });
  return {
    load,
    reset() {
      templates = [];
      showTemplates();
      status.textContent = '';
      setBusy(false);
    },
  };
}

function optionLeg(name, strike, premium) {
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = name;
  const fields = document.createElement('div');
  fields.className = 'builder-fields';
  for (const [labelText, min, value] of [['Strike ($)', '0.0001', strike], ['Premium per share ($)', '0', premium]]) {
    const label = document.createElement('label');
    label.textContent = labelText;
    const input = document.createElement('input');
    Object.assign(input, {type: 'number', min, max: '1000000', step: 'any', value, required: true});
    label.append(input);
    fields.append(label);
  }
  group.append(legend, fields);
  return group;
}

function priceScenarios(points, price) {
  const index = points.findIndex(point => point.price >= price);
  if (index === -1) return points.at(-1).profitLoss;
  const right = points[index];
  if (index === 0 || right.price === price) return right.profitLoss;
  const left = points[index - 1];
  return left.profitLoss + (price - left.price) * (right.profitLoss - left.profitLoss) / (right.price - left.price);
}

function svgElement(tag, attributes, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

function drawPayoff(chart, slider, scenario, result, initialPrice) {
  const width = 720, left = 104, right = 694, top = 26, bottom = 262;
  const points = result.points;
  const firstStrike = points[1].price, lastStrike = points.at(-1).price;
  const padding = Math.max(1, (lastStrike - firstStrike) / 2, lastStrike * .12);
  const low = points[0].profitLoss === points[1].profitLoss ? Math.max(0, firstStrike - padding) : 0;
  const high = lastStrike + padding;
  const min = Math.min(-1, ...points.map(point => point.profitLoss));
  const max = Math.max(1, ...points.map(point => point.profitLoss));
  const x = price => left + (price - low) / (high - low) * (right - left);
  const y = pnl => bottom - (pnl - min) / (max - min) * (bottom - top);
  const axisCurrency = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD',
    notation: 'compact', maximumFractionDigits: 1});
  const line = (x1, y1, x2, y2, className) => svgElement('line', {x1, y1, x2, y2, class: className});
  const label = (x, y, anchor, text) => svgElement('text', {x, y, 'text-anchor': anchor}, text);
  chart.replaceChildren();
  for (let i = 0; i <= 4; i++) {
    const pnl = min + (max - min) * i / 4;
    const price = low + (high - low) * i / 4;
    chart.append(line(left, y(pnl), right, y(pnl), 'payoff-grid'),
      label(left - 9, y(pnl) + 5, 'end', axisCurrency.format(pnl)),
      label(x(price), bottom + 22, 'middle', axisCurrency.format(price)));
  }
  chart.append(line(left, y(0), right, y(0), 'payoff-zero'),
    label(left, 18, 'start', 'Profit / loss'), label((left + right) / 2, 307, 'middle', 'Underlying price at expiration'));
  const knots = [...new Set([low, ...points.map(point => point.price).filter(price => price > low), ...result.breakEvens, high])]
    .sort((a, b) => a - b);
  for (let i = 1; i < knots.length; i++) {
    const start = knots[i - 1], end = knots[i];
    const a = priceScenarios(points, start), b = priceScenarios(points, end);
    const color = a + b < 0 ? 'payoff-drawdown' : 'payoff-gain';
    chart.append(line(x(start), y(a), x(end), y(b), `payoff-curve ${color}`));
  }
  const cursor = line(0, top, 0, bottom, 'payoff-cursor');
  const marker = svgElement('circle', {r: 5, class: 'payoff-marker'});
  chart.append(cursor, marker);

  slider.min = low.toFixed(4);
  slider.max = high.toFixed(4);
  function selectPrice(price) {
    slider.value = String(Math.max(low, Math.min(high, price)));
    price = slider.valueAsNumber;
    const pnl = priceScenarios(points, price);
    cursor.setAttribute('x1', x(price));
    cursor.setAttribute('x2', x(price));
    marker.setAttribute('cx', x(price));
    marker.setAttribute('cy', y(pnl));
    const description = `${currency(price)} underlying · ${currency(pnl)} P/L`;
    scenario.textContent = description;
    slider.setAttribute('aria-valuetext', description);
  }
  slider.oninput = () => selectPrice(slider.valueAsNumber);
  chart.onpointermove = event => {
    const bounds = chart.getBoundingClientRect();
    const plotX = (event.clientX - bounds.left) / bounds.width * width;
    selectPrice(low + (plotX - left) / (right - left) * (high - low));
  };
  selectPrice(initialPrice ?? (firstStrike + lastStrike) / 2);
}

function setupPayoff(sessionSignal) {
  const form = byId('payoff-form'), fields = byId('payoff-fields'), legs = byId('payoff-legs');
  const resultPanel = byId('payoff-result'), status = byId('payoff-status');
  const chart = byId('payoff-chart'), slider = byId('payoff-scenario-price');
  const strategy = control(form, 'strategy'), stockBasis = control(form, 'stockBasis');
  function resetLegs() {
    const config = structures[strategy.value];
    byId('stock-basis-label').hidden = !config.stock;
    stockBasis.disabled = !config.stock;
    legs.replaceChildren(...config.legs.map(leg => optionLeg(...leg)));
  }
  strategy.addEventListener('change', resetLegs);
  form.addEventListener('input', () => {
    resultPanel.hidden = true;
    status.textContent = '';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const signal = sessionSignal();
    const body = {
      strategy: strategy.value, dte: control(form, 'dte').valueAsNumber,
      contracts: control(form, 'contracts').valueAsNumber,
      stockBasis: stockBasis.disabled ? undefined : stockBasis.valueAsNumber,
      legs: [...legs.children].map(leg => {
        const [strike, premium] = leg.querySelectorAll('input');
        return {strike: strike.valueAsNumber, premium: premium.valueAsNumber};
      }),
    };
    fields.disabled = true;
    status.textContent = 'Calculating payoff…';
    resultPanel.hidden = true;
    try {
      const result = await request('/payoff', signal, 'POST', body);
      if (signal.aborted) return;
      byId('payoff-profit').textContent = currency(result.maxProfit);
      byId('payoff-loss').textContent = currency(result.maxLoss);
      const ranges = result.breakEvenRanges.map(({from, to}) =>
        to === null ? `${currency(from)} and above` : `${currency(from)} to ${currency(to)}`);
      byId('payoff-break-even').textContent = [...result.breakEvens.map(price => currency(price)), ...ranges].join(', ') || 'None';
      byId('payoff-roc').textContent = result.annualizedRoc === null ? 'N/A' : percent.format(result.annualizedRoc);
      byId('payoff-capital').textContent = `Capital used for ROC ${currency(result.capital)}. ROC uses the best expiration payoff and simple 365-day annualization.`;
      drawPayoff(chart, slider, byId('payoff-scenario-result'), result, body.stockBasis);
      resultPanel.hidden = false;
      status.textContent = 'Payoff calculated.';
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      if (!signal.aborted) fields.disabled = false;
    }
  });
  return {
    reset() {
      form.reset();
      resetLegs();
      fields.disabled = false;
      resultPanel.hidden = true;
      chart.replaceChildren();
      chart.onpointermove = null;
      slider.oninput = null;
      status.textContent = '';
    },
  };
}

export function setupStrategyBuilder() {
  let session = new AbortController();
  const sessionSignal = () => session.signal;
  const templates = setupTemplates(sessionSignal);
  const payoff = setupPayoff(sessionSignal);
  return {
    load: templates.load,
    reset() {
      session.abort();
      session = new AbortController();
      templates.reset();
      payoff.reset();
    },
  };
}
