// UX scout: crawls every primary surface at 1440×900 and 390×844 and writes a deduplicated backlog.
//   node scripts/agents/ux-scout-agent.mjs --local            serve public/ plus the real API handler, signed out, no keys
//   node scripts/agents/ux-scout-agent.mjs --url <preview>    a deployed site (read-only: Paper never reaches a broker)
// Exit 1 when any P0/P1 finding remains. Read-only: it never confirms a trade or submits a form.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const args = process.argv.slice(2);
const local = args.includes('--local');
const url = args[args.indexOf('--url') + 1];
assert.ok(local || /^https:\/\//.test(url ?? ''), 'Pass --local or --url https://…');
const shots = 'dist/audit/ux-scout';
const backlog = 'docs/obsidian/research/ux-scout-backlog.md';
const findings = new Map();
const coverage = new Set(); // Which checks actually ran, so a silent skip is visible in the report.
const viewports = [{name: 'desktop', width: 1440, height: 900}, {name: 'mobile', width: 390, height: 844}];

/** P0 breaks trust or flow, P1 is a visible defect, P2 is polish or a suggestion. */
function add(level, check, surface, viewport, selector, detail) {
  // Shared controls (header, nav) are reported once, on the first surface that shows them.
  const key = [check, viewport, selector, detail.replace(/\d+(\.\d+)?/g, '#')].join('|');
  if (!findings.has(key)) findings.set(key, {level, check, surface, viewport, selector, detail, shot: null});
  return findings.get(key);
}

// Every primary surface: how to open it, controls worth a rapid burst, and controls that must change something.
const surfaces = [
  {name: 'Paper Workspace', hash: '#paper', ready: '#paper-workspace',
    burst: ['[data-paper=positions]', '[data-paper=history]', '[data-paper=positions]'], live: ['[data-paper=positions]', '[data-paper=history]']},
  {name: 'Options Scanner', hash: '#scanner', ready: '#stack-scanner', burst: [], live: []},
  {name: 'Strategy Builder', hash: '#finder', ready: '#option-lab',
    burst: ['#wheel-cat-cc', '#wheel-cat-csp', '#wheel-tab-ladder', '#wheel-tab-picks', '#wheel-cat-cc', '#wheel-cat-csp'],
    live: ['#wheel-tab-ladder', '#wheel-tab-payoff', '#wheel-tab-picks', '#wheel-cat-cc', '#wheel-cat-csp']},
  {name: 'Option Chain', hash: '#chain', ready: '#lab-ladder',
    burst: ['#lab-strike-window [data-strikes="10"]', '#lab-strike-window [data-strikes="20"]', '#lab-strike-window [data-strikes="30"]',
      '#lab-strike-window [data-strikes="40"]', '#lab-strike-window [data-strikes="10"]'],
    live: ['#lab-strike-window [data-strikes="30"]', '#lab-strike-window [data-strikes="10"]', '#lab-center']},
  {name: 'Leaderboard', hash: '#leaderboard', ready: '#stack-leaderboard',
    burst: ['#stack-leaderboard [data-strategy]', '#stack-leaderboard [data-week]', '#stack-leaderboard [data-sort]', '#stack-leaderboard [data-strategy]'], live: []},
  {name: 'Trade Journal', hash: '#journal', ready: '#stack-journal, #paper-journal', burst: [], live: []},
];

async function serve() {
  // Signed out with no keys: the same experience a visitor gets before connecting anything.
  for (const key of Object.keys(process.env)) if (/DATABASE_URL|REDIS|SNAPTRADE|AUTH0|ALPACA|TRADIER|ROBINHOOD|SECRET|TOKEN|KEY$/i.test(key)) delete process.env[key];
  Object.assign(process.env, {APP_ORIGIN: 'http://127.0.0.1', VERCEL: ''});
  const {default: handler} = await import('../../api/[...route].ts');
  const types = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.webmanifest': 'application/manifest+json', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2'};
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://local');
    if (pathname.startsWith('/api/')) return handler(req, res);
    const file = path.join('public', pathname === '/' ? 'index.html' : decodeURIComponent(pathname));
    if (!path.resolve(file).startsWith(path.resolve('public')) || !existsSync(file)) { res.statusCode = 404; return res.end(); }
    res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
    res.end(await readFile(file));
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  process.env.APP_ORIGIN = 'http://127.0.0.1:' + server.address().port;
  return {base: process.env.APP_ORIGIN, close: () => server.close()};
}

