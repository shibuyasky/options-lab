import test from 'node:test';
import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser module
import {setupAttention} from '../public/accountAttention.js';

class El {
  hidden = false; offsetWidth = 1; textContent = ''; className = ''; dataset = {}; kids: El[] = []; onclick?: () => void;
  append(...kids: El[]) { this.kids.push(...kids); }
  replaceChildren(...kids: El[]) { this.kids = kids; }
}
const now = Date.parse('2026-12-15T18:00:00Z');
const short = (ticker: string) => ({ticker, strike: 30, expiration: '2026-12-18', kind: 'CALL', entry: 1, contracts: 1});
const state = (...tickers: string[]) => ({accounts: [{}], shorts: tickers.map(short), syncedAt: null, deployed: 0, lots: 0, contracts: 1, complete: true, net: 0, top: null});

function setup(t: TestContext, answer: (ticker: string) => object) {
  t.mock.timers.enable({apis: ['setTimeout', 'Date'], now});
  Object.defineProperty(globalThis, 'document', {configurable: true, value: {hidden: false, createElement: () => new El()}});
  t.after(() => { Reflect.deleteProperty(globalThis, 'document'); });
  const root = new El(), asked: string[] = [];
  const attention = setupAttention(root, async (path: string) => {
    const ticker = new URLSearchParams(path.split('?')[1]).get('symbol')!;
    asked.push(ticker);
    return answer(ticker);
  }, () => {});
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {attention, asked, settle, minute: async () => { t.mock.timers.tick(60000); await settle(); }, alerts: () => root.kids[1].kids};
}
const chain = (ticker: string, dataSource: string, spot = 20) => {
  const at = new Date(Date.now()).toISOString();
  return {symbol: ticker, expiration: '2026-12-18', dataSource, spot, asOf: at, retrievedAt: at, calls: []};
};

test('a delayed chain is asked for once per sync, a live one every minute', async t => {
  const {attention, asked, settle, minute} = setup(t, ticker => chain(ticker, ticker === 'LIVE' ? 'live' : 'delayed'));
  attention.update(state('SLOW', 'LIVE'));
  await settle(); await minute(); await minute();
  assert.deepEqual(asked, ['SLOW', 'LIVE', 'LIVE', 'LIVE']);
  attention.update(state('SLOW'));
  await settle();
  assert.equal(asked.at(-1), 'SLOW', 'a new sync asks again');
  attention.clear();
});

test('a rate limit ends the pass and the next one starts again', async t => {
  let limited = true;
  const {attention, asked, settle, minute} = setup(t, ticker => {
    if (limited) throw Object.assign(new Error('Too many requests'), {status: 429});
    return chain(ticker, 'live');
  });
  attention.update(state('AAA', 'BBB'));
  await settle();
  assert.deepEqual(asked, ['AAA']);
  limited = false;
  await minute();
  assert.deepEqual(asked, ['AAA', 'AAA', 'BBB']);
  attention.clear();
});

test('an alert button is replaced only when its words change, so it keeps focus', async t => {
  let spot = 20;
  const {attention, settle, minute, alerts} = setup(t, ticker => chain(ticker, 'live', spot));
  attention.update(state('LIVE'));
  await settle();
  const [button] = alerts();
  assert.match(button.textContent, /3 DTE → Stats/);
  await minute();
  assert.equal(alerts()[0], button);
  spot = 31;
  await minute();
  assert.notEqual(alerts()[0], button);
  assert.match(alerts()[0].textContent, /ITM/);
  attention.clear();
});
