import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

test('paper calls reserve whole lots, credit cash once per sale, and reset independently of live accounts', () => {
  class Element {
    value = '';
    disabled = false;
    children: unknown[] = [];
    listeners = new Map<string, () => void>();
    append(...items: unknown[]) { this.children.push(...items); }
    replaceChildren(...items: unknown[]) { this.children = items; }
    addEventListener(name: string, callback: () => void) { this.listeners.set(name, callback); }
    fire(name: string) { this.listeners.get(name)!(); }
  }
  const ids = ['paper-ticker', 'paper-call', 'paper-status', 'paper-summary', 'paper-results'];
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  const context = vm.createContext({document: {getElementById: (id: string) => elements[id]},
    node: (_tag: string, text: string) => text, metricGrid: (entries: unknown) => entries,
    dataTable: (title: string, _headers: unknown, rows: unknown) => ({title, rows}),
    number: String, money: String, dateLabel: String, feedback() {}});
  const source = readFileSync(new URL('../public/paperWorkspace.js', import.meta.url), 'utf8');
  vm.runInContext(source.slice(source.indexOf('const holdings')).replace('export function', 'function') +
    '\nconst paper = setupPaperWorkspace(); paper.open();', context);
  const filter = elements['paper-ticker'];
  const sell = elements['paper-call'];
  const select = (ticker: string) => { filter.value = ticker; filter.fire('change'); };
  const balance = () => JSON.stringify(elements['paper-summary'].children);
  const ledger = () => JSON.stringify(elements['paper-results'].children);
  assert.deepEqual(filter.children, ['COIN', 'NVDA', 'AAPL', 'SPY', 'TSLA']);
  assert.match(ledger(), /Assigned 100 shares/);
  for (const ticker of ['SPY', 'COIN']) {
    select(ticker);
    assert.equal(sell.disabled, true);
    sell.fire('click');
    assert.match(balance(), /32750/);
  }
  select('NVDA');
  assert.equal(sell.disabled, false);
  sell.fire('click');
  assert.match(balance(), /33095/);
  assert.match(ledger(), /Sold covered call/);
  sell.fire('click');
  assert.equal(sell.disabled, true);
  sell.fire('click');
  assert.match(balance(), /33440/);
  vm.runInContext('paper.open()', context);
  assert.match(balance(), /32750/);
  assert.equal(filter.value, '');
});
