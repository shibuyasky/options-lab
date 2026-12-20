// Drives sign-up, sign-out and the owner's user list against the real API router with the in-memory account store. No database, broker or market calls.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir, readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {chromium} from 'playwright';
import {inspect} from './full-site-qa.mjs';

const ownerCode = 'qa-owner-setup-code', password = 'wayne-manor-1';
for (const key of ['VERCEL', 'DATABASE_URL', 'AUTH_DATABASE_URL', 'APP_DATABASE_URL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'OWNER_EMAILS']) delete process.env[key];
Object.assign(process.env, {OWNER_USERNAMES: 'kevin-qa', OWNER_SIGNUP_CODE: ownerCode});
const {default: handler} = await import('../../api/[...route].ts');
const {pageFrom} = await import('../../src/services/leaderboardStore.ts');
const {sampleSnapshots} = await import('../../src/services/leaderboardRefresh.ts');
const csp = JSON.parse(await readFile('vercel.json', 'utf8')).headers.flatMap(h => h.headers).find(h => h.key === 'Content-Security-Policy').value;
console.info = console.warn = () => {}; // The router logs one line per request.

const root = path.resolve('public'), types = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json'};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), json = body => res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(body));
  if (/^\/api\/(auth|admin|portfolio|brokers|wheel|journal)\b/.test(url.pathname)) return handler(req, res);
  if (url.pathname === '/api/leaderboard') return json(pageFrom(sampleSnapshots(), url.searchParams));
  if (url.pathname === '/api/health') return json({core: {live: false}, checks: {}});
  if (url.pathname.startsWith('/api/market/')) return json({dataSource: 'delayed', bars: [], quotes: (url.searchParams.get('symbols') ?? '').split(',').filter(Boolean)
    .map(symbol => ({symbol, dataSource: 'delayed', price: 55, pctChange: 1, sparkline: [54, 55], asOf: new Date().toISOString(), provider: 'QA fixture'}))});
  try {
    const file = path.resolve(root, '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''));
    if (!file.startsWith(root + path.sep)) throw Error('Outside public/');
    const type = types[path.extname(file)] ?? 'application/octet-stream';
    const data = await readFile(file);
    res.writeHead(200, {'Content-Type': type, ...(type === 'text/html' ? {'Content-Security-Policy': csp} : {})}).end(data);
  } catch { res.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
process.env.APP_ORIGIN = origin;
await mkdir('dist/audit', {recursive: true});
const browser = await chromium.launch({channel: 'chrome', headless: true});
let checks = 0;
const check = (value, message) => { assert.ok(value, message); checks++; };

async function run(width, height, username) {
  const page = await browser.newPage({viewport: {width, height}});
  page.setDefaultTimeout(8000);
  const errors = [], at = width + 'px ';
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const status = async route => (await page.request.get(origin + '/api/' + route)).status();
  const layout = async where => {
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), at + where + ': no sideways scroll');
    check(await page.evaluate(() => {
      const [a, b] = ['#account-controls', '#cc-bell'].map(id => document.querySelector(id).getBoundingClientRect());
      return Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 6;
    }), at + where + ': header controls share one row');
    assert.deepEqual(await page.evaluate(inspect), [], at + where);
    checks++;
    await page.screenshot({path: `dist/audit/accounts-${width}-${where}.png`});
  };
  const pill = page.locator('.user-pill');
  const signOut = async () => {
    await page.click('#account-signout');
    await page.locator('#account-signin').waitFor();
    check(await status('admin/users') === 401 && (await page.request.get(origin + '/api/auth/me').then(r => r.json())).authenticated === false, at + 'sign-out ends the session');
  };
  const fill = async (form, values) => { for (const [name, value] of Object.entries(values)) await page.fill(`#auth-${form} [name=${name}]`, value); };

  const sizes = width > 1000 ? [1920, 1280, 1024, 820, width] : [width];
  const everySize = async where => { for (const size of sizes) { await page.setViewportSize({width: size, height}); await layout(where + '-' + size); } };
  await page.goto(origin + '/');
  await page.locator('#account-create').waitFor();
  await everySize('signed-out');
  await page.click('#account-create');
  await page.click('#auth-register [type=submit]');
  check(await page.locator('#auth-register .field-error:visible').count() === 3, at + 'empty form explains each field');
  await layout('create');
  await page.keyboard.press('Escape');
  check(!await page.locator('#auth-modal').isVisible(), at + 'Esc closes the dialog');
  await page.click('#account-create');
  await page.mouse.click(4, 4);
  check(!await page.locator('#auth-modal').isVisible(), at + 'the backdrop closes the dialog');
  await page.click('#account-create');
  await fill('register', {displayName: 'Bruce', username, password, confirm: password});
  await page.click('#auth-register [type=submit]');
  await pill.waitFor();
  check((await pill.innerText()).includes('Bruce') && !(await pill.innerText()).includes('OWNER'), at + 'header shows Bruce as a member');
  check(await page.locator('[id*=admin]').count() === 0 && !(await page.content()).includes('Users (Owner)'), at + 'no owner elements in the page');
  check(await status('admin/users') === 403, at + 'the user list refuses Bruce');
  for (const route of ['portfolio', 'portfolio/telemetry', 'brokers', 'wheel', 'journal']) check(await status(route) === 401, at + route + ' is closed to Bruce');
  await page.evaluate(() => { location.hash = '#admin-users'; });
  await page.waitForFunction(() => location.hash === '#paper');
  await page.click('#mode-live');
  await page.locator('#live-drawer').waitFor();
  check(/owner account only/.test(await page.locator('#live-setup-status').innerText()) && !await page.locator('#live-connect').isVisible(), at + 'Live explains itself to a member');
  await page.click('#close-live-drawer');
  await page.evaluate(() => { document.querySelector('#manage-watch').click(); });
  await page.fill('#watch-ticker', 'ZZZ');
  await page.evaluate(() => document.querySelector('#watch-edit').requestSubmit());
  const stored = await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('options-watch')));
  check(!stored.includes('options-watch'), at + 'a member never writes the shared watchlist');
  await page.keyboard.press('Escape');
  await everySize('member');
  await signOut();

  if (username === 'bruce') {
    await page.click('#account-create');
    await fill('register', {displayName: 'Kevin', username: 'kevin-qa', password, confirm: password});
    await page.click('#auth-register [type=submit]');
    await page.locator('#auth-register [name=ownerCode]').waitFor();
    check(/reserved for the site owner/.test(await page.locator('#auth-register').innerText()), at + 'a reserved name asks for the setup code');
    await fill('register', {ownerCode});
    await page.click('#auth-register [type=submit]');
  } else {
    await page.click('#account-signin');
    await fill('login', {identifier: 'kevin-qa', password});
    await page.click('#auth-login [type=submit]');
  }
  await page.locator('.owner-badge').waitFor();
  await page.click('#stack-tab-admin');
  const row = page.locator('#stack-admin tbody tr', {hasText: '@' + username}).first();
  await row.waitFor();
  check(page.url().endsWith('#admin-users') && await page.locator('#stack-tab-admin').getAttribute('aria-selected') === 'true', at + 'tab, address and highlight agree');
  const text = await row.innerText(), year = String(new Date().getFullYear());
  check(text.includes('Bruce') && text.split(year).length === 3, at + 'Bruce has joined and last sign-in times');
  const total = Number(await page.locator('#stack-admin dd').first().innerText());
  check(total === await page.locator('#stack-admin tbody tr').count() && total >= 2, at + 'Total Users matches the list');
  check(await page.locator('#stack-admin table').evaluate(e => e.scrollWidth <= e.clientWidth), at + 'the table fits');
  await everySize('users');
  await row.getByRole('button', {name: 'Disable'}).click();
  await row.getByText('Disabled').waitFor();
  check((await page.request.post(origin + '/api/auth/login', {headers: {Origin: origin}, data: {identifier: username, password}})).status() === 403, at + 'a disabled account cannot sign in');
  await page.goto(origin + '/?again=1#admin-users');
  await row.waitFor();
  check(true, at + 'a saved link opens the list for the owner');

  // The same list from the Live sidebar, with a made-up empty brokerage session.
  const live = {'/api/auth/session': {authenticated: true, user: {id: 'fixture', role: 'member'}, mode: 'live', workspace: {state: 'ready'}, capabilities: {paper: true, signIn: false, snaptrade: true}},
    '/api/portfolio': {connected: false, accounts: []}, '/api/wheel': {data: {connected: false, cycles: [], premiumHistory: [], premiumTotals: []}}};
  await page.route('**/api/**', route => {
    const name = new URL(route.request().url()).pathname;
    return /^\/api\/(auth\/me|admin|market|leaderboard)/.test(name) ? route.continue() : route.fulfill({json: live[name] ?? {data: []}});
  });
  await page.goto(origin + '/?live=1');
  await page.locator('#tab-admin').click();
  await page.locator('#panel-admin tbody tr').first().waitFor();
  check(page.url().endsWith('#admin-users') && await page.locator('#stack-tab-admin').isHidden(), at + 'Live shows the list in its sidebar only');
  check(await page.locator('#logout').isHidden() && await page.locator('#account-signout').isVisible(), at + 'one Sign Out button');
  await everySize('live-users');
  await page.click('#tab-portfolio');
  check(!page.url().includes('#admin-users') && await page.locator('#panel-admin').isHidden(), at + 'leaving clears the address');
  await page.unroute('**/api/**');
  await page.goto(origin + '/?out=1');
  await signOut();
  check(await page.locator('[id*=admin]').count() === 0, at + 'owner elements are gone after sign-out');
  // The browser logs the one refusal that asks for the owner setup code.
  assert.deepEqual(errors, username === 'bruce' ? ['Failed to load resource: the server responded with a status of 403 (Forbidden)'] : [], at + 'console errors');
  await page.close();
}
try {
  await run(1440, 900, 'bruce');
  await run(390, 844, 'bruce.m');
  console.log('Accounts', checks, 'checks 0 errors');
} catch (error) {
  console.error('Accounts FAILED after', checks, 'checks:', error.message);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
