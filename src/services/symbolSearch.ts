import type {TradierSecurity} from './marketDataFeeds.ts';

export type SymbolMatch = {symbol: string; name: string; exchange: string | null; type: 'stock' | 'etf'};
export type SymbolSearchResult = {
  query: string;
  available: boolean;
  /** The symbol to open without asking: an exact ticker, or a company whose name matches the query. */
  best: SymbolMatch | null;
  /** Ranked "did you mean" candidates, best first. */
  suggestions: SymbolMatch[];
};

type SymbolFeeds = {
  tradierConfigured(): boolean;
  /** null when the request failed, [] when nothing matched. */
  tradierSearch(query: string): Promise<TradierSecurity[] | null>;
  tradierLookup(query: string): Promise<TradierSecurity[] | null>;
};

const tickerShape = /^[A-Z][A-Z0-9.-]{0,14}$/;
const queryShape = /^[\p{L}\p{N} .&'\-]{1,40}$/u;
const LIMIT = 8;

const words = (value: string) => value.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const corporate = /\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|pbc|holdings?|group|class [a-z]|(?:common|capital|ordinary) (?:stock|shares)|the)\b/g;
const core = (value: string) => words(value).replace(corporate, ' ').replace(/\s+/g, ' ').trim();

/** Optimal string alignment distance: insertions, deletions, substitutions and adjacent swaps each cost 1. */
export function editDistance(a: string, b: string) {
  const rows = Array.from({length: a.length + 1}, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

function normalize(security: TradierSecurity): SymbolMatch | null {
  const symbol = String(security.symbol ?? '').trim().toUpperCase().replace('/', '.');
  const type = security.type === 'stock' || security.type === 'etf' ? security.type : null;
  if (!type || !tickerShape.test(symbol)) return null;
  return {symbol, name: String(security.description ?? '').trim() || symbol, exchange: security.exchange?.trim() || null, type};
}

/**
 * Ranks candidates for what the user meant. Lower is better:
 * 0 exact ticker, 1 full company name, 1.5 name prefix, 2 ticker prefix, 2.5 ticker one edit away,
 * 3 name contains the query or ticker two edits away.
 * Candidates that match nothing (distance over 2) are dropped. Ties keep the feed's volume order.
 */
export function rankSymbols(query: string, candidates: TradierSecurity[]): {best: SymbolMatch | null; suggestions: SymbolMatch[]} {
  const upper = query.trim().toUpperCase();
  const name = core(query);
  const seen = new Set<string>();
  const scored: {match: SymbolMatch; score: number; nearMiss: number; order: number}[] = [];
  candidates.forEach((candidate, order) => {
    const match = normalize(candidate);
    if (!match || seen.has(match.symbol)) return;
    seen.add(match.symbol);
    const title = core(match.name);
    const distance = editDistance(match.symbol, upper);
    // Same-length slips (a swapped or wrong letter) rank just ahead of an added or dropped letter.
    const nearMiss = distance <= 2 && distance < upper.length ? 2 + distance / 2 + (match.symbol.length === upper.length ? 0 : .1) : Infinity;
    let score: number;
    if (match.symbol === upper) score = 0;
    else if (name.length >= 2 && title === name) score = 1;
    // A name prefix ("anthrop", "american") is a suggestion, never an automatic open.
    else if (name.length >= 3 && title.startsWith(name)) score = 1.5;
    else if (upper.length >= 2 && match.symbol.startsWith(upper)) score = 2;
    // A one-letter ticker slip (APPL for AAPL) outranks a company name that merely contains the text.
    else score = Math.min(nearMiss, name.length >= 3 && (' ' + title + ' ').includes(' ' + name) ? 3 : Infinity);
    if (!Number.isFinite(score)) return;
    scored.push({match, score, nearMiss, order});
  });
  // Ties go to the ticker closest to what was typed, then to the feed's volume order.
  scored.sort((a, b) => a.score - b.score || Math.min(a.nearMiss, 9) - Math.min(b.nearMiss, 9) || a.order - b.order);
  const top = scored[0];
  // Open without asking only for an exact ticker, or a full company name that one listing alone matches
  // (GOOG and GOOGL both being "Alphabet" means the user picks).
  const unique = top?.score === 0 || (top?.score === 1 && scored.filter(item => item.score === 1).length === 1);
  return {best: top && unique ? top.match : null, suggestions: scored.slice(0, LIMIT).map(item => item.match)};
}

export async function searchSymbols(rawQuery: string | null, feeds: SymbolFeeds, {typeahead = false} = {}): Promise<SymbolSearchResult> {
  const query = String(rawQuery ?? '').trim().replace(/\s+/g, ' ');
  if (!queryShape.test(query)) return {query, available: feeds.tradierConfigured(), best: null, suggestions: []};
  if (!feeds.tradierConfigured()) return {query, available: false, best: null, suggestions: []};
  const upper = query.toUpperCase();
  const looksLikeTicker = tickerShape.test(upper.replace(/\s+/g, ''));
  const unavailable = {query, available: false, best: null, suggestions: []};
  const [byName, bySymbol] = await Promise.all([
    feeds.tradierSearch(query),
    looksLikeTicker ? feeds.tradierLookup(upper) : Promise.resolve([] as TradierSecurity[]),
  ]);
  // A failed request must not read as "no such ticker": the client then accepts what was typed.
  if (byName === null || bySymbol === null) return unavailable;
  let ranked = rankSymbols(query, [...bySymbol, ...byName]);
  // A mistyped ticker (APPL, NVDIA) matches nothing directly: widen to tickers that share its first letters.
  // Only on submit; typeahead stays at two calls per pause to spare the shared Tradier rate limit.
  if (!typeahead && !ranked.best && looksLikeTicker && upper.length >= 2) {
    const prefixes = [...new Set([upper.slice(0, 2), upper.slice(0, 1)])];
    const wider = await Promise.all(prefixes.map(prefix => feeds.tradierLookup(prefix)));
    ranked = rankSymbols(query, [...bySymbol, ...byName, ...wider.flatMap(list => list ?? [])]);
  }
  return {query, available: true, ...ranked};
}
