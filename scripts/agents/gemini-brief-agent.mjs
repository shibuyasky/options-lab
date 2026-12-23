// Gemini brief: clicks through every screen at 1440×900 and 390×844, audits each step, stitches
// three labeled contact sheets with Playwright itself, and writes dist/gemini-brief/GEMINI-BRIEF.md.
//   node scripts/agents/gemini-brief-agent.mjs --local                 serve public/ plus the real API handler, signed out, no keys
//   node scripts/agents/gemini-brief-agent.mjs --url <site> [--headed] [--slowmo 350]
// Preview's login is passed with a short-lived token from the linked Vercel project, or VERCEL_AUTOMATION_BYPASS_SECRET. Optional env:
// GEMINI_BRIEF_USER / GEMINI_BRIEF_PASS (adds signed-in tiles; never printed). Read-only: it never confirms a trade.
import assert from 'node:assert/strict';
import {execSync, spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {existsSync, statSync} from 'node:fs';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {launchAuditBrowser} from './audit-browser.mjs';

const args = process.argv.slice(2);
const local = args.includes('--local');
const url = args.includes('--url') ? args[args.indexOf('--url') + 1] : undefined;
const slowMo = args.includes('--slowmo') ? Number(args[args.indexOf('--slowmo') + 1]) : 0;
assert.ok(local || /^https:\/\//.test(url ?? ''), 'Pass --local or --url https://…');
const out = path.resolve('dist/gemini-brief'), raw = path.join(out, 'raw');
const desktop = {width: 1440, height: 900}, mobile = {width: 390, height: 844};
const steps = []; // {sheet, n, name, vp, status, loadMs, overflow, consoleErrors, pageErrors, failedRequests, clipped, overlaps, corrupt, tiny, notes, problems, shot}

async function serve() {
  // Same signed-out, keyless setup as ux-scout-agent.mjs.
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

// Runs in the page: layout and text measurements for the current screen (open dialogs included).
function measure(isMobile) {
  const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && e.checkVisibility(); };
  const name = e => e.id ? '#' + e.id : e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const where = e => { const p = []; for (let n = e; n && n !== document.body && p.length < 3; n = n.parentElement) { p.unshift(name(n)); if (n.id) break; } return p.join(' > '); };
  const label = e => (e.textContent || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 30);
  const m = {overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), clipped: [], overlaps: [], corrupt: [], tiny: [], smallTaps: []};
  const bad = /\bNaN\b|\bundefined\b|\[object Object\]|-\$0\.00\b/;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const host = t.parentElement, text = t.textContent.trim();
    if (!host || !text || /^(SCRIPT|STYLE|TEXTAREA|CODE)$/.test(host.tagName) || host.closest('[aria-hidden=true],.sr-only') || !visible(host)) continue;
    const hit = text.match(bad);
    if (hit) m.corrupt.push(where(host) + ' shows "' + hit[0] + '"');
    const size = parseFloat(getComputedStyle(host).fontSize);
    if (size < 11 && !host.closest('svg')) m.tiny.push(where(host) + ' ' + size + 'px "' + text.slice(0, 24) + '"');
  }
  const scrolls = e => { for (let n = e.parentElement; n; n = n.parentElement) { const s = getComputedStyle(n); if (/(auto|scroll|hidden)/.test(s.overflowX) && n.scrollWidth > n.clientWidth) return true; } return false; };
  // Name the innermost elements past the right edge, so an overflow comes with a selector.
  m.overflowers = m.overflow > 1 ? [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > document.documentElement.clientWidth + .5 && e.checkVisibility()
    && !scrolls(e) && ![...e.children].some(c => c.getBoundingClientRect().right > document.documentElement.clientWidth + .5)).slice(0, 3).map(e => where(e) + ' right=' + Math.round(e.getBoundingClientRect().right)) : [];
  const controls = [...document.querySelectorAll('button, a[href], [role=tab], select, input:not([type=hidden])')].filter(visible);
  for (const c of controls) {
    const r = c.getBoundingClientRect();
    if ((r.left < -1 || r.right > innerWidth + 1) && !scrolls(c)) m.clipped.push(where(c) + ' "' + label(c) + '" at x=' + Math.round(r.left) + '…' + Math.round(r.right));
    if (isMobile && c.matches('nav *, [role=tab], .button-primary, #stack-tabs *, .strike-count button, dialog[open] button') && (r.width < 40 || r.height < 40))
      m.smallTaps.push(where(c) + ' "' + label(c) + '" ' + Math.round(r.width) + '×' + Math.round(r.height));
  }
  // Overlapping text labels: sibling text-bearing elements (and SVG <text>) whose boxes cross.
  const texts = [...document.querySelectorAll('svg text, label, th, button, .badge, [class*=label]')].filter(e => visible(e) && e.textContent.trim());
  const groups = new Map();
  for (const e of texts) { const p = e.parentElement; if (!groups.has(p)) groups.set(p, []); groups.get(p).push(e); }
  for (const list of groups.values()) for (let i = 0; i < list.length && m.overlaps.length < 20; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i].getBoundingClientRect(), b = list[j].getBoundingClientRect();
    const x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (x > 2 && y > 2 && !list[i].contains(list[j]) && !list[j].contains(list[i])) m.overlaps.push(where(list[i]) + ' "' + label(list[i]) + '" overlaps "' + label(list[j]) + '" by ' + Math.round(x) + '×' + Math.round(y) + 'px');
  }
  return m;
}

