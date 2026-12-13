import {CLOCK_SKEW_MS, QUOTE_MAX_AGE_MS, quotesFresh} from './components/optionMath.js';

const tickerPattern = /^[A-Z][A-Z0-9.-]{0,14}$/;
export const marketConditions = {
  delta: {label: 'Absolute delta', min: 0, max: 1, initial: .3, unit: ''},
  profit: {label: 'Profit target', min: 0, max: 10000, initial: 50, unit: '%'},
  'iv-rank': {label: 'IV Rank', min: 0, max: 100, initial: 70, unit: ''},
};

export function describeMarketRule(rule, observed) {
  const {label, unit} = marketConditions[rule.kind];
  return label + ' ' + (observed === undefined ? '≥ ' : '') +
    new Intl.NumberFormat('en-US', {maximumFractionDigits: 4}).format(observed ?? rule.threshold) + unit;
}

export function readMarketRule(form) {
  const {ticker, kind, expiration, strike, optionType, marketThreshold, positionSide, entryPrice} = form.elements;
  const symbol = ticker.value.trim().toUpperCase();
  if (!tickerPattern.test(symbol)) throw new Error('Enter a valid ticker.');
  const rule = {id: crypto.randomUUID(), kind: kind.value, ticker: symbol, threshold: marketThreshold.valueAsNumber, enabled: true};
  if (rule.kind !== 'iv-rank') Object.assign(rule, {expiration: expiration.value, strike: strike.valueAsNumber, optionType: optionType.value});
  if (rule.kind === 'profit') Object.assign(rule, {side: positionSide.value, entryPrice: entryPrice.valueAsNumber});
  return rule;
}

export function marketAlertStore() {
  let key;
  return {
    setUser(userId) { key = userId ? 'options-lab.market-alerts.v1.' + userId : undefined; },
    read() {
      if (!key) return [];
      const rules = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(rules) ? rules.filter(rule => Object.hasOwn(marketConditions, rule?.kind)) : [];
    },
    update(edit) {
      if (!key) throw new Error('Sign in to save market alert rules.');
      const rules = edit(this.read());
      localStorage.setItem(key, JSON.stringify(rules));
      return rules;
    },
  };
}

const chainKey = rule => new URLSearchParams({symbol: rule.ticker, expiration: rule.expiration}).toString();
const marketSource = source => source === 'live' || source === 'delayed';

export async function checkMarketRules(rules, api, signal, now) {
  const active = rules.filter(rule => rule.enabled && !rule.triggeredAt);
  const symbols = [...new Set(active.filter(rule => rule.kind === 'iv-rank').map(rule => rule.ticker))];
  const chains = [...new Set(active.filter(rule => rule.kind !== 'iv-rank').map(chainKey))];
  const readings = new Map();
  const quotes = new Map();
  const contracts = new Map();
  const loads = chains.map(key => async () => {
    const chain = await api('market/chain?' + key, 'GET', signal);
    if (marketSource(chain.dataSource)) contracts.set(key, chain);
  });
  for (let i = 0; i < symbols.length; i += 10) {
    const params = new URLSearchParams({symbols: symbols.slice(i, i + 10).join(',')});
    loads.unshift(async () => {
      const overview = await api('market/overview?' + params, 'GET', signal);
      for (const quote of overview.quotes ?? []) {
        if (marketSource(quote.analyticsSource)) quotes.set(quote.symbol, quote.ivRank);
      }
    });
  }
  for (let i = 0; i < loads.length && !signal.aborted; i += 4) {
    await Promise.allSettled(loads.slice(i, i + 4).map(load => load()));
  }
  if (signal.aborted) return readings;

  const at = now ?? Date.now();
  const checkedAt = new Date(at).toISOString();
  for (const rule of active) {
    let value = quotes.get(rule.ticker);
    if (rule.kind !== 'iv-rank') {
      const chain = contracts.get(chainKey(rule));
      const contract = (rule.optionType === 'CALL' ? chain?.calls : chain?.puts)?.find(row => row.strike === rule.strike);
      if (rule.kind === 'delta') {
        value = Number.isFinite(contract?.delta) ? Math.abs(contract.delta) : null;
      } else {
        const close = rule.side === 'long' ? contract?.bid : contract?.ask;
        // A take-profit signal acts on a price: only a live quote inside the 2-minute window counts, never a delayed one.
        const quoteAge = at - Date.parse(contract?.quoteAt ?? '');
        const fresh = chain?.dataSource === 'live' && quotesFresh(chain, at) && quoteAge >= -CLOCK_SKEW_MS && quoteAge <= QUOTE_MAX_AGE_MS;
        const validMarket = fresh && Number.isFinite(close) && (rule.side === 'long' ? close >= 0 : close > 0) &&
          (contract.bid == null || contract.ask == null || contract.ask >= contract.bid);
        const direction = rule.side === 'long' ? 1 : -1;
        value = validMarket ? (close / rule.entryPrice - 1) * direction * 100 : null;
      }
    }
    const measured = Number.isFinite(value) ? value : null;
    const tolerance = Number.EPSILON * Math.max(1, rule.threshold) * 4;
    readings.set(rule.id, {checkedAt, value: measured,
      triggeredAt: measured !== null && measured + tolerance >= rule.threshold ? checkedAt : null});
  }
  return readings;
}
