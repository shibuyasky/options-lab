import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Browser ES module
import {createPaperLedger} from '../public/paperLedger.js';
// @ts-ignore Browser ES module
import {paperCycles} from '../public/components/cockpit.js';
// @ts-ignore Browser ES module
import {heldShort} from '../public/paperManagement.js';
// @ts-ignore Browser ES module
import {standing} from '../public/components/tradersBoard.js';
// @ts-ignore Browser ES module
import {actionText, fillText, valueNote} from '../public/components/rankedPortfolio.js';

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

const reload = (book: any) => createPaperLedger(100_000, JSON.parse(JSON.stringify(book.save())));
/** Everything money depends on. Two ways to the same position must agree on all of it, in cents. */
const books = (book: any) => { const {cash, realized, closed, lots} = book.save(), {reserved, holdings} = book.snapshot(); return {cash, realized, closed, lots, reserved, holdings}; };
const later = {contracts: undefined, ask: 1.7, quoteAt: asOf, expiration: '2027-01-08'};

test('buying back part of a put equals never having sold those contracts together', () => {
  const book = createPaperLedger(), twin = createPaperLedger();
  book.record({...put, contracts: 3});
  twin.record({...put, id: 'A', contracts: 2}); twin.record({...put, id: 'B'});
  // A roll first, so each contract carries a loss into its next leg.
  assert.ok(book.close('P1', 2.02, day, {...put, ...later, id: 'P2', bid: 1.61}));
  assert.ok(twin.close('A', 2.02, day, {...put, ...later, id: 'A2', bid: 1.61}));
  // The ledger refuses two rolls into one contract, so the twin's second leg uses another date.
  assert.ok(twin.close('B', 2.02, day, {...put, ...later, id: 'B2', bid: 1.61, expiration: '2027-01-15'}));
  const event = book.close('P2', 1.7, day, undefined, 1);
  assert.deepEqual([event.type, event.amount, event.pnl], ['Closed', 170, -9]);
  assert.ok(twin.close('B2', 1.7, day));
  assert.deepEqual(books(book), books(twin));
  const {trades, journal, reserved} = book.snapshot();
  assert.deepEqual([trades.length, trades[0].id, trades[0].contracts, trades[0].cyclePnl, reserved], [1, 'P2', 2, -13800, 30600]);
  const part = journal.find((t: any) => t.partOf);
  assert.deepEqual([part.id, part.partOf, part.contracts, part.cyclePnl, part.settlement], ['P2.1', 'P2', 1, -6900, event]);
  assert.ok(book.close('P2', 1.7, day)); assert.ok(twin.close('A2', 1.7, day));
  assert.deepEqual(books(book), books(twin));
});

test('buying back part of a call over mixed lots frees the shares reserved last, and a reload changes nothing', () => {
  const start = () => {
    const book = createPaperLedger();
    book.record(put); book.assign('P1', day);          // 100 shares at 153 less 1.33
    book.stock('NVDA', 50, 155.01); book.stock('NVDA', 130, 156.4);
    return book;
  };
  let book = start();
  const twin = start();
  assert.ok(book.record({...call, contracts: 2}));
  assert.ok(twin.record(call)); assert.ok(twin.record({...call, id: 'C2'}));
  book = reload(book); // An account saved before partial closes existed has exactly this shape.
  assert.equal(book.close('C1', .47, day, undefined, 1).pnl, 100);
  assert.ok(twin.close('C2', .47, day));
  assert.deepEqual(books(book), books(twin));
  assert.deepEqual(book.save().lots.map((l: any) => [l.remaining, l.locked, l.carry]), [[100, 100, 0], [50, 0, 5000], [130, 0, 5000]]);
  book = reload(book);
  assert.deepEqual(books(book), books(twin));
  assert.ok(book.record({...call, id: 'C9', strike: 165}), 'the freed shares cover a new call');
  assert.ok(twin.record({...call, id: 'C9', strike: 165}));
  assert.ok(book.assign('C1', day)); assert.ok(twin.assign('C1', day));
  assert.ok(book.close('C9', .47, day)); assert.ok(twin.close('C9', .47, day));
  assert.deepEqual(books(book), books(twin));
  assert.equal(book.stock('NVDA', -180, 160), true); assert.equal(twin.stock('NVDA', -180, 160), true);
  assert.deepEqual(books(book), books(twin));
  assert.equal(book.save().closed, book.save().realized, 'with no shares left every cent of the cycle is closed profit');
});

