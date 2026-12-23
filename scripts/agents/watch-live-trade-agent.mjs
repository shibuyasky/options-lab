// Watchable browser agent: finds one open short option, checks every live stat with its own arithmetic, and works the price negotiator.
//   npm run agent:watch-live-trade             the fixed Preview in a visible window. You sign in yourself; the agent waits up to 90 seconds.
//   npm run agent:watch-live-trade:headless    this checkout on localhost, real market quotes, made-up account
// Flags: --headed | --headless, --local, --url <origin>, --slowmo <ms>, --symbol, --expiry, --strike, --type call|put, --credit, --label
// The contract in package.json is an example. It only reads, types prices and opens drawers: it never submits a ticket or an order.
// The repository is public, so a signed-in run prints page text in the terminal and keeps it out of the report.
import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {createRun, installHud, localApp, lowContrast, writeReport} from './watch-kit.mjs';

const PREVIEW = 'https://optionslab-preview.vercel.app';
const text = {type: 'string'}, flag = {type: 'boolean'};
const {values: flags} = parseArgs({options: {headed: flag, headless: flag, local: flag, url: text, slowmo: text, symbol: {...text, default: 'FIGR'}, expiry: text, strike: text, type: {...text, default: 'call'}, credit: text, label: {...text, default: 'Latest run'}}});
const headed = Boolean(flags.headed) && !flags.headless, slowMo = Number(flags.slowmo ?? (headed ? 550 : 0));
if (!Number.isFinite(slowMo) || slowMo < 0) throw Error('--slowmo takes milliseconds');
const target = flags.url ? new URL(flags.url) : headed && !flags.local ? new URL(PREVIEW) : null;
if (target && target.protocol !== 'https:' && target.hostname !== 'localhost' && target.hostname !== '127.0.0.1') throw Error('--url must be https or localhost');
const symbol = flags.symbol.toUpperCase(), expiry = flags.expiry ?? '', strike = Number(flags.strike), credit = Number(flags.credit), call = flags.type.toLowerCase() === 'call', kind = call ? 'CALL' : 'PUT';
if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) || !/^\d{4}-\d\d-\d\d$/.test(expiry) || !(strike > 0) || !(credit > 0) || !['call', 'put'].includes(flags.type.toLowerCase())) throw Error('Give --symbol, --expiry YYYY-MM-DD, --strike, --type call|put and --credit');
const today = new Date().toLocaleDateString('en-CA', {timeZone: 'America/New_York'});
if (expiry < today) throw Error(symbol + ' ' + expiry + ' has expired. Pass the contract you hold now, for example: npm run agent:watch-live-trade -- --expiry YYYY-MM-DD --strike 30');
const REPORT = target || headed ? 'docs/obsidian/research/live-trade-agent-report.md' : 'dist/audit/live-trade-agent-report.md', STEPS = 11;
const shotDir = path.posix.join('dist/audit/live-trade-agent', flags.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
const run = createRun({steps: STEPS, headed, target, shotDir}), {checks, facts, issues, breathe, hud, say, begin, pageText, check, glide, click, shot} = run;
const improvements = [];
// Step titles and check names go into the public report, so a signed-in run never names the contract there.
const named = target ? 'your contract' : symbol + ' ' + expiry + ' $' + strike + ' ' + flags.type;
let page;

// Made-up account holding the example contract in the Overview, the Wheel Ledger and the Journal.
const opened = new Date(Date.now() - 7 * 864e5).toISOString();
const sample = {
  accounts: make => [make('sample', 'Sample Margin', '****0001', 1500, 4200, [...(call ? [{kind: 'stock', ticker: symbol, currency: 'USD', quantity: 200, averageCost: 25, marketValue: 5400}] : []),
    {kind: 'option', ticker: symbol, currency: 'USD', quantity: -1, multiplier: 100, putCall: kind, strike, expiration: expiry, averageCost: credit, marketValue: -credit * 100}])],
  cycles: [{id: 'sample-cycle', accountId: 'sample', account: {name: 'Sample Margin', number: '****0001'}, ticker: symbol, currency: 'USD', status: call ? 'call_open' : 'put_open', netPremium: credit * 100, capital: 2500, shares: call ? 100 : 0,
    tracked: true, positionsMatch: true, rolledContracts: 0, openOptions: [{kind, strike, expiration: expiry, multiplier: 100, contracts: 1}], startedAt: opened, closedAt: null, rawCostBasis: call ? 25 : null, adjustedCostBasis: call ? 25 - credit : null, annualizedYield: null}],
  entries: [{id: '33333333-3333-4333-8333-333333333333', source: 'broker', ticker: symbol, strategy: call ? 'Covered call' : 'Cash-secured put', tradedOn: opened.slice(0, 10), tags: [], note: '', createdAt: opened, updatedAt: opened, advice: null,
    trade: {ticker: symbol, side: kind, action: 'Sold to open', strike, expiration: expiry, contracts: 1, price: credit, credit: credit * 100, delta: null, monthlyYieldPct: null, realizedPnl: null, quoteAt: null, currency: 'USD'}}],
};

const number = value => { const found = String(value ?? '').replace(/[,\s]/g, '').match(/([−-]?)\$?([−-]?)(\d+(?:\.\d+)?)/); return found ? (found[1] || found[2] ? -1 : 1) * Number(found[3]) : null; };
const near = (actual, expected, tolerance) => actual !== null && Number.isFinite(expected) && Math.abs(actual - expected) <= tolerance + 1e-9;
const dollars = value => value === null || !Number.isFinite(value) ? '—' : (value < 0 ? '−$' : '$') + Math.abs(value).toFixed(2);
/** Compares a displayed value with this file's own calculation: $0.05 for money, 0.1 points for percentages. */
const same = (name, shown, expected, tolerance = .05) => check(name, near(number(shown), expected, tolerance), pageText('shows ' + (shown ?? 'nothing') + ', expected ' + (Number.isFinite(expected) ? expected.toFixed(2) : expected)));
const daysLeft = Math.round((Date.parse(expiry) - Date.parse(today)) / 864e5);

const app = target ? null : await localApp(sample), origin = target?.origin ?? app.origin;
await mkdir(shotDir, {recursive: true});
let context, browser;
const started = new Date(), options = {channel: 'chrome', headless: !headed, slowMo, args: ['--window-size=1456,1010', '--window-position=0,0'], ignoreDefaultArgs: ['--enable-automation']};
const view = {viewport: {width: 1440, height: 900}, colorScheme: 'dark'};
try {
  // The Preview run keeps its own ignored profile, so one sign-in lasts between runs. It never reads your normal Chrome profile.
  if (target) context = await chromium.launchPersistentContext(path.resolve('.playwright-live-agent-profile'), {...options, ...view});
  else { browser = await chromium.launch(options); context = await browser.newContext(view); }
  await context.addInitScript(installHud, origin);
  run.page = page = context.pages()[0] ?? await context.newPage();
  const consoleErrors = [], networkErrors = [];
  page.on('response', r=>{if (r.url().startsWith(origin+'/') && r.status()>=400) networkErrors.push(r.status()+' '+new URL(r.url()).pathname);});
  page.on('requestfailed',r=>{if (r.url().startsWith(origin+'/') && !/ABORTED/.test(r.failure()?.errorText ?? '')) networkErrors.push(new URL(r.url()).pathname);});
  async function layout(name) {
    for (const [width,height] of [[1280,800],[1920,1080],[390,844],[1440,900]]) {
      await page.setViewportSize({width,height});
      const overflow = await page.evaluate(async ()=>{
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        const elements = [document.documentElement,...document.querySelectorAll('dialog[open],.scan-table,.strike-scroll,#market-card')];
        return Math.max(...elements.filter(e=>e.clientWidth).map(e=>e.scrollWidth-e.clientWidth));
      });
      check(name+' at '+width+'×'+height+' has 0 px horizontal overflow',overflow===0,overflow+' px');
    }
  }
  page.on('pageerror', error => consoleErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && page.url().startsWith(origin)) consoleErrors.push(message.text() + ' ' + (URL.canParse(message.location().url) ? new URL(message.location().url).pathname : '')); });
  const stats = page.locator('dialog.trade-stats[open]'), ticket = page.locator('dialog.contract-review[open]:not(.trade-stats):not(.scan-review)');
  const statsReady = () => page.waitForFunction(() => document.querySelector('dialog.trade-stats[open]')?.dataset.state === 'ready', null, {timeout: 60000});
  const read = (dialog, keys) => dialog.evaluate((e, list) => Object.fromEntries(list.map(key => [key, e.querySelector('[data-stat="' + key + '"]')?.textContent ?? null])), keys);
  /** Bid, ask, chosen price and fill odds as the negotiator shows them. Null when it has no usable quote. */
  const strip = dialog => dialog.evaluate(e => {
    const box = e.querySelector('.negotiator'), ends = box?.querySelectorAll('.negotiator-ends span');
    if (!ends?.length) return null;
    const bar = box.querySelector('.negotiator-bar').getBoundingClientRect(), dot = box.querySelector('.negotiator-bar i').getBoundingClientRect();
    return {bid: ends[0].textContent, ask: ends[1].textContent, label: box.querySelector('.negotiator-bar strong').textContent, price: box.querySelector('input[type=number]').value, odds: box.querySelector('[data-stat=odds]').textContent,
      at: 100 * (dot.left + dot.width / 2 - bar.left) / bar.width, chips: Object.fromEntries([...box.querySelectorAll('.negotiator-chips button')].map(b => [b.dataset.price, b.textContent])), playbook: box.querySelector('.negotiator-playbook').textContent};
  });

  await begin('Open the Overview');
  await page.goto(origin + '/');
  if (target && headed) console.log('  Sign in yourself in the agent window if it asks. Waiting up to 90 seconds.');
  await page.locator('#workspace').waitFor({state: 'visible', timeout: target && headed ? 90000 : 20000})
    .catch(() => { throw Error('The signed-in workspace did not open in time. Sign in once in the agent window (npm run agent:watch-live-trade), then run it again.'); });
  await page.waitForFunction(() => !document.querySelector('#account-net').textContent.includes('—'), null, {timeout: 20000}).catch(() => check('Synced balances loaded', false, 'No USD balance appeared within 20 s'));
  await page.locator('#tab-portfolio').click();
  await layout('Overview');
  await shot('overview');

  await begin('Sync the broker and look for ' + named);
  const sync = page.locator('#sync-broker');
  if (await sync.isEnabled()) {
    await click(sync, 'Syncing the broker');
    await page.waitForFunction(() => !/Syncing/.test(document.querySelector('#sync-broker').textContent), null, {timeout: 60000});
    check('Sync finishes and the button is ready again', await sync.isEnabled());
  } else check('A connected broker can be synced', Boolean(target), target ? 'No broker is connected, so this run uses the manual preview' : 'Sync stayed disabled');
  const rows = page.locator('#broker-tables .holding-contract').filter({has: page.getByRole('button', {name: 'Stats ' + symbol, exact: true, includeHidden:true})}), wanted = await page.evaluate(([s, date, k]) => [s, new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'}), k], [symbol, expiry, strike]);
  const pick = async (list, needs) => { for (const item of await list.all()) { const words = await item.innerText(); if (needs.every(word => words.includes(word))) return item; } return null; };
  const overviewRow = await pick(rows, [symbol, wanted[1], String(strike)]), where = [];
  if (overviewRow) where.push('Overview');
  const before = consoleErrors.length;
  for (const [tab, name, selector] of [['#tab-wheel', 'Wheel Ledger', '.wheel-open-legs button'], ['#tab-journal', 'Journal', '.journal-card .builder-actions button']]) {
    await click(page.locator(tab), 'Searching the ' + name);
    const button = page.locator(selector).filter({hasText: /^Stats$/});
    await button.first().waitFor({state: 'visible', timeout: target ? 12000 : 8000}).catch(() => {});
    const labels = await button.evaluateAll(list => list.map(e => e.getAttribute('aria-label') ?? ''));
    const index = labels.findIndex(label => label.includes(symbol) && label.includes('$' + strike.toFixed(2)) && label.includes(wanted[1]));
    if (index < 0) continue;
    where.push(name);
    await click(button.nth(index), 'Opening Stats from the ' + name);
    await statsReady();
    check(target ? 'Stats opens wherever the contract is listed' : 'Stats opens from the ' + name, (await stats.innerText()).includes(symbol));
    await click(stats.locator('.review-close'), 'Closing the stats');
  }
  if (target) console.log('    Found in: ' + (where.join(', ') || 'none. Using the manual preview'));
  else check('The contract is listed in the Overview, Wheel Ledger and Journal', where.length === 3, where.join(', '));
  check('Searching opens no console errors', consoleErrors.length === before, pageText(consoleErrors.slice(before).join('; ')));

  await begin('Open Live Trade Stats');
  if (overviewRow) {
    await click(page.locator('#tab-portfolio'), 'Back to the Overview');
    await click(overviewRow.getByRole('button', {name: 'More actions ' + symbol, exact: true}), 'Opening contract actions');
    await click(overviewRow.getByRole('button', {name: 'Stats ' + symbol, exact: true}), 'Opening Stats for the contract');
  } else {
    await say('Not in the synced positions, so opening the manual preview link');
    await page.goto(origin + '/?inspectTrade=' + [symbol, expiry, strike, call ? 'C' : 'P', credit].join(':'));
  }
  await stats.waitFor({state: 'visible', timeout: 30000});
  await statsReady();
  const drawerText = await stats.innerText();
  check('The badge says whether the trade is synced or manual', overviewRow ? /Synced position/i.test(drawerText) : /Manual \/ Unsynced Preview|Synced position/i.test(drawerText));
  for (const title of ['Live P&L & Profit Capture', 'Negotiation & Execution Edge', 'Safety, Greeks & Outcome', 'Next Step']) check('Card: ' + title, drawerText.includes(title));
  check('No NaN, undefined or null on screen', !/NaN|undefined|\bnull\b/.test(drawerText));
  check('Drawer does not overflow', await stats.evaluate(e => e.scrollWidth <= e.clientWidth + 1));
  const faint = await page.evaluate('(' + lowContrast + ')("dialog.trade-stats")');
  check('Drawer text meets WCAG AA contrast', !faint.length, pageText(faint.slice(0, 4).join('; ')));
  await shot('stats');

  await begin('Recalculate every stat independently');
  const shown = await read(stats, ['entry', 'mark', 'pnl', 'pnl-ask', 'captured', 'fill', 'fill-quote', 'edge-bid', 'edge-mid', 'spot', 'cushion', 'dte', 'delta', 'prob', 'term', 'pace', 'breakeven', 'max-profit', 'guidance']);
  const contracts = Number(drawerText.match(/(\d+) contracts?/)?.[1] ?? 1), basis = number(drawerText.match(/average cost of (\$[\d,.]+)/)?.[1]);
  const quote = await page.evaluate(async q => { const r = await fetch('/api/market/chain?' + new URLSearchParams(q), {credentials: 'same-origin'}); return r.ok ? r.json() : null; }, {symbol, marketOnly: 'true', includeClosed: 'true', expiration: expiry});
  const contract = (call ? quote?.calls : quote?.puts)?.find(row => row.strike === strike), fill = number(shown.fill);
  if (!contract) {
    check('The feed lists the contract', false, pageText((quote?.provider ?? 'No feed') + ' returned no $' + strike + ' ' + flags.type + ' for ' + expiry));
  } else {
    const spot = number(shown.spot), [bid, ask] = (shown['fill-quote'] ?? '').split('–').map(number), units = 100 * contracts, mark = number(shown.mark);
    if (!target) same('Entry credit is the example fill', shown.entry, credit * 100);
    else same('Entry credit is the fill × 100 × contracts', shown.entry, fill * units);
    check('Spot matches the feed', near(spot, quote.spot, Math.max(.05, quote.spot * .01)), pageText(dollars(spot) + ' vs ' + dollars(quote.spot)));
    same('Days left', shown.dte, daysLeft, 0);
    if (contract.bid >= 0 && contract.ask > 0 && contract.ask >= contract.bid) {
      // The screen's own bid and ask are the inputs, so a quote that moves between two requests cannot fail the arithmetic.
      check('Bid and ask match the feed', near(bid, contract.bid, .05) && near(ask, contract.ask, .05), pageText(dollars(bid) + ' – ' + dollars(ask)));
      const mid = (bid + ask) / 2, pnl = (fill - mid) * units;
      same('Current mark is the midpoint', shown.mark, mid, .006);
      same('Open P&L', shown.pnl, pnl);
      same('P&L if closed at the ask', shown['pnl-ask'], (fill - ask) * units);
      same('% of max profit captured', shown.captured, 100 * pnl / (fill * units), .1);
      same('Price improvement vs bid', shown['edge-bid'], (fill - bid) * units);
      same('Edge versus midpoint', shown['edge-mid'], (fill - mid) * units);
      check('The edge card says it uses the quote now', /compares your fill with the quote now/.test(drawerText));
      if (mark !== null && (ask - bid) / mid > .5) improvements.push('The example contract has a spread above 50% of its midpoint, so its Open P&L at the midpoint is soft. The drawer also shows P&L at the ask; a last-trade price would narrow this, but the feed sends no trade time.');
    } else {
      check('Missing quotes are shown as unknown, not zero', shown.mark === '—' && shown.pnl === '—', pageText(shown.mark + ' / ' + shown.pnl));
      facts.push(['Quote', 'the feed sent no usable bid and ask for the example contract, so P&L stays unknown']);
    }
    const cushion = call ? strike - spot : spot - strike, base = call ? basis ?? spot : strike, term = 100 * fill / (call ? spot : strike);
    same('OTM cushion in dollars', shown.cushion, cushion);
    check('OTM cushion in percent', near(number(shown.cushion?.split('(')[1]), 100 * cushion / spot, .1), pageText(shown.cushion));
    const estimated = contract.deltaSource === 'estimated_bs';
    if (Number.isFinite(contract.delta)) {
      same('Delta', shown.delta, contract.delta, .03);
      // From IV it differs from 1 − |Δ|: higher for a call, lower for a put.
      check('Est. probability OTM is between 0 and 100', number(shown.prob) >= 0 && number(shown.prob) <= 100, shown.prob);
      check('Delta is labelled by its source', /Est\. Δ/.test(drawerText) === estimated, contract.deltaSource ?? 'no source');
    } else check('A missing delta stays unknown', shown.delta === '—');
    same('Term return', shown.term, term, .1);
    if (daysLeft > 0) same('30-day pace', shown.pace, term * 30 / daysLeft, .1);
    same('Effective breakeven', shown.breakeven, base - fill);
    same('Max total profit', shown['max-profit'], (call ? strike - base + fill : fill) * units);
    check('A next step is suggested', /On Track|Take-Profit Window|Testing Strike|Quote needed|Check buyback ask/.test(shown.guidance ?? ''), target ? pageText(shown.guidance) : shown.guidance);
    if (!target) facts.push(['Example contract', symbol + ' ' + expiry + ' $' + strike.toFixed(2) + ' ' + flags.type + ' · bid ' + dollars(contract.bid) + ' / ask ' + dollars(contract.ask) + ' · ' + quote.provider + (quote.marketState === 'closed' ? ' last close' : ' ' + quote.dataSource) + ' · made-up fill at ' + dollars(credit)]);
  }

  await begin('Negotiate the buyback and preview a roll');
  const closing = await strip(stats);
  if (closing) {
    const [bid, ask] = [number(closing.bid), number(closing.ask)];
    for (const [key, label] of [['fast', 'Fast'], ['target', 'Sweet Spot'], ['stretch', 'Patient']]) {
      await click(stats.locator('[data-price=' + key + ']'), 'Buyback: ' + label);
      const now = await strip(stats), price = Number(now.price), values = await read(stats, ['cost', 'pnl-limit', 'kept']);
      check(label + ' buyback stays inside the quote', price >= bid - 1e-9 && price <= ask + 1e-9 && (key !== 'fast' || near(price, ask, .001)), pageText(now.price));
      same(label + ': cost to close', values.cost, price * 100 * contracts);
      same(label + ': P&L at this price', values['pnl-limit'], (fill - price) * 100 * contracts);
    }
    await shot('buyback');
  } else facts.push(['Buyback', 'not priced, because the quote was unusable']);
  const roll = stats.getByRole('button', {name: 'Preview Roll Candidates'});
  if (await roll.isEnabled()) {
    await click(roll, 'Comparing later expirations');
    await page.waitForFunction(() => { const e = document.querySelector('.trade-rolls'); return e?.textContent && !/Comparing/.test(e.textContent); }, null, {timeout: 60000});
    const rolls = await stats.locator('.trade-rolls').innerText();
    check('Roll preview lists net prices or says why not', /Net (credit|debit) \$[\d,.]+ at target prices|No later strike|could not be loaded/.test(rolls), pageText(rolls.split('\n').slice(0, 2).join(' ')));
    check('Roll preview is review only', !/No later|could not/.test(rolls) ? /Review only: nothing is ordered/.test(rolls) : true);
    await stats.locator('.trade-rolls').evaluate(e => e.scrollIntoView({block: 'center'}));
    await layout('Stats and roll drawer');
    await shot('rolls');
  }
  check('The drawer has no order button', !await stats.getByRole('button', {name: /submit|place|confirm|send order/i}).count());

  await begin('Open the chart with strike and breakeven lines');
  const errorsBefore = consoleErrors.length, breakeven = number(shown.breakeven);
  await click(stats.getByRole('button', {name: /^Open Chart/}), 'Opening the ' + symbol + ' chart');
  const drawn = await page.waitForFunction(([s, k]) => document.querySelector('#market-symbol').textContent === s && (document.querySelector('#market-card [data-strikes]')?.dataset.strikes ?? '').split(' ').includes(k) && document.querySelector('#market-card canvas')?.width > 200, [symbol, strike.toFixed(2)], {timeout: 30000}).then(() => true, () => false);
  const chart = await page.evaluate(() => { const e = document.querySelector('#market-card [data-strikes]'); return {type: e?.dataset.type ?? '', strikes: e?.dataset.strikes ?? ''}; });
  check('Chart draws candles and the ' + (target ? '' : '$' + strike.toFixed(2) + ' ') + 'strike line', drawn && chart.type !== 'line' && chart.type !== 'area', 'type ' + chart.type);
  check('Chart draws the breakeven line', breakeven !== null && chart.strikes.split(' ').some(value => near(Number(value), breakeven, .01)), pageText(chart.strikes));
  check('Chart opens without console errors', consoleErrors.length === errorsBefore, pageText(consoleErrors.slice(errorsBefore).join('; ')));
  await breathe(1200);
  await layout('Market Snapshot');
  await shot('chart');
  await click(page.locator('#market-hide'), 'Closing the chart');

  await begin('Search for FIGR and inspect the Scanner');
  await click(page.locator('#tab-scanner'),'Opening the Options Scanner');
  const scanner = page.locator('#csp-workspace');
  const search = scanner.locator('.scan-tickers input');
  await search.fill('figre');
  const suggestion = scanner.locator('.ticker-suggest [role=option]').filter({hasText:'FIGR'}).first();
  await click(suggestion,'Choosing FIGR from figre');
  check('Fuzzy ticker resolves to FIGR',await scanner.locator('.ticker-chip').filter({hasText:'FIGR'}).count()===1);
  await click(scanner.locator('[data-value=CALL]'),'Covered calls');
  await click(scanner.locator('.scan-form > .button-primary'),'Scan FIGR');
  await page.waitForFunction(()=>/Scan complete|Partial scan|Scan failed|No listed|limit reached/.test(document.querySelector('#csp-workspace .scan-status').textContent),null,{timeout:120000});
  const rejected = scanner.getByRole('button',{name:/Show .*filtered out/});
  if (!await scanner.locator('tbody tr').count() && await rejected.count()) await click(rejected,'Inspect filtered strikes');
  const table = scanner.locator('.scan-table');
  check('Scanner has seven columns and no repeated feed labels',await table.locator('thead th').count()===7 &&
    !/Avg cost unknown|Delayed · Yahoo/.test(await table.locator('tbody').innerText()));
  await layout('Scanner');
  await shot('scanner');
  await begin('Strategy Builder pricing and the contract in the ladder');
  await click(page.locator('#tab-strategy'), 'Opening the Strategy Builder');
  await page.locator('#lab-symbol').fill(symbol);
  await page.locator('#lab-symbol').press('Enter');
  await click(page.locator(call ? '#wheel-cat-csp' : '#wheel-cat-cc'),'Check the other side of the chain');
  await click(page.locator('#wheel-tab-picks'),'Top Picks');
  await page.waitForFunction(s=>{const t=document.querySelector('#wheel-best-card').textContent;return t.includes(s) && t.includes('listed expirations checked');},symbol,{timeout:120000});
  await layout('Top Picks');
  await click(page.locator('#wheel-tab-ladder'),'Strike Ladder');
  await page.locator('.strike-table tbody tr:not(.strike-spot)').first().waitFor();
  await layout('Strike Ladder');
  await click(page.locator(call ? '#wheel-cat-cc' : '#wheel-cat-csp'), 'Ranking ' + symbol);
  await click(page.locator('#wheel-tab-picks'), 'Top Picks');
  const card = page.locator('#wheel-best-card');
  await page.waitForFunction(s => { const words = document.querySelector('#wheel-best-card').textContent; return words.includes(s) && words.includes('listed expirations checked'); }, symbol, {timeout: 120000});
  const widen = card.getByRole('button', {name: 'Show best available contracts'});
  if (await widen.count()) await click(widen, 'Nothing passes, so showing the best available contracts');
  const details = card.locator('details[data-panel=price]');
  if (await details.count()) {
    const prices = async () => (await details.locator('summary').first().textContent()).match(/\$[\d,.]+/g).map(number), boxes = () => card.locator('.wheel-stat-box').allInnerTexts();
    const builder = page.locator('#wheel-terminal-controls, #panel-strategy').locator('.pricing-toggle').first();
    const [bid, goal] = await prices();
    check('Upfront credit uses the target by default', near(number((await boxes())[1].split('\n').at(-1)), goal * 100, .05), pageText((await boxes())[1].replace('\n', ' ')));
    await click(builder.locator('[data-pricing=bid]'), 'Pricing: Bid (Instant)');
    check('Bid pricing uses the quoted credit', near(number((await boxes())[1].split('\n').at(-1)), bid * 100, .05), pageText((await boxes())[1].replace('\n', ' ')));
    await click(builder.locator('[data-pricing=target]'), 'Pricing: Target (Mid)');
    await click(details.locator('summary').first(), 'Opening the inline negotiator');
    await details.locator('.negotiator').waitFor({state: 'visible'});
    await shot('builder-negotiator');
    await click(details.locator('summary').first(), 'Closing the inline negotiator');
  } else {
    check('The builder explains why nothing qualifies', /Why no match|No usable/.test(await card.innerText()));
    facts.push(['Strategy Builder pick', 'none, so pricing was tested in the Review Ticket only']);
  }
  await click(page.locator('#wheel-tab-ladder'), 'Opening the Strike Ladder');
  const dates = page.locator('#strike-expiration');
  await dates.waitFor({state: 'visible'});
  const listed = await dates.locator('option').evaluateAll(list => list.map(e => e.value));
  if (listed.includes(expiry)) {
    await dates.selectOption(expiry);
    await page.waitForFunction(() => !/Loading|Comparing/.test(document.querySelector('#wheel-best-card').textContent), null, {timeout: 60000});
  }
  const key = expiry + '/' + strike;
  let review = page.locator('.strike-table button[data-row="' + key + '"]');
  check('The ladder lists the example contract', await review.count() === 1, pageText(key));
  // The ladder disables Review on a row that fails a rule (wide spread, no free shares), so review the nearest strike that passes.
  if (await review.count() === 1 && await review.isDisabled()) {
    check('A row that fails a rule cannot be reviewed and says why', (await review.locator('xpath=ancestor::tr').locator('.strike-status').innerText()).trim().length > 0);
    const open = await page.locator('.strike-table button[data-row]:not([disabled])').evaluateAll((list, k) => list.map(b => b.dataset.row).sort((a, b) => Math.abs(a.split('/')[1] - k) - Math.abs(b.split('/')[1] - k)), strike);
    if (open.length) {
      review = page.locator('.strike-table button[data-row="' + open[0] + '"]');
      facts.push(['Review Ticket', 'the example contract fails a ladder rule, so the nearest strike that passes was reviewed']);
    } else {
      // After the close every strike can fail the spread rule; the Top Picks card still reviews the best available contract.
      await click(page.locator('#wheel-tab-picks'), 'No ladder row passes, so back to Top Picks');
      if (await widen.count()) await click(widen, 'Showing the best available contracts');
      review = card.locator('.review-wheel');
      if (!await review.count()) throw new Error('Neither the ladder nor Top Picks offered a contract to review');
      facts.push(['Review Ticket', 'no ladder strike passed its rules, so the Top Picks contract was reviewed']);
    }
  }
  await click(review, 'Opening the Review Ticket');
  await ticket.waitFor({state: 'visible'});
  await shot('review-ticket');

  await begin('Work the price negotiator in the Review Ticket');
  let deal = await strip(ticket);
  if (!deal) {
    facts.push(['Review Ticket', 'the example contract had no bid, so the nearest quoted strike was used']);
    check('A contract without a bid says so instead of inventing a price', /No bid|No usable bid/.test(await ticket.innerText()));
    await click(ticket.locator('.review-close'), 'Closing the ticket');
    const quoted = await page.locator('.strike-table tbody tr:not(.strike-spot)').evaluateAll((list, k) => list.filter(r => Number(r.querySelector('.strike-bid')?.textContent) > 0).map(r => r.querySelector('button').dataset.row).sort((a, b) => Math.abs(a.split('/')[1] - k) - Math.abs(b.split('/')[1] - k))[0], strike);
    if (!quoted) throw Error('No strike on ' + expiry + ' has a bid, so the negotiator cannot be exercised now.');
    await click(page.locator('.strike-table button[data-row="' + quoted + '"]'), 'Opening the nearest strike with a bid');
    await ticket.waitFor({state: 'visible'});
    deal = await strip(ticket);
  }
  const bid = number(deal.bid), ask = number(deal.ask), term = label => ticket.evaluate((e, name) => [...e.querySelectorAll('dt')].find(dt => dt.textContent === name)?.nextElementSibling?.textContent ?? null, label);
  const spot = number(await term('Spot')), title = await ticket.locator('h2').textContent(), reviewStrike = number(title.match(/\$[\d,.]+/)[0]), dte = Number((await ticket.locator('header').first().innerText()).match(/(\d+) DTE/)[1]);
  const held = call ? number((await page.locator('#wheel-cost-basis').inputValue()) || null) : null, base = call ? held ?? spot : reviewStrike;
  check('Walk playbook gives one plain instruction', /^(Try|The market is|Bid and ask match)/.test(deal.playbook), target ? '' : deal.playbook);
  const audit = async label => {
    const now = await strip(ticket), price = Number(now.price), v = await read(ticket, ['credit', 'term', 'pace', 'breakeven', 'max-profit', 'boost']), expectedTerm = 100 * price / (call ? spot : reviewStrike), gain = (price - bid) * 100;
    const wrong = [[v.credit, price * 100, .05], [v.term, expectedTerm, .1], ...(dte > 0 ? [[v.pace, expectedTerm * 30 / dte, .1]] : []), [v.breakeven, base - price, .05], ...(call ? [[v['max-profit'], (reviewStrike - base + price) * 100, .05]] : [])].filter(([shown, expected, tolerance]) => !near(number(shown), expected, tolerance));
    check(label + ': credit, term return, 30-day pace, breakeven and max profit', !wrong.length, pageText(wrong.length ? wrong.map(([s, e]) => s + ' ≠ ' + e.toFixed(2)).join('; ') : '$' + now.price + ' · ' + v.credit + ' · ' + v.term + ' · ' + v.pace));
    check(label + ': gain versus the bid', gain < .5 ? v.boost === null : near(number(v.boost), gain, .05) && near(number(v.boost.split('(')[1]), 100 * gain / (bid * 100), 1), pageText(v.boost ?? 'no gain at the bid'));
    check(label + ': marker and price agree', near(now.at, ask > bid ? 100 * (price - bid) / (ask - bid) : 50, 2) && now.label.endsWith('$' + price.toFixed(2)), pageText(now.label + ' at ' + now.at.toFixed(0) + '%'));
    return {price, odds: now.odds};
  };
  const seen = [];
  for (const [name, label] of [['fast', 'Fast (Bid)'], ['target', 'Sweet Spot'], ['stretch', 'Stretch']]) {
    await click(ticket.locator('[data-price=' + name + ']'), label + ' · ' + deal.chips[name]);
    seen.push(await audit(label));
  }
  await shot('negotiator');
  check('Fast is the bid and is instant', near(seen[0].price, bid, .001) && /Instant/.test(seen[0].odds), pageText(seen[0].odds));
  check('Prices rise from Fast to Sweet Spot to Stretch', seen[0].price <= seen[1].price && seen[1].price <= seen[2].price, pageText(seen.map(s => s.price.toFixed(2)).join(' → ')));
  const slider = ticket.locator('.negotiator input[type=range]'), field = ticket.locator('.negotiator input[type=number]');
  if (ask > bid) {
    await click(ticket.locator('[data-price=fast]'), 'Back to the bid');
    await click(ticket.getByRole('button', {name: 'Raise the limit one tick'}), 'One tick up');
    const up = await audit('Stepper +');
    check('One tick up raises the price', up.price > bid, pageText(up.price.toFixed(2)));
    await click(ticket.getByRole('button', {name: 'Lower the limit one tick'}), 'One tick down');
    check('One tick down returns to the bid', near((await audit('Stepper −')).price, bid, .001));
    await glide(slider);
    await say('Dragging the slider across the spread');
    for (const part of [.35, .7, 1]) {
      await slider.evaluate((e, value) => { e.value = value; e.dispatchEvent(new Event('input', {bubbles: true})); }, bid + (ask - bid) * part);
      await audit('Slider at ' + part * 100 + '%');
    }
    check('The ask is marked unlikely to fill', /Unlikely/.test((await strip(ticket)).odds), pageText((await strip(ticket)).odds));
  }
  for (const [typed, limit, name] of [[ask + 5, ask, 'above the ask'], [.001, bid, 'below the bid']]) {
    await field.fill(String(typed));
    await field.press('Tab');
    check('A price ' + name + ' is pulled back inside the quote', near(Number(await field.inputValue()), limit, .001), pageText(await field.inputValue()));
  }
  await begin('Check assignment exposure and downside');
  await click(ticket.locator('.impact-stress summary'),'Portfolio Impact & Stress');
  const stress = await ticket.locator('.impact-stress').innerText();
  check('Both downside scenarios and concentration have values', ['Position −10%','Position −20%','after assignment'].every(label=>stress.toLowerCase().includes(label.toLowerCase())) && !/NaN|undefined/.test(stress));
  await layout('Review ticket and stress');
  check('Live stays review only', /Review only/.test(await ticket.innerText()) && !await ticket.getByRole('button', {name: /confirm/i}).filter({visible: true}).and(ticket.locator(':enabled')).count());
  await click(ticket.locator('.review-close'), 'Closing the ticket');

  await begin('Write the scorecard');
  check('No network errors during the mission',networkErrors.length===0,pageText(networkErrors.slice(0,4).join(', ')));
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
improvements.push('Brokers send no bid and ask from the moment of the fill, so the edge card compares with the quote now and says so. Saving the quote when a sync first sees a new fill would make it exact.',
  'Fill odds come from the position inside the spread, not from order-book data. Comparing them with your real fills over time would calibrate them.');
await writeReport(run, {file: REPORT, title: 'Live trade agent report', script: 'scripts/agents/watch-live-trade-agent.mjs', label: flags.label, steps: STEPS, started, shotDir, improvements,
  mode: (headed ? 'headed' : 'headless') + ' · slow motion ' + slowMo + ' ms',
  where: target ? origin + ', signed-in account (page text is not recorded)' : 'this checkout on localhost, real quotes, made-up account holding the example contract'});