// Runs in the page. Returns raw observations; levels are assigned outside.
function observe({surface, mobile}) {
  const out = [];
  const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && e.checkVisibility(); };
  const name = e => e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const where = e => { const parts = []; for (let n = e; n && n !== document.body && parts.length < 3; n = n.parentElement) { parts.unshift(name(n)); if (n.id) break; } return parts.join(' > '); };
  // 1. Corruption in visible text.
  const bad = /\bNaN\b|\bInfinity\b|\bundefined\b|\[object Object\]|-\$0\.00\b|(?<![\w.])\d+\.\d{6,}\b|(?<![\w-])null(?![\w-])/;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const host = t.parentElement;
    if (!host || /^(SCRIPT|STYLE|TEXTAREA|CODE)$/.test(host.tagName) || host.closest('[aria-hidden=true],.sr-only')) continue;
    const m = t.textContent.match(bad);
    if (m && visible(host)) out.push(['corruption', where(host), 'Shows "' + m[0] + '" in "' + t.textContent.trim().slice(0, 60) + '"']);
  }
  // 2. Overflow, clipping and overlap.
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 1) out.push(['overflow', 'html', 'Page scrolls sideways by ' + over + ' px']);
  const scrolls = e => { for (let n = e.parentElement; n; n = n.parentElement) { const s = getComputedStyle(n); if (/(auto|scroll|hidden)/.test(s.overflowX) && n.scrollWidth > n.clientWidth) return true; } return false; };
  const controls = [...document.querySelectorAll('button, a[href], [role=tab], select, input:not([type=hidden])')].filter(visible);
  for (const c of controls) {
    const r = c.getBoundingClientRect();
    if ((r.left < -1 || r.right > innerWidth + 1) && !scrolls(c)) out.push(['clipped', where(c), 'Control "' + (c.textContent || c.getAttribute('aria-label') || '').trim().slice(0, 30) + '" is outside the viewport']);
  }
  const groups = new Map();
  for (const c of controls) { const p = c.parentElement; if (!groups.has(p)) groups.set(p, []); groups.get(p).push(c); }
  for (const list of groups.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i].getBoundingClientRect(), b = list[j].getBoundingClientRect();
    const x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (x > 2 && y > 2 && !list[i].contains(list[j]) && !list[j].contains(list[i])) out.push(['overlap', where(list[i]), 'Overlaps ' + where(list[j])]);
  }
  // 6. Tiny or dim text inside decision cards.
  const lum = c => { const v = (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  const backdrop = e => { for (let n = e; n; n = n.parentElement) { const b = getComputedStyle(n).backgroundColor; const a = b.match(/[\d.]+/g); if (a && (a.length < 4 || Number(a[3]) > .5)) return b; } return 'rgb(255,255,255)'; };
  for (const card of document.querySelectorAll('.wheel-best-card, .scan-card, dialog.contract-review[open], .lb-table, #paper-attention, .strike-table, .lab-chain-table')) {
    if (!visible(card)) continue;
    for (const e of card.querySelectorAll('*')) {
      if (!e.childNodes.length || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || !visible(e)) continue;
      const s = getComputedStyle(e), size = parseFloat(s.fontSize);
      if (size < 11) out.push(['tiny', where(e), size + ' px text "' + e.textContent.trim().slice(0, 30) + '"']);
      const [l1, l2] = [lum(s.color), lum(backdrop(e))], ratio = (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
      if (ratio < 3.5 && Number(s.opacity) > .2) out.push(['contrast', where(e), 'Contrast ' + ratio.toFixed(1) + ':1 on "' + e.textContent.trim().slice(0, 30) + '"']);
    }
  }
  // 8. Tap targets on phones: navigation, tabs and primary actions.
  if (mobile) for (const c of controls.filter(c => c.matches('nav *, [role=tab], .button-primary, #stack-tabs *, .terminal-header button, .strike-count button, dialog[open] button'))) {
    const r = c.getBoundingClientRect();
    if (Math.round(r.width) < 32 || Math.round(r.height) < 32) out.push(['tap', where(c), Math.round(r.width) + '×' + Math.round(r.height) + ' px target "' + (c.textContent || c.getAttribute('aria-label') || '').trim().slice(0, 24) + '"']);
  }
  return out.map(([check, selector, detail]) => ({check, selector, detail, surface}));
}

const levels = {corruption: 0, overflow: 0, console: 0, request: 0, esc: 0, dead: 1, burst: 1, clipped: 1, overlap: 1, empty: 1, tap: 1, duplicate: 1, tiny: 1, contrast: 1, slow: 2};

async function crawl(browser, base, vp) {
  const ctx = await browser.newContext({viewport: {width: vp.width, height: vp.height}, locale: 'en-US', timezoneId: 'America/New_York', serviceWorkers: 'block',
    permissions: ['clipboard-read', 'clipboard-write']});
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  let surface = 'Load';
  const requests = [];
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) add(0, 'console', surface, vp.name, 'console', m.text().slice(0, 160)); });
  page.on('pageerror', e => add(0, 'console', surface, vp.name, 'pageerror', e.message.slice(0, 160)));
  page.on('request', r => { if (r.url().includes('/api/')) requests.push({url: r.url(), method: r.method(), at: Date.now(), surface}); });
  page.on('response', async r => {
    if (!r.url().includes('/api/')) return;
    const timing = r.request().timing(), ms = timing.responseEnd > 0 ? timing.responseEnd : null;
    const api = new URL(r.url()).pathname;
    // 401/403 are auth guards; 404 for a missing optional record is handled by the page.
    if (r.status() >= 400 && ![401, 403].includes(r.status())) add(0, 'request', surface, vp.name, api, r.request().method() + ' ' + api + ' → ' + r.status());
    if (ms > 3000) add(2, 'slow', surface, vp.name, api, api + ' took ' + Math.round(ms) + ' ms');
  });
  await page.goto(base + '/#paper', {waitUntil: 'domcontentloaded'});
  await page.locator('#paper-workspace').waitFor().catch(() => {});
  for (const s of surfaces) {
    surface = s.name;
    const before = findings.size;
    await page.evaluate(h => { location.hash = h; }, s.hash);
    await page.locator(s.ready).first().waitFor({state: 'attached'}).catch(() => add(1, 'dead', s.name, vp.name, s.ready, 'Surface did not open from ' + s.hash));
    await page.waitForLoadState('networkidle', {timeout: 8000}).catch(() => {});
    await page.waitForTimeout(400);
    for (const f of await page.evaluate(observe, {surface: s.name, mobile: vp.name === 'mobile'})) add(levels[f.check], f.check, f.surface, vp.name, f.selector, f.detail);
    coverage.add(vp.name + ' scan: ' + s.name);
    // 5. Controls must change something visible: URL, pressed/selected state, or content.
    for (const sel of s.live) {
      const target = page.locator(sel).first();
      if (!await target.isVisible().catch(() => false)) continue;
      const state = () => page.evaluate(() => location.hash + '|' + [...document.querySelectorAll('[aria-pressed],[aria-selected],[aria-expanded]')].map(e => e.getAttribute('aria-pressed') ?? e.getAttribute('aria-selected') ?? e.getAttribute('aria-expanded')).join('') + '|' + document.body.innerText.length);
      const was = await state();
      coverage.add(vp.name + ' live control: ' + sel);
      await target.click().catch(e => add(1, 'dead', s.name, vp.name, sel, 'Click failed: ' + e.message.split('\n')[0].slice(0, 80)));
      await page.waitForTimeout(250);
      if (await state() === was && sel !== '#lab-center') add(1, 'dead', s.name, vp.name, sel, 'Click changed nothing');
    }
    // 3. Rapid bursts at 40 ms: no error flash, no wiped table.
    if (s.burst.length && await page.locator(s.burst[0]).first().isVisible().catch(() => false)) {
      const rowsBefore = await page.locator(s.ready + ' tbody tr').count();
      const errors = await page.evaluate(async selectors => {
        const seen = [];
        const watch = new MutationObserver(records => { for (const r of records) for (const n of r.addedNodes) if (/Snapshot unavailable|temporarily unavailable|(quotes?|chain|data|feed) (is |are )?unavailable|Something went wrong|AbortError|signal is aborted|Request failed|Too many requests/i.test(n.textContent ?? '')) seen.push(n.textContent.trim().slice(0, 80)); });
        watch.observe(document.body, {subtree: true, childList: true, characterData: true});
        // A selector may match a set (week tabs, sort headers): click up to four of them.
        for (const sel of selectors) for (const e of [...document.querySelectorAll(sel)].slice(0, 4)) { e.click(); await new Promise(r => setTimeout(r, 40)); }
        await new Promise(r => setTimeout(r, 1200));
        watch.disconnect();
        return seen;
      }, s.burst);
      coverage.add(vp.name + ' burst: ' + s.name);
      for (const e of errors) add(1, 'burst', s.name, vp.name, s.burst.join(' '), 'Flashed "' + e + '" during a 40 ms burst');
      if (rowsBefore && !await page.locator(s.ready + ' tbody tr').count()) add(1, 'burst', s.name, vp.name, s.ready, 'Table emptied after a burst');
    }
    // 4. Identical GETs within 300 ms on this surface.
    const mine = requests.filter(r => r.surface === s.name && r.method === 'GET');
    for (let i = 1; i < mine.length; i++) if (mine.slice(0, i).some(r => r.url === mine[i].url && mine[i].at - r.at < 300))
      add(1, 'duplicate', s.name, vp.name, new URL(mine[i].url).pathname, 'Same request twice within 300 ms: ' + new URL(mine[i].url).pathname + new URL(mine[i].url).search.slice(0, 60));
    if (findings.size > before) {
      const file = shots + '/' + vp.name + '-' + s.name.toLowerCase().replace(/\W+/g, '-') + '.png';
      await page.screenshot({path: file}).catch(() => {});
      for (const f of [...findings.values()].slice(before)) f.shot ??= file;
    }
  }
  // 5. Esc closes the chart and any dialog; 7. zero-result search offers a way back.
  surface = 'Ticker chart';
  await page.evaluate(() => { location.hash = 'paper'; });
  const watch = page.locator('.watch-item').first();
  if (await watch.isVisible().catch(() => false)) {
    await watch.click();
    if (await page.locator('#market-card').isVisible().catch(() => false)) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      coverage.add(vp.name + ' Esc: chart');
      if (await page.locator('#market-card').isVisible()) add(0, 'esc', 'Ticker chart', vp.name, '#market-card', 'Esc did not close the chart');
    }
  }
  // The productivity features work end to end: session pill, "/" shortcut, watchlist quick actions, copy limit order.
  surface = 'Shortcuts';
  const check = async (label, ok) => { coverage.add(vp.name + ' feature: ' + label); if (!ok) add(1, 'dead', surface, vp.name, label, label + ' did not work'); };
  await page.evaluate(() => { location.hash = 'paper'; document.activeElement?.blur(); });
  await check('session pill', await page.locator('#session-pill[data-state]').getAttribute('aria-label').then(l => /^(Market Open|Pre-Market|After-Hours|Weekend Closed|Holiday Closed|Market Closed)\./.test(l ?? '')).catch(() => false));
  await page.keyboard.press('/');
  await check('"/" opens the command search', await page.locator('#command-palette[open]').waitFor({timeout: 2000}).then(() => true).catch(() => false));
  await page.keyboard.press('Escape');
  await check('Esc closes the command search', await page.locator('#command-palette').waitFor({state: 'hidden', timeout: 2000}).then(() => true).catch(() => false));
  if (await watch.isVisible().catch(() => false)) {
    await watch.click();
    await page.locator('.market-actions [data-quick=chain]').click().catch(() => {});
    await check('watchlist quick action: Option Chain', await page.locator('#lab-ladder').waitFor({timeout: 5000}).then(() => true).catch(() => false));
  }
  surface = 'Review Ticket';
  await page.evaluate(() => { location.hash = 'finder'; });
  const review = page.locator('#wheel-best-card .review-wheel').first();
  if (await review.waitFor({timeout: 8000}).then(() => true).catch(() => false)) {
    await review.click();
    const copy = page.locator('dialog[open] .negotiator-copy');
    if (await copy.isVisible().catch(() => false)) {
      await copy.click();
      await check('copy limit order', await page.locator('dialog[open] .negotiator-copy', {hasText: 'Copied ✓'}).waitFor({timeout: 2000}).then(() => true).catch(() => false) &&
        /^STO 1x [A-Z.]+ [A-Z][a-z]{2} \d{1,2} \d{4} \$\d+\.\d{2} (Call|Put) @ \$\d+\.\d{2} Limit \((Target|Mid|Bid|Ask|Custom)\)$/.test(await copy.getAttribute('data-copied') ?? ''));
    } else await check('copy limit order', false);
    await page.keyboard.press('Escape');
    await check('Esc closes the review ticket', await page.locator('dialog[open]').count().then(n => n === 0));
  }
  surface = 'Auth Modal';
  const signIn = page.getByRole('button', {name: /^(sign in|log in)/i}).first();
  if (await signIn.isVisible().catch(() => false)) {
    await signIn.click();
    await page.waitForTimeout(400);
    if (await page.locator('dialog[open]').count()) {
      for (const f of await page.evaluate(observe, {surface: 'Auth Modal', mobile: vp.name === 'mobile'})) add(levels[f.check], f.check, f.surface, vp.name, f.selector, f.detail);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      coverage.add(vp.name + ' Esc + scan: sign-in dialog');
      if (await page.locator('dialog[open]').count()) add(0, 'esc', 'Auth Modal', vp.name, 'dialog[open]', 'Esc did not close the sign-in dialog');
    }
  }
  surface = 'Trade Journal';
  await page.evaluate(() => { location.hash = 'journal'; });
  const search = page.locator('#stack-journal input[type=search], #paper-journal input[type=search]').first();
  if (await search.isVisible().catch(() => false)) {
    await search.fill('zzqx-no-match');
    await page.waitForTimeout(500);
    coverage.add(vp.name + ' empty state: journal search');
    const recover = await page.locator('#stack-journal, #paper-journal').first().getByRole('button', {name: /reset|clear|retry|show all/i}).count();
    if (!recover) add(1, 'empty', 'Trade Journal', vp.name, 'input[type=search]', 'A search with no results offers no Reset/Clear button');
    await search.fill('');
  }
  await ctx.close();
}

