import {contractSize, clamp, normalCdf, optionValue, rate} from './optionMath.js';

const tolerance = 1e-7;
const zero = value => Math.abs(value) < tolerance ? 0 : value;
const unique = values => [...new Set(values)].sort((a, b) => a - b);

function bisect(left, right, evaluate) {
  const sign = Math.sign(evaluate(left));
  for (let i = 0; i < 48; i++) {
    const middle = (left + right) / 2;
    const value = evaluate(middle);
    if (value === 0) return middle;
    if (Math.sign(value) === sign) left = middle;
    else right = middle;
  }
  return (left + right) / 2;
}

function roots(points, evaluate, tailSlope, tailIntercept, exact) {
  const crossings = [], ranges = [];
  if (!exact) {
    let previous;
    for (const [index, price] of points.entries()) {
      const value = evaluate(price);
      if (value === 0) continue;
      if (previous?.value * value < 0) crossings.push(bisect(previous.price, price, evaluate));
      else if (previous && index - previous.index === 2) crossings.push(points[index - 1]);
      previous = {index, price, value};
    }
    if (evaluate(0) === 0) crossings.unshift(0);
    const tailRoot = -tailIntercept / tailSlope;
    if (Number.isFinite(tailRoot) && tailRoot > points.at(-1)) crossings.push(tailRoot);
    return {breakEvens: crossings, ranges};
  }
  const values = points.map(evaluate);
  for (let i = 0; i < points.length - 1; i++) {
    const left = points[i], right = points[i + 1], a = values[i], b = values[i + 1];
    if (a === 0) crossings.push(left);
    if (a * b < 0) crossings.push(left - a * (right - left) / (b - a));
    if (a === 0 && b === 0) {
      if (ranges.at(-1)?.to === left) ranges.at(-1).to = right;
      else ranges.push({from: left, to: right});
    }
  }
  const last = points.at(-1);
  if (values.at(-1) === 0) crossings.push(last);
  const tailRoot = -tailIntercept / tailSlope;
  if (Number.isFinite(tailRoot) && tailRoot > last) crossings.push(tailRoot);
  if (tailSlope === 0 && values.at(-1) === 0) {
    if (ranges.at(-1)?.to === last) ranges.at(-1).to = Infinity;
    else ranges.push({from: last, to: Infinity});
  }
  return {breakEvens: crossings.filter(price => !ranges.some(range => price >= range.from && price <= range.to)), ranges};
}

function extremaSamples(legs, strikes, firstDays, spot, tailLimit, slope) {
  const samples = [0, ...strikes, tailLimit];
  const low = Math.min(spot, strikes[0]) / 100;
  for (let i = 0; i <= 400; i++) samples.push(low * Math.exp(Math.log(tailLimit / low) * i / 400));
  for (const leg of legs) {
    const term = (leg.days - firstDays) / 365;
    if (term <= 0) continue;
    const width = leg.iv * Math.sqrt(term);
    const center = leg.strike * Math.exp(-(rate + leg.iv ** 2 / 2) * term);
    for (let i = -16; i <= 16; i++) samples.push(center * Math.exp(i * width / 2));
  }
  const prices = unique(samples.filter(price => price <= tailLimit));
  const turns = [];
  for (let i = 1; i < prices.length; i++) {
    const left = prices[i - 1], right = prices[i];
    if (slope(left) * slope(right) < 0) turns.push(bisect(left, right, slope));
  }
  return unique([...prices, ...turns]);
}

function probability(spot, days, iv, value, breakEvens, ranges) {
  if (!(iv > 0 && days > 0)) return null;
  const years = days / 365;
  const cdf = price => normalCdf((Math.log(price / spot) - (rate - iv ** 2 / 2) * years) / (iv * Math.sqrt(years)));
  const limits = unique([0, ...breakEvens, ...ranges.flatMap(range => [range.from, range.to]), Infinity]);
  return clamp(limits.slice(1).reduce((sum, right, i) => {
    const left = limits[i];
    const sample = Number.isFinite(right) ? (left + right) / 2 : left + spot;
    return sum + (value(sample) > 0 ? cdf(right) - cdf(left) : 0);
  }, 0), 0, 1);
}

