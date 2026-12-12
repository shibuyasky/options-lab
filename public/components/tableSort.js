// Column sorting for ranked contract tables. Sorts on the underlying value, never the formatted text,
// so "$1,250.00" sorts as 1250 and "7.00%" as 7. Missing values always sort last, in both directions.

const missing = value => value === null || value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value));

/** Compare two sort values ascending; numbers numerically, strings (ISO dates) lexically. */
export function compareValues(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

/** Stable sort by `value(row)`. `dir` is 'asc' or 'desc'; missing values stay at the bottom either way. */
export function sortRows(rows, value, dir = 'asc') {
  const sign = dir === 'desc' ? -1 : 1;
  return rows.map((row, index) => ({row, index, key: value(row)})).sort((a, b) => {
    const am = missing(a.key), bm = missing(b.key);
    if (am || bm) return am === bm ? a.index - b.index : am ? 1 : -1;
    return sign * compareValues(a.key, b.key) || a.index - b.index;
  }).map(item => item.row);
}

/** Next sort state for a header click: a new column starts ascending, the same column flips direction. */
export function nextSort(state, key) {
  return state?.key === key ? {key, dir: state.dir === 'asc' ? 'desc' : 'asc'} : {key, dir: 'asc'};
}

export const ariaSort = (state, key) => state?.key !== key ? 'none' : state.dir === 'asc' ? 'ascending' : 'descending';
export const sortGlyph = (state, key) => state?.key !== key ? '↕' : state.dir === 'asc' ? '↑' : '↓';
