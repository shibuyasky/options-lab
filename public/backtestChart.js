import {dateLabel, money, node} from './ui.js';

const svgNamespace = 'http://www.w3.org/2000/svg';
const axisMoney = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2});
const pct = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 2});
const left = 92, right = 810, width = 834, height = 398;

function graphic(tag, attributes, label) {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (label !== undefined) element.textContent = label;
  return element;
}

export function equityWithDrawdown(points, initialCapital) {
  let peak = initialCapital;
  return points.map(point => {
    peak = Math.max(peak, point.equity);
    return {...point, drawdown: (point.equity - peak) / peak};
  });
}

export function backtestChart(points, initialCapital) {
  const series = equityWithDrawdown(points, initialCapital);
  const last = series.length - 1;
  const x = index => left + index / Math.max(1, last) * (right - left);
  const svg = graphic('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img',
    'aria-label': 'Simulated equity and drawdown over time. Use the session slider to read individual values.'});
  const chart = node('div', undefined, 'chart-scroll backtest-chart');
  chart.append(svg);

  function plot({field, label, low, high, top, bottom, format}) {
    const values = series.map(point => point[field]);
    const y = value => bottom - (value - low) / (high - low) * (bottom - top);
    svg.append(graphic('text', {x: left, y: top - 13, class: 'plot-title'}, label));
    for (let tick = 0; tick <= 3; tick++) {
      const value = low + (high - low) * tick / 3;
      const row = y(value);
      svg.append(graphic('line', {x1: left, x2: right, y1: row, y2: row, class: 'plot-grid'}),
        graphic('text', {x: left - 10, y: row + 4, 'text-anchor': 'end'}, format(value)));
    }
    const trace = values.map((value, index) => x(index).toFixed(2) + ',' + y(value).toFixed(2)).join(' ');
    const baseline = field === 'drawdown' ? top : bottom;
    svg.append(graphic('polygon', {points: `${left},${baseline} ${trace} ${x(last)},${baseline}`, class: 'plot-fill ' + field}),
      graphic('polyline', {points: trace, class: 'plot-line ' + field}));
    const marker = graphic('circle', {r: 5, class: 'plot-marker ' + field});
    return {marker, position: index => y(values[index])};
  }

  const equities = series.map(point => point.equity);
  const minimum = Math.min(...equities), maximum = Math.max(...equities);
  const padding = maximum > minimum ? (maximum - minimum) * .08 : Math.max(1, maximum * .01);
  const equity = plot({field: 'equity', label: 'Equity', low: Math.max(0, minimum - padding),
    high: maximum + padding, top: 36, bottom: 180, format: value => axisMoney.format(value)});
  const drawdown = plot({field: 'drawdown', label: 'Drawdown from peak', low: Math.min(-.01, ...series.map(point => point.drawdown)),
    high: 0, top: 228, bottom: 354, format: value => pct.format(value)});

  for (const [position, anchor] of [[0, 'start'], [last, 'end']]) {
    svg.append(graphic('text', {x: x(position), y: 380, 'text-anchor': anchor}, dateLabel(series[position].date)));
  }
  const cursor = graphic('line', {y1: 36, y2: 354, class: 'plot-cursor'});
  svg.append(cursor, equity.marker, drawdown.marker);

  const slider = node('input');
  Object.assign(slider, {type: 'range', min: 0, max: last, step: 1});
  const label = node('label', 'Inspect trading session');
  label.append(slider);
  const detail = node('div', undefined, 'backtest-readout');
  const date = node('strong');
  const balance = node('span');
  const loss = node('span');
  detail.append(date, balance, loss);
  function inspect(index) {
    const point = series[index];
    const position = x(index);
    cursor.setAttribute('x1', position);
    cursor.setAttribute('x2', position);
    for (const plot of [equity, drawdown]) {
      plot.marker.setAttribute('cx', position);
      plot.marker.setAttribute('cy', plot.position(index));
    }
    date.textContent = dateLabel(point.date);
    balance.textContent = 'Equity ' + money(point.equity);
    loss.textContent = 'Drawdown ' + pct.format(point.drawdown);
    slider.value = index;
    slider.setAttribute('aria-valuetext', [date.textContent, balance.textContent, loss.textContent].join(' · '));
  }
  function inspectPointer(event) {
    const bounds = svg.getBoundingClientRect();
    const figureX = (event.clientX - bounds.left) / bounds.width * width;
    const progress = Math.min(1, Math.max(0, (figureX - left) / (right - left)));
    inspect(Math.round(progress * last));
  }
  svg.addEventListener('pointermove', event => { if (event.pointerType !== 'touch') inspectPointer(event); });
  svg.addEventListener('click', inspectPointer);
  slider.addEventListener('input', () => inspect(slider.valueAsNumber));
  inspect(last);

  const section = node('section', undefined, 'surface');
  section.append(node('h2', 'Equity Curve & Drawdown'), detail, chart, label);
  return section;
}
