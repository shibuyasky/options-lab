import {calendarDays, clamp, expiryDays, isoDay, marketDay, optionValue} from './optionMath.js';

// Modeled volatility only. Practice spot always comes from a real quote (see practiceSpot), never from the ticker's letters.
const volatilities = {SPY: .19, QQQ: .25, NVDA: .49, AAPL: .27, TSLA: .61, COIN: .72, AMD: .47};
const dayMs = 86_400_000;
const hash = value => [...value].reduce((seed, char) => (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0, 0);
const cents = value => Math.round(value * 100) / 100;
const hasIv = contract => Number.isFinite(contract.iv) && contract.iv > 0;
export const sourceLabel = source => ({live: 'Live', close: 'Historical close', delayed: 'Delayed', simulated: 'Simulated'})[source] ?? 'Market data';

export function chainIv(chain) {
  const closest = side => (side ?? []).filter(hasIv).reduce((best, contract) =>
    !best || Math.abs(contract.strike - chain.spot) < Math.abs(best.strike - chain.spot) ? contract : best, null);
  const values = [closest(chain.calls), closest(chain.puts)].filter(Boolean).map(contract => contract.iv);
  return values.length ? values.reduce((sum, iv) => sum + iv, 0) / values.length : null;
}

export function expectedMove(spot, iv, days) {
  return iv > 0 && days > 0 ? spot * iv * Math.sqrt(days / 365) : null;
}

export const spotUnavailable = symbol => 'Unable to fetch spot price for ' + symbol + ' — enter a valid symbol or sign in for quotes.';
export function previewChain(symbol, requested, referenceSpot, now) {
  if (!(referenceSpot > 0)) throw new Error(spotUnavailable(symbol));
  const volatility = volatilities[symbol] ?? .25 + hash(symbol) % 31 / 100;
  const spot = referenceSpot;
  const today = Date.parse(marketDay(now));
  const weekday = new Date(today).getUTCDay();
  const friday = today + ((5 - weekday + 7) % 7) * dayMs;
  const dates = Array.from({length: 54}, (_, index) => previewExpiry(friday + index * 7 * dayMs))
    .filter(date => expiryDays(date, now) > 0 && calendarDays(date, now) <= 365);
  if (requested && !dates.includes(requested)) throw new Error('That simulated expiration is no longer available.');
  const expirations = dates.map(date => {
    const days = expiryDays(date, now);
    return {date, dte: calendarDays(date, now), days, iv: volatility * (.94 + .1 * (1 - Math.exp(-days / 60)))};
  });
  const selected = expirations.find(item => item.date === requested) ??
    expirations.find(item => item.dte >= 14) ?? expirations[0];
  const {date: expiration, days, iv: atmIv} = selected;
  const years = days / 365;
  const tick = spot < 60 ? .5 : spot < 200 ? 1 : spot < 400 ? 2.5 : 5;
  const step = Math.max(tick, Math.round(spot * atmIv * Math.sqrt(years) / (13 * tick)) * tick);
  const center = Math.round(spot / step) * step;
  const strikes = Array.from({length: 49}, (_, index) => center + (index - 24) * step).filter(strike => strike > 0);

  const side = kind => strikes.map(strike => {
    const moneyness = Math.log(strike / spot);
    const iv = clamp(atmIv * (1 - .65 * moneyness + 1.65 * moneyness ** 2), .05, 4);
    const {price, ...greeks} = optionValue(kind, spot, strike, years, iv);
    const spread = Math.max(.02, price * .038);
    const bid = Math.max(0, cents(price - spread / 2));
    const ask = Math.max(cents(bid + .01), cents(price + spread / 2));
    const key = [symbol, expiration, strike, kind].join(' ');
    const liquidity = Math.exp(-Math.abs(moneyness) * 12);
    return {symbol: key, expiration, strike, kind, iv, ...greeks, bid, ask, multiplier: 100, deltaSource: 'modeled', quoteAt: new Date(now).toISOString(),
      volume: Math.round(liquidity * (40 + hash(key + 'vol') % 2800)),
      openInterest: Math.round(liquidity * (100 + hash(key + 'oi') % 11000))};
  });
  return {symbol, expiration, expirations, spot, days, dataSource: 'simulated', provider: 'Preview model',
    asOf: new Date(now).toISOString(), retrievedAt: new Date(now).toISOString(), calls: side('CALL'), puts: side('PUT')};
}

function previewExpiry(friday) {
  const year = new Date(friday).getUTCFullYear();
  const observedFriday = (month, date) => {
    const day = Date.UTC(year, month, date);
    return new Date(day).getUTCDay() === 6 ? day - dayMs : day;
  };
  // Gregorian computus gives the date of Easter Sunday and the preceding Good Friday.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const easter = h + l - 7 * m + 114;
  const goodFriday = Date.UTC(year, Math.floor(easter / 31) - 1, easter % 31 + 1) - 2 * dayMs;
  const closed = [Date.UTC(year, 0, 1), goodFriday, observedFriday(5, 19), observedFriday(6, 4), observedFriday(11, 25)];
  return isoDay(closed.includes(friday) ? friday - dayMs : friday);
}

// One delayed quote per ticker per minute keeps every expiration of a practice scan on the same spot.
const spots = new Map();
export async function practiceSpot(api, symbol, signal, now = Date.now()) {
  const hit = spots.get(symbol);
  if (hit && now - hit.at < 60_000) return hit.price;
  let price = null;
  try {
    const tape = await api('market/tape?symbols=' + encodeURIComponent(symbol), 'GET', signal);
    price = tape?.quotes?.find(quote => quote.symbol === symbol)?.price;
  } catch { signal?.throwIfAborted(); }
  if (!(price > 0)) throw new Error(spotUnavailable(symbol));
  spots.set(symbol, {price, at: now});
  return price;
}

export async function loadChain({api, mode, symbol, expiration, referenceSpot, signal}) {
  if (mode !== 'live') return previewChain(symbol, expiration, referenceSpot > 0 ? referenceSpot : await practiceSpot(api, symbol, signal), Date.now());
  const params = new URLSearchParams({symbol,marketOnly:'true',includeClosed:'true'});
  if (expiration) params.set('expiration', expiration);
  const data = await api('market/chain?' + params, 'GET', signal);
  if (data.symbol !== symbol || (expiration && data.expiration !== expiration) ||
      !(data.spot > 0) || !Array.isArray(data.calls) || !Array.isArray(data.puts) ||
      !data.expirations?.some(item => item.date === data.expiration)) {
    throw new Error('The market feed returned an incomplete option chain.');
  }
  const now = Date.parse(data.retrievedAt ?? data.fetchedAt);
  const expirations = data.expirations.map(item => ({...item, days: expiryDays(item.date, now)}));
  const chain = {...data, expirations, days: expirations.find(item => item.date === data.expiration).days};
  return {...chain, expirations: expirations.map(item => item.date === chain.expiration ? {...item, iv: chainIv(chain)} : item)};
}

export function quotedPrice(contract, side) {
  const price = side === 'buy' ? contract?.ask : contract?.bid;
  return Number.isFinite(price) && price > 0 ? price : null;
}

export function findContract(chain, kind, strike) {
  return (kind === 'CALL' ? chain.calls : chain.puts).find(contract => contract.strike === strike);
}

export function contractKey({expiration, strike, kind}) {
  return [expiration, strike, kind].join('/');
}

export function makeLeg(contract, side, chain, id) {
  return {...contract, side, id, qty: 1, limit: quotedPrice(contract, side), days: chain.days,
    source: chain.dataSource, iv: hasIv(contract) ? contract.iv : chainIv(chain)};
}