const visibleIn = (page, sel) => page.locator(sel).first().isVisible().catch(() => false);
const go = async (page, hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(150); };
const settle = page => page.waitForLoadState('networkidle', {timeout: 8000}).catch(() => {});
const closeDialogs = async page => { for (let i = 0; i < 3 && await page.locator('dialog[open]').count(); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); } };

/** Each step opens one screen, then returns {ready, notes: [], fail: [], warn: []} from its own checks. */
const tour = {
  'desktop-views': [
    ['Paper Workspace · Positions & Risk', '#paper', async p => { await p.locator('[data-paper=positions]').first().click().catch(() => {}); return {ready: '#paper-workspace'}; }],
    ['Paper Workspace · Trade Journal', '#paper', async p => {
      await p.locator('[data-paper=journal]').first().click().catch(() => {});
      const dupes = await p.locator('#stack-tabs >> text=/^\\s*Trade Journal\\s*$/').count();
      return {ready: '#paper-workspace', [dupes ? 'warn' : 'notes']: [dupes ? 'Top nav still has a Trade Journal tab' : 'No duplicate Trade Journal top tab']};
    }],
    ['Options Scanner', '#scanner', async () => ({ready: '#stack-scanner'})],
    ['Strategy Builder · Strike Ladder (SPY)', '#finder', async p => {
      await p.locator('#wheel-tab-ladder').click().catch(() => {});
      const pills = await p.locator('#option-lab .strike-count button:visible').allTextContents().catch(() => []);
      const ten = p.locator('#option-lab .strike-count button', {hasText: /^10$/}).first();
      if (await ten.isVisible().catch(() => false)) await ten.click();
      await p.waitForTimeout(400);
      const far = await p.locator('#wheel-strikes').innerText().then(t => /\$850\b/.test(t)).catch(() => false);
      const res = {ready: '#wheel-strikes', notes: ['Strike pills: ' + (pills.join(' | ') || 'none')], warn: []};
      if (!pills.length) res.warn.push('Strike-count selector (10|20|30|40|All) not found');
      if (far) res.warn.push('Far-OTM $850 strike visible at 10 strikes');
      return res;
    }],
    ['Strategy Builder · Payoff & Compare', '#finder', async p => {
      await p.locator('#wheel-tab-payoff').click().catch(() => {});
      await p.waitForTimeout(500);
      const sizes = await p.locator('#wheel-compare svg text, #option-lab svg text').evaluateAll(t => t.filter(e => e.getBoundingClientRect().width).map(e => parseFloat(getComputedStyle(e).fontSize)));
      const off = sizes.filter(s => s < 10 || s > 14);
      return {ready: '#option-lab', notes: ['SVG text ' + (sizes.length ? Math.min(...sizes) + '–' + Math.max(...sizes) + 'px over ' + sizes.length + ' labels' : 'none found')],
        warn: off.length ? [off.length + ' SVG labels outside 10–14px'] : []};
    }],
    ['Leaderboard · weeks burst', '#leaderboard', async p => {
      await settle(p);
      const flashes = await p.evaluate(async () => {
        const seen = [];
        const obs = new MutationObserver(rs => { for (const r of rs) for (const n of r.addedNodes) if (/Snapshot unavailable/i.test(n.textContent ?? '')) seen.push(n.textContent.trim().slice(0, 60)); });
        obs.observe(document.body, {subtree: true, childList: true, characterData: true});
        for (const sel of ['#stack-leaderboard [data-week]', '#stack-leaderboard [data-strategy]', '#stack-leaderboard [data-sort]', '#stack-leaderboard [data-week]'])
          for (const e of [...document.querySelectorAll(sel)].slice(0, 4)) { e.click(); await new Promise(r => setTimeout(r, 40)); }
        await new Promise(r => setTimeout(r, 1200));
        obs.disconnect();
        return seen;
      });
      return {ready: '#stack-leaderboard', fail: flashes.length ? ['"Snapshot unavailable." flashed ' + flashes.length + '× during 40ms bursts'] : [], notes: ['40ms burst across weeks, strategies, sorts']};
    }],
  ],
  'desktop-modals': [
    ['Review Ticket drawer', '#finder', p => reviewTicket(p, false)],
    ['Option Chain (SPY)', '#chain', p => chain(p, false)],
    ['Market chart overlay', '#paper', async p => {
      const watch = p.locator('.watch-item').first();
      if (!await watch.isVisible().catch(() => false)) return {ready: '#paper-workspace', warn: ['No watchlist item to open the chart']};
      await watch.click();
      await p.locator('#market-card').waitFor({timeout: 5000}).catch(() => {});
      const lines = await p.locator('#market-card').innerText().then(t => ['strike', 'break', 'high', 'low'].filter(w => new RegExp(w, 'i').test(t))).catch(() => []);
      return {ready: '#market-card', notes: ['Chart mentions: ' + (lines.join(', ') || 'none of strike/breakeven/high/low')], after: async () => {
        await p.keyboard.press('Escape'); await p.waitForTimeout(300);
        return await visibleIn(p, '#market-card') ? {fail: ['Esc did not close the chart']} : {};
      }};
    }],
    ['Command Palette (Ctrl+K)', '#paper', async p => {
      await p.evaluate(() => document.activeElement?.blur());
      await p.keyboard.press('Control+k');
      const open = await p.locator('#command-palette[open]').waitFor({timeout: 2000}).then(() => true).catch(() => false);
      if (!open) return {ready: 'body', fail: ['Ctrl+K did not open the command palette']};
      await p.keyboard.press('ArrowDown');
      return {ready: '#command-palette', after: async () => {
        await p.keyboard.press('Escape'); await p.waitForTimeout(300);
        return await visibleIn(p, '#command-palette[open]') ? {fail: ['Esc did not close the palette']} : {};
      }};
    }],
    ['Auth modal (Sign In / Create Account)', '#paper', async p => {
      // Sites with app accounts show Sign In; Preview signs in through Auth0 from "Return to live workspace or sign-in".
      let btn = p.locator('#account-signin');
      if (!await btn.isVisible().catch(() => false)) btn = p.locator('#leave-paper');
      if (!await btn.isVisible().catch(() => false)) return {ready: 'body', fail: ['No visible sign-in button']};
      const name = (await btn.textContent()).trim();
      await btn.click();
      const opened = await p.locator('dialog[open]').first().waitFor({timeout: 8000}).then(() => true).catch(() => false);
      if (!opened) return {ready: 'body', fail: ['"' + name + '" opened no sign-in dialog']};
      return {ready: 'dialog[open]', notes: ['"' + name + '" opens: ' + (await p.locator('dialog[open] h2').first().textContent().catch(() => 'the sign-in form')).trim()], after: async () => {
        const auth0 = p.locator('#live-drawer[open] #live-connect');
        if (await auth0.isVisible().catch(() => false)) {
          // Stop at the door: prove the button asks Auth0 for its login page without leaving the app.
          await p.route(u => u.hostname.endsWith('.auth0.com'), r => r.abort());
          const asked = p.waitForRequest(r => /\.auth0\.com\/authorize\?/.test(r.url()), {timeout: 8000}).then(() => true).catch(() => false);
          await auth0.click();
          if (!await asked) return {fail: ['The dialog\'s sign-in button did not reach the Auth0 login page']};
        }
        await p.keyboard.press('Escape'); await p.waitForTimeout(300);
        return await p.locator('dialog[open]').count() ? {fail: ['Esc did not close the sign-in dialog']} : {};
      }};
    }],
  ],
  'mobile-tour': [
    ['Mobile Paper Workspace', '#paper', async () => ({ready: '#paper-workspace'})],
    ['Mobile Options Scanner', '#scanner', async () => ({ready: '#stack-scanner'})],
    ['Mobile Strike Ladder', '#finder', async p => {
      await p.locator('#wheel-tab-ladder').click().catch(() => {});
      await p.waitForTimeout(400);
      const active = await p.locator('#option-lab .strike-count [aria-pressed=true], #option-lab .strike-count .active').first().textContent().catch(() => null);
      const ten = active?.trim() === '10', seen = await aboveDock(p, '#wheel-strikes tbody tr:has(button)', 30);
      return {ready: '#wheel-strikes', notes: [...(ten ? ['Mobile strike default: 10'] : []), ...(seen >= 3 ? [seen + ' strike rows show above the tab bar'] : [])],
        warn: ten ? [] : ['Mobile strike default: ' + (active?.trim() ?? 'not shown') + ' (expected 10)'],
        fail: seen >= 3 ? [] : ['Only ' + seen + ' strike rows show above the tab bar']};
    }],
    ['Mobile Payoff & Compare', '#finder', async p => { 
      await p.locator('#wheel-tab-payoff').click().catch(() => {});
      await p.locator('#wheel-compare svg').first().waitFor({timeout: 8000}).catch(() => {});
      await p.waitForTimeout(500);
      const whole = await p.evaluate(() => {
        const chart = [...document.querySelectorAll('#wheel-compare svg')].map(e => e.getBoundingClientRect()).sort((a, b) => b.height - a.height)[0];
        return Boolean(chart?.height) && chart.top >= 0 && chart.bottom <= document.querySelector('#stack-tabs').getBoundingClientRect().top;
      });
      return {ready: '#option-lab', [whole ? 'notes' : 'fail']: [whole ? 'The whole payoff chart shows above the tab bar' : 'The payoff chart is cut off or below the tab bar']};
    }],
    ['Mobile Leaderboard', '#leaderboard', async p => {
      await p.locator('#stack-leaderboard tbody tr').first().waitFor({timeout: 8000}).catch(() => {});
      await p.waitForTimeout(600);
      const shown = await aboveDock(p, '#stack-leaderboard tbody tr', 60);
      return {ready: '#stack-leaderboard', [shown ? 'notes' : 'fail']: [shown ? 'First contract card shows without scrolling' : 'No contract card above the tab bar']};
    }],
    ['Mobile Review Ticket sheet', '#finder', p => reviewTicket(p, true)],
    ['Mobile Option Chain sheet', '#chain', p => chain(p, true)],
  ],
};