function render(before) {
  const rows = [...findings.values()].sort((a, b) => a.level - b.level || a.surface.localeCompare(b.surface) || a.viewport.localeCompare(b.viewport));
  const fix = rows.filter(f => f.level <= 1), ideas = rows.filter(f => f.level > 1);
  const cell = s => String(s ?? '—').replace(/\|/g, '\\|');
  const table = list => list.length ? ['| Level | Check | Surface | Viewport | Selector | Detail | Screenshot |', '|---|---|---|---|---|---|---|',
    ...list.map(f => `| P${f.level} | ${f.check} | ${cell(f.surface)} | ${f.viewport} | \`${cell(f.selector)}\` | ${cell(f.detail)} | ${f.shot ? '`' + f.shot + '`' : '—'} |`)].join('\n') : 'None.';
  return `---
title: ux-scout-backlog
updated: ${new Date().toISOString().slice(0, 10)}
owner: shared
tags: [options-lab, qa, ux]
---
# UX scout backlog
[[05-Handoff-Queue]] · generated by \`npm run agent:ux-scout\` (${local ? 'local, signed out, no keys' : url}) at 1440×900 and 390×844.

${before ? '**Before → after:** ' + before + '\n\n' : ''}**This run:** ${fix.filter(f => f.level === 0).length} P0, ${fix.filter(f => f.level === 1).length} P1, ${ideas.length} P2.

## Auto-Fix Now (P0/P1)
${table(fix)}

## Suggested Productivity Ideas
${table(ideas)}
${IDEAS}

## Coverage
${[...coverage].sort().map(c => '- ' + c).join('\n')}
`;
}

