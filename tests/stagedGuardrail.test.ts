import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {ticketValues} from '../public/components/stagedGuardrail.js';

const expiration = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
const leg = {side: 'sell', kind: 'PUT', strike: 95, limit: 1.25, qty: 1, expiration, bid: 1.2, ask: 1.3, source: 'live'};
const values = (patch: Record<string, unknown>) => ticketValues({symbol: 'ABC', stock: {shares: 0}, legs: [{...leg, ...patch}]});

test('staged tickets carry a normalized quote time only for usable quotes', () => {
  assert.equal(values({quoteAt: '2026-07-06T09:30-04:00'})?.quoteAt, '2026-07-06T13:30:00.000Z');
  assert.equal(values({quoteAt: '2026-07-06T13:30:00Z'})?.quoteAt, '2026-07-06T13:30:00.000Z');
  for (const quoteAt of [undefined, null, '', 'not a time', 1_700_000_000_000]) assert.equal(values({quoteAt})?.quoteAt, '', String(quoteAt));
  const simulated = values({quoteAt: '2026-07-06T13:30:00Z', source: 'simulated'});
  assert.equal(simulated?.bid, '');
  assert.equal(simulated?.quoteAt, '');
});
