// Drives sign-up, sign-out and the owner's user list against the real API router with the in-memory account store. No database, broker or market calls.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir, readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {launchAuditBrowser} from './audit-browser.mjs';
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
  if (/^\/api\/(auth|account|admin|portfolio|brokers?|wheel|journal)\b/.test(url.pathname)) return handler(req, res);
  if (url.pathname === '/api/leaderboard') return json(pageFrom(sampleSnapshots(), url.searchParams));
  if (url.pathname === '/api/leaderboard/weeks') return json(pageFrom(sampleSnapshots(), url.searchParams).availableWeeks);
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
const {instance:browser,close:closeBrowser} = await launchAuditBrowser({channel: 'chrome', headless: true});
let checks = 0;
const check = (value, message) => { assert.ok(value, message); checks++; };

async function run(width, height, username) {
  const page = await browser.newPage({viewport: {width, height}});
  page.setDefaultTimeout(8000);
  const errors = [], at = width + 'px ';
  page.on('pageerror', error => errors.push(error.stack));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text() + (message.text().includes('403') ? '' : ' ' + message.location().url)); });
  const status = async route => (await page.request.get(origin + '/api/' + route)).status();
  const layout = async where => {
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), at + where + ': no sideways scroll');
    check(await page.evaluate(() => {
      const [a, b] = [innerWidth<=767?'#menu-trigger':'#account-controls', '#cc-bell'].map(id => document.querySelector(id).getBoundingClientRect());
      return Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 6;
    }), at + where + ': header controls share one row');
    assert.deepEqual(await page.evaluate(inspect), [], at + where);
    checks++;
    await page.screenshot({path: `dist/audit/accounts-${width}-${where}.png`});
  };
  const phone=width<=767;
  const pill = page.locator('.user-pill');
  async function showAccount(){
    if(phone && !await page.locator('#mobile-menu').isVisible()) await page.click('#menu-trigger');
  }
  async function accountAction(id){
    await page.locator(id).waitFor({state:'attached'});
    await showAccount();
    await page.click(id);
  }
  async function menuTab(id){
    const tab=page.locator('#'+id);
    await tab.waitFor({state:'attached'});
    // Desktop tabs attach before the account response reveals the workspace.
    // Let Playwright wait for visibility instead of looking for a phone-only menu.
    if(!phone || await tab.isVisible()) return tab.click();
    await page.click('.mobile-more:visible');
    await page.click('#mobile-menu [data-target="'+id+'"]');
  }
  const signOut = async () => {
    await accountAction('#account-signout');
    await page.locator('#account-signin').waitFor({state:'attached'});
    check(await status('admin/users') === 401 && (await page.request.get(origin + '/api/auth/me').then(r => r.json())).authenticated === false, at + 'sign-out ends the session');
  };
  const fill = async (form, values) => { for (const [name, value] of Object.entries(values)) await page.fill(`#auth-${form} [name=${name}]`, value); };

  const sizes = width > 1000 ? [1920, 1280, 1024, 820, width] : [width];
  const everySize = async where => { for (const size of sizes) { await page.setViewportSize({width: size, height}); await layout(where + '-' + size); } };
  await page.goto(origin + '/');
  await page.locator('#account-create').waitFor({state:'attached'});
  const tabNames = phone?['Paper','Scanner','Builder','Leaders']:['Paper Workspace', 'Options Scanner', 'Strategy Builder', 'Leaderboard'];
  // A visitor's page may not contain the Live workspace, not even hidden.
  const visitorPage = async who => {
    await page.waitForFunction(() => !document.querySelector('[data-account-only]'));
    check(await page.locator('#workspace, #live-drawer, #login, #session-controls, [id*=admin]').count() === 0, at + who + ': no Live workspace or owner elements');
    assert.deepEqual((await page.locator('#stack-tabs [role=tab]:visible').allInnerTexts()).map(text => text.trim()), tabNames);
    check(await page.locator('#account-net').innerText() === '$100,000.00', at + 'the only balance is the practice one');
    assert.deepEqual((await page.locator('body').innerText()).split('\n').filter(line => /Sign in for|Robinhood|Margin Debit|Sync a/i.test(line)), [], at + who + ': no brokerage prompts');
  };
  const everyTab = async who => {
    for (const [id, shown] of [['scanner', '#stack-scanner .scan-workspace'], ['chain', '#option-lab-home'], ['leaderboard', '#stack-leaderboard table'], ['journal', '#paper-journal'], ['paper', '#paper-positions, [data-desk=positions]']]) {
      // Trade Journal has no front tab: it is a Paper Workspace page, reached by #journal.
      if (id === 'journal') await page.evaluate(() => { location.hash = 'journal'; }); else await page.click('#stack-tab-' + id);
      await page.locator(shown).first().waitFor();
      check(await page.locator('#stack-tab-' + (id === 'journal' ? 'paper' : id)).getAttribute('aria-selected') === 'true', at + who + ' ' + id + ' is highlighted');
      if (id === 'journal') check(await page.evaluate(() => { const {top} = document.querySelector('#paper-journal').getBoundingClientRect(); return top >= 0 && (top < innerHeight / 2 || top < innerHeight && scrollY + innerHeight >= document.documentElement.scrollHeight - 1); }), at + who + ': Trade Journal opens at the journal');
      await layout(who + '-tab-' + id);
    }
  };
  // Bruce's Live workspace. The local run has no database, so his session and brokerage answers are fixtures.
  const memberLive = async () => {
    const at2 = at + 'member Live: ', syncedAt = new Date().toISOString(), posts = [];
    const none = {connected: false, syncAvailable: false, accounts: []};
    const linked = {connected: true, syncAvailable: true, usd: {netLiquidity: 4321, buyingPower: 900, putCollateral: 0, unreservedCash: 900, syncedAt, balancesAsOf: syncedAt, positionsAsOf: syncedAt},
      accounts: [{account_id: 'bruce', synced_at: syncedAt, account: {id: 'bruce', name: 'Bruce Broker'}, positions: [{kind: 'stock', ticker: 'AMD', currency: 'USD', quantity: 100, averageCost: 30, marketValue: 3421}],
        balances: [{currency: 'USD', netValue: 4321, cash: 900, buyingPower: 900}]}]};
    let portfolio = none;
    await page.route('**/api/**', route => {
      const name = new URL(route.request().url()).pathname.slice(5), method = route.request().method();
      if (method === 'POST') posts.push(name);
      const json = {'auth/session': {authenticated: true, user: {id: 'bruce', role: 'member'}, mode: 'live', workspace: {state: 'ready'}, capabilities: {paper: true, signIn: false, snaptrade: true}},
        health: {core: {live: true}, checks: {encryption: 'ok', snaptrade: 'ok', marketFeed: 'public_fallback'}}, portfolio, 'portfolio/telemetry': {data: {currencies: [], missingBetaTickers: []}},
        'broker/connect': {redirectUri: 'https://connect.snaptrade.com/qa', status: 'pending_connection'}, 'broker/disconnect': none, 'brokers/sync': linked,
        wheel: {data: {connected: portfolio.connected, cycles: [], premiumHistory: [], premiumTotals: []}}, alerts: {data: {rules: [], history: []}},
        journal: {data: {entries: [], hasMore: false, nextCursor: null, summary: {total: 0, auto: 0, manual: 0, closed: 0, wins: 0, netCents: 0}}},
        'trades/proposals': {data: []}, strategies: {data: []}}[name];
      if (name === 'brokers/sync') portfolio = linked;
      if (name === 'broker/disconnect') portfolio = none;
      return json ? route.fulfill({json}) : route.continue();
    });
    await page.route('https://connect.snaptrade.com/**', route => route.fulfill({contentType: 'text/html', body: '<h1>Portal</h1>'}));
    await page.click('#mode-live');
    await page.locator('#broker-onboarding').waitFor();
    const seen = await page.locator('body').innerText();
    check(await page.locator('#mode-live').getAttribute('aria-pressed') === 'true' && await page.locator('#strip-connect').isVisible() && /Not connected/i.test(seen), at2 + 'asks for a brokerage');
    assert.deepEqual(seen.split('\n').filter(line => /\$0\.00|Synced .* ago|Sync failed|Margin Debit|OWNER|Users \(Owner\)/.test(line)), [], at2 + 'no sync errors or owner data');
    check(await page.locator('[id*=admin]').count() === 0, at2 + 'no Users tab');
    const tabs = await page.locator('.workspace-tabs [role=tab]').evaluateAll(items=>items.map(t=>t.getAttribute('aria-label')||t.textContent.trim()));
    assert.deepEqual(tabs, ['Overview', 'Leaderboard', 'Options Scanner', 'Strategy Builder', 'AI Portfolio Insights', 'Wheel Ledger', 'Trade Guardrails', 'Alerts', 'Journal', 'Backtester']);
    await everySize('member-live');
    for (const tab of ['leaderboard', 'scanner', 'strategy', 'insights', 'wheel', 'ticket', 'alerts', 'journal', 'backtest', 'portfolio']) {
      await menuTab('tab-'+tab);
      await page.locator('#panel-' + tab).waitFor();
      await layout('member-live-' + tab);
    }
    await page.click('#onboard-connect');
    await page.waitForURL('https://connect.snaptrade.com/**');
    check(posts.includes('broker/connect'), at2 + 'Connect Broker opens the portal');
    await page.goto(origin + '/?broker=connected');
    await page.waitForFunction(() => document.querySelector('#broker-tables')?.textContent.includes('AMD'));
    check(posts.includes('brokers/sync') && !page.url().includes('broker='), at2 + 'returning from the portal syncs');
    check(await page.locator('#broker-onboarding').isHidden() && await page.locator('#strip-connect').isHidden() && await page.locator('#account-net').innerText() === '$4,321.00', at2 + 'shows the linked account');
    await layout('member-live-linked');
    await page.click('#disconnect-broker');
    await page.click('#confirm-action');
    await page.locator('#broker-onboarding').waitFor();
    check(posts.includes('broker/disconnect') && !(await page.locator('#workspace').innerText()).includes('AMD') && await page.locator('#account-net').innerText() === '—', at2 + 'Disconnect clears the holdings');
    await page.goto(origin + '/?broker=connected&again=1');
    await page.waitForFunction(() => document.querySelector('#broker-tables')?.textContent.includes('AMD'));
    await page.waitForLoadState('networkidle');
    await page.unroute('**/api/**');
  };
  await visitorPage('visitor');
  // Phones show a shorter line beside the Create Account button.
  check(/create (a free )?account/i.test(await page.locator('#welcome').innerText()), at + 'the welcome banner invites a new visitor');
  await everySize('signed-out');
  await everyTab('visitor');
  await page.click('#mode-live');
  check(await page.locator('#auth-register').isVisible() && /^Create a free account or sign in to unlock Live mode and connect your brokerage\.$/.test(await page.locator('.auth-note').innerText()), at + 'Live asks a visitor to create an account');
  await layout('live-sign-up');
  await page.keyboard.press('Escape');
  check(await page.locator('#mode-paper').getAttribute('aria-pressed') === 'true', at + 'a visitor stays in Paper');
  await page.click('#welcome-create');
  check(await page.locator('.auth-note').isHidden(), at + 'the Live message does not linger');
  check(await page.locator('#auth-register').isVisible(), at + 'the banner opens Create Account');
  await page.keyboard.press('Escape');
  await page.click('#welcome-close');
  await page.reload();
  await page.locator('#account-create').waitFor({state:'attached'});
  check(await page.locator('#welcome').isHidden(), at + 'a dismissed banner stays away');
  await page.evaluate(() => document.querySelector('.watch-item').click());
  await page.waitForRequest(request => request.url().includes('/api/market/chart'), {timeout: 5000}).catch(() => {});
  check(await page.evaluate(() => performance.getEntriesByType('resource').some(entry => entry.name.includes('/api/market/chart'))), at + 'the price chart loads for a visitor');
  await page.click('[data-paper=trade]');
  await page.fill('#paper-symbol', 'AAPL');
  await page.press('#paper-symbol', 'Enter');
  await page.locator('#paper-buy:enabled').waitFor();
  await page.getByRole('button', {name: 'Buy shares', exact: true}).click();
  const cash = () => page.locator('#paper-summary').getAttribute('data-cash');
  await page.waitForFunction(() => document.querySelector('#paper-summary').dataset.cash === '$94,500.00');
  const spent = await cash();
  await accountAction('#account-create');
  await page.click('#auth-register [type=submit]');
  check(await page.locator('#auth-register .field-error:visible').count() === 3, at + 'empty form explains each field');
  await layout('create');
  await page.keyboard.press('Escape');
  check(!await page.locator('#auth-modal').isVisible(), at + 'Esc closes the dialog');
  await accountAction('#account-create');
  await page.mouse.click(4, 4);
  check(!await page.locator('#auth-modal').isVisible(), at + 'the backdrop closes the dialog');
  await accountAction('#account-create');
  await fill('register', {displayName: 'Bruce', username, password, confirm: password});
  await page.click('#auth-register [type=submit]');
  await pill.waitFor({state:'attached'});
  await showAccount();
  check((await pill.innerText()).includes('Bruce') && !(await pill.innerText()).includes('OWNER'), at + 'account shows Bruce as a member');
  if(phone) await page.keyboard.press('Escape');
  check(await page.locator('[id*=admin]').count() === 0 && !(await page.content()).includes('Users (Owner)'), at + 'no owner elements in the page');
  check(await status('admin/users') === 403, at + 'the user list refuses Bruce');
  const own = await page.request.get(origin + '/api/broker/portfolio');
  assert.deepEqual([own.status(), await own.json()], [200, {connected: false, accounts: [], positions: [], netLiquidity: 0, cash: 0, syncedAt: null}]);
  await page.evaluate(() => { location.hash = '#admin-users'; });
  await page.waitForFunction(() => location.hash.startsWith('#paper'));
  check(await page.locator('#mode-live').isVisible() && await page.locator('#mode-paper').getAttribute('aria-pressed') === 'true', at + 'a member starts in Paper with the Live switch');
  check(await cash() === spent, at + 'trades made before signing up move into the account');
  await page.goto(origin + '/?reload=1');
  await pill.waitFor({state:'attached'});
  await page.waitForFunction(cash => document.querySelector('#paper-summary').dataset.cash === cash, spent);
  check(await page.locator('#paper-saved').isVisible() && /saved to your account/i.test(await page.locator('#paper-saved').innerText()), at + 'Paper says trades are saved');
  await everyTab('member');
  await page.evaluate(() => { document.querySelector('#manage-watch').click(); });
  await page.fill('#watch-ticker', 'ZZZ');
  await page.evaluate(() => document.querySelector('#watch-edit').requestSubmit());
  const stored = await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('options-watch')));
  check(!stored.includes('options-watch'), at + 'a member never writes the shared watchlist');
  await page.evaluate(() => document.querySelector('#watch-manager').close()); // Escape may only close the suggestions.
  await everySize('member');
  await memberLive();
  await signOut();
  check(await page.locator('#mode-paper').getAttribute('aria-pressed') === 'true' && await page.locator('#workspace').count() === 0 && !(await page.content()).includes('Bruce Broker'), at + 'sign-out clears Live');
  check(await cash() === '$100,000.00', at + 'the next visitor starts with an empty Paper account');
  await accountAction('#account-signin');
  await fill('login', {identifier: username, password});
  await page.click('#auth-login [type=submit]');
  await pill.waitFor({state:'attached'});
  await page.waitForFunction(cash => document.querySelector('#paper-summary').dataset.cash === cash, spent);
  check(await page.evaluate(() => [...document.querySelectorAll('.watch-item')].some(item => item.textContent.includes('ZZZ'))), at + 'trades and watchlist return after signing in again');
  await signOut();

  if (username === 'bruce') {
    await accountAction('#account-create');
    await fill('register', {displayName: 'Kevin', username: 'kevin-qa', password, confirm: password});
    await page.click('#auth-register [type=submit]');
    await page.locator('#auth-register [name=ownerCode]').waitFor();
    check(/reserved for the site owner/.test(await page.locator('#auth-register').innerText()), at + 'a reserved name asks for the setup code');
    await fill('register', {ownerCode});
    await page.click('#auth-register [type=submit]');
  } else {
    await accountAction('#account-signin');
    await fill('login', {identifier: 'kevin-qa', password});
    await page.click('#auth-login [type=submit]');
  }
  await page.locator('.owner-badge').waitFor({state:'attached'});
  check(await page.locator('#mode-live').isVisible(), at + 'the owner keeps the Live switch');
  await page.waitForFunction(() => document.querySelector('#paper-summary').dataset.cash === '$100,000.00' || document.querySelector('#paper-workspace').hidden);
  await page.locator('#launch-paper:visible').click({timeout: 2000}).catch(() => {}); // The owner may land on the Live sign-in page.
  await menuTab('stack-tab-admin');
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
    return /^\/api\/(auth\/me|account|admin|market|leaderboard)/.test(name) ? route.continue() : route.fulfill({json: live[name] ?? {data: []}});
  });
  await page.goto(origin + '/?live=1');
  await menuTab('tab-admin');
  await page.locator('#panel-admin tbody tr').first().waitFor();
  check(page.url().endsWith('#admin-users') && await page.locator('#stack-tab-admin').isHidden(), at + 'Live shows the list in its sidebar only');
  await showAccount();
  check(await page.locator('#logout').isHidden() && await page.locator('#account-signout').isVisible(), at + 'one Sign Out button');
  if(phone) await page.keyboard.press('Escape');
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
  await run(360, 800, 'bruce.s');
  console.log('Accounts', checks, 'checks 0 errors');
} catch (error) {
  console.error('Accounts FAILED after', checks, 'checks:', error.stack);
  process.exitCode = 1;
} finally {
  await closeBrowser();
  server.close();
}
