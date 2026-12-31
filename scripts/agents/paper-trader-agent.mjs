import {exerciseDesk} from './desk-flow.mjs';
import {checkLifecycle,checkPartialClose,checkRollCards,checkScoreSheet,checkStress,checkTraders,staleLifecycle} from './cockpit-check.mjs';
import {checkAutoSync,checkLastClose,checkMarketOpen,checkWorkspace} from './workspace-check.mjs';
import {chromium} from 'playwright';
import {launchAuditBrowser} from './audit-browser.mjs';
import {existsSync} from 'node:fs';
import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {execFileSync, spawnSync} from 'node:child_process';
import {amount, assertPaper, holdings, paperCash, permitted, preview, screenRows, start, tab, usd} from './paper-wheel.mjs';
import {ivrInBand} from '../../public/components/wheelScore.js';
import {calendarDays,marketDay} from '../../public/components/optionMath.js';
import {checkPaper, PRACTICE_WATCHLIST, ticketLabel} from '../../public/paperDesk.js';
import {createPaperLedger} from '../../public/paperLedger.js';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../../',import.meta.url));
const local = process.argv.includes('--local');
// Fixed spot prices for --local practice chains (the app no longer invents a spot for any ticker).
const localSpots = {SPY:594.36, QQQ:512.75, NVDA:158.75, AAPL:231.18, TSLA:335.72, COIN:238.40, AMD:146.55, OSCR:23.56};
// --width=390 runs one viewport, so the three can run side by side while iterating.
const only = Number(process.argv.find(a=>a.startsWith('--width='))?.slice(8)) || 0;
// The control and script line that failed, without addresses.
const where = e => clean([(e.stack?.match(/[\w-]+\.mjs:\d+/g)??[]).slice(0,2).join(' < '),...e.message.split('\n').slice(0,6)].join(' ')).replace(/https?:\S+/g,'[URL]');
const report = local ? 'dist/audit/paper-local'+(only ? '-'+only : '')+'.md' : 'docs/obsidian/research/03-paper-agent-ux-findings.md';
process.chdir(root);
// Get deployment protection access through the existing Vercel project. Never import a user browser profile.
if (!local && !process.env.VERCEL_OIDC_TOKEN && !process.argv.includes('--protected') && existsSync('.vercel/project.json')) {
  const run = spawnSync(process.execPath, ['node_modules/vercel/dist/vc.js','env','run','--',
    process.execPath,fileURLToPath(import.meta.url),'--protected'], {stdio:'inherit'});
  if (run.status===0 || run.status===1) process.exit(run.status);
  throw Error('Unable to start the protected Preview check');
}