/** How many matching elements show at least `px` of height between the top of the screen and the fixed tab bar. */
const aboveDock = (p, sel, px) => p.evaluate(([sel, px]) => {
  const dock = document.querySelector('#stack-tabs').getBoundingClientRect().top;
  return [...document.querySelectorAll(sel)].filter(e => {
    const r = e.getBoundingClientRect();
    let top = Math.max(r.top, 0), bottom = Math.min(r.bottom, dock);
    // Rows scrolled out of their own table box do not count.
    for (let n = e.parentElement; n; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowY)) { const b = n.getBoundingClientRect(); top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
    return r.height && bottom - top >= Math.min(px, r.height);
  }).length;
}, [sel, px]);

async function reviewTicket(p, isMobile) {
  await p.locator('#wheel-tab-picks').click().catch(() => {});
  const review = p.locator('#wheel-best-card .review-wheel').first();
  if (!await review.waitFor({timeout: 10000}).then(() => true).catch(() => false)) return {ready: 'body', warn: ['No Top Pick to review (no chain data?)']};
  await review.click();
  const dlg = p.locator('dialog[open]').first();
  await dlg.waitFor({timeout: 4000}).catch(() => {});
  const res = {ready: 'dialog[open]', notes: [], warn: [], fail: []};
  const text = await dlg.innerText().catch(() => '');
  const action = text.match(/SELL TO OPEN[^\n]{0,40}(CASH-SECURED PUT|COVERED CALL|UNCOVERED[^\n]{0,20})/i);
  (action ? res.notes : res.warn).push(action ? 'Action: ' + action[0].replace(/\s+/g, ' ') : 'No explicit "SELL TO OPEN · <strategy>" label');
  const sliders = dlg.locator('.negotiator input[type=range]'); // Price sliders only; the payoff scenario slider is a different control.
  const count = await sliders.count();
  if (isMobile && count > 1) res.warn.push(count + ' price sliders in the sheet (expected 1)');
  if (count) {
    const before = await dlg.innerText();
    await sliders.first().focus(); await p.keyboard.press('End'); await p.waitForTimeout(250);
    (before !== await dlg.innerText() ? res.notes : res.warn).push(before !== await dlg.innerText() ? 'Slider updates credit/return live' : 'Moving the slider changed nothing');
  } else res.warn.push('No negotiator slider');
  const copy = dlg.locator('.negotiator-copy').first();
  if (await copy.isVisible().catch(() => false)) {
    await copy.click();
    const ok = await dlg.locator('.negotiator-copy', {hasText: 'Copied'}).waitFor({timeout: 2000}).then(() => true).catch(() => false);
    (ok ? res.notes : res.fail).push(ok ? 'Copy limit order works' : 'Copy limit order did not confirm');
  }
  if (isMobile) {
    const geo = await p.evaluate(() => {
      const d = document.querySelector('dialog[open]');
      const close = [...d.querySelectorAll('button')].find(b => /^(×|✕|close)$/i.test((b.textContent || b.getAttribute('aria-label') || '').trim()));
      const cta = [...d.querySelectorAll('.button-primary, button[type=submit]')].filter(b => b.getBoundingClientRect().height).pop();
      const c = close?.getBoundingClientRect(), r = cta?.getBoundingClientRect();
      return {closeTopRight: c ? c.right > innerWidth - 80 && c.top < 120 : null, ctaBottom: r ? Math.round(r.bottom) : null, vh: innerHeight};
    });
    if (geo.closeTopRight === false || geo.closeTopRight === null) res.warn.push('No × in the top-right of the sheet');
    if (geo.ctaBottom != null && geo.ctaBottom > geo.vh) res.fail.push('Bottom CTA clipped: rect.bottom ' + geo.ctaBottom + ' > innerHeight ' + geo.vh);
  }
  res.after = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(300); return await p.locator('dialog[open]').count() ? {fail: ['Esc did not close the review ticket']} : {}; };
  return res;
}

