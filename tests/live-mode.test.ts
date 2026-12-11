import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/liveMode.js', import.meta.url), 'utf8').replaceAll('export function', 'function');
const healthy = {core: {live: true}, checks: {database: 'ok', encryption: 'ok', snaptrade: 'ok', marketFeed: 'configured'}};
const authenticated = {authenticated: true, mode: 'live', capabilities: {snaptrade: true}};

function harness(session: unknown, health: unknown, connected = true) {
  class Element {
    disabled = false;
    open = false;
    textContent = '';
    dataset = {};
    children: unknown[] = [];
    listeners: Record<string, () => unknown> = {};
    addEventListener(name: string, callback: () => unknown) { this.listeners[name] = callback; }
    append(...children: unknown[]) { this.children.push(...children); }
    replaceChildren() { this.children = []; }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const elements: Record<string, Element> = {};
  const element = (id: string) => elements[id] ??= new Element();
  const calls: string[] = [];
  const storage = new Map();
  const context = vm.createContext({document: {getElementById: element, createElement: () => new Element()},
    sessionStorage: {getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key)},
    options: {readSession: async () => session, readHealth: async () => health,
      readPortfolio: async () => { calls.push('portfolio'); return {connected}; },
      activate: async () => { calls.push('live'); }, signIn: async () => { calls.push('signIn'); },
      connect: async () => { calls.push('connect'); }, paper: () => { calls.push('paper'); }}});
  const controller = vm.runInContext(source + '\nsetupLiveMode(options)', context);
  return {controller, calls, element};
}

test('ready, authenticated and connected users switch directly into Live', async () => {
  const {controller, calls, element} = harness(authenticated, healthy);
  await controller.open();
  assert.deepEqual(calls, ['portfolio', 'live']);
  assert.equal(element('live-drawer').open, false);
  assert.equal(element('mode-live').disabled, false);
});

test('signed out users see setup and can sign in or fall back to Paper', async () => {
  const {controller, calls, element} = harness({authenticated: false}, healthy);
  await controller.open();
  assert.equal(element('live-drawer').open, true);
  assert.equal(element('live-checks').children.length, 4);
  await element('live-connect').listeners.click();
  assert.deepEqual(calls, ['signIn']);
  element('live-paper').listeners.click();
  assert.deepEqual(calls, ['signIn', 'paper']);
  assert.equal(element('live-drawer').open, false);
});

test('authenticated users without a broker can open SnapTrade directly', async () => {
  const {controller, calls, element} = harness(authenticated, healthy, false);
  await controller.open();
  assert.equal(element('live-drawer').open, true);
  await element('live-connect').listeners.click();
  assert.deepEqual(calls, ['portfolio', 'connect']);
});

test('missing keys, failed checks and unavailable diagnostics keep the current workspace', async () => {
  for (const health of [null, {...healthy, core: {live: false}},
    ...['encryption', 'snaptrade', 'marketFeed'].map(key => ({...healthy, checks: {...healthy.checks, [key]: 'unconfigured'}}))]) {
    const {controller, calls, element} = harness(authenticated, health);
    await controller.open();
    assert.deepEqual(calls, []);
    assert.equal(element('live-drawer').open, true);
  }
});

test('Paper selection cancels an in-flight Live switch', async () => {
  const {controller, calls, element} = harness(authenticated, healthy);
  const pending = controller.open();
  element('mode-paper').listeners.click();
  await pending;
  assert.deepEqual(calls, ['paper']);
  assert.equal(element('live-drawer').open, false);
});

test('a configured brokerage can open with the public delayed scanner fallback', async () => {
  const {controller, calls}=harness(authenticated,{...healthy,checks:{...healthy.checks,marketFeed:'public_fallback'}});
  await controller.open();
  assert.ok(calls.includes('portfolio'));
});