test('an impossible quantity, or a partial roll, changes nothing', () => {
  const book = createPaperLedger();
  book.record({...put, contracts: 3});
  const before = JSON.stringify(book.save());
  for (const n of [0, -1, 1.5, 4, NaN, Infinity, '1', '']) assert.equal(book.close('P1', .5, day, undefined, n), false, String(n));
  assert.equal(book.close('P1', .5, day, {...put, ...later, id: 'P2', bid: 1.61}, 1), false);
  assert.equal(book.close('P1', 0, '2026-12-19', undefined, 1), false, 'an expired trade settles as a whole');
  assert.equal(JSON.stringify(book.save()), before);
  assert.equal(book.close('P1', .5, day, undefined, 3).amount, 150);
  assert.equal(book.snapshot().trades.length, 0);
  assert.equal(book.snapshot().journal.length, 1, 'closing all of it adds no part');
});

test('only a published rank inside the first ten is called being on the board', () => {
  const me = (status: string, rank: number | null, eligible = true) => standing({status, rank, eligibility: {eligible}});
  assert.equal(me('published', 10), 'You are on the board at #10.');
  assert.equal(me('published', 14), 'Ranked #14. The board shows the first 10.');
  assert.equal(me('cohort_building', null), 'You qualify. The ranking opens at 10 traders.');
  for (const text of [me('published', null), me('cohort_building', 3), me('unavailable', null), me('published', null, false), me('cohort_building', null, false)]) assert.doesNotMatch(text, /on the board/);
  assert.match(me('published', null, false), /do not qualify yet/);
});

test('ranked net liquidity says how old it is, and settlements show no price or fee', () => {
  const note = (netLiqAsOf?: string | null, netLiqEstimated?: boolean, status = 'open') => valueNote({status, netLiqAsOf, netLiqEstimated});
  assert.deepEqual([note('2026-12-21', true), note('2026-12-21', false), note(null, true), note(), note('2026-12-21'), note(null, false), note(null, true, 'not_opened')],
    ['Estimated · as of Dec 21, 2026 close', 'As of Dec 21, 2026 close', 'Based on fill prices', 'Estimated', 'Estimated · as of Dec 21, 2026 close', '', '']);
  const fill = {ticker: 'KO', kind: 'PUT', strike: 60, expiration: '2026-12-18', contracts: 2, price: 0, fee: 0, at: '2026-12-18T21:00:00Z'};
  for (const [type, words] of [['EXPIRE', /^Expired KO .*2 × ended worthless/], ['ASSIGN', /^Assigned KO .*Bought 200 shares at \$60\.00/], ['CALLED', /^Called away KO .*Sold 200 shares/]] as const) {
    const text = fillText({...fill, type}).join(' | ');
    assert.match(text, words); assert.doesNotMatch(text, /\$0\.00|fee/);
  }
  assert.match(fillText({...fill, type: 'STO', price: 1.2, fee: 1.3}).join(' | '), /^STO KO .*2 × \$1\.20 · fee \$1\.30/);
  const event = {ticker: 'KO', date: '2026-12-01', shares: null, cash: null, ratio: null, strikeCut: null};
  assert.match(actionText({...event, type: 'DIVIDEND', shares: 100, cash: 51}).join(' | '), /^KO dividend \| 100 shares · \+\$51\.00 · Dec 1/);
  assert.match(actionText({...event, type: 'SPLIT', ratio: 10}).join(' | '), /^KO split 10 for 1 \| Dec 1/);
  assert.match(actionText({...event, type: 'SPLIT', ratio: null, settledAt: 90}).join(' | '), /^KO settled in cash \| Split or spin-off on Dec 1.* closed at the \$90\.00 close before it$/);
  assert.match(actionText({...event, type: 'ADJUST', strikeCut: null, settledAt: 90}).join(' | '), /Special dividend on Dec 1/);
  assert.match(actionText({...event, type: 'ADJUST', strikeCut: 10}).join(' | '), /^KO strikes lowered by \$10\.00 \| Special dividend · Dec 1/);
});
