// Shared by the watchable browser agents: a local server with real market data, the on-screen cursor and step card, checks and the report.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

/** Serves public/ with the production CSP, real market data from the app's own engine, and a made-up account. `sample` = {accounts(make), cycles, entries}. */
export async function localApp(sample) {
  const {marketDataEngine} = await import('../../src/services/marketDataEngine.ts');
  const {equityTape} = await import('../../src/services/equityTape.ts');
  const {chartQuery, equityChart} = await import('../../src/services/equityChart.ts');
  const {syncedUsd} = await import('../../src/services/portfolioAnalytics.ts');
  const csp = JSON.parse(await readFile('vercel.json', 'utf8')).headers.flatMap(h => h.headers).find(h => h.key === 'Content-Security-Policy').value;
  const at = new Date().toISOString(), dataFreshness = {balancesAsOf: at, positionsAsOf: at};
  const account = (id, name, number, cash, netValue, positions = []) => ({account_id: id, synced_at: at, account: {id, name, number, dataFreshness}, positions,
    balances: [{currency: 'USD', netValue, cash, buyingPower: Math.max(0, cash)}]});
  const accounts = sample.accounts(account);
  const portfolio = {connected: true, accounts, usd: syncedUsd(accounts)};
  const handle = async (route, q) => {
    switch (route) {
      case 'auth/session': return {authenticated: true, user: {id: 'sample', role: 'member'}, mode: 'live', workspace: {state: 'ready'}, capabilities: {paper: true, signIn: false, snaptrade: true}};
      case 'auth/me': return {authenticated: true, user: {id: 'owner', username: 'owner', displayName: 'Owner', role: 'owner'}};
      case 'account/state': return {revision: 0};
      case 'portfolio': case 'brokers/sync': return portfolio;
      case 'portfolio/telemetry': return {data: {currencies: [], missingBetaTickers: []}};
      case 'wheel': return {data: {connected: true, premiumHistory: [], premiumTotals: [], cycles: sample.cycles ?? []}};
      case 'alerts': return {data: {rules: [], history: []}};
      case 'alerts/status': return {data: {channels: {email: false, push: false, webhook: false}, background: {cronSecret: false, tickers: false}}};
      case 'journal': return {data: {entries: sample.entries ?? [], hasMore: false, nextCursor: null, summary: {total: sample.entries?.length ?? 0, auto: sample.entries?.length ?? 0, manual: 0, closed: 0, wins: 0, netCents: 0}}};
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
export function installHud(origin) {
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
export function lowContrast(selector) {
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

/** Checks, overlay, cursor and screenshots for one mission. Set `run.page` as soon as the page exists. */
export function createRun({steps: STEPS, headed, target, shotDir}) {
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
    // A drawer slides in; capture it at rest.
    await page.evaluate(() => Promise.all([...document.querySelectorAll('dialog[open]')].flatMap(e => e.getAnimations()).map(a => a.finished)).then(() => {}, () => {}));
    await page.screenshot({path: file});
    shots.push(file);
  }
  return {checks, shots, facts, issues, breathe, hud, say, begin, pageText, check, glide, click, shot, get step() { return step; }, set page(value) { page = value; }};
}

/** Writes this run's section of the report. Each label owns one section, so a rerun replaces its own and keeps the others. */
export async function writeReport(run, {file, title, script, label, steps, started, mode, where, shotDir, improvements = []}) {
  const {checks, facts, shots, step} = run, failed = checks.filter(item => !item.pass), seconds = Math.round((Date.now() - started) / 1000);
  const section = ['## ' + label, '',
    '- **Run:** ' + started.toISOString() + ' · ' + seconds + ' s · ' + mode,
    '- **Target:** ' + where,
    '- **Result:** ' + (failed.length ? failed.length + ' issues' : '0 issues') + ' in ' + checks.length + ' checks' + (step < steps ? ' · **stopped at step ' + step + ' of ' + steps + '**' : ''),
    ...facts.map(([name, value]) => '- **' + name + ':** ' + value), '',
    ...(failed.length ? ['### Defects', '', ...failed.map(item => '- Step ' + item.step + ' · ' + item.name + (item.detail ? ' · ' + item.detail : '')), ''] : []),
    ...(improvements.length ? ['### Improvement log', '', ...improvements.map(text => '- ' + text), ''] : []),
    '### Checks', '', '| Time (UTC) | Step | Check | Result | Detail |', '|---|---|---|---|---|',
    ...checks.map(item => '| ' + [item.at.slice(11, 19), item.step + ' · ' + item.title, item.name, item.pass ? 'PASS' : 'FAIL', item.detail].join(' | ') + ' |'), '',
    '### Screenshots', '', ...shots.map(file => '- `' + file + '`'), ''].join('\n');
  // Each label owns one section, so a new run replaces its own section and keeps the baseline.
  const front = '---\ntitle: ' + title + '\nupdated: ' + started.toISOString().slice(0, 10) + '\nowner: shared\ntags: [options-lab, qa, agent]\n---\n\n# ' + title + '\n[[../05-Handoff-Queue]] · Written by `' + script + '`. Screenshots stay in `dist/`, which is not committed.\n\n';
  const previous = await readFile(file, 'utf8').catch(() => ''), kept = previous.split(/^(?=## )/m).slice(1).filter(part => !part.startsWith('## ' + label + '\n'));
  await writeFile(file, front + [...kept.map(part => part.trimEnd() + '\n'), section].join('\n'));
  console.log('\n' + (failed.length ? failed.length + ' issues found' : '0 issues') + ' · ' + checks.length + ' checks · ' + seconds + ' s\nReport: ' + file + '\nScreenshots: ' + shotDir);
  process.exitCode = failed.length ? 1 : 0;
}
