import assert from 'node:assert/strict';
import {test} from 'node:test';
// @ts-ignore Browser module
import {createPaperLedger,validCallRoll} from '../public/paperLedger.js';

const at = '2026-12-01T15:00:00.000Z';
const trade = (id: string, kind: string, strike: number, bid: number) => ({id, ticker: 'ABC', kind, strike, bid, ask: bid, mark: bid, spot: 100, contracts: 1,
  expiration: '2026-12-18', asOf: at, retrievedAt: at, quoteAt: at, source: 'simulated', multiplier: 100});
const reload = (ledger: ReturnType<typeof createPaperLedger>) => createPaperLedger(100_000, JSON.parse(JSON.stringify(ledger.save())));
const view = (ledger: ReturnType<typeof createPaperLedger>) => {
  const {markMarket, coverLots, market, ...rest} = ledger.snapshot();
  return JSON.parse(JSON.stringify({...rest, market: [...market]}));
};

test('saved Paper trades reload with the same cash, covered shares and history', () => {
  const ledger = createPaperLedger();
  assert.ok(ledger.record(trade('P-1', 'PUT', 95, 2)));
  assert.ok(ledger.assign('P-1', '2026-12-18'));
  assert.ok(ledger.stock('ABC', 50, 101));
  assert.ok(ledger.record(trade('P-2', 'CALL', 105, 1.5)));
  const loaded = reload(ledger);
  assert.deepEqual(view(loaded), view(ledger));
  // The reloaded call still delivers the exact shares it reserved, and the original is untouched.
  assert.equal(loaded.stock('ABC', -100, 101), false, 'covered shares stay locked');
  assert.deepEqual(loaded.assign('P-2', '2026-12-19'), ledger.assign('P-2', '2026-12-19'));
  assert.deepEqual(view(loaded), view(ledger));
  assert.deepEqual(view(reload(loaded)), view(ledger));
});

test('an expired contract settles from the closing price, and never before expiration', () => {
  for (const [kind, price, type, cash] of [['PUT', 96, 'Expired', 100_200], ['PUT', 95, 'Expired', 100_200], ['PUT', 90, 'Assigned', 90_700]] as const) {
    const ledger = createPaperLedger();
    ledger.record(trade('P-1', kind, 95, 2));
    const loaded = reload(ledger);
    assert.equal(loaded.settle('P-1', price, '2026-12-18'), false, 'still trading');
    assert.equal(loaded.close('P-1', 0, '2026-12-18'), false, 'a free buyback is not a trade');
    assert.equal(loaded.settle('P-1', NaN, '2026-12-19'), false);
    const event = loaded.settle('P-1', price, '2026-12-19');
    assert.ok(event);
    assert.equal(event.type, type);
    const account = loaded.snapshot();
    assert.deepEqual([account.cash, account.reserved, account.trades.length], [cash, 0, 0]);
    assert.equal(loaded.settle('P-1', price, '2026-12-20'), false, 'only once');
  }
});

test('expired spreads and long options settle at intrinsic value', () => {
  const position = {key: 'k', ticker: 'ABC', contracts: 1, source: 'simulated', spot: 100, expiration: '2026-12-18', confirmedAt: at};
  for (const [p, price, cash] of [
    [{...position, kind: 'CALL', low: 100, high: 110, cost: 40_000, mark: 40_000, reserve: 0, loss: 40_000}, 106, 100_200],
    [{...position, kind: 'CALL', low: 100, high: 110, cost: 40_000, mark: 40_000, reserve: 0, loss: 40_000}, 150, 100_600],
    [{...position, kind: 'PUT', low: 90, high: 100, cost: -30_000, mark: -30_000, reserve: 100_000, loss: 70_000}, 80, 99_300],
    [{...position, kind: 'PUT', low: 90, high: 100, cost: -30_000, mark: -30_000, reserve: 100_000, loss: 70_000}, 101, 100_300],
    [{...position, kind: 'PUT', long: true, low: 95, cost: 20_000, mark: 20_000, reserve: 0, loss: 20_000}, 97, 99_800],
  ] as const) {
    const saved = createPaperLedger().save();
    const ledger = createPaperLedger(100_000, {...saved, cash: saved.cash - p.cost, spreads: [p]});
    const [open] = ledger.snapshot().spreads;
    assert.equal(ledger.settleSpread(open, price, '2026-12-18'), false);
    assert.ok(ledger.settleSpread(open, price, '2026-12-19'));
    const account = ledger.snapshot();
    assert.deepEqual([account.cash, account.net, account.reserved], [cash, cash, 0]);
  }
});

test('damaged saved trades are refused instead of opened', () => {
  const saved = createPaperLedger().save();
  for (const bad of [{...saved, cash: null}, {...saved, v: 2}, {...saved, journal: [{...trade('P-1', 'CALL', 95, 2), cover: [{lot: 4, count: 100}]}]}]) {
    assert.throws(() => createPaperLedger(100_000, bad));
  }
});

test('expired puts mark the equity close and never displace a later quote', () => {
  for (const newerFirst of [false,true]) {
    const book = createPaperLedger();
    assert.ok(book.record({...trade('p','PUT',100,2),spot:105}));
    const newer = {ticker:'ABC',spot:74,asOf:'2026-12-21T14:31:00Z',retrievedAt:'2026-12-21T14:32:00Z'};
    if (newerFirst) book.snapshot().markMarket(newer);
    else book.snapshot().market.get('ABC').asOf = null;
    assert.ok(book.settle('p',70,'2026-12-21'));
    const saved = reload(book);
    assert.equal(saved.snapshot().net,newerFirst ? 97600 : 97200);
    assert.equal(saved.save().lots[0].entry,10000);
    if (!newerFirst) assert.equal(saved.snapshot().market.get('ABC').asOf,'2026-12-18T21:00:00.000Z');
    saved.snapshot().markMarket(newer);
    assert.equal(saved.snapshot().net,97600);
  }
});

test('call floor requires the full quantity and keeps weighted basis separate', () => {
  const book = createPaperLedger();
  book.stock('ABC',50,10);
  book.stock('ABC',50,20);
  const [h] = book.snapshot().holdings;
  assert.deepEqual([h.coverBasis,h.basis,book.eligibleStrikeFloor('ABC',2)],[20,15,null]);
  assert.equal(book.coverLots('ABC',19,1),null);
  assert.equal(book.coverLots('ABC',20,1).length,2);
});

test('repair entry is allowed but replacement must protect all original entries', () => {
  const book = createPaperLedger();
  for (const k of [98,100]) {
    book.record(trade(String(k),'PUT',k,k-94));
    book.assign(String(k),'2026-12-18');
  }
  const initial = {...trade('c','CALL',96,1),contracts:2,expiration:'2027-01-15'};
  assert.ok(book.record(initial));
  const current=book.snapshot().trades[0];
  const roll=(strike:number)=>book.close('c',1,'2026-12-21',{...initial,strike,id:'r',expiration:'2027-02-19'});
  assert.equal(validCallRoll(current,99),false);
  assert.equal(roll(99),false);
  assert.equal(validCallRoll(current,100),true);
  assert.ok(roll(100));
});
