import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {createPaperLedger} from '../public/paperLedger.js';
// @ts-ignore Browser ES module
import {paperCycles} from '../public/components/cockpit.js';
// @ts-ignore Browser ES module
import {heldShort} from '../public/paperManagement.js';

const now = Date.parse('2026-12-14T16:00:00Z'), asOf = '2026-12-14T15:59:50Z', day = '2026-12-14';
const put = {id: 'P1', ticker: 'NVDA', kind: 'PUT', strike: 153, bid: 1.33, spot: 158.75, contracts: 1, asOf, retrievedAt: asOf, expiration: '2026-12-18'};
const call = {...put, id: 'C1', kind: 'CALL', strike: 164, bid: 1.47};
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, actual + ' is not ' + expected);
const one = (book: any, mark: (t: any) => number | null = () => null) => paperCycles(book.snapshot(), mark, now).open[0];

test('lifecycle follows put, assignment and call with this cycle\'s premium', () => {
  const book = createPaperLedger();
  book.record(put);
  let cycle = one(book, () => 2);
  assert.deepEqual([cycle.stage, cycle.original], [0, 153]);
  near(cycle.premium, 133); near(cycle.breakeven, 151.67); near(cycle.unrealized, -67);
  book.assign('P1', day);
  cycle = one(book);
  assert.equal(cycle.stage, 1);
  near(cycle.breakeven, 151.67); near(cycle.unrealized, 575);
  assert.ok(book.record(call));
  cycle = one(book, () => 1);
  assert.deepEqual([cycle.stage, cycle.original], [2, 153]);
  near(cycle.premium, 280); near(cycle.breakeven, 150.2); near(cycle.unrealized, 622);
  assert.equal(one(book).unrealized, null, 'an option without a mark is unknown, not zero');
  assert.equal(paperCycles(book.snapshot(), () => 1, now + 864e5).open[0].unrealized, null, 'an old stock price is unknown');
  assert.ok(book.close('C1', .47, day));
  cycle = one(book);
  assert.equal(cycle.stage, 1);
  near(cycle.premium, 233); near(cycle.breakeven, 150.67);
});

test('a rolled put keeps the loss of the leg it replaced', () => {
  const book = createPaperLedger();
  book.record(put);
  assert.ok(book.close('P1', 2, day, {...put, id: 'P2', strike: 150, bid: 2.5, ask: 2.6, quoteAt: asOf, expiration: '2026-12-31'}));
  const cycle = one(book), held = book.snapshot().trades[0];
  near(cycle.premium, 183); near(cycle.breakeven, 148.17);
  near(heldShort(held, {ask: 2.6, dte: 17}).netPremiumPerShare, 1.83);
});

test('a finished ticker reports the premium it kept', () => {
  const book = createPaperLedger();
  book.record(put);
  book.close('P1', .47, day);
  const {open, closed} = paperCycles(book.snapshot(), () => null, now);
  assert.equal(open.length, 0);
  assert.equal(closed[0].stage, 3);
  near(closed[0].premium, 86);
});

test('a held call hands the roll optimizer its lot prices and all premium of the cycle', () => {
  const book = createPaperLedger();
  book.record({...put, contracts: 2});
  book.assign('P1', day);
  book.record({...call, id: 'C1'});
  book.close('C1', .47, day); // $100 carried on 200 shares
  assert.ok(book.record({...call, id: 'C2', bid: 1}));
  const held = heldShort(book.snapshot().trades[0], {ask: .8, dte: 4});
  assert.deepEqual(held.lockedLotEntries, [153]);
  near(held.netPremiumPerShare, 2.83); // 1.00 + 1.33 + 0.50
});
