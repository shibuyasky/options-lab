// Pure chart math, no DOM. Bars are {time (UTC epoch seconds), open, high, low, close, volume}.

const hasOhlc = b => [b.open, b.high, b.low, b.close].every(Number.isFinite);

/** Standard Heikin Ashi: close = (O+H+L+C)/4, open = midpoint of the prior HA candle, high/low include the HA body. */
export function toHeikinAshi(bars) {
  const out = [];
  for (const [i, b] of bars.entries()) {
    const close = (b.open + b.high + b.low + b.close) / 4;
    const open = i ? (out[i - 1].open + out[i - 1].close) / 2 : (b.open + b.close) / 2;
    out.push({...b, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close)});
  }
  return out;
}

/** Average true range over the last `period` bars (fewer when the series is short). */
export function atr(bars, period = 14) {
  const ranges = [];
  for (let i = Math.max(1, bars.length - period); i < bars.length; i++) {
    const {high, low} = bars[i], prev = bars[i - 1].close;
    ranges.push(Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev)));
  }
  return ranges.length ? ranges.reduce((a, b) => a + b, 0) / ranges.length : 0;
}

/** EMA of closes, seeded with the simple average of the first `period` closes. One point per bar from bar period−1. */
export function computeEma(bars, period) {
  if (!(period >= 1) || bars.length < period) return [];
  const k = 2 / (period + 1);
  let value = bars.slice(0, period).reduce((s, b) => s + b.close, 0) / period;
  const out = [{time: bars[period - 1].time, value}];
  for (let i = period; i < bars.length; i++) out.push({time: bars[i].time, value: value = bars[i].close * k + value * (1 - k)});
  return out;
}

const etDay = seconds => new Date(seconds * 1000).toLocaleDateString('en-CA', {timeZone: 'America/New_York'});
/** Session VWAP from typical price (H+L+C)/3 × volume, reset each New York day. Bars without volume carry the value. */
export function computeSessionVwap(bars) {
  const out = [];
  let day = '', pv = 0, vol = 0;
  for (const b of bars) {
    const d = etDay(b.time);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    if (Number.isFinite(b.volume) && b.volume > 0) {
      pv += (hasOhlc(b) ? (b.high + b.low + b.close) / 3 : b.close) * b.volume;
      vol += b.volume;
    }
    if (vol > 0) out.push({time: b.time, value: pv / vol});
  }
  return out;
}

const none = () => ({supports: [], resistances: []});

/**
 * Swing-pivot support and resistance. Pivots use a k-bar window each side (3 to 5 by bar count), cluster within
 * max(0.4% of price, ½ ATR14), and score by touches weighted for recency and volume. Returns up to `max` levels each
 * side of `currentPrice`, nearest first, as {price, touches, strength 0–100}. Fewer than 10 OHLC bars returns none.
 */
// `near` ({low, high} of the prices on screen) keeps levels within ±18% of that window when any exist on a side.
export function detectSupportResistance(bars, currentPrice, {max = 3, near} = {}) {
  const valid = (bars ?? []).filter(hasOhlc);
  if (valid.length < 10 || !(currentPrice > 0)) return none();
  const n = valid.length, k = n < 60 ? 3 : n < 150 ? 4 : 5;
  const volumes = valid.map(b => b.volume).filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const medianVolume = volumes.length ? volumes[Math.floor(volumes.length / 2)] : 0;
  const pivots = [];
  for (let i = k; i < n - k; i++) {
    const window = valid.slice(i - k, i + k + 1);
    // Strict against the previous bar keeps one pivot per flat top or bottom.
    if (valid[i].high >= Math.max(...window.map(b => b.high)) && valid[i].high > valid[i - 1].high) pivots.push({price: valid[i].high, i, v: valid[i].volume});
    if (valid[i].low <= Math.min(...window.map(b => b.low)) && valid[i].low < valid[i - 1].low) pivots.push({price: valid[i].low, i, v: valid[i].volume});
  }
  if (!pivots.length) return none();
  const tolerance = Math.max(.004 * currentPrice, .5 * atr(valid));
  const clusters = [];
  for (const p of pivots.sort((a, b) => a.price - b.price || a.i - b.i)) {
    const last = clusters.at(-1);
    if (last && p.price - last.mean <= tolerance) {
      last.members.push(p);
      last.mean = last.members.reduce((s, m) => s + m.price, 0) / last.members.length;
    } else clusters.push({members: [p], mean: p.price});
  }
  const scored = clusters.map(({members, mean}) => {
    const recency = members.reduce((s, m) => s + .5 + .5 * m.i / (n - 1), 0);
    const ratios = members.map(m => Number.isFinite(m.v) && medianVolume > 0 ? m.v / medianVolume : 1);
    const volume = Math.sqrt(Math.min(2, Math.max(.5, ratios.reduce((s, r) => s + r, 0) / ratios.length)));
    return {price: Math.round(mean * 100) / 100, touches: members.length, score: recency * volume};
  });
  const best = Math.max(...scored.map(l => l.score));
  const inView = l => !near || (l.price >= near.low * .82 && l.price <= near.high * 1.18);
  const focus = side => side.some(inView) ? side.filter(inView) : side;
  const pick = (side, nearest) => focus(side).sort((a, b) => b.score - a.score).slice(0, max).sort(nearest)
    .map(({price, touches, score}) => ({price, touches, strength: Math.round(100 * score / best)}));
  return {
    supports: pick(scored.filter(l => l.price < currentPrice), (a, b) => b.price - a.price),
    resistances: pick(scored.filter(l => l.price > currentPrice), (a, b) => a.price - b.price),
  };
}

