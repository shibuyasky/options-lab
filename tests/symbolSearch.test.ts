import {test} from 'node:test';
import assert from 'node:assert/strict';
import {editDistance, rankSymbols, searchSymbols} from '../src/services/symbolSearch.ts';
import {tradierKey} from '../src/services/marketDataFeeds.ts';

const sec = (symbol: string, description: string, type = 'stock') => ({symbol, description, type, exchange: 'Q'});

test('a company name resolves to its ticker', () => {
  const ranked = rankSymbols('anthropic', [sec('ANTX', 'AN2 Therapeutics'), sec('ANT', 'Anthropic PBC')]);
  assert.equal(ranked.best?.symbol, 'ANT');
  assert.equal(ranked.suggestions[0].symbol, 'ANT');
});

test('an exact ticker wins over name matches and options are ignored', () => {
  const ranked = rankSymbols('ant', [sec('ANTH', 'Anthem Partners'), sec('ANT250117C00010000', 'ANT call', 'option'), sec('ANT', 'Anthropic PBC')]);
  assert.equal(ranked.best?.symbol, 'ANT');
  assert.ok(ranked.suggestions.every(match => match.type === 'stock' || match.type === 'etf'));
});

test('typos become suggestions, not a silent redirect', () => {
  const ranked = rankSymbols('APPL', [sec('APP', 'AppLovin Corp'), sec('AAPL', 'Apple Inc'), sec('AMZN', 'Amazon.com Inc')]);
  assert.equal(ranked.best, null);
  assert.deepEqual(ranked.suggestions.map(match => match.symbol), ['AAPL', 'APP']);
  assert.equal(editDistance('NVDIA', 'NVDA'), 1);
  assert.equal(editDistance('APPL', 'AAPL'), 1);
});

test('search widens to prefix lookups for a mistyped ticker and reports when Tradier is off', async () => {
  const lookups: string[] = [];
  const feeds = {
    tradierConfigured: () => true,
    tradierSearch: async () => [],
    tradierLookup: async (q: string) => { lookups.push(q); return q === 'NV' ? [sec('NVDA', 'NVIDIA Corp'), sec('NVO', 'Novo Nordisk')] : []; },
  };
  const result = await searchSymbols('nvdia', feeds);
  assert.deepEqual(lookups, ['NVDIA', 'NV', 'N']);
  assert.equal(result.best, null);
  assert.equal(result.suggestions[0].symbol, 'NVDA');
  assert.deepEqual(await searchSymbols('nvda', {...feeds, tradierConfigured: () => false}),
    {query: 'nvda', available: false, best: null, suggestions: []});
  assert.equal((await searchSymbols('<script>', feeds)).suggestions.length, 0);
});

test('the Tradier key is read from OPTION_CHAIN_API_KEY or TRADIER_ACCESS_TOKEN', () => {
  assert.equal(tradierKey({TRADIER_ACCESS_TOKEN: ' t1 '}), 't1');
  assert.equal(tradierKey({OPTION_CHAIN_API_KEY: 'k', TRADIER_ACCESS_TOKEN: 't'}), 'k');
  assert.equal(tradierKey({OPTION_CHAIN_API_KEY: '  ', TRADIER_ACCESS_TOKEN: ''}), undefined);
});

test('name prefixes and shared names are suggestions, not automatic opens', () => {
  assert.equal(rankSymbols('american', [sec('AAL', 'American Airlines Group Inc'), sec('AXP', 'American Express Co')]).best, null);
  assert.equal(rankSymbols('anthrop', [sec('ANT', 'Anthropic PBC')]).best, null);
  assert.equal(rankSymbols('anthrop', [sec('ANT', 'Anthropic PBC')]).suggestions[0].symbol, 'ANT');
  const alphabet = rankSymbols('alphabet', [sec('GOOGL', 'Alphabet Inc'), sec('GOOG', 'Alphabet Inc. - Class C Capital Stock')]);
  assert.equal(alphabet.best, null);
  assert.deepEqual(alphabet.suggestions.map(match => match.symbol), ['GOOGL', 'GOOG']);
});

test('a failed Tradier request reports search unavailable instead of "no match"', async () => {
  const feeds = {tradierConfigured: () => true, tradierSearch: async () => null, tradierLookup: async () => []};
  assert.deepEqual(await searchSymbols('AAPL', feeds), {query: 'AAPL', available: false, best: null, suggestions: []});
  assert.equal((await searchSymbols('AAPL', {...feeds, tradierSearch: async () => [], tradierLookup: async () => null})).available, false);
});

test('typeahead never widens to prefix lookups', async () => {
  const lookups: string[] = [];
  const feeds = {tradierConfigured: () => true, tradierSearch: async () => [],
    tradierLookup: async (q: string) => { lookups.push(q); return []; }};
  await searchSymbols('nvdia', feeds, {typeahead: true});
  assert.deepEqual(lookups, ['NVDIA']);
});