async function chain(p, isMobile) {
  // The ticket reviewed in an earlier step must lead to its own expiry and strike.
  const banner = p.locator('#selected-contract'), ticket = [];
  if (await banner.isVisible().catch(() => false)) {
    const [, date, strike] = (await banner.textContent()).match(/(\d{4}-\d\d-\d\d) · \$([\d.,]+)/) ?? [];
    await banner.click();
    await p.locator('dialog[open]').getByRole('button', {name: 'Full chain', exact: true}).click();
    const same = await p.waitForFunction(([date, strike]) => document.querySelector('#lab-expirations [aria-pressed=true]')?.dataset.expiration === date &&
      document.querySelector('#lab-ladder .lab-ticket-row .lab-strike')?.textContent === strike, [date, strike], {timeout: 10000}).then(() => true).catch(() => false);
    ticket.push(same, 'Full chain ' + (same ? 'opens' : 'did not open') + ' the ticket\'s ' + date + ' expiry with $' + strike + ' marked');
    await p.waitForTimeout(400);
  }
  await p.locator('#lab-ladder').waitFor({state: 'attached', timeout: 8000}).catch(() => {});
  const pills = await p.locator('#lab-strike-window [data-strikes]').evaluateAll(b => b.map(e => e.dataset.strikes));
  const ten = p.locator('#lab-strike-window [data-strikes="10"]');
  if (await ten.isVisible().catch(() => false)) { await ten.click(); await p.waitForTimeout(400); }
  // Spot and ±1 SD marker rows are dividers, not strikes.
  const rows = await p.locator('#lab-ladder tbody tr:not(.lab-spot-row):not(.lab-boundary)').count();
  const atm = await p.locator('#lab-ladder .lab-spot-row').count();
  const res = {ready: '#lab-ladder', notes: ['Switcher: ' + (pills.join(' | ') || 'none') + ' · ' + rows + ' rows at 10'], warn: [], fail: []};
  if (ticket.length) (ticket[0] ? res.notes : res.fail).push(ticket[1]);
  else res.warn.push('No reviewed ticket, so Full chain was not checked');
  if (isMobile) {
    const seen = await aboveDock(p, '#lab-ladder tbody tr:not(.lab-spot-row):not(.lab-boundary)', 20);
    (seen >= 3 ? res.notes : res.fail).push(seen + ' strike rows show above the tab bar');
  }
  if (!atm) res.warn.push('No ATM divider found in the chain');
  if (isMobile && !await visibleIn(p, '#lab-side')) res.warn.push('Calls | Puts toggle not visible');
  if (isMobile && rows > 13) res.warn.push(rows + ' rows shown, expected about 10 around ATM');
  return res;
}

