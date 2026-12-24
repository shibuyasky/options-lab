import {wheelDecision} from '../../public/components/wheelSearch.js';
import {marketDay} from '../../public/components/optionMath.js';
import {dateLabel} from '../../public/ui.js';

export const preview = 'https://optionslab-preview.vercel.app';
export const start = 100_000;
export const usd = n => Number.isFinite(n) ? n.toLocaleString('en-US',{style:'currency',currency:'USD'}) : 'unknown';
export const amount = s => {
  const value = String(s ?? '').trim().replace(/[$,]/g,'');
  return /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;
};

// Browser percentages and deltas are rounded. Only exact source data can authorize a paper click.
export function qualify(chain, side, holding, cash, now = Date.now()) {
  if (chain?.dataSource !== 'live' || !['PUT','CALL'].includes(side) || chain.symbol !== holding.ticker ||
      !Number.isFinite(chain.spot) || chain.spot <= 0 || !Array.isArray(chain.puts) || !Array.isArray(chain.calls)) return [];
  const call = side === 'CALL';
  if (call && (!(holding.available >= 1) || !(holding.shares >= 100) || !(holding.basis > 0))) return [];
  const key = call ? 'calls' : 'puts';
  const contracts = chain[key].filter(c=>c.kind===side && c.deltaSource==='reported' && c.expiration===chain.expiration);
  const {rows} = wheelDecision([{...chain,[key]:contracts}], side, now, call ? holding.basis : null);
  return rows.filter(row => row.expiration === chain.expiration && row.dte > 0 && row.dte <= 45 &&
    row.freshUntil > now && row.reasons.length === 0 && row.score >= 65 &&
    row.deltaSource === 'reported' && Number.isFinite(row.delta) && Math.abs(row.delta) <= .30 &&
    row.gap === 0 && (call || row.monthly >= 5) && row.monthly <= 10 && row.multiplier === 100 &&
    row.bid > 0 && row.strike > 0 && row.ask >= row.bid &&
    (call ? row.strike >= holding.basis : Number.isFinite(cash) && cash >= row.strike * 100));
}

export function screenRows(rows, side, spot, holding, cash, now = Date.now()) {
  const today = Date.parse(marketDay(now));
  const stats = {seen:rows.length, inWindow:0, delta:0, target:0, ready:0, missingTimes:0, mathErrors:0};
  for (const row of rows) {
    const dte = (Date.parse(row.expiration)-today)/86400000;
    if (!(dte>=0 && dte<=45)) continue;
    stats.inWindow++;
    if (!row.quoteAt) stats.missingTimes++;
    const call = side === 'CALL';
    const capital = call ? spot : row.strike;
    if (!dte || !(row.bid>0) || !(capital>0)) continue;
    const term = row.bid/capital*100, monthly = term*30/dte;
    if (Number.isFinite(row.monthly) && Math.abs(row.monthly-monthly)>.011) stats.mathErrors++;
    if (!Number.isFinite(row.delta) || Math.abs(row.delta)>.30 || (call ? row.delta<0 : row.delta>0)) continue;
    stats.delta++;
    if ((!call && monthly<5) || monthly>10) continue;
    stats.target++;
    if (call ? holding.available>=1 && holding.basis>0 && row.strike>=holding.basis : cash>=capital*100) stats.ready++;
  }
  return stats;
}

// Do not allow broker, order, alert, journal, OAuth or third-party requests. No HTTP writes, even on Preview.
export function permitted(method, url) {
  const u = new URL(url);
  if (method !== 'GET' || u.origin !== preview || u.username || u.password) return false;
  return ['/', '/api/auth/session', '/api/auth/config', '/api/auth/me', '/api/market/chain',
    '/api/market/tape','/api/market/overview','/api/market/symbols','/api/market/chart',
    // Public, read-only: the tab-bar keyboard check wraps onto Leaderboard.
    '/api/leaderboard','/api/leaderboard/weeks'].includes(u.pathname) ||
    /^\/(?!api\/)[\w./-]+\.(?:m?js|css|ico|svg|woff2)$/.test(u.pathname) || u.pathname === '/symbols.json';
}

