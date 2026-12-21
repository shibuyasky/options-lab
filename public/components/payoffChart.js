import {node} from '../ui.js';
import {clamp} from './optionMath.js';
import {usd} from './optionChainTable.js';

const svgNs = 'http://www.w3.org/2000/svg';
const width = 600, height = 300, left = 66, right = 580, top = 32, bottom = 258;
let chartCount = 0;
const axisMoney = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 0, notation: 'compact'}).format;
const axisPrice = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2}).format;

function svgNode(tag, attributes, label) {
  const item = document.createElementNS(svgNs, tag);
  for (const [name, value] of Object.entries(attributes)) item.setAttribute(name, value);
  if (label !== undefined) item.textContent = label;
  return item;
}

const line = (x1, y1, x2, y2, css) => svgNode('line', {x1, x2, y1, y2, class: css});
const text = (x, y, label, anchor = 'middle', css = '') => svgNode('text', {x, y, 'text-anchor': anchor, class: css}, label);
const pathFrom = (points, x, y) => points.map(([price, pnl], i) =>
  (i ? 'L' : 'M') + x(price).toFixed(3) + ' ' + y(pnl).toFixed(3)).join(' ');

function ticks(min, max, target) {
  const raw = (max - min) / target;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find(value => value >= raw / magnitude) ?? 10) * magnitude;
  const count = Math.floor(max / step) - Math.ceil(min / step) + 1;
  return Array.from({length: count}, (_, i) => (Math.ceil(min / step) + i) * step);
}

function chartRange(analytics, spot, move) {
  const anchors = [spot, ...analytics.strikes, ...analytics.breakEvens,
    ...analytics.ranges.flatMap(range => [range.from, range.to]).filter(Number.isFinite),
    ...(move === null ? [] : [spot - move, spot + move])];
  const guard = Math.max(.01, spot * .07);
  const low = Math.min(spot - guard, ...anchors), high = Math.max(spot + guard, ...anchors);
  const pad = Math.max(guard / 2, (high - low) * .09);
  return [Math.max(0, low - pad), high + pad];
}

