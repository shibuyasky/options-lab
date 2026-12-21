// Strategy Builder choices kept across reloads, per signed-in account (or guest) on this device.
import {userKey} from './userScope.js';

const NAME = 'ol-builder-prefs';
const valid = {
  ticker: v => typeof v === 'string' && /^[A-Z][A-Z0-9.-]{0,14}$/.test(v),
  strategy: v => v === 'cc' || v === 'csp',
  pricingMode: v => v === 'target' || v === 'bid',
  dtePreset: v => Number.isInteger(v) && v > 0 && v <= 400,
};

/** Only well-formed values come back, so a tampered or stale entry can never break the Builder. */
export function readPrefs(storage = globalThis.localStorage, key = userKey(NAME)) {
  let saved;
  try { saved = JSON.parse(storage?.getItem(key) ?? '{}'); } catch { saved = {}; }
  return Object.fromEntries(Object.entries(valid).filter(([name, ok]) => ok(saved?.[name])).map(([name]) => [name, saved[name]]));
}

export function savePrefs(patch, storage = globalThis.localStorage, key = userKey(NAME)) {
  const next = {...readPrefs(storage, key), ...Object.fromEntries(Object.entries(patch).filter(([name, value]) => valid[name]?.(value)))};
  try { storage?.setItem(key, JSON.stringify(next)); } catch { /* Storage can be disabled: the choice lasts for this page. */ }
  return next;
}