// Preview access goes to the reviewed site only, never to fonts or other hosts.
const unlock = (ctx, base, access) => Object.keys(access).length && ctx.route(u => u.origin === base, r => r.continue({headers: {...r.request().headers(), ...access}}));

async function run(browser, base, sheet, vp, secret) {
  const ctx = await browser.newContext({viewport: vp, locale: 'en-US', timezoneId: 'America/New_York', serviceWorkers: 'block',
    permissions: ['clipboard-read', 'clipboard-write'], isMobile: vp === mobile, hasTouch: vp === mobile});
  await unlock(ctx, base, secret);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  let cur = null;
  page.on('console', m => { if (cur && m.type() === 'error' && !/Failed to load resource/.test(m.text())) cur.consoleErrors.push(m.text().slice(0, 140)); });
  page.on('pageerror', e => cur?.pageErrors.push(e.message.slice(0, 140)));
  page.on('response', r => { if (cur && r.status() >= 400 && ![401, 403].includes(r.status())) cur.failedRequests.push(r.request().method() + ' ' + new URL(r.url()).pathname + ' → ' + r.status()); });
  await page.goto(base + '/#paper', {waitUntil: 'domcontentloaded'});
  await page.locator('#paper-workspace').waitFor().catch(() => {});
  await settle(page);
  for (const [name, hash, open] of tour[sheet]) {
    const n = steps.filter(s => s.sheet === sheet).length + 1;
    cur = {sheet, n, name, vp: vp.width + '×' + vp.height, hash, consoleErrors: [], pageErrors: [], failedRequests: [], notes: [], warnings: [], fails: []};
    steps.push(cur);
    await closeDialogs(page);
    const t0 = Date.now();
    await go(page, hash);
    const r = await open(page).catch(e => ({ready: 'body', fail: ['Step threw: ' + e.message.split('\n')[0].slice(0, 100)]}));
    if (!await page.locator(r.ready).first().waitFor({state: 'attached', timeout: 8000}).then(() => true).catch(() => false)) cur.fails.push(r.ready + ' never appeared');
    await settle(page);
    cur.loadMs = Date.now() - t0;
    await page.waitForTimeout(300);
    Object.assign(cur, await page.evaluate(measure, vp === mobile));
    cur.notes.push(...r.notes ?? []); cur.warnings.push(...r.warn ?? []); cur.fails.push(...r.fail ?? []);
    cur.shot = path.join(raw, sheet + '-' + String(n).padStart(2, '0') + '.png');
    await page.screenshot({path: cur.shot});
    if (r.after) { const a = await r.after(); cur.fails.push(...a.fail ?? []); }
  }
  cur = null;
  await ctx.close();
}

