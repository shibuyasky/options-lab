// Shared price chart on TradingView Lightweight Charts v5 (vendored, served from 'self').
// Market Snapshot fetches /api/market/chart; the backtester passes its own bars and trades.
import {AreaSeries, BarSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart,
  createSeriesMarkers} from '../vendor/lightweight-charts.mjs';
import {INTRADAY, alignTradeMarkers, computeEma, computeSessionVwap, defaultRange, detectSupportResistance,
  intervalForRange, measure, toHeikinAshi} from './chartLevels.js';

const INTERVALS = [['1m', '1m'], ['5m', '5m'], ['15m', '15m'], ['30m', '30m'], ['1h', '1h'], ['4h', '4h'], ['1d', '1D'], ['1wk', '1W'], ['1mo', '1M']];
const RANGES = [['1d', '1D'], ['5d', '5D'], ['1m', '1M'], ['3m', '3M'], ['6m', '6M'], ['ytd', 'YTD'], ['1y', '1Y'], ['5y', '5Y']];
const TYPES = [['candles', 'Candles'], ['ha', 'Heikin Ashi'], ['bars', 'OHLC Bars'], ['line', 'Line'], ['area', 'Area']];
const OVERLAYS = [['sr', 'S&R', true], ['trades', 'Trades', true], ['strikes', 'Strikes', true], ['ema', 'EMA 20/50', false],
  ['vwap', 'VWAP', false], ['vol', 'Vol', true], ['magnet', 'Magnet', false], ['measure', 'Measure', false]];
const NEEDS_OHLC = new Set(['candles', 'ha', 'bars']);
const REFRESH_MS = {'1m': 15_000, '5m': 15_000, '15m': 60_000, '30m': 60_000, '1h': 60_000, '4h': 60_000, '1d': 300_000, '1wk': 300_000, '1mo': 300_000};
// Candle palettes. Vivid is the default; Hollow draws up candles as outlines; Classic matches TradingView.
// shortcut: Lightweight Charts borders are always 1px, so Hollow cannot draw the 1.5px outline asked for.
const PALETTES = {
  vivid: {up: '#00E599', down: '#FF3B69', candle: {upColor: '#00E599', downColor: '#FF3B69', borderVisible: true,
    borderUpColor: '#2BFFB7', borderDownColor: '#FF5C82', wickUpColor: '#1EE8A3', wickDownColor: '#FF4D77'},
    volUp: 'rgba(0, 229, 153, 0.35)', volDown: 'rgba(255, 59, 105, 0.35)', fill: 'rgba(0, 229, 153, 0.32)', fillEnd: 'rgba(0, 229, 153, 0)'},
  hollow: {up: '#00E599', down: '#FF3B69', candle: {upColor: 'rgba(0, 0, 0, 0)', downColor: '#FF3B69', borderVisible: true,
    borderUpColor: '#00E599', borderDownColor: '#FF3B69', wickUpColor: '#00E599', wickDownColor: '#FF3B69'},
    volUp: 'rgba(0, 229, 153, 0.35)', volDown: 'rgba(255, 59, 105, 0.35)', fill: 'rgba(0, 229, 153, 0.32)', fillEnd: 'rgba(0, 229, 153, 0)'},
  classic: {up: '#26A69A', down: '#EF5350', candle: {upColor: '#26A69A', downColor: '#EF5350', borderVisible: false,
    wickUpColor: '#26A69A', wickDownColor: '#EF5350'},
    volUp: 'rgba(38, 166, 154, 0.35)', volDown: 'rgba(239, 83, 80, 0.35)', fill: 'rgba(38, 166, 154, 0.3)', fillEnd: 'rgba(38, 166, 154, 0)'},
};
const COLORS = [['vivid', 'Vivid'], ['hollow', 'Hollow'], ['classic', 'Classic']];
// S&R stays quiet so the candles lead; only the live price badge is a bright solid block.
const LEVEL_STYLE = {S: {color: 'rgba(0, 229, 153, 0.38)', axisLabelColor: '#0B3B2E', axisLabelTextColor: '#5EEAD4'},
  R: {color: 'rgba(255, 59, 105, 0.38)', axisLabelColor: '#4A1221', axisLabelTextColor: '#FDA4AF'}};
