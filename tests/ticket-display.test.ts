import assert from 'node:assert/strict';
import {test} from 'node:test';
// @ts-ignore Browser rendering modules.
import {ticketHeader} from '../public/components/strategyHeader.js';
// @ts-ignore Browser rendering modules.
import {priceNegotiator} from '../public/components/priceNegotiator.js';
// @ts-ignore Browser account selector.
import {selectAccount} from '../public/accountState.js';
// @ts-ignore Browser scanner capacity.
import {position} from '../public/scannerPortfolio.js';

// Exercise the real rendering callbacks without emulating layout. Geometry is checked by audit-site.
class ElementStub {
  children: ElementStub[] = [];
  dataset = {};
  style = {};
  type = '';
  value = '';
  textContent = '';
  className = '';
  get firstChild() { return this.children[0]; }
  get valueAsNumber() { return Number(this.value); }
  append(...items: ElementStub[]) { this.children.push(...items); }
  replaceChildren(...items: ElementStub[]) { this.children = items; }
  setAttribute() {}
  oninput() {}
  all(): ElementStub[] { return [this, ...this.children.flatMap(child => child instanceof ElementStub ? child.all() : [])]; }
}
const trade = {ticker:'NVDA', kind:'PUT', expiration:'2027-01-15', dte:26, strike:125, bid:2.27, ask:2.30, spot:135};

test('one price slider on the bar updates the obligation without changing the quoted bid', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>new ElementStub()}});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis,'document',previous);
    else Reflect.deleteProperty(globalThis,'document');
  });
  const ticket = ticketHeader(trade,{power:12500,trades:[],holdings:[]},()=>{});
  assert.match(ticket.label,/SELL TO OPEN · Cash-Secured Put.*NVDA \$125\.00 Put · Jan 15, 2027 \(26 DTE\).*Paper/);
  assert.match(ticket.obligation.textContent,/\$227\.00.*\$12,500\.00.*100 NVDA shares.*\$122\.73/);
  const pricing = priceNegotiator(trade,{price:trade.bid,onPrice:ticket.update});
  const elements: ElementStub[] = pricing.root.all();
  const sliders = elements.filter(e=>e.type==='range');
  assert.equal(sliders.length,1);
  assert.ok(elements.find(e=>e.className==='negotiator-bar')!.children.includes(sliders[0]));
  sliders[0].value='2.29';
  sliders[0].oninput();
  assert.equal(pricing.price,2.29);
  assert.equal(trade.bid,2.27);
  assert.match(ticket.obligation.textContent,/\$229\.00.*\$122\.71/);
  const accounts = [1,2].map(() => ({balances:[{currency:'USD',cash:8000}],positions:[]}));
  assert.match(ticketHeader(trade,selectAccount(accounts),()=>{}).label,/Insufficient Cash/);
  const call = {...trade, kind:'CALL', premium:227};
  const paper = {holdings:[{ticker:'NVDA',shares:150,lockedShares:100,available:0,basis:110}],trades:[]};
  assert.match(ticketHeader(call,paper,()=>{}).label,/Uncovered \/ Naked Call/);
  assert.equal(position(call,[],paper).contracts,0);
  assert.equal(position(call,[],paper).shares,150);
});