const etDate = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', dateStyle: 'medium'});
const etStamp = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'});
/** A trade's confirmation time in epoch seconds. A date-only value (tradedOn) is read as midday New York, inside that session. */
export function tradeSeconds(trade) {
  const raw = trade.confirmedAt ?? trade.createdAt ?? trade.tradedOn;
  if (typeof raw !== 'string') return NaN;
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw + 'T16:00:00Z' : raw);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

/**
 * Snaps each trade to the bar whose period contains its confirmation time; v5 drops markers whose time matches no bar.
 * Trades before the first bar or after the last bar's period are counted, not drawn.
 * Trade: {confirmedAt|createdAt|tradedOn, side: 'buy'|'sell', label, action, contract, price, contracts, pnl, breakeven}.
 * Returns {markers (v5 marker objects, ascending), details (hover metadata keyed by bar time), earlier, later}.
 */
export function alignTradeMarkers(trades, bars) {
  const markers = [], details = new Map();
  let earlier = 0, later = 0;
  if (!bars?.length) return {markers, details, earlier: trades?.length ?? 0, later};
  const times = bars.map(b => b.time);
  const lastSpan = times.length > 1 ? times.at(-1) - times.at(-2) : 86_400;
  for (const [index, trade] of (trades ?? []).entries()) {
    const t = tradeSeconds(trade);
    if (!Number.isFinite(t)) continue;
    if (t < times[0]) { earlier++; continue; }
    if (t >= times.at(-1) + lastSpan) { later++; continue; }
    let lo = 0, hi = times.length - 1; // Last bar with time <= t.
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (times[mid] <= t) lo = mid; else hi = mid - 1; }
    const time = times[lo], buy = trade.side === 'buy';
    markers.push({time, position: buy ? 'belowBar' : 'aboveBar', shape: buy ? 'arrowUp' : 'arrowDown',
      color: buy ? '#2dd4bf' : '#fb7185', text: trade.label ?? (buy ? 'Buy' : 'Sell'), id: 'trade-' + index});
    const list = details.get(time) ?? [];
    list.push({confirmed: trade.confirmedAt || trade.createdAt ? etStamp.format(t * 1000) + ' ET' : etDate.format(t * 1000) + ' · time not recorded', action: trade.action ?? (buy ? 'Buy' : 'Sell'), contract: trade.contract ?? '',
      price: trade.price ?? null, contracts: trade.contracts ?? null, pnl: Number.isFinite(trade.pnl) ? trade.pnl : null,
      breakeven: Number.isFinite(trade.breakeven) ? trade.breakeven : null});
    details.set(time, list);
  }
  markers.sort((a, b) => a.time - b.time);
  return {markers, details, earlier, later};
}

// Interval ↔ range rules, mirroring src/services/equityChart.ts (the server clamps too).
export const CHART_RANGES = ['1d', '5d', '1m', '3m', '6m', 'ytd', '1y', '5y'];
export const INTERVAL_SPAN = {'1m': ['1d', '5d', '1d'], '5m': ['1d', '1m', '5d'], '15m': ['1d', '1m', '5d'], '30m': ['1d', '1m', '1m'],
  '1h': ['1d', '1y', '1m'], '4h': ['1d', '1y', '3m'], '1d': ['1m', '5y', '6m'], '1wk': ['1y', '5y', '1y'], '1mo': ['5y', '5y', '5y']};
const RANGE_INTERVAL = {'1d': '5m', '5d': '15m', '1m': '1h', '3m': '1d', '6m': '1d', ytd: '1d', '1y': '1d', '5y': '1wk'};
export const INTRADAY = new Set(['1m', '5m', '15m', '30m', '1h']);
export const fitsInterval = (interval, range) => {
  const [min, max] = INTERVAL_SPAN[interval], i = CHART_RANGES.indexOf(range);
  return i >= CHART_RANGES.indexOf(min) && i <= CHART_RANGES.indexOf(max);
};
/** A range button keeps the current interval when it can span the range, otherwise picks a sensible one. */
export const intervalForRange = (range, current) => fitsInterval(current, range) ? current : RANGE_INTERVAL[range];
/** Interval buttons load that interval's default range. */
export const defaultRange = interval => INTERVAL_SPAN[interval][2];

/** Ruler between two chart points: $ change, % change, bars and elapsed time. */
export function measure(a, b) {
  const change = b.price - a.price, seconds = Math.abs(b.time - a.time);
  const days = Math.floor(seconds / 86_400), hours = Math.floor(seconds % 86_400 / 3600), minutes = Math.round(seconds % 3600 / 60);
  const elapsed = days ? days + 'd' + (hours ? ' ' + hours + 'h' : '') : hours ? hours + 'h' + (minutes ? ' ' + minutes + 'm' : '') : minutes + 'm';
  return {change, pct: a.price ? 100 * change / a.price : NaN, bars: Math.abs(Math.round(b.logical - a.logical)), elapsed};
}
