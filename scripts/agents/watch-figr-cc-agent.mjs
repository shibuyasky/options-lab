// Watchable browser agent: finds a Figure (FIGR) covered call in Options Lab the way a trader would, and audits each step.
//   npm run agent:watch-figr                     this checkout, real FIGR quotes, made-up margin account
//   npm run agent:watch-figr -- --url https://…  a deployed Preview. You sign in yourself in the window; the agent waits.
// Flags: --headed | --headless, --slowmo <ms>, --url <origin>, --label <report section>
// It only reads, filters and opens drawers. It never submits a ticket. The repository is public, so real balances stay out of the report.
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {parseArgs} from 'node:util';

const {values: flags} = parseArgs({options: {headed: {type: 'boolean'}, headless: {type: 'boolean'}, slowmo: {type: 'string'}, url: {type: 'string'}, label: {type: 'string', default: 'Latest run'}}});
const headed = Boolean(flags.headed) && !flags.headless, slowMo = Number(flags.slowmo ?? (headed ? 550 : 0));
if (!Number.isFinite(slowMo) || slowMo < 0) throw Error('--slowmo takes milliseconds');
const target = flags.url ? new URL(flags.url) : null;
if (target && target.protocol !== 'https:' && target.hostname !== 'localhost' && target.hostname !== '127.0.0.1') throw Error('--url must be https or localhost');
const REPORT = 'docs/obsidian/research/figr-visual-agent-audit.md', SHOTS = 'dist/audit/figr-agent', STEPS = 13;
const shotDir = path.posix.join(SHOTS, flags.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'));

/** Serves public/ with the production CSP, real market data from the app's own engine, and a made-up margin account. */
async function localApp() {
  const {marketDataEngine} = await import('../../src/services/marketDataEngine.ts');
  const {equityTape} = await import('../../src/services/equityTape.ts');
  const {chartQuery, equityChart} = await import('../../src/services/equityChart.ts');
  const {syncedUsd} = await import('../../src/services/portfolioAnalytics.ts');
  const csp = JSON.parse(await readFile('vercel.json', 'utf8')).headers.flatMap(h => h.headers).find(h => h.key === 'Content-Security-Policy').value;
  const at = new Date().toISOString(), dataFreshness = {balancesAsOf: at, positionsAsOf: at};
  const account = (id, name, number, cash, netValue, positions = []) => ({account_id: id, synced_at: at, account: {id, name, number, dataFreshness}, positions,
    balances: [{currency: 'USD', netValue, cash, buyingPower: Math.max(0, cash)}]});
  // A margin debit, no free 100-share lot, a small second account, and one whose balances the broker has not timed.
  const accounts = [account('margin', 'Sample Margin', '****0001', -5250.25, 6100.5, [{kind: 'equity', ticker: 'FIGR', currency: 'USD', quantity: 40, averageCost: 25, marketValue: 1200}]),
    account('cash', 'Sample Cash', '****0002', 12.5, 12.5), {...account('pending', 'Sample Pending', '****0003', 5, 5), account: {id: 'pending', name: 'Sample Pending', number: '****0003', dataFreshness: {balancesAsOf: null, positionsAsOf: null}}}];
  const portfolio = {connected: true, accounts, usd: syncedUsd(accounts)};
  const handle = async (route, q) => {
    switch (route) {
      case 'auth/session': return {authenticated: true, user: {id: 'sample', role: 'member'}, mode: 'live', workspace: {state: 'ready'}, capabilities: {paper: true, signIn: false, snaptrade: true}};
      case 'portfolio': case 'brokers/sync': return portfolio;
      case 'portfolio/telemetry': return {data: {currencies: [], missingBetaTickers: []}};
      case 'wheel': return {data: {connected: true, premiumHistory: [], premiumTotals: [], cycles: []}};
      case 'alerts': return {data: {rules: [], history: []}};
      case 'alerts/status': return {data: {channels: {email: false, push: false, webhook: false}, background: {cronSecret: false, tickers: false}}};
      case 'journal': return {data: {entries: [], hasMore: false, nextCursor: null, summary: {total: 0, auto: 0, manual: 0, closed: 0, wins: 0, netCents: 0}}};
      case 'strategies': case 'trades/proposals': return {data: []};
      case 'quotes/robinhood/status': return {binding: 'a'.repeat(64)};
      case 'market/tape': return equityTape([...new Set((q.get('symbols') ?? '').split(',').filter(Boolean))]);
      case 'market/symbols': return marketDataEngine.symbols(q.get('q'), q.get('mode') === 'typeahead');
      case 'market/overview': return marketDataEngine.overview(q.get('symbols'), undefined, q.get('includeClosed') === 'true');
      case 'market/chart': { const query = chartQuery(q); return query && await equityChart(query.symbol, query.interval, query.range); }
      case 'market/chain': {
        const chain = await marketDataEngine.chain(q.get('symbol'), q.get('expiration'), q.get('includeClosed') === 'true');
        return q.get('marketOnly') === 'true' && chain.dataSource === 'simulated' ? null : chain;
      }
      default: return null;
    }
  };
  const root = path.resolve('public'), types = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2'};
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) {
        const body = await handle(url.pathname.slice(5), url.searchParams);
        res.writeHead(body ? 200 : 503, {'Content-Type': 'application/json'}).end(JSON.stringify(body ?? {error: 'Unavailable for ' + url.pathname}));
        return;
      }
      const file = path.resolve(root, '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''));
      if (!file.startsWith(root + path.sep)) throw Error('Outside public/');
      const data = await readFile(file), type = types[path.extname(file)] ?? 'application/octet-stream';
      res.writeHead(200, {'Content-Type': type, ...(type === 'text/html' ? {'Content-Security-Policy': csp} : {})}).end(data);
    } catch (error) {
      if (!res.headersSent) res.writeHead(url.pathname.startsWith('/api/') ? 503 : 404, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: error.message}));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {origin: 'http://127.0.0.1:' + server.address().port, close: () => server.close()};
}