export async function assertPaper(page) {
  // Launched, not necessarily the visible tab: the paper stack splits into Paper / Finder / Chain tabs.
  if (new URL(page.url()).origin !== preview || await page.locator('#paper-workspace').evaluate(el => el.hidden) ||
      await page.locator('#workspace').isVisible() ||
      // For a visitor the Live button only opens sign-up, and the page must not contain the Live workspace.
      // Preview (data-auth0) keeps it, hidden, because its sign-in is open to the team.
      await page.evaluate(() => document.querySelector('#mode-paper')?.getAttribute('aria-pressed') !== 'true' ||
        document.querySelector('#mode-live')?.getAttribute('aria-pressed') === 'true' ||
        !document.body.dataset.account && document.body.dataset.auth0 == null && Boolean(document.querySelector('[data-account-only]'))) ||
      !/Demo \/ Practice Balance/i.test(await page.locator('#account-mode').innerText())) {
    throw new Error('Paper-only boundary lost');
  }
}

/** Switch the front page (paper | finder | chain) when the tab bar is shown. Finder and chain are the two pages of Strategy Builder. */
export async function tab(page, name) {
  const button = page.locator('#stack-tab-' + (name === 'paper' ? 'paper' : 'chain'));
  if (await button.isVisible() && await button.getAttribute('aria-selected') !== 'true') await button.click();
  if (name !== 'paper') await page.locator('#lab-stacks [data-stack=' + name + ']').click();
}

export async function paperCash(page) {
  return amount(await page.locator('#paper-summary').getAttribute('data-cash'));
}

export async function holdings(page) {
  return page.locator('#paper-results table').first().locator('tbody tr').evaluateAll(rows =>
    rows.map(r=>Array.from(r.cells,c=>c.textContent.trim()))).then(rows=>rows.map(([ticker,shares,basis,price,,available])=>
      ({ticker,shares:amount(shares),basis:amount(basis),price:amount(price),available:amount(available)})));
}

// A generic sample sale can be a different contract. Require displayed terms for this exact contract.
export function ticketMatches(text, row) {
  const expiration = dateLabel(row.expiration);
  const kind = row.kind === 'CALL' ? 'call' : 'put';
  return text.trim() === expiration+' '+kind+' · '+usd(row.strike)+' strike · '+usd(row.bid*100)+' simulated premium per contract.';
}

export function fillMatches(cells, row) {
  const type = row.kind === 'CALL' ? 'covered call' : 'cash-secured put';
  return cells[1]===row.ticker && cells[2]==='Sold '+type+' · '+dateLabel(row.expiration) &&
    amount(cells[3])===row.strike && amount(cells[4])?.toFixed(2)===(row.bid*100).toFixed(2);
}

export function ruleMatches(before, after, fill) {
  const name=fill.ticker+' · '+dateLabel(fill.expiration);
  const profit=name+' · '+fill.kind+' '+usd(fill.strike);
  const added=(title,condition)=>{
    const match=r=>r.title===title && r.condition===condition && r.active;
    return !before.some(match) && after.filter(match).length===1;
  };
  // The DTE reminder belongs to the underlying and expiration. The profit alert also requires the exact strike and side.
  return added(profit,'Profit target ≥ 50%') && added(name,'DTE ≤ 21 days');
}

export async function tryFill(page, chain, row, unreserved, canTrade) {
  await assertPaper(page);
  await tab(page, 'paper');
  await page.locator('#paper-ticker').selectOption(row.ticker);
  const position = (await holdings(page)).find(h=>h.ticker===row.ticker);
  if (!position) return false;
  const paper = page.locator('#paper-workspace');
  const button = paper.getByRole('button',{name:row.kind==='CALL' ?
    'Simulate selling one covered call' : 'Simulate selling one cash-secured put',exact:true});
  if (!await button.isVisible() || !await button.isEnabled() ||
      !ticketMatches(await paper.locator('#paper-status').innerText(),row)) return false;
  const before = await paperCash(page);
  if (before === null) return false;
  const sales = paper.locator('#paper-results table').nth(1).locator('tbody tr');
  const count = await sales.count();
  await assertPaper(page);
  const verified = qualify(chain,row.kind,position,Math.min(before,unreserved));
  if (!canTrade() || !verified.some(r=>r.strike===row.strike && r.bid===row.bid && r.expiration===row.expiration)) return false;
  await button.click({timeout:Math.max(1,Math.min(1200,row.freshUntil-Date.now()))});
  const first = await sales.first().locator('td').allTextContents();
  if (await sales.count()!==count+1 || !fillMatches(first,row) ||
      (await paperCash(page))?.toFixed(2)!==(before+row.bid*100).toFixed(2)) {
    throw new Error('Paper sale and cash or Wheel history did not reconcile. Stop without retry.');
  }
  return true;
}
