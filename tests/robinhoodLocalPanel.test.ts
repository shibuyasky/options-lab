import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {offersLocalQuotes} from '../src/bootstrap.ts';
import {createMarketDataEngine} from '../src/services/marketDataEngine.ts';
// @ts-ignore Browser ES module
import {check, selected} from '../public/robinhoodLocal.js';

const live = (optionQuotes = false) => ({mode: 'live', capabilities: {optionQuotes}});
const no = async () => false, unexpected = async () => { throw Error('asked the feed for nothing'); };

test('only the owner in Live, without a live server feed, is offered the desktop connector', async () => {
  assert.equal(await offersLocalQuotes(live(), true, true, no), true);
  assert.equal(await offersLocalQuotes(live(), false, true, unexpected), false, 'member');
  assert.equal(await offersLocalQuotes({...live(), mode: 'demo'}, true, true, unexpected), false, 'signed out');
  assert.equal(await offersLocalQuotes(live(), true, false, unexpected), false, 'unregistered address');
  assert.equal(await offersLocalQuotes(live(), true, true, async () => true), false, 'Tradier answers');
  assert.equal(await offersLocalQuotes(live(true), true, true, unexpected), false, 'Alpaca is on for this account');
});

test('Tradier counts as live only with a production key that it accepts', async () => {
  let status = 200, calls = 0;
  const fetcher = (async (url: URL) => {
    assert.equal(url.href, 'https://api.tradier.com/v1/markets/clock');
    calls++;
    return Response.json({clock: {state: 'open'}}, {status});
  }) as unknown as typeof fetch;
  const engine = (env: object) => createMarketDataEngine({env: env as NodeJS.ProcessEnv, fetcher});
  assert.equal(await engine({}).tradierLive(), false);
  assert.equal(await engine({TRADIER_ACCESS_TOKEN: 'key', OPTION_CHAIN_ENVIRONMENT: 'sandbox'}).tradierLive(), false, 'sandbox quotes are delayed');
  assert.equal(calls, 0);
  assert.equal(await engine({TRADIER_ACCESS_TOKEN: 'key'}).tradierLive(), true);
  status = 401;
  assert.equal(await engine({TRADIER_ACCESS_TOKEN: 'key'}).tradierLive(), false, 'a rejected key is not a feed');
});

const kept = new Map(['location', 'sessionStorage', 'navigator', 'fetch'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
let permission: string, reply: (() => Response) | null, probes: number;
const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
beforeEach(() => {
  permission = 'granted'; reply = null; probes = 0;
  const store = new Map<string, string>();
  set('location', {origin: 'https://optionslab-preview.vercel.app'});
  set('sessionStorage', {getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k)});
  set('navigator', {permissions: {query: async ({name}: {name: string}) => {
    assert.equal(name, 'loopback-network');
    if (permission === 'unknown') throw new TypeError('not a valid PermissionName');
    return {state: permission};
  }}});
  set('fetch', async (url: string) => {
    if (url.startsWith('/api/')) return Response.json({binding: 'a'.repeat(64)});
    assert.equal(url, 'http://localhost:49176/status');
    probes++;
    if (!reply) throw new TypeError('Failed to fetch');
    return reply();
  });
});
afterEach(() => { for (const [name, was] of kept) { if (was) Object.defineProperty(globalThis, name, was); else delete (globalThis as Record<string, unknown>)[name]; } });
const answer = (body: object) => { reply = () => Response.json(body); };

test('a running connector with a session is selected without a click', async () => {
  answer({connected: true, expiresAt: Date.now() + 3600_000, expired: false});
  assert.equal(await check(), 'connected');
  assert.equal(selected(), true);
});

test('expiry asks for a reconnect, 15 minutes ahead while quotes still flow', async () => {
  answer({connected: true, expiresAt: Date.now() + 14 * 60_000, expired: false});
  assert.equal(await check(), 'reconnect');
  assert.equal(selected(), true, 'the last minutes still use the connector');
  answer({connected: false, expiresAt: null, expired: true});
  assert.equal(await check(), 'reconnect');
  assert.equal(selected(), false, 'scans go back to the server');
});

test('a stopped or empty connector stays quiet and hands scans back to the server', async t => {
  const errors = t.mock.method(console, 'error', () => {});
  answer({connected: true, expiresAt: Date.now() + 3600_000, expired: false});
  await check();
  reply = null;
  assert.equal(await check(), 'off');
  assert.equal(selected(), false);
  answer({connected: false, expiresAt: null, expired: false});
  assert.equal(await check(), 'idle');
  assert.equal(errors.mock.callCount(), 0);
});

test('a background check never makes Chrome ask for local network access', async () => {
  answer({connected: true, expiresAt: Date.now() + 3600_000});
  for (permission of ['prompt', 'denied', 'unknown']) assert.equal(await check(), 'off', permission);
  set('location', {origin: 'https://example.test'});
  permission = 'granted';
  assert.equal(await check(), 'off', 'unregistered address');
  assert.equal(probes, 0);
});