/** Runs inside the page, on the app's own origin only. Styles go through the CSSOM, which the production CSP allows. */
function installHud(origin) {
  if (location.origin !== origin || window.top !== window) return;
  const style = (element, rules) => { Object.assign(element.style, rules); return element; };
  const mount = () => {
    if (window.__optionsLabAgentHud) return;
    // A popover sits in the top layer, so modal drawers do not hide the cursor.
    const layer = style(document.createElement('div'), {position: 'fixed', inset: '0', width: '100%', height: '100%', margin: '0', padding: '0', border: '0', background: 'none', overflow: 'hidden', pointerEvents: 'none'});
    layer.popover = 'manual';
    layer.setAttribute('aria-hidden', 'true');
    layer.dataset.agentHud = '';
    const dot = style(document.createElement('div'), {position: 'absolute', left: '-11px', top: '-11px', width: '22px', height: '22px', borderRadius: '50%', background: 'radial-gradient(circle, #ecfdf5 0 22%, #34d399 45%, #10b98188 100%)', boxShadow: '0 0 18px 6px #34d399aa', transform: 'translate(720px,450px)', transition: 'transform 520ms cubic-bezier(.3,.7,.2,1)'});
    const pill = style(document.createElement('div'), {position: 'absolute', left: '16px', bottom: '16px', maxWidth: '30rem', padding: '10px 16px', borderRadius: '16px', background: '#04120eee', border: '1px solid #34d399', boxShadow: '0 8px 28px #000a', color: '#ecfdf5', font: '500 14px/1.45 Inter, system-ui, sans-serif'});
    layer.append(pill, dot);
    document.documentElement.append(layer);
    const raise = () => { if (layer.matches(':popover-open')) layer.hidePopover(); layer.showPopover(); };
    raise();
    window.__optionsLabAgentHud = {
      say(step, text, issues) {
        const head = document.createElement('strong');
        head.textContent = step + '  ·  Issues found: ' + issues;
        style(head, {display: 'block', fontWeight: '600', color: issues ? '#fcd34d' : '#6ee7b7'});
        pill.replaceChildren(head, text);
        raise();
      },
      glide(x, y) { raise(); dot.style.transform = 'translate(' + x + 'px,' + y + 'px)'; },
      ripple(x, y) {
        const ring = style(document.createElement('div'), {position: 'absolute', left: x - 24 + 'px', top: y - 24 + 'px', width: '48px', height: '48px', borderRadius: '50%', border: '3px solid #34d399'});
        layer.append(ring);
        ring.animate([{transform: 'scale(.2)', opacity: 1}, {transform: 'scale(1.7)', opacity: 0}], {duration: 650, easing: 'ease-out'}).onfinish = () => ring.remove();
      },
    };
  };
  if (document.body) mount(); else addEventListener('DOMContentLoaded', mount);
}