export function analyzeStrategy(legs, stock, spot, referenceIv, cashAdjustment = 0) {
  if (!legs.length || legs.some(leg => !Number.isFinite(leg.limit))) return null;
  const positions = legs.map(leg => ({...leg, units: leg.qty * contractSize * (leg.side === 'buy' ? 1 : -1)}));
  const earliest = positions.reduce((first, leg) => leg.days < first.days ? leg : first);
  const firstDays = Math.max(0, earliest.days);
  const firstExpiry = earliest.expiration;
  const mixed = positions.some(leg => leg.expiration !== firstExpiry);
  const strikes = unique(positions.map(leg => leg.strike));
  const netCredit = zero(positions.reduce((sum, leg) => sum - leg.units * leg.limit, cashAdjustment));
  const stockCost = stock.shares * stock.basis;
  const cash = netCredit - stockCost;
  const modelReady = positions.every(leg => leg.iv > 0);
  const expiryReady = !mixed || positions.every(leg => leg.days <= firstDays || leg.iv > 0);

  function value(price, elapsed, shift = 0) {
    let linearSlope = stock.shares;
    let intercept = cash;
    let timeValue = 0;
    for (const leg of positions) {
      const years = Math.max(0, leg.days - elapsed) / 365;
      const discountedStrike = leg.strike * Math.exp(-rate * years);
      const otmKind = price >= discountedStrike ? 'PUT' : 'CALL';
      // Put-call parity keeps offsetting call and stock positions exact in the tails.
      if (leg.kind !== otmKind) {
        const units = leg.kind === 'CALL' ? leg.units : -leg.units;
        linearSlope += units;
        intercept -= units * discountedStrike;
      }
      if (years > 0 && price > 0) {
        const iv = clamp(leg.iv + shift / 100, .0001, 10);
        timeValue += leg.units * optionValue(otmKind, price, leg.strike, years, iv).price;
      }
    }
    return zero(linearSlope * price + intercept + timeValue);
  }

  const greeks = {delta: stock.shares, theta: 0, vega: 0};
  for (const leg of positions) {
    const model = leg.iv > 0 ? optionValue(leg.kind, spot, leg.strike, leg.days / 365, leg.iv) : null;
    for (const key of Object.keys(greeks)) {
      const greek = leg[key] ?? model?.[key];
      greeks[key] = Number.isFinite(greek) && greeks[key] !== null ? greeks[key] + greek * leg.units : null;
    }
  }
  const base = {netCredit, firstDays, firstExpiry, mixed, strikes, greeks, theoretical: modelReady ? value : null};
  if (!expiryReady) return {...base, expiration: null, breakEvens: [], ranges: []};

  const expiration = price => value(price, firstDays);
  const tailSlope = positions.reduce((sum, leg) => sum + (leg.kind === 'CALL' ? leg.units : 0), stock.shares);
  const tailIntercept = positions.reduce((sum, leg) => sum - (leg.kind === 'CALL' ?
    leg.units * leg.strike * Math.exp(-rate * Math.max(0, leg.days - firstDays) / 365) : 0), cash);
  const tailLimit = Math.max(spot, strikes.at(-1)) * Math.exp(Math.min(40, 2 + 8 * Math.max(...positions.map(leg =>
    (leg.iv ?? 0) * Math.sqrt(Math.max(0, leg.days - firstDays) / 365)))));
  const slope = price => stock.shares + positions.reduce((sum, leg) => sum +
    leg.units * optionValue(leg.kind, price, leg.strike, (leg.days - firstDays) / 365, leg.iv).delta, 0);
  const points = mixed ? extremaSamples(positions, strikes, firstDays, spot, tailLimit, slope) : [0, ...strikes];
  const values = points.map(expiration);
  if (tailSlope === 0) values.push(zero(tailIntercept));
  const maxProfit = tailSlope > 0 ? Infinity : Math.max(0, ...values);
  const maxLoss = tailSlope < 0 ? Infinity : Math.max(0, -Math.min(...values));
  const {breakEvens, ranges} = roots(points, expiration, tailSlope, tailIntercept, !mixed);
  const cashSecured = positions.length === 1 && positions[0].kind === 'PUT' && positions[0].side === 'sell' && !stock.shares;
  const collateral = cashSecured ? positions[0].strike * -positions[0].units : Math.max(stockCost, maxLoss);
  const roc = collateral > 0 && Number.isFinite(collateral) && Number.isFinite(maxProfit) && firstDays > 0 ?
    maxProfit / collateral * 365 / firstDays : null;
  return {...base, expiration, maxProfit, maxLoss, breakEvens, ranges, collateral, roc,
    pop: probability(spot, firstDays, referenceIv, expiration, breakEvens, ranges)};
}
