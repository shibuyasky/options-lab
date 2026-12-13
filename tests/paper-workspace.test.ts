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
  const accounts: {cash: number}[] = [];
  context.onAccount = (account: {cash: number}) => accounts.push(account);
  vm.runInContext(source.slice(source.indexOf('const PAPER_STARTING_CASH')).replace('export function', 'function') +
    '\nconst paper = setupPaperWorkspace(onAccount); paper.preview(); paper.open();', context);
  assert.equal(accounts[0].cash, 100_000);
  const filter = elements['paper-ticker'];
  const sell = elements['paper-call'];
  const select = (ticker: string) => { filter.value = ticker; filter.fire('change'); };
  const cash = () => (elements['paper-summary'].children[0] as [string, string][])
    .find(([label]) => label === 'Paper cash')![1];
  const ledger = () => JSON.stringify(elements['paper-results'].children);
  assert.equal(cash(), '100000');
  assert.deepEqual(filter.children, ['COIN', 'NVDA', 'AAPL', 'SPY', 'TSLA']);
  assert.match(ledger(), /Assigned 100 shares/);
  for (const ticker of ['SPY', 'COIN']) {
    select(ticker);
    assert.equal(sell.disabled, true);
    assert.equal(vm.runInContext("paper.record({ticker:'"+ticker+"',kind:'CALL',strike:610,bid:3})",context),false);
    assert.equal(cash(), '100000');
  }
  select('NVDA');
  assert.equal(sell.disabled, false);
  const record = (id:number) => vm.runInContext("paper.record({id:"+id+",ticker:'NVDA',kind:'CALL',strike:165,bid:3.45,delta:.25,expiration:'2027-01-15'})",context);
  assert.equal(record(1),true);
  assert.equal(record(1),false);
  assert.equal(cash(), '100345');
  assert.match(ledger(), /Sold covered call/);
  assert.equal(record(2),true);
  assert.equal(sell.disabled, true);
  assert.equal(record(3),false);
  assert.equal(cash(), '100690');
  assert.equal(vm.runInContext("paper.record({id:4,ticker:'NVDA',kind:'PUT',strike:150,bid:4,delta:-.25})",context),true);
  assert.equal(vm.runInContext('paper.snapshot().power',context),86090);
  assert.equal(vm.runInContext('paper.snapshot().net.toFixed(2)',context),'235434.40');
  vm.runInContext('paper.open()', context);
  assert.equal(cash(), '100000');
  assert.equal(filter.value, '');
});