const VISIBLE_BARS = 110;
const usd = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2});
const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 2});
const signed = new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'always'});
const zone = {timeZone: 'America/New_York'};
const fmt = options => new Intl.DateTimeFormat('en-US', {...zone, ...options});
const etFull = fmt({month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'});
const etDate = fmt({month: 'short', day: 'numeric', year: 'numeric'});
const etClock = fmt({hour: 'numeric', minute: '2-digit'});
const etMonthDay = fmt({month: 'short', day: 'numeric'});
const etMonth = fmt({month: 'short'});
const etYear = fmt({year: 'numeric'});

/** HUD/tooltip time in New York: intraday with the clock, daily and longer as a date. Timestamps are never shifted. */
export const chartTime = (seconds, interval) => !Number.isFinite(seconds) ? '—' :
  INTRADAY.has(interval) || interval === '4h' ? etFull.format(seconds * 1000) + ' ET' : etDate.format(seconds * 1000);

export async function fetchChart(symbol, interval, range, signal) {
  const response = await fetch('/api/market/chart?' + new URLSearchParams({symbol, interval, range}), {cache: 'no-store', signal});
  if (!response.ok) throw Error('Chart HTTP ' + response.status);
  return response.json();
}

const prefs = {
  get(key, fallback) { try { return localStorage.getItem('options-tv-' + key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('options-tv-' + key, String(value)); } catch { /* private mode */ } },
};
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function group(label, items, onPick) {
  const box = el('div', 'tc-group');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', label);
  const buttons = new Map(items.map(([value, text]) => {
    const b = el('button', 'tc-pill', text);
    b.type = 'button';
    b.dataset.value = value;
    b.addEventListener('click', () => onPick(value));
    box.append(b);
    return [value, b];
  }));
  return {box, buttons};
}

/**
 * @param {{fetchBars?: (symbol, interval, range, signal) => Promise<object>, trades?: (symbol) => object[],
 *   strikes?: (symbol) => {price: number, title: string}[], label?: string}} options
 */
export function createTradingChart({fetchBars, move, trades = () => [], strikes = () => [], label = 'Price chart'} = {}) {
  let interval = prefs.get('interval', '5m'), range = prefs.get('range', defaultRange('5m')), type = prefs.get('type', 'candles');
  if (!INTERVALS.some(([v]) => v === interval)) interval = '5m';
  if (!RANGES.some(([v]) => v === range)) range = defaultRange(interval);
  if (!TYPES.some(([v]) => v === type)) type = 'candles';
  let palette = prefs.get('palette', 'vivid');
  if (!PALETTES[palette]) palette = 'vivid';
  const on = Object.fromEntries(OVERLAYS.map(([key, , fallback]) => [key, prefs.get(key, fallback ? '1' : '0') === '1']));
  let data = null, symbol = null, controller = null, loadedAt = 0, barsAt = 0, stale = false, byTime = new Map(), aligned = null, levels = {supports: [], resistances: []};
  if (move) on.move=prefs.get('move','0')==='1';
  let main = null, markers = null, volume = null, ema = [], vwap = null, priceLines = [], anchor = null, measured = '', pinned = '';

  const root = el('div', 'trading-chart');
  root.setAttribute('aria-label', label);
  const toolbar = el('div', 'tc-toolbar');
  const intervals = fetchBars ? group('Interval', INTERVALS, value => {
    if (value === interval) return;
    interval = value; range = defaultRange(value);
    prefs.set('interval', interval); prefs.set('range', range);
    void load(symbol);
  }) : null;
  const types = group('Chart type', TYPES, value => { type = value; prefs.set('type', value); draw(); });
  const overlays = group('Overlays', move ? [...OVERLAYS,['move','±1σ Move',false]] : OVERLAYS, key => {
    on[key] = !on[key];
    prefs.set(key, on[key] ? '1' : '0');
    if (key === 'measure') { anchor = null; measured = on.measure ? 'Measure: click point A, then point B' : ''; }
    draw();
  });
  const reset = el('button', 'tc-pill tc-reset', 'Reset');
  reset.type = 'button';
  reset.hidden = true;
  reset.addEventListener('click', () => {
    chart.priceScale('right').applyOptions({autoScale: true});
    frame();
  });
  const colors = group('Colors', COLORS, value => { palette = value; prefs.set('palette', value); draw(); });
  toolbar.append(...(intervals ? [intervals.box] : []), types.box, colors.box, overlays.box, reset);
  const hud = el('div', 'tc-hud');
  hud.setAttribute('aria-live', 'off');
  const detail = el('div', 'tc-detail');
  detail.setAttribute('aria-live', 'polite');
  const canvas = el('div', 'tc-canvas');
  const footer = el('div', 'tc-footer');
  const ranges = fetchBars ? group('Range', RANGES, value => {
    if (value === range) return;
    range = value; interval = intervalForRange(value, interval);
    prefs.set('interval', interval); prefs.set('range', range);
    void load(symbol);
  }) : null;
  const summary = el('p', 'tc-summary');
  const pills = el('div','desk-actions');
  const source = el('small', 'tc-source');
  footer.append(...(ranges ? [ranges.box] : []), summary, pills, source);
  root.append(toolbar, hud, detail, canvas, footer);

  const font = getComputedStyle(document.body).fontFamily;
  const chart = createChart(canvas, {
    autoSize: true,
    layout: {background: {type: ColorType.VerticalGradient, topColor: '#080E18', bottomColor: '#050911'}, textColor: '#94a3b8',
      fontFamily: font, fontSize: 12, attributionLogo: true, panes: {separatorColor: 'rgba(148, 163, 184, 0.12)'}},
    grid: {vertLines: {color: 'rgba(148, 163, 184, 0.06)'}, horzLines: {color: 'rgba(148, 163, 184, 0.06)'}},
    crosshair: {mode: on.magnet ? CrosshairMode.Magnet : CrosshairMode.Normal,
      vertLine: {style: LineStyle.Dashed, color: 'rgba(226, 232, 240, 0.35)', labelBackgroundColor: '#1e293b'},
      horzLine: {style: LineStyle.Dashed, color: 'rgba(226, 232, 240, 0.35)', labelBackgroundColor: '#1e293b'}},
    rightPriceScale: {borderColor: 'rgba(148, 163, 184, 0.14)'},
    timeScale: {borderColor: 'rgba(148, 163, 184, 0.14)', timeVisible: true, secondsVisible: false,
      rightOffset: 8, barSpacing: 10, minBarSpacing: 4, fixLeftEdge: false, fixRightEdge: false,
      // TickMarkType: 0 year, 1 month, 2 day, 3+ time.
      tickMarkFormatter: (time, tick) => {
        const ms = time * 1000;
        return tick === 0 ? etYear.format(ms) : tick === 1 ? etMonth.format(ms) : tick === 2 ? etMonthDay.format(ms) : etClock.format(ms);
      }},
    localization: {timeFormatter: time => chartTime(time, data?.interval ?? interval), priceFormatter: price => price.toFixed(2)},
  });

  const effectiveType = () => data && !data.ohlcAvailable && NEEDS_OHLC.has(type) ? 'area' : type;

  function sync() {
    for (const [value, b] of intervals?.buttons ?? []) b.setAttribute('aria-pressed', String(value === (data?.interval ?? interval)));
    for (const [value, b] of ranges?.buttons ?? []) b.setAttribute('aria-pressed', String(value === (data?.range ?? range)));
    const closeOnly = data && !data.ohlcAvailable, intraday = INTRADAY.has(data?.interval ?? interval);
    for (const [value, b] of colors.buttons) b.setAttribute('aria-pressed', String(value === palette));
    for (const [value, b] of types.buttons) {
      b.setAttribute('aria-pressed', String(value === effectiveType()));
      b.disabled = Boolean(closeOnly && NEEDS_OHLC.has(value));
      b.title = b.disabled ? 'Needs open, high and low prices. This feed has close-only data.' : '';
    }
    for (const [key, b] of overlays.buttons) {
      b.setAttribute('aria-pressed', String(on[key]));
      b.disabled = key === 'vwap' ? !intraday : key === 'sr' ? Boolean(closeOnly) : false;
      b.title = key === 'vwap' && !intraday ? 'VWAP is for intraday intervals (1m–1h)' : key === 'measure' ? 'Or Shift + click two points' : '';
    }
  }

  function clearSeries() {
    // Lower pane and overlays first: removing the main series first empties pane 0, and v5 then promotes the volume pane to 0.
    for (const s of [...ema, vwap, volume, main]) if (s) chart.removeSeries(s);
    main = volume = vwap = markers = null;
    ema = [];
    priceLines = [];
  }

  // The HUD is plain text segments; O/H/L/C take the bar's direction and Δ its sign.
  function showHud(parts) {
    hud.replaceChildren(...parts.flatMap((p, i) => {
      const [text, tone] = Array.isArray(p) ? p : [p];
      const span = el('span', tone ? 'tc-' + tone : undefined, text);
      return i ? [' · ', span] : [span];
    }));
    if (measured) hud.append(' | ' + measured);
  }
  function hudFor(bar, cursorPrice) {
    if (!bar) return [];
    const i = data.bars.findIndex(b => b.time === bar.time), prev = data.bars[i - 1]?.close ?? data.previousClose;
    const dir = (data.ohlcAvailable ? bar.close >= bar.open : !(bar.close < prev)) ? 'up' : 'down';
    const parts = data.ohlcAvailable ? [['O', bar.open], ['H', bar.high], ['L', bar.low], ['C', bar.close]].map(([k, v]) => [k + ' ' + v.toFixed(2), dir]) : [['C ' + bar.close.toFixed(2), dir]];
    if (Number.isFinite(prev)) parts.push(['Δ ' + signed.format(bar.close - prev) + ' (' + signed.format(100 * (bar.close / prev - 1)) + '%)', bar.close >= prev ? 'up' : 'down']);
    if (Number.isFinite(bar.volume)) parts.push('Vol ' + compact.format(bar.volume));
    parts.push(chartTime(bar.time, data.interval));
    if (Number.isFinite(cursorPrice)) parts.push('Cursor ' + cursorPrice.toFixed(2));
    for (const [name, series] of [['EMA20', ema[0]], ['EMA50', ema[1]], ['VWAP', vwap]]) {
      const point = series?.data().find(p => p.time === bar.time);
      if (point) parts.push(name + ' ' + point.value.toFixed(2));
    }
    const fills = on.trades ? aligned?.details.get(bar.time) : null;
    if (fills?.length) parts.push(fills.length + ' trade' + (fills.length > 1 ? 's' : '') + ' · ' + fills[0].action);
    return parts;
  }

  function tradeText(fills) {
    return fills.map(f => [f.confirmed, f.action + (f.contract ? ' · ' + f.contract : ''),
      Number.isFinite(f.price) ? 'Fill ' + usd.format(f.price) : null, f.contracts ? f.contracts + ' contract' + (f.contracts > 1 ? 's' : '') : null,
      f.pnl !== null ? 'Realized ' + usd.format(f.pnl) : f.breakeven !== null ? 'Open · Breakeven ' + usd.format(f.breakeven) : null]
      .filter(Boolean).join(' · ')).join(' | ');
  }

  function draw() {
    sync();
    pills.replaceChildren();
    const projection = move?.(symbol);
    if (move) overlays.buttons.get('move').disabled=!projection;
    clearSeries();
    const bars = data?.bars ?? [];
    root.dataset.type = effectiveType();
    if (!bars.length) {
      hud.textContent = data === null && controller ? 'Loading chart…' : 'Chart unavailable' + (symbol ? ' for ' + symbol : '');
      summary.textContent = '';
      source.textContent = '';
      detail.textContent = '';
      return;
    }
    chart.applyOptions({crosshair: {mode: on.magnet ? CrosshairMode.Magnet : CrosshairMode.Normal}});
    const kind = effectiveType(), shown = kind === 'ha' ? toHeikinAshi(bars) : bars;
    const p = PALETTES[palette], last = bars.at(-1), prevClose = data.previousClose ?? bars.at(-2)?.close ?? last.close;
    // The live price badge is the one bright solid label, colored by the change on the day.
    const live = {priceLineColor: last.close >= prevClose ? p.up : p.down};
    main = kind === 'candles' || kind === 'ha' ? chart.addSeries(CandlestickSeries, {...p.candle, ...live}) :
      kind === 'bars' ? chart.addSeries(BarSeries, {upColor: p.up, downColor: p.down, thinBars: false, ...live}) :
      kind === 'line' ? chart.addSeries(LineSeries, {color: p.up, lineWidth: 2.5, ...live}) :
      chart.addSeries(AreaSeries, {lineColor: p.up, topColor: p.fill, bottomColor: p.fillEnd, lineWidth: 2.5, ...live});
    main.priceScale().applyOptions({scaleMargins: {top: 0.12, bottom: 0.22}});
    main.setData(NEEDS_OHLC.has(kind) ? shown.map(({time, open, high, low, close}) => ({time, open, high, low, close})) :
      bars.map(({time, close}) => ({time, value: close})));
    if (bars.some(b => b.volume > 0)) {
      volume = chart.addSeries(HistogramSeries, {priceFormat: {type: 'volume'}, lastValueVisible: false, priceLineVisible: false}, 1);
      volume.setData(bars.map((b, i) => ({time: b.time, value: b.volume ?? 0,
        color: b.close >= (b.open ?? bars[i - 1]?.close ?? b.close) ? p.volUp : p.volDown})));
      chart.panes()[1]?.setHeight(Math.round(canvas.clientHeight * .18) || 70);
      chart.panes()[1]?.setVisible(on.vol);
    }
    const line = {lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false};
    if (on.ema) ema = [[20, '#fbbf24'], [50, '#a78bfa']].map(([period, color]) => {
      const s = chart.addSeries(LineSeries, {...line, color});
      s.setData(computeEma(bars, period));
      return s;
    });
    if (on.vwap && INTRADAY.has(data.interval)) {
      vwap = chart.addSeries(LineSeries, {...line, color: '#38bdf8', lineStyle: LineStyle.Dotted});
      vwap.setData(computeSessionVwap(bars));
    }
    const price = bars.at(-1).close;
    // Rank levels near the prices on screen, so a far-off historical level never flattens the candles.
    const view = bars.slice(-VISIBLE_BARS);
    const near = {low: Math.min(...view.map(b => b.low ?? b.close)), high: Math.max(...view.map(b => b.high ?? b.close))};
    levels = data.ohlcAvailable ? detectSupportResistance(bars, price, {near}) : {supports: [], resistances: []};
    if (on.sr) for (const [list, tag] of [[levels.supports, 'S'], [levels.resistances, 'R']]) {
      for (const l of list) priceLines.push(main.createPriceLine({price: l.price, ...LEVEL_STYLE[tag], lineWidth: 1, lineStyle: LineStyle.Dashed,
        axisLabelVisible: true, title: tag + ' ×' + l.touches}));
    }
    if (on.sr && symbol && fetchBars) {
      for (const [kind,level] of [['PUT',levels.supports[0]],['CALL',levels.resistances[0]]]) {
        if (!level) continue;
        const pill=el('button','chip',(kind==='PUT'?'Support ':'Resistance ')+usd.format(level.price));
        pill.type='button';
        pill.onclick=()=>document.dispatchEvent(new CustomEvent('strikelevel',{detail:{symbol,kind,price:level.price}}));
        pills.append(pill);
      }
    }
    if (projection && on.move) {
      for (const sign of [-1,1]) priceLines.push(main.createPriceLine({
        price:projection.spot+sign*projection.amount,color:'#a78bfa',lineWidth:1,lineStyle:LineStyle.Dashed,
        axisLabelVisible:true,title:(projection.modeled?'Model ':'')+(sign===1?'+':'−')+'1σ '+projection.expiration
      }));
    }
    const strikeLines = on.strikes && symbol ? strikes(symbol).filter(s => Number.isFinite(s.price)) : [];
    root.dataset.strikes = strikeLines.map(s => s.price.toFixed(2)).join(' ');
    // Keep nearby strike lines on screen. One far from the price is left off the scale so it cannot flatten the candles.
    const visible = strikeLines.map(s => s.price).filter(p => Math.abs(p / price - 1) <= .2);
    if (visible.length) main.applyOptions({autoscaleInfoProvider: original => {
      const info = original();
      if (info?.priceRange) info.priceRange = {minValue: Math.min(info.priceRange.minValue, ...visible), maxValue: Math.max(info.priceRange.maxValue, ...visible)};
      return info;
    }});
    for (const s of strikeLines) {
      priceLines.push(main.createPriceLine({price: s.price, color: s.title === 'BE' ? '#46e3bb' : s.title === 'Avg cost' ? '#82bdff' : s.title.startsWith('Week ') ? 'rgba(148, 163, 184, 0.75)' : '#fbbf24', lineWidth: 1,
        lineStyle: s.title === 'Avg cost' || s.title.startsWith('Week ') ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: true, title: s.title}));
    }
    aligned = alignTradeMarkers(on.trades && symbol ? trades(symbol) : [], bars);
    markers = createSeriesMarkers(main, aligned.markers);
    root.dataset.markers = String(aligned.markers.length);
    root.dataset.levels = String(on.sr ? levels.supports.length + levels.resistances.length : 0);
    showHud(hudFor(bars.at(-1)));
    const nearest = (name, l) => l ? name + ' ' + usd.format(l.price) + ' (' + signed.format(100 * (l.price / price - 1)).replace(/(\.\d)\d$/, '$1') + '%)' : 'No ' + name.toLowerCase();
    const parts = [];
    if (!data.ohlcAvailable) parts.push('Close-only data · S&R needs OHLC bars');
    else if (on.sr) parts.push(levels.supports.length || levels.resistances.length ?
      nearest('Nearest Support', levels.supports[0]) + ' · ' + nearest('Nearest Resistance', levels.resistances[0]) :
      bars.length < 10 ? 'S&R needs at least 10 bars' : 'No clear swing levels in this range');
    if (on.trades && symbol) {
      const count = aligned.markers.length, outside = aligned.earlier + aligned.later;
      if (count) parts.push(count + ' confirmed trade' + (count > 1 ? 's' : '') + ' on chart (click a marker bar for fill details)');
      if (aligned.earlier) parts.push(aligned.earlier + ' earlier trade' + (aligned.earlier > 1 ? 's' : '') + ' outside this range');
      else if (outside) parts.push(outside + ' trade' + (outside > 1 ? 's' : '') + ' outside this range');
    }
    summary.textContent = parts.join(' · ');
    const at = Date.parse(data.asOf);
    source.textContent = [data.provider, {live: 'Live', delayed: 'Delayed'}[data.dataSource] ?? data.dataSource,
      (INTERVALS.find(([v]) => v === data.interval)?.[1] ?? data.interval) + ' bars',
      Number.isFinite(at) ? 'as of ' + etClock.format(at) + ' ET' : null, data.ohlcAvailable ? null : 'Close-only data',
      stale ? 'Refresh failed · bars from ' + etClock.format(barsAt) + ' ET' : null].filter(Boolean).join(' · ');
    detail.textContent = pinned;
  }

  chart.subscribeCrosshairMove(param => {
    if (!main || !data?.bars.length) return;
    const bar = param.time !== undefined ? byTime.get(param.time) : null;
    const cursor = param.point ? main.coordinateToPrice(param.point.y) : null;
    showHud(hudFor(bar ?? data.bars.at(-1), bar || param.point ? cursor : null));
  });
  chart.subscribeClick(param => {
    if (!main || !param.point || param.time === undefined) return;
    if (on.measure || param.sourceEvent?.shiftKey) {
      const point = {price: main.coordinateToPrice(param.point.y), time: param.time, logical: param.logical ?? 0};
      if (!Number.isFinite(point.price)) return;
      if (!anchor) { anchor = point; measured = 'A ' + point.price.toFixed(2) + ' · click point B'; }
      else {
        const m = measure(anchor, point);
        measured = 'Measure ' + signed.format(m.change) + ' (' + signed.format(m.pct) + '%) · ' + m.bars + ' bars · ' + m.elapsed;
        anchor = null;
      }
      showHud(hudFor(byTime.get(param.time) ?? data.bars.at(-1), point.price));
      return;
    }
    const fills = on.trades ? aligned?.details.get(param.time) : null;
    pinned = fills?.length ? tradeText(fills) : '';
    detail.textContent = pinned;
  });
  chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
    reset.hidden = !data?.bars.length || Math.abs(chart.timeScale().scrollPosition()) < 2;
  });

  let viewKey = '';
  // Long loads (5Y of daily bars) open on the latest bars at a readable width instead of squeezing every bar in.
  function frame() {
    const n = data?.bars.length ?? 0;
    if (n > VISIBLE_BARS) chart.timeScale().setVisibleLogicalRange({from: n - VISIBLE_BARS, to: n - 1 + 8});
    else chart.timeScale().fitContent();
  }
  function setData(next) {
    data = next && Array.isArray(next.bars) ? next : null;
    // Refit only when the symbol, interval or range changes, so a background refresh keeps the user's pan and zoom.
    const key = [data?.symbol, data?.interval, data?.range, data?.bars.length ? 1 : 0].join(':');
    byTime = new Map((data?.bars ?? []).map(b => [b.time, b]));
    if (data?.interval) interval = data.interval;
    if (data?.range) range = data.range;
    pinned = '';
    anchor = null;
    measured = on.measure ? 'Measure: click point A, then point B' : '';
    draw();
    if (key !== viewKey) frame();
    viewKey = key;
  }

  async function load(next) {
    if (!next || !fetchBars) return;
    symbol = next;
    controller?.abort();
    const request = controller = new AbortController();
    root.setAttribute('aria-busy', 'true');
    if (data?.symbol !== next) setData(null);
    let result = null;
    try { result = await fetchBars(next, interval, range, request.signal); } catch { /* shown as unavailable */ }
    if (request.signal.aborted) return;
    controller = null;
    root.removeAttribute('aria-busy');
    loadedAt = Date.now();
    stale = !result?.bars?.length && data?.symbol === next && data.interval === interval && data.range === range;
    if (stale) {
      // Keep the bars and the user's pan and zoom, say how old they are, and try again in 30 seconds.
      loadedAt += 30_000 - REFRESH_MS[interval];
      draw();
      return;
    }
    barsAt = loadedAt;
    setData(result?.bars?.length ? result : null);
  }

  return {
    root, load, toggleLevels:()=>overlays.buttons.get('sr').click(),
    /** Static data (backtester): no interval or range buttons. */
    show(next, forSymbol = null) { symbol = forSymbol; setData(next); },
    get levels() { return levels; },
    /** Redraws overlays after a Paper fill or settlement changes the trade or strike lists. */
    redraw() { if (data) draw(); },
    /** Called on each quote poll: refetches after the interval's cache window. */
    refresh() { if (symbol && !controller && Date.now() - loadedAt >= REFRESH_MS[interval]) void load(symbol); },
    destroy() { controller?.abort(); chart.remove(); },
  };
}
