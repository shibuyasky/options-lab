import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
// @ts-ignore Browser ES module
import {createPaperLedger} from '../public/paperLedger.js';

test('a fresh paper account is $100,000 cash only; puts reserve collateral, calls need shares, open() resets', () => {
  class Element {
    dataset = undefined;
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
    createPaperLedger, node: (tag: string, text: string) => tag === 'option' ? {text} : tag==='section'||tag==='details'?new Element():tag==='button'?{text,dataset:{}}:text, metricGrid: (entries: unknown) => entries,
    dataTable: (title: string, _headers: unknown, rows: unknown) => ({title, rows}),
    number: String, money: String, dateLabel: String, feedback() {}});
  const source = readFileSync(new URL('../public/paperWorkspace.js', import.meta.url), 'utf8');
  const accounts: {cash: number}[] = [];
  context.onAccount = (account: {cash: number}) => accounts.push(account);
  vm.runInContext(source.slice(source.indexOf('const PAPER_STARTING_CASH')).replace('export function', 'function') +
    '\nconst paper = setupPaperWorkspace(onAccount); paper.preview(); paper.open();', context);
  const fresh = JSON.parse(JSON.stringify(accounts[0])); // vm-realm arrays are not deep-equal to this realm's
  assert.deepEqual({net: fresh.net, power: fresh.power, value: fresh.value, pnl: fresh.pnl, delta: fresh.delta, missingBeta: fresh.missingBeta},
    {net: 100_000, power: 100_000, value: 0, pnl: 0, delta: 0, missingBeta: []});
  const filter = elements['paper-ticker'];
  const sell = elements['paper-call'];
  const cash = () => (elements['paper-summary'].children[0] as [string, string][])
    .find(([label]) => label === 'Available cash')![1];
  const ledger = () => JSON.stringify(elements['paper-results'].children);
  assert.equal(cash(), '100000');
  assert.deepEqual(filter.children, [{text:'All holdings',value:''}], 'no seeded holdings');
  assert.match(ledger(), /No shares yet/);
  assert.equal(sell.disabled, true);
  const run = (code: string) => vm.runInContext(code, context);
  assert.equal(run("paper.record({id:1,ticker:'NVDA',kind:'CALL',strike:165,bid:3.45,delta:.25})"), false, 'no shares, no covered call');
  const put = (id: number) => run("paper.record({id:"+id+",ticker:'NVDA',kind:'PUT',strike:150,bid:4,delta:-.25,theta:-.05,expiration:'2027-01-15'})");
  assert.equal(put(2), true);
  assert.equal(put(2), false, 'one fill per id');
  assert.equal(accounts.at(-1)!.cash, 100400);
  assert.equal(cash(), '85400');
  assert.equal(run("paper.snapshot().trades[0].kind"),"PUT");
  assert.deepEqual(JSON.parse(run("JSON.stringify((({power,net,reserved,missingBeta})=>({power,net,reserved,missingBeta}))(paper.snapshot()))")),
    {power: 85_400, net: 100_000, reserved: 15_000, missingBeta: ['NVDA']});
  assert.equal(run("paper.record({id:3,ticker:'SPY',kind:'PUT',strike:900,bid:5,delta:-.2})"), false, 'collateral must cover the strike');
  run('paper.open()');
  assert.equal(cash(), '100000');
  assert.equal(filter.value, '');
});
