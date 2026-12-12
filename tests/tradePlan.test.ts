import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser ES module
import {contractPlan, ticketPlan} from '../public/components/tradePlan.js';

const now = Date.parse('2026-12-14T15:00:00Z');
const row = {strike: 120, expiration: '2026-12-18', dte: 4, bid: 1.96, ask: 1.99, premium: 196, monthly: 7, delta: -0.25, score: 100,
  reasons: [], spot: 140, quoteAt: '2026-12-14T14:59:30Z', provider: 'Robinhood', earningsFlag: null};

test('contract plan lists strike, expiry, quotes, yield, delta, break-even and guardrails', () => {
  const md = contractPlan(row, {side: 'PUT', symbol: 'NVDA', dataSource: 'live', now});
  for (const text of ['### NVDA cash-secured put', '| Strike | $120.00 |', '| Bid / ask | $1.96 / $1.99 |', '| 30-day yield | 7.00% |',
    '| Delta | -0.25 |', '| Break-even | $118.04 (strike − premium) |', 'Quality 100%', 'Robinhood · live · quoted 2026-12-14T14:59:30Z',
    '(4 DTE)', 'Paper planning only']) assert.ok(md.includes(text), text);
  assert.ok(!md.includes('Closing quotes'));
  assert.ok(!/NaN|undefined|null/.test(md));
});

test('closing and simulated quotes are labelled; covered calls break even against cost basis', () => {
  const close = contractPlan({...row, strike: 133, premium: 158, delta: 0.3}, {side: 'CALL', symbol: 'NVDA', dataSource: 'close', costBasis: 150, now});
  assert.ok(close.includes('> Closing quotes, not live.'));
  assert.ok(close.includes('| Break-even | $148.42 (cost basis − premium) |'));
  assert.ok(contractPlan({...row, premium: 158}, {side: 'CALL', symbol: 'NVDA', dataSource: 'simulated', now}).includes('(today’s price − premium)'));
  assert.ok(contractPlan(row, {side: 'PUT', symbol: 'NVDA', dataSource: 'simulated', now}).includes('Simulated practice quotes'));
  const empty = contractPlan({strike: 10, reasons: ['No bid | ask']}, {side: 'PUT', symbol: 'X', now});
  assert.ok(!/NaN|undefined|null/.test(empty), empty);
  assert.ok(empty.includes('No bid ask'), 'pipes cannot break the table');
});

test('ticket plan includes server checks, quote age and cash-secured yield', () => {
  const ticket = {ticker: 'NVDA', strategy: 'cash-secured-put', expiration: '2026-12-18', strike: 120, contracts: 2, limitPrice: 1.96,
    bid: 1.96, ask: 1.99, quoteAt: '2026-12-14T14:58:00Z'};
  const md = ticketPlan(ticket, [{code: 'quote_freshness', status: 'pass'}, {code: 'spread', status: 'warning'}],
    {now, labels: {quote_freshness: 'Quote freshness'}});
  for (const text of ['2× sell to open', '$392.00 total', 'Quote freshness: pass; spread: warning', '(120s before copy)',
    '| Delta | not recorded |', 'on cash reserved', '$118.04 (strike − limit credit)']) assert.ok(md.includes(text), text);
  const call = ticketPlan({...ticket, strategy: 'covered-call', quoteAt: null, bid: null, ask: null}, [], {now});
  for (const text of ['needs the share price', 'no quote time recorded', 'Not reviewed yet', '| Bid / ask | — / — |']) assert.ok(call.includes(text), text);
  assert.ok(!/NaN|undefined|null/.test(call), call);
});