const sections = ['Bugs','Missing Data','High-ROI Feature Ideas'];
const findings = new Map(), runs = [];
const impact = ['Critical','High','Medium','Low'];
const add = (section, level, area, issue, fix) => {
  const key = [section,level,area,issue].join('/');
  findings.set(key,{section,level,area,issue,fix});
};
const bug = (area,message,fix,level=1)=>add(0,level,area,message,fix);
const gap = (area,message,fix,level=1)=>add(1,level,area,message,fix);
const idea = (area,message,fix,level=2)=>add(2,level,area,message,fix);
const clean = s => String(s).replace(/[|\r\n<>`]/g,' ').trim().slice(0,230);
const executablePath = [process.env.CHROME_PATH,chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium','/usr/bin/google-chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&existsSync(p));
const token=process.env.VERCEL_OIDC_TOKEN;
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
  /^(PATH|HOME|TMP|TEMP|TMPDIR|SYSTEMROOT|LOCALAPPDATA|USERPROFILE|PROGRAMFILES|WINDIR|LANG|DISPLAY|XDG_RUNTIME_DIR)$/i.test(k)));
const blocked=new Set();
let fatal=false;
let phase='Start';

async function checkFinder(page) {
  const field=page.locator('#wheel-horizon'), strip=page.locator('#lab-expirations');
  const all=strip.getByRole('button',{name:/All in range/});
  const card=page.locator('#wheel-best-card');
  await page.click('#wheel-tab-picks');
  // Scan details are collapsed under the cards; the checks below read them.
  await card.locator('[data-panel=context] > summary').click();
  assert.ok(await page.locator('.lab-header #wheel-radar').isVisible());
  assert.ok(await page.locator('#wheel-terminal-controls + .lab-expiry-bar').isVisible());
  assert.equal(await field.inputValue(),'45');
  const counts=[];
  for(const days of [45,90,180,365]){
    if(!await field.isVisible())await page.locator('#lab-filters').click(); // Phones keep it behind Filters.
    if(days!==45)await field.selectOption(String(days));
    await card.filter({hasText:'0–'+days+' days · All in range'}).waitFor();
    assert.equal(await all.getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#wheel-horizon-badge').isVisible(),days!==45);
    const chips=strip.locator('button:not([data-expiration=""])');
    const dates=await chips.evaluateAll(nodes=>nodes.map(n=>n.dataset.expiration));
    assert.ok(dates.length>(counts.at(-1)??0) && dates.every(d=>calendarDays(d,Date.now())<=days));
    counts.push(dates.length);
  }
  const chips=strip.locator('button:not([data-expiration=""])');
  for(const [chip,reset] of [[chips.last(),all],[chips.first(),chips.first()]]){
    const date=await chip.getAttribute('data-expiration');
    await chip.click();
    await card.filter({hasText:'365 days · '+date}).waitFor();
    assert.equal(await chip.getAttribute('aria-pressed'),'true');
    assert.ok((await card.locator('.wheel-verdict-worst').innerText()).includes(date));
    const best=await card.locator('.wheel-verdict-best').innerText();
    assert.ok(best.includes(date) || best.includes('No eligible contract'));
    await reset.click();
    await card.filter({hasText:'365 days · All in range'}).waitFor();
  }
  await field.selectOption('45');
  await card.filter({hasText:'0–45 days · All in range'}).waitFor();
  return counts;
}

async function probeChain(page, symbol, side) {
  await tab(page,'finder');
  const button = page.locator(side==='PUT'?'#wheel-cat-csp':'#wheel-cat-cc');
  await button.click();
  const good=page.locator('#wheel-only-good');
  if(!await good.isVisible())await page.locator('#lab-filters').click(); // Phones keep it behind Filters.
  const card=page.locator('#wheel-best-card'), compare=page.locator('#wheel-compare');
  await page.click('#wheel-tab-picks');
  await card.getByText(new RegExp('for '+symbol+'\\b','i')).first().waitFor({state:'visible'});
  // "Showing N Good contracts (≥65%) of M." Counted before switching to all contracts.
  const labels=await card.innerText();
  await page.click('#wheel-tab-payoff');
  const goodCount=Number((await compare.innerText()).match(/Showing (\d+) Good contracts/)?.[1] ?? 0);
  if(await good.getAttribute('aria-pressed')==='true')await good.click();
  const table=page.locator('#wheel-compare > .wheel-ranked-table');
  await table.locator('tbody tr').first().waitFor();
  await table.locator('[data-sort="delta"]').click();
  const sample=await table.evaluate(el=>{
    const fields=Array.from(el.tHead.rows[0].cells,c=>c.querySelector('[data-sort]')?.dataset.sort ?? 'notes');
    const rows=Array.from(el.tBodies[0].rows,r=>Object.fromEntries(Array.from(r.cells,(c,i)=>
      [fields[i], fields[i]==='quoteAt'? c.title : c.innerText.trim()])));
    return {fields,rows};
  });
  const keys=['strike','expiration','bid','delta','monthly','quoteAt','score'];
  const missing=keys.filter(k=>!sample.fields.includes(k));
  if(missing.length)gap('Wheel Finder','Absent columns '+missing.join(', '),'Restore stable column labels.');
  const simulated=/simulat|preview model|practice/i.test(await page.locator('#lab-source').innerText()+' '+labels);
  // Paper practice picks may pass the quality filter (2026-12-13), but only labelled as simulated practice.
  if(simulated && goodCount && !labels.includes('Practice · Simulated Quote'))
    bug('Wheel','Simulated contracts passed the quality filter without the practice label.','Badge every simulated pick "Practice · Simulated Quote".',0);
  if(await good.getAttribute('aria-pressed')==='false')await good.click();
  return {simulated,goodCount,rows:sample.rows.map(r=>({
    expiration:r.expiration, strike:amount(r.strike), bid:amount(r.bid),
    delta:amount(r.delta),monthly:amount(r.monthly?.replace('%','')),quoteAt:r.quoteAt
  }))};
}

async function inspectBuilder(page, side) {
  await tab(page,'chain');
  const name = side==='PUT' ? 'Cash-Secured Put' : 'Covered Call';
  await page.locator('#lab-presets').getByRole('button',{name,exact:true}).click();
  await page.locator('#lab-legs .lab-leg').first().waitFor();
  await page.locator('#lab-chart').waitFor({state:'visible'});
  await page.locator('#lab-chart').press('ArrowRight');
  const iv=page.locator('#lab-iv-shift');
  const before=await page.locator('#lab-iv-value').innerText();
  await iv.press('ArrowRight');
  if(before===await page.locator('#lab-iv-value').innerText())bug('Builder','IV slider did not update its value.','Refresh payoff and value when the slider changes.',2);
  await iv.press('ArrowLeft');
  if(await page.locator('#lab-stage').isEnabled()){
    await page.locator('#lab-stage').click();
    await page.getByRole('button',{name:'Stage for review',exact:true}).click();
    const staged=page.locator('#lab-staged');
    await staged.waitFor({state:'visible'});
    if(!await staged.getByRole('button',{name:/simulate|paper (order|fill|trade)/i}).count()){
      idea('Builder','Review has no explicit paper fill action for '+name+'.','Carry the selected strike, expiry and credit into a paper ticket.',1);
    }
    await staged.getByRole('button',{name:/return to/i}).click();
  } else gap('Builder',name+' cannot be staged.','Explain the unmet requirement beside the stage button.',2);
  await page.locator('#lab-clear').click();
}

async function batch(page,result,canTrade) {
  await tab(page,'paper');
  await page.click('[data-paper=positions]');
  const buttons = page.locator('#wheel-radar-results button[data-ticket]');
  const metric = async name => amount(await page.locator('#paper-summary').getByText(name,{exact:true}).locator('..').locator('dd').textContent());
  const account = {holdings:await holdings(page),power:result.cash,trades:[]};
  let cash=result.cash, reserved=0, equity=0, net=result.net, basis, put;
  async function reconcile() {
    assert.equal(await paperCash(page),cash);
    assert.equal(await metric('Reserved cash'),reserved);
    assert.equal(await metric('Available cash'),cash-reserved);
    assert.equal(await metric('Equity holdings'),equity);
    assert.equal(await metric('Net liquidity'),net);
    assert.equal(amount(await page.locator('#account-net').innerText()),net);
    account.power=cash-reserved;
    account.holdings=await holdings(page);
    // QA-01: the exposure bar's text and meter agree with the summary it is drawn from.
    const risk=(equity+reserved)/net, bar=page.locator('#paper-attention');
    const shown=Number((await bar.innerText()).match(/Portfolio risk ([\d.]+)%/)?.[1]);
    assert.ok(Math.abs(shown-risk*100)<.05,'Exposure text reconciles: '+shown+'% vs '+(risk*100).toFixed(2)+'%');
    const meter=await bar.locator('meter[aria-label="Portfolio risk"]').evaluate(m=>m.value);
    assert.ok(Math.abs(meter-Math.min(1,risk))<1e-3,'Exposure bar matches its text');
  }
  result.eligible=0;
  for (const kind of ['PUT','CALL']) {
    await tab(page,'finder');
    if(kind==='CALL'){
      if(!await page.locator('#wheel-radar').evaluate(d=>d.open))await page.click('#wheel-radar > summary');
      await page.fill('#wheel-radar-form textarea',put.ticker);
      await page.click('#wheel-radar-form button[type=submit]');
    }
    await buttons.first().waitFor();
    const rows=await buttons.evaluateAll(list=>list.map(b=>JSON.parse(b.dataset.ticket)));
    const candidates=rows.map((r,i)=>({r,i})).filter(({r})=>r.kind===kind && checkPaper(r,account));
    result.eligible+=candidates.length;
    const pick=candidates.find(({r})=>!put || r.ticker===put.ticker);
    assert.ok(pick,'No qualifying practice '+kind);
    const {r,i}=pick, button=buttons.nth(i);
    const h=account.holdings.find(p=>p.ticker===r.ticker);
    const call=kind==='CALL', days=calendarDays(r.expiration,Date.now());
    const pct=100*r.bid/(call?h.price:r.strike)*30/days;
    assert.ok(r.source==='simulated' && r.deltaSource==='modeled' && (!call || r.spot===h.price) &&
      days>0 && days<=45 && r.dte===days && Math.abs(r.delta)<=.30 && r.score>=65 &&
      (call || pct>=5) && pct<=10 && Math.abs(pct-r.monthly)<1e-8 && r.ask>=r.bid && r.bid>0 &&
      (call?h.available>=1 && r.strike>=h.basis:account.power>=100*r.strike));
    // The CSP/CC strategy chip sits inside the contract cell; compare the contract text without it.
    const cells=(await button.locator('xpath=ancestor::tr').locator('td').allInnerTexts()).map((text,i)=>i===0?text.replace(/\n?(CSP|CC)$/,''):text);
    // Ticket rows use the short date; management, journal and the report keep the ISO expiration.
    const contract=ticketLabel(r), isoContract=[r.ticker,kind,r.expiration,usd(r.strike)].join(' · ');
    const reserve=call?'100 shares':usd(r.strike*100);
    if (result.width<=767) {
      const overflow=await page.locator('#wheel-radar-results, #wheel-radar-results .table-scroll').evaluateAll(
        nodes=>Math.max(...nodes.map(n=>n.scrollWidth-n.clientWidth)));
      assert.equal(overflow,0,'Radar horizontal overflow');
      console.log(result.width+'px Radar overflow',overflow,'px');
      assert.ok(cells[0].includes(contract) && cells[1].includes(usd(r.ask-r.bid)));
      const mode=button.locator('xpath=ancestor::tr').locator('.review-mobile').filter({hasText:/Practice model/});
      const at=await mode.boundingBox();
      assert.ok(at && at.width>0 && at.x>=0 && at.x+at.width<=result.width,'Practice badge is visible on the phone card');
      assert.equal(cells[2],usd(r.bid*100));
      assert.equal(cells[3],reserve);
    } else {
      assert.deepEqual(cells.slice(0,5),[contract,usd(r.bid)+' / '+usd(r.ask),usd(r.bid*100),reserve,String(days)]);
      assert.equal(cells[5].split(' / ')[1],pct.toFixed(2)+'%');
      assert.match(cells[6],new RegExp('^'+r.delta.toFixed(3).replace('.','\\.')+'\\s*modeled$'));
      assert.equal(cells[7],String(r.v2.wheelScore));
    }
    // Source shows a compact ET time; the exact ISO provenance stays in data attributes.
    const source=await button.locator('xpath=ancestor::tr').locator('.ticket-source').evaluate(el=>({...el.dataset,text:el.innerText}));
    assert.ok(source.asOf===r.asOf && source.optionTime===r.quoteAt && /Simulated Quote/.test(source.text) &&
      !/\d{4}-\d{2}-\d{2}T\d{2}:/.test(source.text),'ticket source provenance');
    await assertPaper(page);
    assert.ok(canTrade() && checkPaper(r,account));
    await button.click();
    const drawer=page.locator('dialog.contract-review[open]');
    await drawer.waitFor();
    assert.equal(await page.locator('#lab-symbol-label').innerText(),r.ticker);
    assert.ok((await drawer.innerText()).includes(r.expiration));
    assert.ok((await drawer.locator('h2').innerText()).includes(usd(r.strike)));
    assert.equal(await paperCash(page),cash);
    // QA-06: the rendered Portfolio Impact numbers, recomputed here. Valid because no other option is open at this point.
    const shownRows=Object.fromEntries(await drawer.locator('.impact-stress .review-metrics > div').evaluateAll(list=>
      list.map(d=>[d.querySelector('dt').textContent,d.querySelector('dd').textContent])));
    const value=label=>{assert.ok(shownRows[label],'missing '+label);return amount(shownRows[label].split(' (')[0].replace('%','').replace('−','-'));};
    const near=(label,expected)=>assert.ok(Math.abs(value(label)-expected)<.0051,label+' shows '+shownRows[label]+', expected '+expected);
    const stress=drop=>{const price=r.spot*(1-drop);
      return 100*(r.bid-(call?Math.max(0,price-r.strike)+r.spot*drop:Math.max(0,r.strike-price)));};
    const term=100*r.bid/(call?r.spot:r.strike);
    near('Holding-period return',term);
    near('30-day pace',term*30/days);
    near(r.ticker+' after assignment',call?0:100*100*r.spot/net);
    near('All put assignments',call?0:100*r.strike);
    near('−10% '+r.ticker,stress(.1));
    near('−20% '+r.ticker,stress(.2));
    await drawer.getByRole('button',{name:'Confirm paper trade'}).click();
    await tab(page,'finder');
    const id='P-'+(result.fills.length+1);
    assert.equal(await button.innerText(),'Filled '+id);
    cash+=Math.round(100*r.bid);
    if(!call)reserved+=100*r.strike;
    net=cash+equity-Math.round(100*r.ask);
    await reconcile();
    if(call)assert.equal(account.holdings.find(p=>p.ticker===r.ticker).available,h.available-1);
    result.fills.push({...r,id,contract:isoContract,reserve});
    const box=page.locator('#paper-management [data-trade="'+id+'"]');
    await tab(page,'paper');
    assert.ok((await box.locator('summary').innerText()).includes(isoContract));
    await page.click('[data-paper=positions]');
    await box.locator('summary').click();
    for(const name of ['Review at 21 DTE','Take profit at 50%'])await box.getByLabel(name).check();
    await assertPaper(page);
    assert.ok(canTrade());
    await box.getByRole('button',{name:'Save rules'}).click();
    assert.match(await box.locator('summary').innerText(),/21 DTE · 50% profit/);
    // Early Exit card: a fresh fill has captured nothing, so pace figures show but no exit signal fires.
    if(!await box.evaluate(d=>d.open))await box.locator('summary').click(); // Save rules redraws the box closed.
    await box.getByRole('button',{name:'Stats',exact:true}).click();
    const exitCard=page.locator('dialog.trade-stats[open] .exit-card');
    await exitCard.waitFor();
    assert.match(await exitCard.innerText(),/Remaining 30d yield/);
    assert.equal(await exitCard.getAttribute('data-signal'),null);
    await page.keyboard.press('Escape');
    await page.locator('dialog.trade-stats[open]').waitFor({state:'hidden'});
    result.managed++;
    await page.click('[data-paper=scanner]');
    await page.locator('#paper-scan').click();
    await page.locator('#paper-notice').filter({hasText:/in-target put/}).waitFor();
    const rescanned=await page.locator('#paper-candidates button[data-ticket]').evaluateAll(list=>list.map(b=>JSON.parse(b.dataset.ticket)));
    assert.ok(!rescanned.some(q=>q.ticker===r.ticker && q.kind===kind && q.expiration===r.expiration && q.strike===r.strike));
    await page.click('[data-paper=positions]');
    await box.locator('summary').click();
    for(const name of ['Review at 21 DTE','Take profit at 50%'])assert.ok(await box.getByLabel(name).isChecked());
    if(days<=21)assert.match(await box.innerText(),/inside 21-day review window/);
    await assertPaper(page);
    assert.ok(canTrade());
    await box.getByRole('button',{name:call?'Simulate Called Away':'Simulate Assignment',exact:true}).click();
    assert.equal(await box.count(),0);
    if (!call) {
      put=r;
      cash-=reserved;
      reserved=0;
      equity=Math.round(r.spot*100);
      basis=Math.round((r.strike-r.bid)*100)/100;
      net=cash+equity;
      await reconcile();
      assert.deepEqual(account.holdings,[{ticker:r.ticker,shares:100,basis,price:r.spot,available:1}]);
      result.assignment={basis,cash,equity,net};
      await page.getByRole('button',{name:'Sell Covered Call',exact:true}).click();
      assert.match(page.url(),/#paper\/trade$/);
      assert.equal(await page.locator('#paper-symbol').inputValue(),r.ticker);
      assert.equal(await page.locator('#paper-strategy').evaluate(s=>s.selectedIndex),1);
    } else {
      cash+=r.strike*100;
      equity=0;
      net=cash;
      await reconcile();
      assert.equal(account.holdings.length,0);
      const stock=Math.round(100*(r.strike-put.strike)), premium=Math.round(100*(put.bid+r.bid));
      assert.equal(cash,start+stock+premium);
      assert.equal(await metric('Realized Wheel P&L'),stock+premium);
      result.closing={cash,reserved,power:cash,stock,premium,pnl:stock+premium};
    }
  }
}

// Local only: the installed browser clock jumps past the 2-minute quote life, so every open trade raises a Stale quote alert.
// QA-05: three alerts injected through the app's own ledger render in priority order.
async function attentionOrder(page) {
  await tab(page,'paper');
  await page.evaluate(async()=>{
    const {createPaperLedger} = await import('/paperLedger.js');
    const {setupManagement,markTrade} = await import('/paperManagement.js');
    const {previewChain} = await import('/components/chainData.js');
    const chain = previewChain('ORDER',null,100,Date.now());
    const rows = chain.puts.filter(r=>r.strike<96 && r.bid>0).slice(-3);
    const paper = createPaperLedger(100000);
    for (const [i,row] of rows.entries())
      if (!paper.record({...row,id:'order'+i,ticker:'ORDER',source:'simulated',provider:chain.provider,spot:100,asOf:chain.asOf,retrievedAt:chain.retrievedAt})) throw Error('Seed rejected');
    paper.snapshot().markMarket(chain);
    const {trades} = paper.snapshot();
    for (const t of trades) markTrade(t,rows.find(r=>r.strike===t.strike),chain);
    const [profit,stale,expired] = trades;
    profit.profit = true;
    profit.bid = profit.mark*3;
    stale.markUntil = 0;
    expired.expiration = '2020-01-03';
    paper.render = ()=>{};
    setupManagement(paper,async()=>({quotes:[]}),()=>true,()=>{},()=>{}).refresh();
  });
  const texts=await page.locator('#paper-attention article').allTextContents();
  assert.equal(texts.length,3);
  for(const [i,reason] of [/Expired/,/Stale quote/,/50% profit target/].entries())assert.match(texts[i],reason,'alert '+(i+1));
}

async function faultChecks(page) {
  await tab(page,'paper');
  const expected = await page.evaluate(async()=>{
    const {createPaperLedger} = await import('/paperLedger.js');
    const {setupManagement,markTrade} = await import('/paperManagement.js');
    const {previewChain} = await import('/components/chainData.js');
    const chain = previewChain('FAULT',null,100,Date.now());
    const row = chain.puts.find(r=>r.strike===100);
    const paper = createPaperLedger(11000);
    const trade = {...row,id:'fault',ticker:'FAULT',source:'simulated',provider:chain.provider,
      spot:94,asOf:chain.asOf,retrievedAt:chain.retrievedAt,profit:true,bid:Math.round(row.ask*210)/100};
    if (!paper.record(trade)) throw Error('Seed rejected');
    const t = paper.snapshot().trades[0];
    paper.snapshot().markMarket(chain);
    markTrade(t,row,chain);
    const before = JSON.stringify(paper.snapshot());
    const roll = {...trade,id:'costly',strike:200,expiration:'2099-01-01',bid:1,ask:1.1};
    if (paper.close(t.id,row.ask,'today',roll) || JSON.stringify(paper.snapshot())!==before) throw Error('Roll mutated ledger');
    paper.render = ()=>{};
    const cockpit = setupManagement(paper,async()=>({quotes:[{symbol:'FAULT',price:100}]}),()=>true,()=>{},()=>{});
    cockpit.refresh();
    window.injectDrift = ()=>{
      markTrade(t,{...row,ask:row.ask-.66},chain);
      t.bid = (row.ask-.66)*2;
      cockpit.refresh();
    };
    return Math.round(row.ask*100);
  });
  const alert = page.locator('#paper-attention article').filter({hasText:'FAULT'});
  const drawer = page.locator('dialog.contract-review[open]');
  const confirm = drawer.getByRole('button',{name:'Confirm paper close'});
  async function open() {
    const ask = amount((await alert.innerText()).match(/Ask ([$][0-9,.]+)/)[1]);
    await alert.getByRole('button',{name:'Close',exact:true}).click();
    await confirm.waitFor();
    const debit = amount((await drawer.innerText()).match(/Est. debit ([$][0-9,.]+)/)[1]);
    assert.equal(debit,expected);
    return debit-Math.round(ask*100);
  }
  assert.equal(await open(),0);
  await drawer.getByRole('button',{name:'Cancel'}).click();
  await page.evaluate(()=>window.injectDrift());
  assert.equal(await open(),66);
  assert.match(await drawer.innerText(),/Alert .* → Current .*profit target no longer met/);
  assert.ok(await confirm.isDisabled());
  await drawer.getByRole('button',{name:'Review updated quote'}).click();
  assert.ok(await confirm.isEnabled());
  await page.clock.fastForward('03:00');
  assert.ok(await confirm.isDisabled());
  await confirm.evaluate(button=>button.onclick());
  assert.ok(await drawer.isVisible());
  await drawer.getByRole('button',{name:'Cancel'}).click();
}

// M-qa with real input on the open Paper page: each way of closing the chart leaves the page free to scroll.
async function snapshotDismiss(page,result) {
  await tab(page,'paper');
  const card=page.locator('#market-card'), item=page.locator('#watchlist .watch-item').first(), active=page.locator('#watchlist .watch-item[aria-pressed=true]');
  if(await item.getAttribute('aria-pressed')!=='true')await item.click();
  else await active.click();
  await card.waitFor();
  for(const [name,dismiss] of [
    ['×',()=>page.click('#market-hide')],
    ['active ticker',()=>active.click()],
    ['double-click',()=>page.locator('#market-heading').dblclick()],
    ['Esc',()=>page.keyboard.press('Escape')]
  ]){
    if(await card.isHidden())await active.click();
    await card.waitFor();
    await dismiss();
    await card.waitFor({state:'hidden'});
    const left=await page.evaluate(()=>{
      scrollTo({top:120,behavior:'instant'});
      const moved=scrollY;
      scrollTo({top:0,behavior:'instant'});
      return {moved,fits:document.documentElement.scrollHeight<=innerHeight,home:document.querySelector('#terminal-home').hidden,dialogs:document.querySelectorAll('dialog[open]').length,
        locked:[document.documentElement,document.body].some(e=>getComputedStyle(e).overflowY==='hidden'||getComputedStyle(e).position==='fixed')};
    });
    // A page that fits the screen has nothing to scroll; the overflow check still catches a lock.
    assert.ok((left.moved>0 || left.fits) && left.home && !left.dialogs && !left.locked,name+' left the page locked: '+JSON.stringify(left));
    result.dismissed.push(name);
  }
}

// R-qa: with a Paper covered call open, the Builder's roll drawer opens by itself on that call.
async function heldRoll(page,result,r) {
  await tab(page,'finder');
  await page.fill('#lab-symbol',r.ticker);
  await page.press('#lab-symbol','Enter');
  await page.locator('#lab-symbol-label').filter({hasText:new RegExp('^'+r.ticker+'$')}).waitFor();
  await page.click('#wheel-cat-cc');
  await page.click('#wheel-tab-payoff');
  const drawer=page.locator('#wheel-compare .wheel-roll-compare');
  await drawer.locator('#wheel-roll-source').waitFor(); // Visible only while the drawer is open. Nothing here opens it.
  assert.equal(await drawer.evaluate(d=>d.open),true);
  const picked=await drawer.locator('#wheel-roll-source').evaluate(s=>s.selectedOptions[0].textContent);
  assert.ok(picked.startsWith(usd(r.strike)+' call · '+r.expiration),'Roll drawer starts on '+picked);
  result.heldRoll=picked;
}

async function manageQueue(page,result) {
  const metric = async name => amount(await page.locator('#paper-summary').getByText(name,{exact:true}).locator('..').locator('dd').textContent());
  const ledger = async () => ({cash:await paperCash(page),reserved:await metric('Reserved cash'),realized:await metric('Realized Wheel P&L')});
  const box = id => page.locator('#paper-management details[data-trade="'+id+'"]');
  const expand = async id => {
    await tab(page,'paper');
    await page.click('[data-paper=positions]');
    const b = box(id);
    if (!await b.evaluate(d => d.open)) await b.locator(':scope > summary').click();
    return b;
  };
  const queue = page.locator('#paper-attention'), drawer = page.locator('dialog.contract-review[open]');
  const outcome = page.locator('#paper-outcome');
  const cents = n => Math.round(n*100);
  async function fill(kind,ticker) {
    await tab(page,'paper');
    await page.click('[data-paper=positions]');
    await page.click('[data-paper=scanner]');
    await page.locator('#paper-scan').click();
    const tickets = page.locator('#paper-candidates button[data-ticket]');
    await tickets.first().waitFor();
    const account = {holdings:await holdings(page),power:await metric('Available cash'),trades:[]};
    const rows = await tickets.evaluateAll(list => list.map(b => JSON.parse(b.dataset.ticket)));
    // Nearest expiry leaves later expirations inside 45 DTE to roll into.
    const picks = rows.map((r,i) => ({r,i})).filter(({r}) => r.kind===kind && (!ticker || r.ticker===ticker) && checkPaper(r,account))
      .sort((a,b) => a.r.dte-b.r.dte);
    assert.ok(picks.length,'No practice '+kind+(ticker ? ' on '+ticker : ''));
    const {r,i} = picks[0];
    await tickets.nth(i).click();
    const slider = drawer.getByRole('slider',{name:'Limit price between the bid and the ask'});
    const before = Number(await slider.inputValue());
    assert.equal(before,r.bid);
    if (r.ask > r.bid) {
      await slider.press('End');
      assert.equal(Number(await slider.inputValue()),r.ask);
      await drawer.locator('[data-price=target]').click();
    }
    const chosen = Number(await slider.inputValue());
    assert.ok(chosen>=r.bid && chosen<=r.ask);
    assert.equal(cents(amount(await drawer.locator('[data-stat=credit]').first().evaluate(el=>el.firstChild.textContent))),cents(chosen)*100*(r.contracts ?? 1));
    await drawer.getByRole('button',{name:'Confirm paper trade'}).click();
    await tickets.nth(i).filter({hasText:/^Filled P-\d+$/}).waitFor();
    return {r,id:(await tickets.nth(i).innerText()).replace('Filled ',''),credit:cents(chosen)*100*(r.contracts ?? 1)};
  }
  // Reuse the ticker that just qualified on both sides. The shortest put alone can
  // belong to a ticker with no eligible practice call on the current calendar.
  const seed = await fill('PUT',result.fills.find(r=>r.kind==='CALL')?.ticker);
  await (await expand(seed.id)).getByRole('button',{name:'Simulate Assignment',exact:true}).click();
  const call = await fill('CALL',seed.r.ticker);
  const put = await fill('PUT');
  const lot = async () => (await holdings(page)).find(h => h.ticker===seed.r.ticker).available;
  assert.equal(await lot(),0);
  await heldRoll(page,result,call.r);
  await tab(page,'paper');
  await page.click('[data-paper=positions]');
  await checkLifecycle(page,{lot:seed,call,put});
  await checkStress(page,{lot:seed,call,put,cash:await paperCash(page)});

  await page.clock.fastForward('03:00');
  await queue.locator('h2').filter({hasText:/Needs Attention · 2$/}).waitFor();
  const cards = queue.locator('article.paper-alert');
  for (const text of await cards.allInnerTexts()) assert.match(text,/Stale quote/);
  const [alerts,summary] = [await queue.boundingBox(),await page.locator('#paper-summary').boundingBox()];
  assert.ok(alerts.y+alerts.height <= summary.y+1,'Needs Attention sits above the account summary');
  const stale = await staleLifecycle(page);
  if (stale.length) bug('Wheel Lifecycle','Unrealized P&L stays on screen after its quotes went stale: '+stale.join(', ')+'.','Redraw the cards when the quotes expire, as Needs Attention does.');
  await cards.filter({hasText:put.r.ticker+' · PUT · '}).getByRole('button',{name:'Hold',exact:true}).click();
  await queue.locator('h2').filter({hasText:/Needs Attention · 1$/}).waitFor();
  assert.match(await outcome.innerText(),new RegExp(put.id+' held'));
  result.queue = true;

  // Each roll is one atomic buy-to-close + sell-to-open, then the new leg is closed. Every step reconciles the ledger.
  for (const leg of [put,call]) {
    const before = await ledger();
    await (await expand(leg.id)).getByRole('button',{name:'Compare rolls',exact:true}).click();
    await drawer.getByRole('button',{name:'Review paper roll'}).first().waitFor({timeout:15000});
    const choices = drawer.locator('article.paper-alert');
    const total = await choices.count();
    result.rollCards.push(await checkRollCards(drawer,leg));
    assert.equal(await choices.evaluateAll(list => list.filter(a => !a.hidden).length),Math.min(total,10));
    if (total > 10) {
      await drawer.getByRole('button',{name:'Show all '+total+' rolls'}).click();
      assert.equal(await choices.evaluateAll(list => list.filter(a => !a.hidden).length),total);
      await drawer.getByRole('button',{name:'Show top 10'}).click();
      assert.equal(await drawer.locator('article.paper-alert:visible').count(),10);
    }
    await choices.first().getByRole('button',{name:'Review paper roll'}).click();
    await drawer.getByRole('button',{name:'Confirm paper roll'}).waitFor();
    const updated = drawer.getByRole('button',{name:'Review updated quote'});
    if (await updated.count()) {
      assert.ok(await drawer.getByRole('button',{name:'Confirm paper roll'}).isDisabled());
      await updated.click();
    }
    const text = await drawer.innerText();
    assert.match(text,/Annualized roll yield/);
    await drawer.locator('.impact-stress summary').click();
    assert.match(await drawer.innerText(),/Position −20%/);
    const debit = cents(amount(text.match(/Est\. debit (\$[\d,.]+)/)[1]));
    const [,strike,,credit] = text.match(new RegExp(leg.r.kind+' · (\\$[\\d,.]+) · (\\d{4}-\\d{2}-\\d{2}) · Est\\. credit (\\$[\\d,.]+)'));
    const next = {strike:amount(strike),credit:cents(amount(credit))};
    await drawer.getByRole('button',{name:'Confirm paper roll'}).click();
    await outcome.filter({hasText:new RegExp('^'+leg.id+' Rolled → P-\\d+')}).waitFor();
    const rolled = (await outcome.innerText()).match(/→ (P-\d+)/)[1];
    const put = leg.r.kind==='PUT';
    let after = await ledger();
    assert.deepEqual([cents(after.cash),cents(after.reserved),cents(after.realized)],
      [cents(before.cash)-debit+next.credit,cents(before.reserved)+(put ? cents(next.strike-leg.r.strike)*100 : 0),cents(before.realized)+leg.credit-debit]);
    if (!put) assert.equal(await lot(),0);
    await (await expand(rolled)).getByRole('button',{name:'Close',exact:true}).click();
    await drawer.getByRole('button',{name:'Confirm paper close'}).waitFor({timeout:15000});
    const close = cents(amount((await drawer.innerText()).match(/Est\. debit (\$[\d,.]+)/)[1]));
    await drawer.getByRole('button',{name:'Confirm paper close'}).click();
    await outcome.filter({hasText:new RegExp('^'+rolled+' Closed')}).waitFor();
    const closed = await ledger();
    assert.deepEqual([cents(closed.cash),cents(closed.reserved),cents(closed.realized)],
      [cents(after.cash)-close,cents(after.reserved)-(put ? cents(next.strike)*100 : 0),cents(after.realized)+next.credit-close]);
    if (!put) assert.equal(await lot(),1);
    else {
      // A partial exit: the put is gone and its reserve with it, while the covered call and its shares stay as they were.
      assert.equal(await box(call.id).count(),1);
      assert.equal(await lot(),0);
    }
    result.rolls.push({from:leg.id,to:rolled,kind:leg.r.kind,choices:total,debit,credit:next.credit,close});
  }
  await queue.locator('h2').filter({hasText:/Needs Attention · 0$/}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.matches('#paper-attention h2')),true,'closing the last alert leaves focus on the Needs Attention heading');

  // The journal links each roll in both directions and settles every leg exactly once.
  await tab(page,'paper');
  const journal = page.locator('#paper-journal');
  if (await journal.isHidden()) await page.locator('#paper-journal-toggle').click();
  for (const r of result.rolls) {
    const from = await journal.locator('tbody tr').filter({has:page.locator('td:first-child',{hasText:new RegExp('^'+r.from+'$')})}).locator('td').allInnerTexts();
    assert.match(from[7],new RegExp('^Rolled · .* → '+r.to+' · Debit '+usd(r.debit/100).replace('$','\\$')));
    const to = await journal.locator('tbody tr').filter({has:page.locator('td:first-child',{hasText:r.to+' ← '+r.from})}).locator('td').allInnerTexts();
    assert.equal(to[3],usd(r.credit/100));
    assert.match(to[7],new RegExp('^Closed · .* · Debit '+usd(r.close/100).replace('$','\\$')));
  }
  const power = await metric('Available cash');
  await checkPartialClose(page,{ledger,expand,canFill:(r,contracts)=>r.strike*100*contracts<=power});
  result.partial = true;
}

// Local only. A saved account whose $100 put expired on Friday 2026-12-18 is settled in the browser the next Monday.
//   Sell one 100 put at 2.00:   cash 100,000 + 200 = 100,200
//   Assigned at 100:            cash 100,200 - 10,000 = 90,200, plus 100 shares
//   Expiry close $70:           90,200 + 7,000 = 97,200
//   Monday's quote of $74:      90,200 + 7,400 = 97,600
// The strike reserve is released once: subtracting it again would show 87,200.
async function expiredAssignment(ctx,result) {
  const at='2026-12-01T15:00:00.000Z', book=createPaperLedger(start);
  assert.ok(book.record({id:'P-1',ticker:'ABC',kind:'PUT',strike:100,bid:2,ask:2,mark:2,spot:105,contracts:1,expiration:'2026-12-18',
    asOf:at,retrievedAt:at,quoteAt:at,source:'simulated',provider:'Preview model',multiplier:100,opened:'2026-12-01'}));
  const page=await ctx.newPage(), user={id:'saver',username:'saver',displayName:'Saver',role:'member'};
  page.setDefaultTimeout(5000);
  await page.clock.install({time:new Date('2026-12-21T15:00:00Z')});
  let quoted=false, stored=JSON.parse(JSON.stringify(book.save())), revision=1;
  await page.route(preview+'/api/**',route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.pathname==='/api/account/state'){
      if(req.method()==='PUT'){stored=req.postDataJSON().paper;revision++;return route.fulfill({json:{revision}});}
      return route.fulfill({json:{paper:stored,watchlist:[],revision}});
    }
    return route.fulfill({json:url.pathname==='/api/auth/me'?{authenticated:true,user}:
      url.pathname==='/api/auth/session'?{authenticated:false,mode:'demo',workspace:{state:'ready'},capabilities:{paper:true,signIn:false,snaptrade:false}}:
      url.pathname==='/api/market/tape'?{dataSource:'delayed',quotes:quoted?url.searchParams.get('symbols').split(',')
        .map(symbol=>({symbol,price:symbol==='ABC'?74:localSpots[symbol]??100,dataSource:'delayed',asOf:'2026-12-21T15:00:00Z'})):[]}:{data:[],quotes:[]}});
  });
  const metric=async name=>amount(await page.locator('#paper-summary').getByText(name,{exact:true}).locator('..').locator('dd').textContent());
  const account=async()=>[await paperCash(page),await metric('Reserved cash'),await metric('Equity holdings'),await metric('Net liquidity')];
  try{
    await page.goto(preview+'/#paper');
    await page.locator('#paper-workspace').waitFor();
    await page.click('[data-paper=positions]');
    const box=page.locator('#paper-management [data-trade="P-1"]');
    await box.locator(':scope > summary').click();
    assert.deepEqual(await account(),[100200,10000,0,100000],'open put: premium in cash, strike reserved, marked at 2.00');
    await box.getByLabel('ABC close on 2026-12-18 $').fill('70');
    await box.getByRole('button',{name:'Settle Expiration',exact:true}).click();
    await page.locator('#paper-outcome').filter({hasText:/ABC · Assigned/}).waitFor();
    assert.deepEqual(await account(),[90200,0,7000,97200]);
    assert.equal(await box.count(),0);
    quoted=true;
    await page.click('[data-paper=scanner]');
    await page.locator('#paper-source').selectOption('paper');
    await page.click('#paper-scan');
    await page.waitForFunction(()=>/97,600/.test(document.querySelector('#paper-summary').textContent));
    assert.deepEqual(await account(),[90200,0,7400,97600],'a newer quote replaces the expiry close');
    // The account survives a reload: what was saved is what comes back.
    await page.clock.fastForward(1000);
    while(stored.journal[0].settlement?.type!=='Assigned')await page.waitForTimeout(50);
    await page.reload();
    await page.locator('#paper-workspace').waitFor();
    await page.click('[data-paper=positions]');
    assert.deepEqual((await account()).slice(0,2),[90200,0]);
    result.expired=true;
  }finally{await page.close();}
}

async function inspectJournal(page,result) {
  await tab(page,'paper');
  await page.locator('#paper-journal-toggle').click();
  const journal=page.locator('#paper-journal');
  await journal.waitFor();
  const rows=journal.locator('tbody tr');
  assert.equal(await rows.count(),result.fills.length);
  for(const f of result.fills){
    const cells=await rows.filter({hasText:f.id}).locator('td').allInnerTexts();
    assert.equal(cells[0],f.id);
    assert.deepEqual(cells.slice(2,6),[f.contract,usd(f.bid*100),'Released','21 DTE · 50% profit']);
    assert.match(cells[6],/modeled/);
    if(f.kind==='PUT') {
      assert.ok(cells[7].includes('Assigned') && cells[7].includes('100 shares') && cells[7].includes('basis '+usd(result.assignment.basis)));
    } else {
      const {stock,premium,pnl}=result.closing;
      for(const part of ['Called away','100 shares','stock '+usd(stock),'combined premiums '+usd(premium),'realized '+usd(pnl)])assert.ok(cells[7].includes(part));
    }
    result.logged++;
  }
  // Sorts mirror the Live journal: the assigned put has no realized P&L, so it sorts last by profit.
  const sort=journal.locator('select.journal-sort');
  const order=async value=>{await sort.selectOption(value);return (await rows.locator('td:first-child').allInnerTexts()).map(id=>id.split(' ')[0]);};
  const put=result.fills.find(f=>f.kind==='PUT')?.id, call=result.fills.find(f=>f.kind==='CALL')?.id;
  if(put&&call){
    assert.deepEqual(await order('pnl_desc'),[call,put],'open/assigned trades sort last by profit');
    assert.deepEqual(await order('pnl_asc'),[call,put],'NULLS LAST in both directions');
    assert.deepEqual(await order('strategy_asc'),[put,call],'Cash-secured put before Covered call');
  }
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
  assert.ok(overflow<=1,'journal sort overflow '+overflow+' px');
  await sort.selectOption('date_desc');
  result.journal=true;
}

async function audit(browser,width) {
  const result={width,net:null,cash:null,radar:false,journal:false,queue:false,rolls:[],rollCards:[],dismissed:[],heldRoll:null,managed:0,fills:[],screens:[],logged:0,timings:[],runtime:0,errors:0};
  runs.push(result);
  const ctx=await browser.newContext({viewport:{width,height:width===390?844:width===360?800:900},locale:'en-US',
    timezoneId:'America/New_York',serviceWorkers:'block',acceptDownloads:local});

  await ctx.routeWebSocket('**/*',ws=>ws.close());
  let greenDay=false;
  await ctx.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url());
    if(!permitted(req.method(),url)){
      if(!['fonts.googleapis.com','fonts.gstatic.com'].includes(url.hostname)) {
        const label=req.method()+' '+url.hostname+url.pathname.replace(/[A-Za-z0-9_-]{24,}/g,'[id]');
        if(!blocked.has(label))console.log('Request blocked',label);
        blocked.add(label);
      }
      return route.abort('blockedbyclient');
    }
    try{
      if (local) {
        // Practice chains anchor to a delayed quote; local runs answer it with fixed fixture prices.
        if (url.pathname === '/api/market/tape') return route.fulfill({json:{dataSource:'delayed',quotes:url.searchParams.get('symbols').split(',')
          .map(symbol=>({symbol,price:localSpots[symbol] ?? 100,dataSource:'delayed',pctChange:greenDay ? 8.67 : undefined,
            asOf:greenDay ? '2026-12-16T16:00:00Z' : new Date().toISOString()}))}});
        if (url.pathname.startsWith('/api/')) return route.fulfill({json:{authenticated:false,mode:'demo',
          workspace:{state:'ready'},capabilities:{paper:true,signIn:false,snaptrade:false}}});
        return route.fulfill({path:'public'+(url.pathname==='/'?'/index.html':url.pathname)});
      }
      const headers=token?{'x-vercel-trusted-oidc-idp-token':token}:{};
      const response=await route.fetch({headers,maxRedirects:0,timeout:15000});
      if(response.status()>=300 && response.status()<400){
        bug('Access','Preview requested a redirect. No credentials were forwarded.','Check Vercel Preview protection.');
        return route.abort();
      }

      await route.fulfill({response});
    }catch{await route.abort().catch(()=>{});}
  });
  if(local){
    phase='Local workspace regressions at '+width;
    await checkWorkspace(ctx);
    await checkAutoSync(ctx);
    await checkMarketOpen(ctx);
    await checkLastClose(ctx);
  }
  const page=await ctx.newPage();
  if(local)await page.clock.install({time:new Date('2026-12-16T16:00:00Z')});
  page.setDefaultTimeout(5000);
  const problem=msg=>{result.runtime++;bug(phase,msg,'Inspect this step in a clean Paper session.');};
  page.on('pageerror',e=>problem('Browser exception '+e.name));
  page.on('console',m=>{if(m.type()==='error'&&!/ERR_BLOCKED_BY_CLIENT/.test(m.text()))problem('Browser console error at '+new URL(m.location().url||preview,preview).pathname);});
  page.on('response',response=>{if(response.status()>=400)problem('HTTP '+response.status()+' on '+new URL(response.url()).pathname);});
  page.on('requestfailed',request=>{
    const u=new URL(request.url());
    if(permitted(request.method(),u) && !/ABORTED/.test(request.failure()?.errorText||''))problem('Failed GET '+u.pathname);
  });
  async function step(label,action,essential=false) {
    phase=label;
    const then=performance.now();
    try{
      if(!essential)await assertPaper(page);
      await action();
      await assertPaper(page);
      const state=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+1,
        leak:/\b(?:NaN|undefined|null)\b/.test(document.body.innerText)}));
      if(state.overflow)bug(label,'Page overflows at '+width+' px.','Keep wide tables in a scroll region.',2);
      if(state.leak)bug(label,'Missing or invalid value rendered as raw text.','Use an explicit unavailable state.',2);
    }catch(e){
      result.errors++;
      const boundary=e.message==='Paper-only boundary lost';
      bug(label,boundary?'Paper boundary lost. Stopped.':e.name==='TimeoutError'?'Control or result timed out at '+width+' px.':'Step did not complete at '+width+' px.',
        'Reproduce from the prior step and verify that the control is visible and actionable.',boundary?0:1);
      console.error(label,e.name,where(e));
      if(essential||boundary||label==='Paper Wheel lifecycle')throw Error('Stop paper run');
    }finally{
      const elapsed=Math.round(performance.now()-then);
      result.timings.push([label,elapsed]);
      if(elapsed>3000&&label!=='Paper desk')bug(label,'Took '+elapsed+' ms at '+width+' px including browser checks.','Profile this interaction on Preview.',3);
    }
  }
  try{
    await step('Open Paper',async()=>{
      // Preview shows its sign-in at / by design. The site audit checks where / leads.
      await page.goto(preview+'/#paper',{waitUntil:'domcontentloaded',timeout:30000});
      await page.locator('#paper-workspace').waitFor();
      // Preview keeps the Live controls for a visitor, because its sign-in is open to the team.
      await page.waitForFunction(()=>document.body.dataset.account||document.body.dataset.auth0!=null||!document.querySelector('[data-account-only]'),null,{timeout:15000});
      await assertPaper(page);
      result.net=amount(await page.locator('#account-net').innerText());
      result.cash=await paperCash(page);
      if(result.cash!==start)bug('Opening balance','Expected '+usd(start)+' starting cash. Observed '+usd(result.cash)+' cash and '+usd(result.net)+' net equity.',
        'Provide a reproducible $100,000 paper balance before any fills.');
      if(result.net!==start && !await page.locator('#paper-equity-note').isVisible())idea('Opening equity','Net equity is '+usd(result.net)+' including seeded positions. Cash is '+usd(result.cash)+'.',
        'Explain how starting cash and the preloaded portfolio combine, or offer a cash-only reset.');
    },true);
    if(local)await step('Covered Call Opportunities',async()=>{
      greenDay=true;
      await page.click('[data-paper=trade]');
      await page.click('#paper-stocks');
      await page.fill('#paper-symbol','NVDA');
      await page.click('#paper-lookup button');
      await page.fill('#paper-shares','200');
      await page.click('#paper-buy');
      const toast=page.locator('.cc-toast'), card=page.locator('#paper-cc');
      await toast.getByText(/NVDA .*8.67%/).waitFor();
      await toast.getByText('View Opportunity').click();
      await card.locator('article:focus').waitFor();
      assert.match(await card.innerText(),/OPEN TODAY[^]*200 unlocked sh · 2 contracts available/);
      assert.equal(await card.evaluate(e=>Math.max(0,e.scrollWidth-e.clientWidth,document.documentElement.scrollWidth-innerWidth)),0);
      const best=await card.locator('.cc-best strong').innerText();
      await card.getByText('Review & Open CC').click();
      const drawer=page.locator('.contract-review[open]');
      const review=await drawer.innerText();
      const [,strike,date]=best.match(/(\$[\d,.]+) call · ([\d-]+)/);
      assert.ok(review.includes('NVDA '+strike+' Call') && /covered call/i.test(review) && review.includes(date) && review.includes('2 contracts'));
      await drawer.locator('.review-close').click();
      const rescan=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/market/tape' && new URL(r.url()).searchParams.get('symbols')==='NVDA');
      await page.clock.fastForward(110000);
      await rescan;
      await card.locator('article').waitFor();
      assert.ok(await toast.isHidden());
      await card.getByText('Snooze Today').click();
      assert.ok(await page.locator('#cc-count').isHidden() && await card.locator('article').count()===0);
      greenDay=false;
      await page.reload();
      await page.locator('#paper-workspace').waitFor();
      result.opportunities=true;
    },true);
    if(local)await step('Paper desk',async()=>{
      await exerciseDesk(page,localSpots);
      // A fixed in-session Wednesday, so results never depend on the real weekday (QA-09).
      await page.clock.setSystemTime(new Date());
      await page.goto(preview+'/#paper');
      await page.reload();
      await page.locator('#paper-workspace').waitFor();
      await page.click('[data-paper=positions]');
    },true);
    const positions=await holdings(page);
    const symbols=[...new Set(['NVDA',...positions.map(p=>p.ticker),...PRACTICE_WATCHLIST])].slice(0,6);
    await step('Paper ticket',async()=>{
      await tab(page,'paper');
      assert.equal(await page.locator('#paper-source').inputValue(),'paper');
      // Playwright's isDisabled() reports false for a disabled <option>, so read the DOM property.
      assert.ok(await page.locator('#paper-source option[value="reported"]').evaluate(o => !o.disabled), 'Reported quotes must have a fallback');
      await page.click('[data-paper=scanner]');
    await page.locator('#paper-scan').click();
      await page.locator('#paper-candidates button[data-ticket]').first().waitFor();
      for(const p of positions){
        await page.locator('#paper-ticker').selectOption(p.ticker);
        const button=page.locator('#paper-call');
        if(await button.isEnabled()!==(p.available>0 && p.shares>=100))bug('Coverage','Call control disagrees with available lots on '+p.ticker+'.','Recheck shares and existing calls.',0);
      }
      await page.click('[data-paper=positions]');

    });
    await step('Wheel Radar',async()=>{
      if(await page.locator('#menu-trigger').isVisible()){
        await page.locator('#stack-tabs .mobile-more').click();
        await page.locator('[data-target="open-option-lab"]').click();
      } else await page.locator('#open-option-lab').click();
      assert.equal(await page.locator('#stack-tab-chain').getAttribute('aria-selected'),'true','Option Chain opens Strategy Builder');
      assert.match(page.url(),/#chain$/);
      // The tab bar stays pinned under the header (or at the top on phones, where the header scrolls away) with no gap.
      await page.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
      const pinned=()=>{const t=document.querySelector('#stack-tabs').getBoundingClientRect(),h=document.querySelector('.terminal-header');
        if(innerWidth<=767)return scrollY>0 && Math.abs(t.bottom-innerHeight)<=1;
        const top=getComputedStyle(h).position==='sticky'?h.getBoundingClientRect().bottom:0;return scrollY>0 && t.height>0 && Math.abs(t.top-top)<=1;};
      await page.waitForFunction(pinned,null,{timeout:5000}).catch(()=>bug('Tabs','Tab bar is not pinned below the header while scrolling.','Keep #stack-tabs sticky at the header height.'));
      await page.locator('#stack-tab-paper').click();
      await page.waitForFunction(()=>scrollY<2,null,{timeout:5000}).catch(()=>bug('Tabs','Switching tabs did not return to the top.','Scroll to the top on tab change.'));
      // QA-11: arrow keys move selection and focus along the tab bar and wrap at the ends.
      const order=await page.locator('#stack-tabs [role=tab]:visible').evaluateAll(list=>list.map(t=>t.id));
      await page.locator('#stack-tab-paper').focus();
      let at=order.indexOf('stack-tab-paper');
      for(const key of ['ArrowRight','ArrowRight','ArrowLeft','ArrowLeft','ArrowLeft','ArrowRight']){
        await page.keyboard.press(key);
        at=(at+(key==='ArrowRight'?1:-1)+order.length)%order.length;
        await page.locator('#'+order[at]+'[aria-selected=true]:focus').waitFor();
      }
      await tab(page,'finder');
      await page.locator('#wheel-radar > summary').click();
      await page.locator('#wheel-radar-form textarea').fill(symbols.join(' '));
      await page.locator('#wheel-radar-form button[type=submit]').click();
      const status=page.locator('#wheel-radar-status');
      await status.filter({hasText:/sign in|in-target put|failed|unavailable|requires/i}).waitFor();
      result.radar=await page.locator('#wheel-radar-results tbody tr').count()>0;
      if(!result.radar)gap('Wheel Radar',clean(await status.innerText()),'Offer a read-only paper scan without switching workspaces.');
    });

    for(const symbol of symbols) {
      const position=positions.find(h=>h.ticker===symbol);
      for(const side of ['PUT','CALL']){
        await step(symbol+' '+side,async()=>{
          if(side==='PUT'){
            await page.locator('#lab-symbol').fill(symbol);
            await page.locator('#lab-symbol').press('Enter');
            await page.locator('#lab-symbol-label').filter({hasText:new RegExp('^'+symbol+'$')}).waitFor();
          }
          if(symbol==='NVDA' && side==='PUT')result.windows=await checkFinder(page);
          const {simulated,rows,goodCount}=await probeChain(page,symbol,side);
          const spot=amount(await page.locator('#lab-spot').innerText());
          const stats=screenRows(rows,side,spot,position??{},result.cash);
          const raw=await page.locator('#wheel-best-card').getAttribute('data-iv-rank');
          const regime=raw===null?'Unverified':raw+' · '+(ivrInBand(Number(raw))?'In band':'Outside');
          result.screens.push({symbol,side,spot,goodCount,simulated,regime,...stats});
          if(stats.mathErrors)bug('Yield','Displayed yield does not reconcile with bid and collateral on '+symbol+' '+side+'.','Check precision and the stock value used for calls.');
          if(simulated && !await page.locator('#paper-source option[value="reported"]').count())
            gap('Quote quality','Practice model only.','Offer authorized read-only market data.');
          if(stats.missingTimes)gap('Quote time','Rows omit a verifiable contract timestamp.','Show the feed, option quote time and stock quote time beside the score.');

        });
        if(symbol==='NVDA')await step('Strategy Builder '+side,()=>inspectBuilder(page,side));
      }
    }
    await step('Paper Wheel lifecycle',()=>batch(page,result,()=>result.cash===start && Number.isFinite(result.net) &&
      !blocked.size && !result.errors && !result.runtime && ![...findings.values()].some(f=>f.level===0)));
    await step('Trade Journal',()=>inspectJournal(page,result));
    if(local)await step('Wheel Score sheet',async()=>{
      await tab(page,'finder');
      await page.click('#wheel-tab-picks');
      result.scoreSheet=await checkScoreSheet(page,page.locator('#stack-chain .score-open:visible, #wheel-best-card .score-open:visible').first());
    });
    if(local)await step('Top 10 Traders, signed out',async()=>{await checkTraders(ctx,preview);result.traders=true;});
    if(local)await step('Market Snapshot dismissal',()=>snapshotDismiss(page,result));
    if(local)await step('Needs Attention, atomic rolls and close',()=>manageQueue(page,result));
    await step('R5 dividend reminder',async()=>{
      // Earlier steps moved the page clock ahead, so near midnight only the page knows its date.
      const now=await page.evaluate(()=>Date.now());
      await tab(page,'finder');
      await page.click('#wheel-tab-payoff');
      const drawer=page.locator('.wheel-roll-compare');
      if(!await drawer.evaluate(d=>d.open))await drawer.locator(':scope > summary').click();
      const select=drawer.locator('#wheel-roll-source');
      const spot=amount(await page.locator('#lab-spot').innerText());
      const choices=await select.locator('option').allTextContents();
      const index=choices.findIndex(text=>amount(text.split(' call')[0])>0 && amount(text.split(' call')[0])<spot &&
        calendarDays(text.split(' · ')[1],now)>0);
      assert.ok(index>=0);
      await select.selectOption({index});
      await drawer.getByText('Check ex-dividend date',{exact:true}).waitFor();
      await drawer.getByLabel('Manual ex-date').fill(marketDay(now+86400000));
      await drawer.getByLabel('Cash dividend / share').fill('2.50');
      await drawer.getByRole('button',{name:'Check dividend',exact:true}).click();
      await drawer.getByText('Ex-dividend early-assignment risk',{exact:true}).waitFor();
      await drawer.getByRole('button',{name:'Clear manual dividend'}).click();
      await drawer.getByText('Check ex-dividend date',{exact:true}).waitFor();
      result.dividend=true;
    });
    if(local)await step('Paper quote parity, $66 drift, rollback and expiry',()=>faultChecks(page));
    if(local)await step('Needs Attention order',()=>attentionOrder(page));
    if(local)await step('Expired put equity $97,200 then $97,600',()=>expiredAssignment(ctx,result));
    if(!result.fills.length)idea('Paper lifecycle','No eligible fills to reconcile with Journal or management rules.',
      'Keep a paper trade ID across screening, fill, alerts and the Trade Journal.',1);
    console.log(width+'px',usd(result.net),'net',result.screens.length,'screens',result.eligible,'practice eligible',result.fills.length,'fills');
  }finally{await ctx.close();}
}

async function save(){
  const stamp=new Date().toISOString();
  const date=new Date(stamp).toLocaleDateString('en-CA',{timeZone:'America/New_York'});
  let sha='unavailable';
  try { sha=execFileSync('git',['rev-parse','--short','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim(); }
  catch { /* Git metadata is optional. Keep the browser result when child processes are unavailable. */ }
  const n=runs.reduce((s,r)=>s+r.fills.length,0);
  const lines=['---','title: Paper agent UX findings','updated: '+date,'owner: astra',
    'tags: [options-lab, research, audit]','base: '+sha,'---','','# Paper Wheel discovery',
    '[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]','',
    (local?'Local frontend · ':'[Preview]('+preview+') · ')+stamp+' · local runner base '+sha+' · npm run agent:paper-trade','',
    (fatal?'**Incomplete run.** ':n?'**Modeled practice trades exercised.** ':'**Paper trading blocked.** ')+n+' verified paper fills, '+
      runs.reduce((s,r)=>s+r.managed,0)+' rule pairs verified, '+runs.reduce((s,r)=>s+r.logged,0)+' journal entries reconciled.',
    '','| Width | Net equity | Cash | $100k cash | Radar results | Chain rows | Practice tickets | Fills | Manage pairs | Journal | Runtime errors | Failed steps |',
    '|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|'];
  for(const r of runs)lines.push('| '+[r.width,usd(r.net),usd(r.cash),r.cash===start?'Pass':'Mismatch',r.radar?'Yes':'No',r.screens.reduce((s,x)=>s+x.seen,0),r.eligible??'unknown',
    r.fills.length,r.managed,r.journal?r.logged:'Unavailable',r.runtime,r.errors].join(' | ')+' |');
  lines.push('','## Contract screening','',
    'Each viewport starts fresh at $100,000 cash. Wheel Finder diagnostics below use rounded display values. Practice tickets come from a separate Radar scan of the practice watchlist. They use the Preview pricing model and modeled delta, with generation times instead of exchange timestamps. Only the numeric strategy and simulated lifecycle are tested. Reported-delta market eligibility is unverified.','',
    '| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | IVR 30–70 | Practice yield + collateral | Good filter | Missing quote time |',
    '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for(const r of runs)for(const v of r.screens)lines.push('| '+[r.width,v.symbol,v.side,usd(v.spot),v.seen,v.inWindow,v.delta,v.regime,v.ready,v.goodCount,v.missingTimes].join(' | ')+' |');
  for(const [i,heading] of sections.entries()){
    lines.push('','## '+heading,'','| Impact | Step | Evidence | Recommended change |','|---|---|---|---|');
    const entries=[...findings.values()].filter(f=>f.section===i).sort((a,b)=>a.level-b.level);
    for(const f of entries)lines.push('| '+[impact[f.level],f.area,f.issue,f.fix].map(clean).join(' | ')+' |');
    if(!entries.length)lines.push('| — | — | None observed | — |');
  }
  lines.push('','## Run evidence','');
  for(const r of runs){
    if(r.opportunities)lines.push('- '+r.width+' px · NVDA +8.67% · 200 practice shares · two-contract drawer, toast, jump, snooze and zero overflow passed.');
    const slow=r.timings.sort((a,b)=>b[1]-a[1]).slice(0,3);
    if(r.windows)lines.push('- '+r.width+' px · 45 / 90 / 180 / 365 DTE displayed '+r.windows.join(' / ')+' modeled expirations. First and last week filters and both reset controls passed.');
    for(const x of r.rolls)lines.push('- '+r.width+' px · Needs Attention showed both stale legs and Hold cleared only the held one · '+x.kind+' roll '+x.from+' → '+x.to+' ('+x.choices+' choices, top 10 shown) · debit '+usd(x.debit/100)+' · credit '+usd(x.credit/100)+' · closed for '+usd(x.close/100)+' · cash, reserve, realized and journal reconciled.');
    if(r.rollCards.length)lines.push('- '+r.width+' px · Lifecycle, market drops and stale P&L recomputed from the fills · Roll cards '+r.rollCards.join(' and ')+' offered, each on the same terms as the full list.');
    if(r.scoreSheet!=null)lines.push('- '+r.width+' px · Wheel Score '+r.scoreSheet+' reconciled with its five factors.');
    if(r.traders)lines.push('- '+r.width+' px · Top 10 Traders, signed out · unknown figures stayed unknown, names stayed text, no private route was asked.');
    if(r.heldRoll)lines.push('- '+r.width+' px · Roll drawer opened by itself on the held Paper call: '+r.heldRoll+'.');
    if(r.dismissed.length)lines.push('- '+r.width+' px · Market Snapshot closed by '+r.dismissed.join(', ')+' with no scroll lock left.');
    if(r.expired)lines.push('- '+r.width+' px · Expired $100 put assigned at a $70 close → net $97,200.00, then $97,600.00 on a $74 quote. Reserve released once and the saved account reloaded.');
    if(r.dividend)lines.push('- '+r.width+' px · R5 showed the missing-date reminder, flagged a hypothetical $2.50 dividend on an ITM call and restored the reminder after clearing it.');
    if(r.assignment)lines.push('- '+r.width+' px · Put assigned → 100 shares at '+usd(r.assignment.basis)+' effective basis · cash '+usd(r.assignment.cash)+' · equity '+usd(r.assignment.equity)+' · net '+usd(r.assignment.net)+'.');
    if(r.closing)lines.push('- '+r.width+' px · Called away → stock '+usd(r.closing.stock)+' + combined premiums '+usd(r.closing.premium)+' = realized '+usd(r.closing.pnl)+'.');
    if(r.closing)lines.push('- '+r.width+' px after settlement · cash '+usd(r.closing.cash)+' · reserved '+usd(r.closing.reserved)+' · available '+usd(r.closing.power)+'.');
    lines.push('- '+r.width+' px · '+r.timings.length+' steps · slowest '+slow.map(([s,t])=>s+' '+t+' ms').join(', ')+'.');
    for(const f of r.fills)lines.push('- '+r.width+' px · '+f.id+' · '+f.contract+' · credit '+usd(f.bid*100)+' · '+f.monthly.toFixed(2)+'% per 30 days · '+f.dte+' DTE · modeled Δ '+f.delta.toFixed(4)+' · score '+f.score+' · reserve '+f.reserve+'.');
  }
  lines.push('- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes '+blocked.size+'. No broker session, real orders or production access.',
    '- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.','');
  await mkdir(local?'dist/audit':'docs/obsidian/research',{recursive:true});
  await writeFile(report,lines.join('\n'));
  console.log(report);
}
let session;
try {
  session=await launchAuditBrowser({executablePath,env,headless:true});
  const browser=session.instance;
  for(const width of only ? [only] : [1440,390,360])await audit(browser,width);
}catch(e){
  fatal=true;
  bug(phase,'Browser run stopped.','Check local Chromium availability, Preview access and the paper-mode boundary.',0);
  console.error('Paper discovery stopped at',phase,e.name,/spawn EPERM/.test(e.message) ? 'spawn EPERM' : e.message==='Stop paper run' ? '' : where(e));
}finally{
  await session?.close();
  if(blocked.size)bug('Request guard',blocked.size+' unexpected routes were blocked.','Review all non-paper network requests.',0);
  await save();
  if(fatal||blocked.size||runs.some(r=>r.errors||r.runtime||!r.radar||!r.closing||(local&&(!r.queue||!r.partial||!r.expired||r.rolls.length!==2||r.rollCards.length!==2||r.scoreSheet==null||!r.traders||r.dismissed.length!==4||!r.heldRoll))||r.fills.length!==2||r.managed!==2||r.logged!==2)||[...findings.values()].some(f=>f.level===0))process.exitCode=1;
  // A recorded bug fails the run (QA-09). Level 3 stays a warning: it is timing only.
  if([...findings.values()].some(f=>f.section===0 && f.level<=2))process.exitCode=1;
}
