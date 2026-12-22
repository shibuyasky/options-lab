import {actions, reconcileWheelCycles as replay} from './ledger.ts';
import type {Cycle, WheelEvent} from './ledger.js';

const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
function validDate(value: string) {
  const time = Date.parse(value);
  return dateOnly.test(value) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** One account per call. Validate at the public boundary and keep journal state private. */
export function reconcileWheelCycles(events: readonly WheelEvent[]): Cycle[] {
  for (const [i, e] of events.entries()) {
    const c = e.contract;
    if (typeof e.id !== 'string' || !e.id.trim() ||
        typeof e.ticker !== 'string' || !e.ticker.trim() || typeof e.currency !== 'string' || !e.currency.trim() ||
        (e.comboId !== undefined && (typeof e.comboId !== 'string' || !e.comboId.trim())) ||
        (e.voided !== undefined && typeof e.voided !== 'boolean') || typeof e.date !== 'string' ||
        !Object.values(actions).includes(e.action) || !Number.isSafeInteger(e.contracts) || e.contracts <= 0 ||
        !Number.isFinite(e.netPremium) || !c || (c.kind !== 'CALL' && c.kind !== 'PUT') ||
        !Number.isSafeInteger(c.multiplier) || c.multiplier <= 0 || !Number.isSafeInteger(c.multiplier * e.contracts) ||
        !Number.isFinite(c.strike) || c.strike <= 0 || !Number.isFinite(c.strike * c.multiplier * e.contracts) ||
        typeof c.expiration !== 'string' || !validDate(c.expiration) ||
        !validDate(e.date.slice(0, 10)) || !(dateOnly.test(e.date) || timestamp.test(e.date)) ||
        !Number.isFinite(Date.parse(e.date))) {
      throw new RangeError('Invalid wheel event at index ' + i);
    }
  }
  return replay(events);
}