export function setupPayoffChart(svg, tooltip, placeholder) {
  const clipId = 'payoff-' + ++chartCount;
  let chart, cursorPrice, keyboard = false;
  // The viewBox scales geometry with the box; --px undoes that for text, so labels render at a true 12 px at any width.
  new ResizeObserver(() => { if (svg.clientWidth) svg.style.setProperty('--px', String(width / svg.clientWidth)); }).observe(svg);

  function clearCursor() {
    chart?.cursor.setAttribute('visibility', 'hidden');
    tooltip.hidden = true;
  }

  function inspect(price) {
    if (!chart) return;
    const {x, y, min, max, expiration, theoretical, cursor, vertical, horizontal, expirationDot, theoryDot} = chart;
    cursorPrice = clamp(Math.round(price * 100) / 100, min, max);
    const spotX = x(cursorPrice);
    const expiryPnl = expiration?.(cursorPrice), theoryPnl = theoretical?.(cursorPrice);
    const cursorY = y(expiryPnl ?? theoryPnl);
    cursor.setAttribute('visibility', 'visible');
    vertical.setAttribute('x1', spotX);
    vertical.setAttribute('x2', spotX);
    horizontal.setAttribute('y1', cursorY);
    horizontal.setAttribute('y2', cursorY);
    for (const [dot, pnl] of [[expirationDot, expiryPnl], [theoryDot, theoryPnl]]) {
      dot.setAttribute('visibility', pnl === undefined ? 'hidden' : 'visible');
      if (pnl === undefined) continue;
      dot.setAttribute('cx', spotX);
      dot.setAttribute('cy', y(pnl));
    }
    const items = [node('strong', usd(cursorPrice) + ' underlying')];
    if (expiryPnl !== undefined) items.push(node('span', 'Expiration ' + usd(expiryPnl)));
    if (theoryPnl !== undefined) items.push(node('span', 'Theoretical ' + usd(theoryPnl)));
    tooltip.replaceChildren(...items);
    tooltip.style.setProperty('--cursor', (spotX / width * 100) + '%');
    tooltip.dataset.flip = String(spotX > width * .51);
    tooltip.hidden = false;
  }

  svg.addEventListener('pointermove', event => {
    if (!chart) return;
    keyboard = false;
    tooltip.setAttribute('aria-live', 'off');
    if (!svg.getScreenCTM()) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
    if (point.x < left || point.x > right || point.y < top || point.y > bottom) return clearCursor();
    inspect(chart.min + (point.x - left) / (right - left) * (chart.max - chart.min));
  });
  svg.addEventListener('pointerleave', () => { if (!keyboard) clearCursor(); });
  svg.addEventListener('focus', () => {
    keyboard = true;
    tooltip.setAttribute('aria-live', 'polite');
    if (chart) inspect(chart.spot);
  });
  svg.addEventListener('blur', () => { keyboard = false; clearCursor(); });
  svg.addEventListener('keydown', event => {
    if (!chart || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    keyboard = true;
    tooltip.setAttribute('aria-live', 'polite');
    const step = Math.max(.01, (chart.max - chart.min) / 150) * (event.shiftKey ? 10 : 1);
    const price = event.key === 'Home' ? chart.min : event.key === 'End' ? chart.max :
      (cursorPrice ?? chart.spot) + (event.key === 'ArrowLeft' ? -step : step);
    inspect(price);
  });

  return function draw(analytics, spot, move, elapsed, ivShift) {
    const expiration = analytics?.expiration;
    const theoretical = analytics?.theoretical ? price => analytics.theoretical(price, elapsed, ivShift) : null;
    const empty = !expiration && !theoretical;
    svg.toggleAttribute('hidden', empty);
    placeholder.hidden = !empty;
    if (empty) {
      clearCursor();
      chart = null;
      svg.replaceChildren();
      return;
    }
    const [min, max] = chartRange(analytics, spot, move);
    const prices = [...new Set([min, max, spot, ...analytics.strikes, ...analytics.breakEvens,
      ...Array.from({length: 241}, (_, i) => min + (max - min) * i / 240)])].sort((a, b) => a - b);
    const expiryPoints = expiration ? prices.map(price => [price, expiration(price)]) : [];
    const theoryPoints = theoretical ? prices.map(price => [price, theoretical(price)]) : [];
    const values = [...expiryPoints, ...theoryPoints].map(([, pnl]) => pnl);
    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    const padding = Math.max(1, (high - low) * .1);
    const yMin = low - padding, yMax = high + padding;
    const x = price => left + (price - min) / (max - min) * (right - left);
    const y = pnl => bottom - (pnl - yMin) / (yMax - yMin) * (bottom - top);
    const zeroY = y(0);
    const defs = svgNode('defs', {});
    const profitClip = svgNode('clipPath', {id: clipId + '-profit'});
    const lossClip = svgNode('clipPath', {id: clipId + '-loss'});
    profitClip.append(svgNode('rect', {x: left, y: top, width: right - left, height: zeroY - top}));
    lossClip.append(svgNode('rect', {x: left, y: zeroY, width: right - left, height: bottom - zeroY}));
    defs.append(profitClip, lossClip);
    svg.replaceChildren(defs);

    if (move !== null) {
      const start = x(Math.max(min, spot - move)), end = x(Math.min(max, spot + move));
      svg.append(svgNode('rect', {x: start, y: top, width: end - start, height: bottom - top, class: 'lab-chart-band'}),
        line(start, top, start, bottom, 'lab-chart-band-edge'), line(end, top, end, bottom, 'lab-chart-band-edge'));
    }
    for (const tick of ticks(yMin, yMax, 5)) {
      svg.append(line(left, y(tick), right, y(tick), 'lab-chart-grid'), text(left - 9, y(tick) + 4, axisMoney(tick), 'end'));
    }
    for (const tick of ticks(min, max, 6)) {
      svg.append(line(x(tick), top, x(tick), bottom, 'lab-chart-grid'), text(x(tick), bottom + 19, axisPrice(tick)));
    }
    svg.append(line(left, zeroY, right, zeroY, 'lab-chart-zero'),
      text(left, 17, 'P/L · USD', 'start')); // The price ticks carry $, so no x-axis title to collide with the last tick.

    if (expiryPoints.length) {
      const curve = pathFrom(expiryPoints, x, y);
      const area = curve + 'L' + right + ' ' + zeroY + 'L' + left + ' ' + zeroY + 'Z';
      for (const [name, css] of [['profit', 'gain'], ['loss', 'loss']]) {
        const clip = 'url(#' + clipId + '-' + name + ')';
        const id = clipId + '-shade-' + css;
        const gradient = svgNode('linearGradient', {id, gradientUnits:'userSpaceOnUse', x1:0, x2:0, y1:zeroY, y2:name === 'profit' ? top : bottom});
        const color = name === 'profit' ? '#41e7bb' : '#ff7189';
        gradient.append(svgNode('stop', {offset:0, 'stop-color':color, 'stop-opacity':.025}),
          svgNode('stop', {offset:1, 'stop-color':color, 'stop-opacity':.42}));
        defs.append(gradient);
        svg.append(svgNode('path', {d:area, fill:'url(#' + id + ')', 'clip-path':clip}),
          svgNode('path', {d: curve, class: 'lab-chart-expiry lab-chart-' + css, 'clip-path': clip}));
      }
    }
    if (theoryPoints.length) svg.append(svgNode('path', {d: pathFrom(theoryPoints, x, y), class: 'lab-chart-theory'}));
    svg.append(line(x(spot), top, x(spot), bottom, 'lab-chart-spot'),
      text(x(spot), 17, 'Spot ' + usd(spot), 'middle', 'lab-chart-spot-label'));
    for (const price of analytics.breakEvens) {
      const pin = svgNode('circle', {cx: x(price), cy: zeroY, r: 4, class: 'lab-chart-pin'});
      pin.append(svgNode('title', {}, 'Break-even ' + usd(price)));
      svg.append(pin);
    }
    const cursor = svgNode('g', {visibility: 'hidden', class: 'lab-chart-cursor'});
    const vertical = line(0, top, 0, bottom, 'lab-chart-crosshair');
    const horizontal = line(left, 0, right, 0, 'lab-chart-crosshair');
    const expirationDot = svgNode('circle', {r: 4, class: 'lab-chart-pin'});
    const theoryDot = svgNode('circle', {r: 4, class: 'lab-chart-theory-dot'});
    cursor.append(vertical, horizontal, expirationDot, theoryDot);
    svg.append(cursor);
    chart = {x, y, min, max, spot, cursor, vertical, horizontal, expirationDot, theoryDot, expiration, theoretical};
    if (!tooltip.hidden && cursorPrice !== undefined) inspect(cursorPrice);
  };
}