async function signedIn(browser, base, secret) {
  // Optional: app-account views. The password goes only into the form field, never into logs or the brief.
  const ctx = await browser.newContext({viewport: desktop});
  await unlock(ctx, base, secret);
  const page = await ctx.newPage();
  await page.goto(base + '/#paper', {waitUntil: 'domcontentloaded'});
  const btn = page.locator('#account-signin');
  if (!await btn.waitFor({timeout: 8000}).then(() => true).catch(() => false)) { await ctx.close(); return; }
  await btn.click();
  await page.locator('dialog[open] input[name=identifier]').fill(process.env.GEMINI_BRIEF_USER);
  await page.locator('dialog[open] input[name=password]').fill(process.env.GEMINI_BRIEF_PASS);
  await page.locator('dialog[open] form:visible button[type=submit]').click();
  await page.locator('#account-signout').waitFor({timeout: 10000}).catch(() => {});
  for (const [name, hash] of [['Signed-in Paper', '#paper'], ['Signed-in Live', '#portfolio']]) {
    await go(page, hash); await settle(page);
    const s = {sheet: 'desktop-modals', n: steps.filter(x => x.sheet === 'desktop-modals').length + 1, name, vp: '1440×900', hash, consoleErrors: [], pageErrors: [], failedRequests: [], notes: [], warnings: [], fails: [], loadMs: 0};
    Object.assign(s, await page.evaluate(measure, false));
    s.shot = path.join(raw, 'desktop-modals-' + String(s.n).padStart(2, '0') + '.png');
    await page.screenshot({path: s.shot});
    steps.push(s);
  }
  await ctx.close();
}

function grade(s) {
  if (s.fails.length || s.pageErrors.length || s.consoleErrors.length || s.failedRequests.length || s.corrupt.length || s.overflow > 1) return 'FAIL';
  if (s.warnings.length || s.clipped.length || s.overlaps.length || s.tiny.length || s.smallTaps.length) return 'WARN';
  return 'PASS';
}