const IDEAS = `
Standing ideas for Kevin to approve (not defects):
1. Remember the last expiration per ticker, so switching between two tickers keeps each one's week.
2. A "Copy all" button on Top Picks that copies every qualified contract as limit-order lines.
3. Show the net credit after fees next to the 30-day yield in the Strike Ladder.
4. A compact "Earnings in window" filter chip on the Strike Ladder.
5. Keyboard shortcut hints in the command palette (/, Esc, Ctrl+K).`;

const server = local ? await serve() : null;
const base = server?.base ?? url.replace(/\/$/, '');
await mkdir(shots, {recursive: true});
const previous = existsSync(backlog) ? (await readFile(backlog, 'utf8')).match(/\*\*This run:\*\* ([^\n]+)/)?.[1] : null;
const executablePath = [process.env.CHROME_PATH, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && existsSync(p));
const browser = await chromium.launch({headless: true, executablePath});
try {
  for (const vp of viewports) await crawl(browser, base, vp);
} finally {
  await browser.close();
  server?.close();
}
const counts = l => [...findings.values()].filter(f => f.level === l).length;
const now = `${counts(0)} P0, ${counts(1)} P1, ${counts(2)} P2`;
// A hand-kept "## Before → after" history survives every rewrite.
const history = existsSync(backlog) ? (await readFile(backlog, 'utf8')).match(/## Before → after[\s\S]*?(?=\n## )/)?.[0] : null;
const page = render(previous && args.includes('--compare') ? previous + ' → ' + now : null);
await writeFile(backlog, history ? page.replace('## Auto-Fix Now', history.trimEnd() + '\n\n## Auto-Fix Now') : page);
for (const f of [...findings.values()].filter(f => f.level <= 1)) console.log(`P${f.level} ${f.check} · ${f.surface} · ${f.viewport} · ${f.selector} · ${f.detail}`);
console.log('UX scout:', now, '→', backlog);
if (counts(0) + counts(1)) process.exitCode = 1;