/** Text under WCAG AA (4.5:1, or 3:1 when large) inside `selector`. Runs in the page. Gradients fall back to the colour behind them. */
function lowContrast(selector) {
  const parse = text => { const p = text.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return [p[0], p[1], p[2], p[3] ?? 1]; };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const luminance = color => { const [r, g, b] = color.map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const out = new Set();
  for (const element of document.querySelectorAll(selector + ', ' + selector + ' *')) {
    if (!element.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}) || !element.getClientRects().length || ![...element.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue;
    if (element.closest(':disabled, .sr-only, option')) continue; // WCAG exempts disabled controls.
    const chain = [];
    for (let e = element; e; e = e.parentElement) chain.push(e);
    let back = [8, 14, 22, 1], opacity = 1;
    for (const e of chain.reverse()) { const s = getComputedStyle(e); back = over(parse(s.backgroundColor), back); opacity *= Number(s.opacity); }
    const s = getComputedStyle(element), ink = parse(s.color), size = parseFloat(s.fontSize);
    ink[3] *= opacity;
    const [a, b] = [luminance(over(ink, back)), luminance(back)].sort((x, y) => y - x), ratio = (a + .05) / (b + .05);
    if (ratio < (size >= 24 || size >= 18.66 && Number(s.fontWeight) >= 700 ? 3 : 4.5)) out.add(ratio.toFixed(2) + ':1 "' + element.textContent.trim().slice(0, 50) + '"');
  }
  return [...out];
}

const checks = [], shots = [], facts = [];
let step = 0, title = '', page;
const issues = () => checks.filter(check => !check.pass).length;
/** Headed runs pause so a person can follow. Headless runs wait only on page conditions. */
const breathe = ms => headed ? wait(ms) : null;
const hud = (method, ...args) => page?.evaluate(([m, a]) => window.__optionsLabAgentHud?.[m](...a), [method, args]).catch(() => {});
async function say(text, quiet = false) { if (!quiet) console.log('  ' + text); await hud('say', 'Step ' + step + '/' + STEPS, text, issues()); }
async function begin(text) { title = text; step++; console.log('Step ' + step + '/' + STEPS + ' · ' + text); await hud('say', 'Step ' + step + '/' + STEPS, text, issues()); }
/** Text read from the page can hold a real balance, position or account name. A signed-in run prints it here and keeps it out of the public report. */
const pageText = text => ({pageText: String(text)});
/** `detail` is written to a public file. Wrap anything that quotes the page in pageText(). */
function check(name, pass, detail = '') {
  const quoted = detail?.pageText, recorded = quoted === undefined ? detail : target && quoted ? 'shown in the terminal only' : quoted;
  detail = quoted ?? detail;
  checks.push({step, title, name, pass: Boolean(pass), detail: String(recorded).replace(/[|\n]+/g, ' ').slice(0, 400), at: new Date().toISOString()});
  console.log('    ' + (pass ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' · ' + detail : ''));
}
async function glide(locator) {
  await locator.waitFor({state: 'visible', timeout: 15000});
  const inView = await locator.evaluate(e => { const r = e.getBoundingClientRect(), header = document.querySelector('.terminal-header')?.getBoundingClientRect().bottom ?? 0; return (e.closest('dialog') || e.closest('.terminal-header') || r.top >= header) && r.bottom <= innerHeight; });
  if (!inView) { await locator.evaluate((e, smooth) => e.scrollIntoView({block: 'center', behavior: smooth ? 'smooth' : 'instant'}), headed); await breathe(600); }
  const box = await locator.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await hud('glide', x, y);
  await page.mouse.move(x, y, {steps: headed ? 18 : 1});
  await breathe(540);
  return [x, y];
}
async function click(locator, text) {
  await say(text);
  await hud('ripple', ...await glide(locator));
  await locator.click();
  await say(text, true); // A drawer that just opened covers the overlay, so raise it again.
  await breathe(350);
}
async function shot(name) {
  const file = path.posix.join(shotDir, String(step).padStart(2, '0') + '-' + name + '.png');
  await page.screenshot({path: file});
  shots.push(file);
}
/** How far the Top Pick cards and the table start fall below the fold, with the page scrolled to the top. */
const fold = () => page.evaluate(() => {
  scrollTo({top: 0, behavior: 'instant'});
  const bottom = selector => Math.max(...[...document.querySelectorAll('#csp-workspace ' + selector)].map(e => Math.round(e.getBoundingClientRect().bottom)));
  return {height: innerHeight, cards: bottom('.scan-card'), head: bottom('.scan-table thead')};
});

const app = target ? null : await localApp(), origin = target?.origin ?? app.origin;
await mkdir(shotDir, {recursive: true});
let context, browser;
const browserPath = process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {channel: 'chrome'};
const started = new Date(), options = {...browserPath, headless: !headed, slowMo, args: ['--window-size=1456,1010', '--window-position=0,0'], ignoreDefaultArgs: ['--enable-automation']};
const view = {viewport: {width: 1440, height: 900}, colorScheme: 'dark'};
try {
  // A deployed run keeps its own profile outside the repository, so one sign-in lasts between runs. It never reads your normal Chrome profile.
  if (target) context = await chromium.launchPersistentContext(path.join(homedir(), '.options-lab-agent'), {...options, ...view});
  else { browser = await chromium.launch(options); context = await browser.newContext(view); }
  await context.addInitScript(installHud, origin);
  page = context.pages()[0] ?? await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', error => consoleErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && page.url().startsWith(origin)) consoleErrors.push(message.text() + ' ' + (URL.canParse(message.location().url) ? new URL(message.location().url).pathname : '')); });
  const scanner = page.locator('#csp-workspace'), cards = scanner.locator('.scan-card'), drawer = page.locator('dialog.scan-review[open]');

  await begin('Open Options Lab and the Options Scanner');
  await page.goto(origin + '/');
  const ready = () => page.locator('#workspace').waitFor({state: 'visible', timeout: headed && target ? 300000 : 20000});
  if (target && headed) console.log('  If a sign-in page appears, sign in yourself in that window. Waiting up to 5 minutes.');
  await ready().catch(() => { throw Error('The signed-in workspace did not open. The Options Scanner needs sign-in: run headed with --url, sign in once in the window, then rerun.'); });
  await click(page.locator('#tab-scanner'), 'Opening the Options Scanner');
  await page.waitForFunction(() => !document.querySelector('#account-net').textContent.includes('—') && document.querySelector('[data-scan=account]').value, null, {timeout: 20000})
    .catch(() => check('Synced accounts loaded', false, 'No synced USD balance appeared within 20 s'));
  const frame = await page.evaluate(() => ({w: innerWidth, h: innerHeight, over: document.documentElement.scrollWidth - innerWidth, heading: document.querySelector('#scanner-heading').getBoundingClientRect().top, header: document.querySelector('.terminal-header').getBoundingClientRect().bottom}));
  check('Viewport is 1440×900', frame.w === 1440 && frame.h === 900, frame.w + '×' + frame.h);
  check('No sideways page scroll', frame.over <= 0, frame.over + ' px');
  check('Scanner heading is clear of the sticky header', frame.heading >= frame.header - 1 && frame.heading < frame.h);
  await shot('scanner');

  await begin('Compare header and Scanner balances, and the notification bell');
  await glide(page.locator('#account-net'));
  const money = await page.evaluate(() => {
    const options = [...document.querySelectorAll('[data-scan=account] option')].filter(o => o.value).map(o => o.textContent), net = text => text.match(/Net (-?\$[\d,.]+)/)?.[1];
    const all = options.find(text => text.startsWith('All Synced Accounts')) ?? options[0] ?? '', scanner = document.querySelector('#csp-workspace'), bell = document.querySelector('#cc-bell'), icon = bell.querySelector('svg').getBoundingClientRect(), box = bell.getBoundingClientRect();
    const pending = document.querySelector('#broker-status')?.textContent.startsWith('Totals exclude');
    return {accounts: options.length, equal: document.querySelector('#account-net').textContent === net(all), pending, negative: /Cash:? -\$/.test(document.body.innerText) || options.some(text => /Cash -\$/.test(text)),
      debit: options.some(text => /Margin Debit \$[\d,.]+ · Available Cash \$/.test(text)), repeated: [...scanner.querySelectorAll('dt')].filter(e => e.checkVisibility() && /Net Liquidity|Available Cash/.test(e.textContent)).length,
      bell: {box: Math.round(box.width) + '×' + Math.round(box.height), icon: Math.round(icon.width) + '×' + Math.round(icon.height), ok: box.height >= 36 && icon.width >= 18 && icon.height >= 18, frame: getComputedStyle(bell).borderTopColor, radius: parseFloat(getComputedStyle(bell).borderTopLeftRadius)}};
  });
  check('Header and Scanner total show the same net liquidity', money.equal, pageText(money.accounts + ' account choices' + (money.pending ? ', one excluded from totals' : '')));
  check('Negative cash is never shown as "Cash -$…"', !money.negative);
  if (!target) check('A margin account shows Margin Debit and Available Cash', money.debit);
  check('Net liquidity and cash are not repeated in a Scanner strip', money.repeated === 0, money.repeated + ' repeated metrics');
  await glide(page.locator('#cc-bell'));
  check('Notification bell is a framed pill of readable size', money.bell.ok && money.bell.radius >= 16, 'button ' + money.bell.box + ', icon ' + money.bell.icon + ', radius ' + money.bell.radius + 'px');

  await begin('Search "figre" and pick Figure');
  while (await scanner.locator('.ticker-chip').count()) await click(scanner.locator('.ticker-chip').first(), 'Clearing an old ticker');
  const search = scanner.locator('.scan-tickers input');
  await click(search, 'Typing "figre" to test fuzzy ticker search…');
  await search.fill('');
  await search.pressSequentially('figre', {delay: 120});
  const suggestion = scanner.locator('.ticker-suggest [role=option]').filter({hasText: 'FIGR'}).first();
  await suggestion.waitFor({state: 'visible', timeout: 10000});
  check('"figre" suggests FIGR, Figure Technology Solutions', /FIGR[^]*Figure Technology Solutions/.test(await suggestion.textContent()), await suggestion.textContent());
  await shot('autocomplete');
  await breathe(1000);
  await click(suggestion, 'Choosing FIGR · Figure Technology Solutions');
  check('FIGR chip added', await scanner.locator('.ticker-chip').allTextContents().then(list => list.join() === 'FIGR ×'));

  await begin('Choose Covered Calls and check the default filters');
  await click(scanner.locator('[data-value=CALL]'), 'Selecting Covered Calls');
  const delta = scanner.locator('[data-filter=maxDelta]'), pressed = () => scanner.locator('.scan-pills [aria-pressed=true]').allTextContents();
  await glide(delta);
  check('Max absolute delta defaults to 0.4', await delta.inputValue() === '0.4', await delta.inputValue());
  const active = await pressed();
  check('Income (≤ 0.40Δ) is highlighted', active.some(text => text.startsWith('Income')), active.join(', '));
  check('An expiration preset is highlighted', active.some(text => /Monthly|Sweet Spot/.test(text)), active.join(', '));

  await begin('Scan real FIGR contracts');
  await click(scanner.locator('.scan-form > .button-primary'), 'Scanning FIGR covered calls…');
  await page.waitForFunction(() => /Scan complete|Partial scan|Scan failed|No listed|limit reached/.test(document.querySelector('#csp-workspace .scan-status').textContent), null, {timeout: 120000});
  const status = await scanner.locator('.scan-status').textContent(), summary = await scanner.locator('.scan-summary p').first().textContent().catch(() => '');
  const matches = Number(summary.match(/([\d,]+) match(?:es)? of [1-9]/)?.[1].replaceAll(',', ''));
  check('FIGR contracts loaded', /Scan complete/.test(status) && Number.isFinite(matches), pageText(status + ' ' + summary));
  facts.push(['Scan result', summary.match(/\d+ match(es)? of \d+ · [^·]+ · [^·]+ ET/)?.[0] ?? summary]);
  if (matches === 0) {
    const diagnosis = await scanner.locator('.scan-diagnosis').innerText();
    check('No default matches explained with filters intact', !await cards.count() && /0 matched|no match|none can be ranked/i.test(diagnosis), pageText(diagnosis));
    const skip = 'Skipped steps 6–10 (picks, table, review, chart and comparison). No contract matched the default filters.';
    facts.push(['Scanner', skip]);
    await say(skip);
    await shot('no-match');
    step += 5;
  } else await inspectMatches();

  async function inspectMatches() {
  if (!await cards.count()) throw Error('Expected cards for the matching FIGR contracts.');
  await breathe(1100);

  await begin('Inspect the Top Pick cards');
  const first = await fold();
  check('Top Pick cards fit above the fold at 1440×900', first.cards <= first.height, 'cards end at ' + first.cards + ' px of ' + first.height);
  check('The contract table starts above the fold at 1440×900', first.head <= first.height, 'table header ends at ' + first.head + ' px of ' + first.height);
  await shot('top-picks');
  for (const card of await cards.all()) await glide(card);
  const picks = await cards.evaluateAll(list => list.map(card => Object.fromEntries([['title', card.querySelector('h3').textContent], ...[...card.querySelectorAll('dl > div')].map(d => [d.querySelector('dt').textContent, d.querySelector('dd').textContent])])));
  const creditOf = pick => Object.entries(pick).find(([key]) => key.startsWith('Est. ') && key.includes('credit')) ?? ['', ''];
  picks.forEach((pick, i) => facts.push(['Top pick #' + (i + 1), pick.title + (target ? '' : ' · ' + creditOf(pick).join(' ')) + ' · OTM ' + pick['Est. prob. OTM']]));
  check('Every card respects the 0.40 delta cap (OTM at least 60%)', picks.every(pick => parseFloat(pick['Est. prob. OTM']) >= 60), picks.map(pick => pick['Est. prob. OTM']).join(', '));
  const contradictory = picks.filter(pick => !/^[1-9]/.test(pick['Max contracts']) && creditOf(pick)[0] !== 'Est. credit (1x)' || /^[1-9]/.test(pick['Max contracts']) && creditOf(pick)[0] !== 'Est. total credit');
  check('"Max contracts" never contradicts the credit', !contradictory.length, contradictory.length + ' of ' + picks.length + ' cards contradictory');
  const faint = await page.evaluate('(' + lowContrast + ')("#csp-workspace")');
  check('Scanner text meets WCAG AA contrast', !faint.length, pageText(faint.slice(0, 4).join('; ')));
  await page.setViewportSize({width: 1920, height: 1080});
  const wide = await fold();
  check('Cards and table start fit above the fold at 1920×1080', wide.cards <= wide.height && wide.head <= wide.height, 'cards ' + wide.cards + ', table ' + wide.head + ' of ' + wide.height);
  await page.setViewportSize(view.viewport);
  await breathe(900);

  await begin('Read the 7-column contract table');
  await scanner.locator('.scan-summary').evaluate((e, smooth) => e.scrollIntoView({block: 'start', behavior: smooth ? 'smooth' : 'instant'}), headed);
  await breathe(1200);
  await glide(scanner.locator('.scan-table tbody tr').first());
  const table = await scanner.locator('.scan-table').evaluate(wrap => ({over: wrap.scrollWidth - wrap.clientWidth, columns: wrap.querySelectorAll('thead th').length, text: wrap.querySelector('tbody').innerText,
    deltas: [...wrap.querySelectorAll('tbody tr')].map(row => parseFloat(row.cells[3].querySelector('small')?.textContent))}));
  check('Table has 7 columns and no sideways scroll', table.columns === 7 && table.over <= 1, table.columns + ' columns, ' + table.over + ' px overflow');
  for (const [name, pattern] of [['No "Avg cost unknown" pills', /Avg cost unknown/i], ['No "Delayed · Yahoo" pill per row', /Delayed · Yahoo/i], ['No ranking jargon', /percentage points|fall to zero|normaliz|Ranked by/i]]) check(name, !pattern.test(table.text));
  check('Every listed contract is within 0.40Δ', table.deltas.every(value => value <= .4), table.deltas.length + ' rows, highest ' + Math.max(...table.deltas).toFixed(2));
  await shot('table');

  await begin('Review the #1 FIGR covered call');
  await click(scanner.locator('.scan-table tbody button').first(), 'Opening the plain-English review');
  await drawer.waitFor({state: 'visible'});
  const text = await drawer.innerText();
  for (const heading of ['Your Profit Upfront', 'Your Holdings & Total Upside', 'Simple Takeaway', 'Market & Liquidity Check']) check('Drawer shows ' + heading, text.includes(heading));
  check('Drawer shows max profit and breakeven', /Max total profit/.test(text) && /Breakeven/.test(text));
  check('Drawer does not overflow', await drawer.evaluate(e => e.scrollWidth <= e.clientWidth + 1));
  await shot('review-drawer');
  await breathe(1200);
  await click(drawer.locator('.review-close'), 'Closing the review');
  check('Drawer closes cleanly', await drawer.count() === 0);

  await begin('Open the chart for the #1 FIGR covered call');
  const errorsBefore = consoleErrors.length;
  await click(cards.first().getByRole('button', {name: 'Open Chart'}), 'Opening the FIGR chart');
  const market = page.locator('#market-card');
  await market.waitFor({state: 'visible'});
  const drawn = await page.waitForFunction(() => document.querySelector('#market-symbol').textContent === 'FIGR' && Number(document.querySelector('#market-card [data-levels]')?.dataset.levels) > 0 && document.querySelector('#market-card canvas')?.width > 200, null, {timeout: 30000}).then(() => true, () => false);
  const chart = await page.evaluate(() => { const e = document.querySelector('#market-card [data-levels]'); return {type: e?.dataset.type, levels: e?.dataset.levels, symbol: document.querySelector('#market-symbol').textContent}; });
  check('FIGR chart renders candles and S&R levels', drawn && chart.type !== 'line', chart.symbol + ', type ' + chart.type + ', ' + chart.levels + ' levels');
  check('Chart opens without console errors', consoleErrors.length === errorsBefore, pageText(consoleErrors.slice(errorsBefore).join('; ')));
  await breathe(1200);
  await shot('chart');
  await click(page.locator('#market-hide'), 'Closing the chart');
  check('Chart closes and the scan is kept', !await market.isVisible() && await cards.count() > 0);

  await begin('Compare two FIGR contracts side by side');
  const boxes = scanner.locator('.scan-table tbody input[type=checkbox]');
  if (matches === 1 && await boxes.count() === 1) {
    const detail = 'Skipped comparison because only one contract met the filters.';
    facts.push(['Comparison', detail]);
    await say(detail);
  } else if (await boxes.count() < 2) check('Matching contracts have comparison controls', false, 'Fewer than two controls');
  else {
    await click(boxes.nth(0), 'Selecting the first contract');
    await click(boxes.nth(1), 'Selecting the second contract');
    const compare = scanner.locator('.scan-compare');
    await compare.locator('tbody tr').first().waitFor({state: 'visible'});
    await compare.evaluate(e => e.scrollIntoView({block: 'center', behavior: 'instant'}));
    const pair = await compare.evaluate(e => ({rows: e.querySelectorAll('tbody tr').length, over: e.scrollWidth - e.clientWidth, bad: /NaN|undefined|null/.test(e.innerText)}));
    check('Side-by-side comparison renders cleanly', pair.rows === 9 && pair.over <= 1 && !pair.bad, pair.rows + ' metrics');
    await breathe(1200);
    await shot('compare');
    await click(compare.getByRole('button', {name: 'Close comparison'}), 'Closing the comparison');
  }

  }

  const card = page.locator('#wheel-best-card'), strikes = page.locator('.strike-scroll');
  for (const [id, side, sign] of [['cc', 'covered calls', 1], ['csp', 'cash-secured puts', -1]]) {
    await begin('Strategy Builder: FIGR ' + side);
    if (id === 'cc') {
      await click(page.locator('#tab-strategy'), 'Opening the Strategy Builder');
      await page.locator('#lab-symbol').fill('FIGR');
      await page.locator('#lab-symbol').press('Enter');
    }
    await click(page.locator('#wheel-cat-' + id), 'Ranking FIGR ' + side);
    await click(page.locator('#wheel-tab-picks'), 'Top Picks');
    await page.waitForFunction(label => { const text = document.querySelector('#wheel-best-card').textContent; return text.includes(label + ' for FIGR') && text.includes('listed expirations checked'); }, side.slice(0, -1), {timeout: 120000});
    const expand = card.getByRole('button', {name:'Show best available contracts'});
    if (await expand.count()) {
      check('Builder explains why the default filters returned no matches', (await card.innerText()).includes('Why no match?'));
      facts.push([side, 'No default match. Tested the relaxed liquidity view.']);
      await click(expand, 'Inspecting wider spreads for research only');
      check('Relaxed research cannot copy a trade plan', (await card.innerText()).includes('Relaxed filters') && !await card.locator('.copy-plan').count());
    }
    const eligible = await card.locator('.review-wheel').count();
    const badges = eligible ? await card.locator('.wheel-badges').first().innerText() : '';
    const reason = eligible ? '' : (await card.innerText()).match(/Why no match\?.*/)?.[0] ?? 'no reason shown';
    check('Reviewable FIGR ' + side.slice(0, -1), eligible === 1, reason);
    if (eligible) {
      check('Review has a quote source', /Live|Delayed|Last Close/.test(badges), badges);
      if (/Yahoo/.test(await card.textContent())) check('Yahoo estimates are review only', /Est\. Δ/.test(badges) && /Research only/.test(badges));
    }
    await page.evaluate(() => document.querySelector('#option-lab').scrollIntoView({block: 'start', behavior: 'instant'}));
    const bottom = await page.locator('.wheel-top').evaluate(e => Math.round(e.getBoundingClientRect().bottom));
    check('Best contract, runner-ups and trap fit the screen', bottom <= 900, 'cards end at ' + bottom + ' px of 900');
    await shot('builder-' + id + '-picks');
    if (eligible) {
      await click(card.locator('.review-wheel'), 'Checking the review-only drawer');
      const review = page.locator('dialog.contract-review[open]');
      check('Live review cannot confirm', (await review.innerText()).includes('Review only') && await review.getByRole('button',{name:'Confirm paper trade'}).isDisabled());
      if (!target && id === 'cc') check('40 simulated shares cannot cover a call', (await review.innerText()).includes('Requires 100 free shares'));
      await page.keyboard.press('Escape');
    }
    await click(page.locator('#wheel-tab-ladder'), 'Opening the Strike Ladder tab');
    await strikes.waitFor({state: 'visible'});
    const view = await strikes.evaluate(e => ({over: e.scrollWidth - e.clientWidth, rows: e.querySelectorAll('tbody tr:not(.strike-spot)').length, spot: e.querySelector('.strike-spot')?.innerText ?? '', bottom: Math.round(e.getBoundingClientRect().bottom),
      deltas: [...e.querySelectorAll('tbody .strike-delta')].map(c => parseFloat(c.textContent)).filter(Number.isFinite), qualified: e.querySelectorAll('tr[data-match="true"]').length}));
    check('Strike Ladder has no sideways scroll and fits the screen', view.over <= 0 && view.bottom <= 900 && !await card.isVisible(), view.rows + ' strikes, ' + view.over + ' px overflow, ends at ' + view.bottom + ' px');
    check('Spot divider is shown', /Spot \$/.test(view.spot), view.spot);
    check('Delta signs match the side', view.deltas.length > 0 && view.deltas.every(value => value * sign >= 0), view.deltas.length + ' deltas');
    facts.push(['Strategy Builder ' + side, view.qualified + ' matches of ' + view.rows + ' strikes shown']);
    await shot('builder-' + id + '-ladder');
  }

  await begin('Write the audit report');
  check('No console errors during the mission', !consoleErrors.length, pageText([...new Set(consoleErrors)].slice(0, 4).join('; ')));
} catch (error) {
  check('Step completed', false, pageText(error.message.split('\n')[0]));
  if (page) await shot('stopped').catch(() => {});
} finally {
  await hud('say', 'Mission finished', checks.length - issues() + ' of ' + checks.length + ' checks passed', issues());
  await breathe(3000);
  await context?.close();
  await browser?.close();
  app?.close();
}

const failed = checks.filter(item => !item.pass), seconds = Math.round((Date.now() - started) / 1000);
const section = ['## ' + flags.label, '',
  '- **Run:** ' + started.toISOString() + ' · ' + seconds + ' s · ' + (headed ? 'headed' : 'headless') + ' · slow motion ' + slowMo + ' ms',
  '- **Target:** ' + (target ? origin + ', signed-in account (balances are not recorded)' : 'this checkout on localhost, real FIGR quotes, made-up margin account'),
  '- **Result:** ' + (failed.length ? failed.length + ' issues' : '0 issues') + ' in ' + checks.length + ' checks' + (step < STEPS ? ' · **stopped at step ' + step + ' of ' + STEPS + '**' : ''),
  ...facts.map(([name, value]) => '- **' + name + ':** ' + value), '',
  ...(failed.length ? ['### Defects', '', ...failed.map(item => '- Step ' + item.step + ' · ' + item.name + (item.detail ? ' · ' + item.detail : '')), ''] : []),
  '### Checks', '', '| Time (UTC) | Step | Check | Result | Detail |', '|---|---|---|---|---|',
  ...checks.map(item => '| ' + [item.at.slice(11, 19), item.step + ' · ' + item.title, item.name, item.pass ? 'PASS' : 'FAIL', item.detail].join(' | ') + ' |'), '',
  '### Screenshots', '', ...shots.map(file => '- `' + file + '`'), ''].join('\n');
// Each label owns one section, so a new run replaces its own section and keeps the baseline.
const front = '---\ntitle: FIGR visual agent audit\nupdated: ' + started.toISOString().slice(0, 10) + '\nowner: shared\ntags: [options-lab, qa, agent]\n---\n\n# FIGR visual agent audit\n[[../05-Handoff-Queue]] · Written by `scripts/agents/watch-figr-cc-agent.mjs`. Screenshots stay in `dist/`, which is not committed.\n\n';
const previous = await readFile(REPORT, 'utf8').catch(() => ''), kept = previous.split(/^(?=## )/m).slice(1).filter(part => !part.startsWith('## ' + flags.label + '\n'));
await writeFile(REPORT, front + [...kept.map(part => part.trimEnd() + '\n'), section].join('\n'));
console.log('\n' + (failed.length ? failed.length + ' issues found' : '0 issues') + ' · ' + checks.length + ' checks · ' + seconds + ' s\nReport: ' + REPORT + '\nScreenshots: ' + shotDir);
process.exitCode = failed.length ? 1 : 0;