async function sheet(browser, file, title, list, width, cols) {
  const esc = t => String(t).replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[c]);
  const tiles = list.map(s => `<figure><figcaption><b>S${Object.keys(tour).indexOf(s.sheet) + 1}.${s.n}</b> · ${esc(s.name)} · ${s.vp} · <span class="${s.status}">${s.status}</span> · overflow ${s.overflow}px · ${s.consoleErrors.length + s.pageErrors.length} errs</figcaption><img src="${pathToFileURL(s.shot).href}"></figure>`).join('');
  const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:24px;background:#0b0f14;color:#e6edf3;font-family:Inter,"Segoe UI",system-ui,sans-serif}
h1{font-size:28px;margin:0 0 20px}main{display:grid;grid-template-columns:repeat(${cols},1fr);gap:20px}
figure{margin:0;background:#121821;border:1px solid #263241;border-radius:10px;overflow:hidden}
figcaption{padding:10px 14px;font-size:17px;border-bottom:1px solid #263241}img{display:block;width:100%}
.PASS{color:#3fd68b;font-weight:700}.WARN{color:#f5b942;font-weight:700}.FAIL{color:#ff5d5d;font-weight:700}</style>
<h1>${esc(title)}</h1><main>${tiles}</main>`;
  const htmlFile = file.replace(/\.png$/, '.html');
  await writeFile(htmlFile, html);
  const ctx = await browser.newContext({viewport: {width, height: 900}, deviceScaleFactor: 1});
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(htmlFile).href);
  await page.waitForLoadState('load');
  await page.screenshot({path: file, fullPage: true});
  await ctx.close();
}

function brief(target, health, sheets) {
  const git = c => { try { return execSync(c, {stdio: ['ignore', 'pipe', 'ignore']}).toString().trim(); } catch { return '?'; } };
  const cell = t => String(t).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const issues = [];
  for (const s of steps) {
    const at = `${s.name} (${s.vp}, open \`${s.hash}\`)`;
    for (const t of [...s.pageErrors, ...s.consoleErrors]) issues.push([0, at, 'JS error: ' + t]);
    for (const t of s.failedRequests) issues.push([0, at, 'API ' + t]);
    for (const t of s.corrupt) issues.push([0, at, 'Corrupt value: ' + t]);
    for (const t of s.fails) issues.push([0, at, t]);
    if (s.overflow > 1) issues.push([1, at, 'Page scrolls sideways by ' + s.overflow + 'px' + (s.overflowers?.length ? ' · past the edge: ' + s.overflowers.join(', ') : '')]);
    for (const t of s.clipped.slice(0, 3)) issues.push([1, at, 'Clipped control: ' + t]);
    for (const t of s.overlaps.slice(0, 3)) issues.push([1, at, 'Overlapping labels: ' + t]);
    for (const t of s.warnings) issues.push([1, at, t]);
    for (const t of s.smallTaps.slice(0, 3)) issues.push([1, at, 'Tap target < 40px: ' + t]);
    if (s.tiny.length) issues.push([2, at, s.tiny.length + ' text nodes under 11px, e.g. ' + s.tiny[0]]);
  }
  issues.sort((a, b) => a[0] - b[0]);
  const shown = issues.slice(0, 60);
  const lines = [
    '# Options Lab · Gemini visual review brief', '',
    '## Run metadata',
    `- Target: ${target}`,
    `- Time (ET): ${new Date().toLocaleString('en-US', {timeZone: 'America/New_York'})}`,
    `- Git: \`${git('git rev-parse --abbrev-ref HEAD')}\` @ \`${git('git rev-parse --short HEAD')}\`${git('git status --porcelain') ? ' (working tree has uncommitted changes)' : ''}`,
    `- /api/health: ${health}`,
    `- Viewports: desktop 1440×900, mobile 390×844 · ${steps.length} steps · ${steps.filter(s => s.status === 'FAIL').length} FAIL, ${steps.filter(s => s.status === 'WARN').length} WARN`, '',
    '## Screen-by-screen scorecard',
    '| # | View | Viewport | Status | Load ms | Overflow | Console errs | API errs | Layout/Text issues | Notes |', '|---|---|---|---|---|---|---|---|---|---|',
    ...steps.map(s => `| S${Object.keys(tour).indexOf(s.sheet) + 1}.${s.n} | ${cell(s.name)} | ${s.vp} | ${s.status} | ${s.loadMs} | ${s.overflow}px | ${s.consoleErrors.length + s.pageErrors.length} | ${s.failedRequests.length} | clipped ${s.clipped.length}, overlaps ${s.overlaps.length}, corrupt ${s.corrupt.length}, tiny ${s.tiny.length}${s.smallTaps?.length ? ', small taps ' + s.smallTaps.length : ''} | ${cell([...s.notes, ...s.warnings].join('; ').slice(0, 160) || '—')} |`), '',
    '## Top problems (ranked)',
    ...(shown.length ? shown.map(([l, at, t]) => `- **P${l}** · ${at}: ${cell(t)}`) : ['- None found.']),
    ...(issues.length > shown.length ? [`- …and ${issues.length - shown.length} more (lower priority).`] : []), '',
    '## Files to drag into Gemini',
    ...sheets.map(f => `- \`${f}\``), `- \`${path.join(out, 'GEMINI-BRIEF.md')}\``, '',
    'Ask Gemini: "Review these three contact sheets and the scorecard. For each P0/P1, confirm it in the screenshot, explain the likely cause, and propose the smallest CSS/JS fix."',
  ];
  return lines.slice(0, 200).join('\n') + '\n';
}

const server = local ? await serve() : null;
const base = server?.base ?? url.replace(/\/$/, '');
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim(), token = process.env.VERCEL_OIDC_TOKEN;
// Same access as the paper agent: a short-lived token from the linked Vercel project.
if (!local && !bypass && !token && !args.includes('--protected') && existsSync('.vercel/project.json')) {
  process.exit(spawnSync(process.execPath, ['node_modules/vercel/dist/vc.js', 'env', 'run', '--', process.execPath, fileURLToPath(import.meta.url), ...args, '--protected'], {stdio: 'inherit'}).status ?? 1);
}
const secret = local ? {} : bypass ? {'x-vercel-protection-bypass': bypass, 'x-vercel-set-bypass-cookie': 'true'} : token && base.endsWith('.vercel.app') ? {'x-vercel-trusted-oidc-idp-token': token} : {};
await rm(out, {recursive: true, force: true});
await mkdir(raw, {recursive: true});
const executablePath = [process.env.CHROME_PATH, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && existsSync(p));
const {instance:browser,close:closeBrowser} = await launchAuditBrowser({headless: !args.includes('--headed'), slowMo, executablePath});
const sheets = [path.join(out, '01-desktop-views.png'), path.join(out, '02-desktop-modals.png'), path.join(out, '03-mobile-tour.png')];
let health = 'unreachable';
try {
  const h = await fetch(base + '/api/health', {headers: secret}).then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))).catch(e => ({error: e.message}));
  health = h.error ? 'unreachable (' + h.error + ')' : JSON.stringify({status: h.status ?? h.ok, leaderboardSettlement: h.leaderboardSettlement ?? 'not reported'}).slice(0, 300);
  if (h.error) throw new Error('The app did not answer at ' + base + '. Check Preview access.'); // never photograph a login page
  await run(browser, base, 'desktop-views', desktop, secret);
  await run(browser, base, 'desktop-modals', desktop, secret);
  await run(browser, base, 'mobile-tour', mobile, secret);
  if (process.env.GEMINI_BRIEF_USER && process.env.GEMINI_BRIEF_PASS) await signedIn(browser, base, secret);
  for (const s of steps) s.status = grade(s);
  await sheet(browser, sheets[0], 'Sheet 1 · Desktop main views (1440×900)', steps.filter(s => s.sheet === 'desktop-views'), 1800, 2);
  await sheet(browser, sheets[1], 'Sheet 2 · Desktop modals, drawers & states (1440×900)', steps.filter(s => s.sheet === 'desktop-modals'), 1800, 2);
  await sheet(browser, sheets[2], 'Sheet 3 · Mobile tour (390×844)', steps.filter(s => s.sheet === 'mobile-tour'), 1260, 3);
} finally {
  await closeBrowser();
  server?.close();
}
const report = path.join(out, 'GEMINI-BRIEF.md');
await writeFile(report, brief(local ? 'local (public/ + API handler, signed out, no keys)' : base, health, sheets));
for (const f of [...sheets, report]) assert.ok(statSync(f).size > 0, f + ' is empty');
console.log('Gemini brief ready. Drag these into Gemini:');
for (const f of [...sheets, report]) console.log('  ' + f);
console.log(`${steps.length} steps · ${steps.filter(s => s.status === 'FAIL').length} FAIL · ${steps.filter(s => s.status === 'WARN').length} WARN`);
