// ATM-centered strike window shared by the chain API (?strikes=) and the chain views. Pure: no DOM at import.
export const STRIKE_COUNTS = [10, 20, 30, 40];
const KEY = 'ol-strike-count';
let sessionAll = false; // "All" lasts until reload so chains stay fast by default.

/** Parses 10 | 20 | 30 | 40 | all. Undefined when absent, null when invalid. */
export function parseStrikeLimit(value) {
  if (value == null || value === '') return undefined;
  if (String(value).toLowerCase() === 'all') return 'all';
  const n = Number(value);
  return STRIKE_COUNTS.includes(n) ? n : null;
}

/**
 * N strikes around the one nearest spot: floor(N/2) at or below it, ceil(N/2) above, shifted inward at the chain's edges.
 * Returns the kept strikes (ascending) and the counter metadata.
 */
export function strikeWindow(strikes, spot, limit) {
  const all = [...new Set(strikes.filter(Number.isFinite))].sort((a, b) => a - b);
  let atm = null, at = -1;
  if (all.length && Number.isFinite(spot)) {
    at = 0;
    for (let i = 1; i < all.length; i++) if (Math.abs(all[i] - spot) < Math.abs(all[at] - spot)) at = i;
    atm = all[at];
  }
  let kept = all;
  if (limit !== 'all' && Number.isInteger(limit) && all.length > limit) {
    const middle = at < 0 ? Math.floor(all.length / 2) : at;
    const start = Math.max(0, Math.min(middle - Math.floor(limit / 2) + 1, all.length - limit));
    kept = all.slice(start, start + limit);
  }
  return {strikes: kept, strikeLimit: limit ?? 'all', displayedStrikes: kept.length, totalAvailableStrikes: all.length,
    atmStrike: atm, spotPrice: Number.isFinite(spot) ? spot : null};
}

/** Keeps calls and puts at the window's strikes and adds the metadata. */
export function sliceChain(chain, limit) {
  const window = strikeWindow([...(chain.calls ?? []), ...(chain.puts ?? [])].map(c => c.strike), chain.spot, limit);
  const keep = new Set(window.strikes);
  const {strikes: _strikes, ...meta} = window;
  return {...chain, calls: (chain.calls ?? []).filter(c => keep.has(c.strike)), puts: (chain.puts ?? []).filter(c => keep.has(c.strike)), strikeWindow: meta};
}

/** "20 of 148 · ATM $728" */
export function windowLabel({displayedStrikes, totalAvailableStrikes, atmStrike}) {
  return displayedStrikes + ' of ' + totalAvailableStrikes + (atmStrike === null ? '' : ' · ATM $' + atmStrike.toLocaleString('en-US', {maximumFractionDigits: 2}));
}

/** The user's count: All for this page load, else a saved 10–40, else 10 on phones and 20 on desktop. */
export function preferredStrikeLimit(storage = globalThis.localStorage, mobile = globalThis.matchMedia?.('(max-width: 767px)').matches) {
  if (sessionAll) return 'all';
  let saved;
  try { saved = Number(storage?.getItem(KEY)); } catch { saved = null; }
  return STRIKE_COUNTS.includes(saved) ? saved : mobile ? 10 : 20;
}

export function setStrikeLimit(limit, storage = globalThis.localStorage) {
  sessionAll = limit === 'all';
  if (sessionAll) return;
  try { storage?.setItem(KEY, String(limit)); } catch { /* Private mode: the choice lasts for this page only. */ }
}

/** Segmented "Strikes: 10 20 30 40 All" control. */
export function strikePills(current, onPick, id = 'strike-count') {
  const group = document.createElement('div');
  group.className = 'strike-count';
  group.id = id;
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Strikes shown around the money');
  const label = document.createElement('span');
  label.textContent = 'Strikes:';
  group.append(label);
  for (const value of [...STRIKE_COUNTS, 'all']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = value === 'all' ? 'All' : String(value);
    button.dataset.strikes = String(value);
    button.setAttribute('aria-pressed', String(value === current));
    button.onclick = () => { setStrikeLimit(value); onPick(value); };
    group.append(button);
  }
  return group;
}
