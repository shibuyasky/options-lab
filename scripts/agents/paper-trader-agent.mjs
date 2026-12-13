import {chromium} from 'playwright';
import {existsSync} from 'node:fs';
import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {execFileSync, spawnSync} from 'node:child_process';
import {amount, assertPaper, holdings, paperCash, permitted, preview, qualify, ruleMatches, screenRows, start, tryFill, usd} from './paper-wheel.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url));
const report = 'docs/obsidian/research/03-paper-agent-ux-findings.md';
process.chdir(root);
// Get deployment protection access through the existing Vercel project. Never import a user browser profile.
if (!process.env.VERCEL_OIDC_TOKEN && !process.argv.includes('--protected') && existsSync('.vercel/project.json')) {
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

async function probeChain(page, symbol, side) {
  const button = page.locator(side==='PUT'?'#wheel-cat-csp':'#wheel-cat-cc');
  await button.click();
  await page.locator('#wheel-view-full').click();
  const good=page.locator('#wheel-only-good');
  const card=page.locator('#wheel-best-card');
  await card.getByText(new RegExp('for '+symbol+'\\b','i')).first().waitFor({state:'visible'});
  const goodCount=await card.locator('.wheel-full-table tbody tr').count();
  if(await good.getAttribute('aria-pressed')==='true')await good.click();
  const table=card.locator('.wheel-full-table');
  await table.locator('tbody tr').first().waitFor();
  await table.locator('[data-sort="delta"]').click();
  const sample=await table.evaluate(el=>{
    const fields=Array.from(el.tHead.rows[0].cells,c=>c.querySelector('[data-sort]')?.dataset.sort ?? 'notes');
    const rows=Array.from(el.tBodies[0].rows,r=>Object.fromEntries(Array.from(r.cells,(c,i)=>
      [fields[i], fields[i]==='quoteAt'? c.title : c.innerText.trim()])));
    return {fields,rows};
  });
  const keys=['strike','expiration','bid','ask','delta','gamma','theta','vega','iv','monthly','volume','openInterest','quoteAt','score'];
  const missing=keys.filter(k=>!sample.fields.includes(k));
  if(missing.length)gap('Full Chain & Greeks','Absent columns '+missing.join(', '),'Restore stable column labels.');
  const simulated=/simulat|preview model|practice/i.test(await page.locator('#lab-source').innerText()+' '+await card.innerText());
  if(simulated && goodCount)bug('Wheel','Simulated contracts survived the quality filter.','Block all paper fills until source handling is corrected.',0);
  if(await good.getAttribute('aria-pressed')==='false')await good.click();
  return {simulated,goodCount,rows:sample.rows.map(r=>({
    expiration:r.expiration, strike:amount(r.strike), bid:amount(r.bid), ask:amount(r.ask),
    delta:amount(r.delta),monthly:amount(r.monthly?.replace('%','')),quoteAt:r.quoteAt
  }))};
}

async function inspectBuilder(page, side) {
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

async function manage(page, fill, canTrade) {
  await assertPaper(page);
  const desk=page.locator('#paper-workspace');
  const action=desk.getByRole('button',{name:'Manage '+fill.ticker,exact:true});
  if(!await action.isVisible())return false;
  await action.click();
  const drawer=page.locator('.position-drawer[open]');
  if(await drawer.isVisible())await drawer.locator('.button-primary').click();
  await assertPaper(page);
  const form=page.locator('#alert-form:visible');
  if(!await form.isVisible())return false;
  for(const [name,value] of Object.entries({kind:'profit',ticker:fill.ticker,optionType:fill.kind,expiration:fill.expiration,positionSide:'short'})){
    if(await form.locator('[name='+name+']').inputValue()!==value)return false;
  }
  if(amount(await form.locator('[name=strike]').inputValue())!==fill.strike ||
     amount(await form.locator('[name=entryPrice]').inputValue())!==fill.bid)return false;
  await form.locator('[name=marketThreshold]').fill('50');
  await form.locator('[name=alsoDte]').check();
  if(!/21 DTE|21 days/i.test(await form.innerText()))return false;
  const readRules=()=>page.locator('#alert-rules article').evaluateAll(articles=>articles.map(el=>({
    title:el.querySelector('h3')?.textContent,condition:el.querySelector('.builder-note')?.textContent,
    active:el.querySelector('.badge')?.textContent==='Enabled'
  })));
  const before=await readRules();
  await assertPaper(page);
  if (!canTrade())return false;
  await form.locator('button[type=submit]').click();
  await page.locator('#alerts-status').filter({hasText:/rules added|failed|unavailable/i}).waitFor();
  return ruleMatches(before,await readRules(),fill);
}

async function inspectJournal(page, result) {
  const tab=page.getByRole('tab',{name:/^(Trade )?Journal$/i});
  const link=page.locator('#paper-workspace').getByRole('button',{name:/^(Trade )?Journal$/i});
  if(await tab.isVisible())await tab.click();
  else if(await link.isVisible())await link.click();
  else {
    gap('Trade Journal','No visible Trade Journal entry in the Paper workspace. Wheel history is a different list.',
      'Expose a paper-only journal with contract identity, opening credit and rules.');
    return;
  }
  await assertPaper(page);
  await page.locator('#journal-entries').waitFor();
  result.journal=true;
  for(const fill of result.fills){
    const rows=page.locator('#journal-entries .journal-card').filter({hasText:fill.ticker});
    const hits=(await rows.allInnerTexts()).filter(t=>t.includes(fill.expiration) && t.includes(usd(fill.strike)) &&
      t.includes(usd(fill.bid*100)) && t.toUpperCase().includes(fill.kind) && /paper/i.test(t));
    if(hits.length===1)result.logged++;
    else bug('Trade Journal','Expected one matching paper record per fill, found '+hits.length+'.','Reconcile by unique fill ID.',0);
  }
}

async function audit(browser,width) {
  const result={width,net:null,cash:null,radar:false,journal:false,managed:0,fills:[],screens:[],logged:0,timings:[],runtime:0,errors:0};
  runs.push(result);
  const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},locale:'en-US',
    timezoneId:'America/New_York',serviceWorkers:'block',acceptDownloads:false});
  const chains=new Map();
  await ctx.routeWebSocket('**/*',ws=>ws.close());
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
      const headers=token?{'x-vercel-trusted-oidc-idp-token':token}:{};
      const response=await route.fetch({headers,maxRedirects:0,timeout:15000});
      if(response.status()>=300 && response.status()<400){
        bug('Access','Preview requested a redirect. No credentials were forwarded.','Check Vercel Preview protection.');
        return route.abort();
      }
      if(url.pathname==='/api/market/chain' && response.ok()){
        const chain=await response.json();
        if(chain.symbol && chain.expiration)chains.set(chain.symbol+'|'+chain.expiration,chain);
      }
      await route.fulfill({response});
    }catch{await route.abort().catch(()=>{});}
  });
  const page=await ctx.newPage();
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
      console.error(label,e.name,clean(e.message.split('\n').slice(0,2).join(' ')).replace(/https?:\S+/g,'[URL]'));
      if(essential||boundary||label==='Paper batch')throw Error('Stop paper run');
    }finally{
      const elapsed=Math.round(performance.now()-then);
      result.timings.push([label,elapsed]);
      if(elapsed>3000)bug(label,'Took '+elapsed+' ms at '+width+' px including browser checks.','Profile this interaction on Preview.',3);
    }
  }
  try{
    await step('Open Paper',async()=>{
      await page.goto(preview+'/',{waitUntil:'domcontentloaded',timeout:30000});
      await page.locator('#status:not([data-state=loading])').waitFor({timeout:15000});
      await page.locator('#launch-paper').click();
      await page.locator('#paper-workspace').waitFor();
      await assertPaper(page);
      result.net=amount(await page.locator('#account-net').innerText());
      result.cash=await paperCash(page);
      if(result.cash!==start)bug('Opening balance','Expected '+usd(start)+' starting cash. Observed '+usd(result.cash)+' cash and '+usd(result.net)+' net equity.',
        'Provide a reproducible $100,000 paper balance before any fills.');
      if(result.net!==start)idea('Opening equity','Net equity is '+usd(result.net)+' including seeded positions. Cash is '+usd(result.cash)+'.',
        'Explain how starting cash and the preloaded portfolio combine, or offer a cash-only reset.');
    },true);
    const positions=await holdings(page);
    const symbols=[...new Set(['NVDA',...positions.map(p=>p.ticker)])].slice(0,6);
    await step('Paper ticket',async()=>{
      const desk=page.locator('#paper-workspace');
      if(!await desk.getByRole('button',{name:/simulate.*cash.secured put/i}).count())
        gap('Cash-secured put','No paper put sale control is available.','Add a strike-specific paper put ticket with reserved cash.');
      for(const p of positions){
        await page.locator('#paper-ticker').selectOption(p.ticker);
        const button=page.locator('#paper-call');
        if(await button.isEnabled()!==(p.available>0 && p.shares>=100))bug('Coverage','Call control disagrees with available lots on '+p.ticker+'.','Recheck shares and existing calls.',0);
      }
      await page.locator('#paper-ticker').selectOption('');
      if(!await desk.getByRole('button',{name:/^Manage\b/i}).count())
        gap('Manage','No Manage control on paper holdings or Wheel history.','Support local 21-DTE and 50% profit alerts per short option.');
    });
    await step('Wheel Radar',async()=>{
      await page.locator('#open-option-lab').click();
      await page.locator('#wheel-radar > summary').click();
      await page.locator('#wheel-radar-form textarea').fill(symbols.join(' '));
      await page.locator('#wheel-radar-form button').click();
      const status=page.locator('#wheel-radar-status');
      await status.filter({hasText:/sign in|in-target put|failed|unavailable|requires/i}).waitFor();
      result.radar=await page.locator('#wheel-radar-results tbody tr').count()>0;
      if(!result.radar)gap('Wheel Radar',clean(await status.innerText()),'Offer a read-only paper scan without switching workspaces.');
    });
    const queue=[];
    for(const symbol of symbols) {
      const position=positions.find(h=>h.ticker===symbol);
      for(const side of ['PUT','CALL']){
        await step(symbol+' '+side,async()=>{
          if(side==='PUT'){
            await page.locator('#lab-symbol').fill(symbol);
            await page.locator('#lab-symbol').press('Enter');
            await page.locator('#lab-symbol-label').filter({hasText:new RegExp('^'+symbol+'$')}).waitFor();
          }
          const {simulated,rows,goodCount}=await probeChain(page,symbol,side);
          const spot=amount(await page.locator('#lab-spot').innerText());
          const stats=screenRows(rows,side,spot,position??{},result.cash);
          result.screens.push({symbol,side,spot,goodCount,simulated,...stats});
          if(stats.mathErrors)bug('Yield','Displayed yield does not reconcile with bid and collateral on '+symbol+' '+side+'.','Check precision and the stock value used for calls.');
          if(simulated)gap('Quote quality','The practice chain uses simulated prices and modeled delta. It cannot supply a qualifying reported delta.',
            'Offer an authorized read-only data source in Paper while keeping execution isolated.');
          if(stats.missingTimes)gap('Quote time','Rows omit a verifiable contract timestamp.','Show the feed, option quote time and stock quote time beside the score.');
          if(!simulated && position && goodCount){
            for(const chain of chains.values()){
              if(chain.symbol!==symbol)continue;
              for(const row of qualify(chain,side,position,result.cash)){
                if(rows.some(r=>r.expiration===row.expiration && r.strike===row.strike && r.bid===row.bid))queue.push({chain,row});
              }
            }
          }
        });
        if(symbol==='NVDA')await step('Strategy Builder '+side,()=>inspectBuilder(page,side));
      }
    }
    result.eligible=queue.length;
    await step('Paper batch',async()=>{
      let unreserved=result.cash;
      const canTrade=()=>result.cash===start && Number.isFinite(result.net) && !blocked.size && !result.errors &&
        !result.runtime && ![...findings.values()].some(f=>f.level===0);
      if(!canTrade())return;
      const done=new Set();
      for(const {chain,row} of queue.sort((a,b)=>b.row.score-a.row.score)){
        if(result.fills.length===4 || !canTrade())break;
        if(done.has(row.ticker) || !await tryFill(page,chain,row,unreserved,canTrade))continue;
        done.add(row.ticker);
        result.fills.push(row);
        if(row.kind==='PUT')unreserved-=row.strike*100;
        if(await manage(page,row,canTrade))result.managed++;
        else gap('Manage','The new paper position has no verifiable pair of management rules.','Save both rules against the fill ID.');
      }
      if(queue.length && !result.fills.length)gap('Trade handoff','No qualifying contract matched an executable paper ticket.','Bind the exact symbol, strike, side, expiry and bid to the sale control.');
    });
    await step('Trade Journal',()=>inspectJournal(page,result));
    if(!result.fills.length)idea('Paper lifecycle','No eligible fills to reconcile with Journal or management rules.',
      'Keep a paper trade ID across screening, fill, alerts and the Trade Journal.',1);
    console.log(width+'px',usd(result.net),'net',result.screens.length,'screens',queue.length,'eligible',result.fills.length,'fills');
  }finally{await ctx.close();}
}

async function save(){
  const stamp=new Date().toISOString();
  const date=new Date(stamp).toLocaleDateString('en-CA',{timeZone:'America/New_York'});
  const sha=execFileSync('git',['rev-parse','--short','HEAD'],{encoding:'utf8'}).trim();
  const n=runs.reduce((s,r)=>s+r.fills.length,0);
  const lines=['---','title: Paper agent UX findings','updated: '+date,'owner: astra',
    'tags: [options-lab, research, audit]','base: '+sha,'---','','# Paper Wheel discovery',
    '[[00-Home]] · [[03-Wheel-Invariants]] · [[05-Handoff-Queue]]','',
    '[Preview]('+preview+') · '+stamp+' · local runner base '+sha+' · npm run agent:paper-trade','',
    (fatal?'**Incomplete run.** ':n?'**Paper trades exercised.** ':'**Paper trading blocked.** ')+n+' verified paper fills, '+
      runs.reduce((s,r)=>s+r.managed,0)+' rule pairs verified, '+runs.reduce((s,r)=>s+r.logged,0)+' journal entries reconciled.',
    '','| Width | Net equity | Cash | $100k cash | Radar results | Screened | Eligible | Fills | Manage pairs | Journal | Runtime errors | Failed steps |',
    '|---|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|'];
  for(const r of runs)lines.push('| '+[r.width,usd(r.net),usd(r.cash),r.cash===start?'Pass':'Mismatch',r.radar?'Yes':'No',r.screens.reduce((s,x)=>s+x.seen,0),r.eligible??'unknown',
    r.fills.length,r.managed,r.journal?r.logged:'Unavailable',r.runtime,r.errors].join(' | ')+' |');
  lines.push('','## Contract screening','',
    'Each viewport uses a fresh browser. The table counts displayed rows, including rejected rows. Rounded delta and yield are diagnostic only. A fill needs unrounded source values, reported delta, quality ≥65, an eligible 1–45 DTE contract, two-minute freshness, cash or shares, protected cost basis and a matching paper ticket. Same-day contracts cannot qualify.','',
    '| Width | Symbol | Side | Spot | Rows | 0–45 DTE | Within delta | Also 5–10% | Also covered or funded | Good filter | Missing quote time |',
    '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for(const r of runs)for(const v of r.screens)lines.push('| '+[r.width,v.symbol,v.side,usd(v.spot),v.seen,v.inWindow,v.delta,v.target,v.ready,v.goodCount,v.missingTimes].join(' | ')+' |');
  for(const [i,heading] of sections.entries()){
    lines.push('','## '+heading,'','| Impact | Step | Evidence | Recommended change |','|---|---|---|---|');
    const entries=[...findings.values()].filter(f=>f.section===i).sort((a,b)=>a.level-b.level);
    for(const f of entries)lines.push('| '+[impact[f.level],f.area,f.issue,f.fix].map(clean).join(' | ')+' |');
    if(!entries.length)lines.push('| — | — | None observed | — |');
  }
  lines.push('','## Run evidence','');
  for(const r of runs){
    const slow=r.timings.sort((a,b)=>b[1]-a[1]).slice(0,3);
    lines.push('- '+r.width+' px · '+r.timings.length+' steps · slowest '+slow.map(([s,t])=>s+' '+t+' ms').join(', ')+'.');
    for(const f of r.fills)lines.push('- '+r.width+' px · '+f.ticker+' '+f.kind+' '+usd(f.strike)+' '+f.expiration+' · credit '+usd(f.bid*100)+' · '+f.monthly.toFixed(2)+'% per 30 days.');
  }
  lines.push('- Only allowlisted GET requests to Preview were permitted. Blocked non-font routes '+blocked.size+'. No broker session, real orders or production access.',
    '- A skipped fill, management pair or journal check is unverified. Wheel history alone cannot verify a journal entry.','');
  await mkdir('docs/obsidian/research',{recursive:true});
  await writeFile(report,lines.join('\n'));
  console.log(report);
}
let browser;
try {
  browser=await chromium.launch({executablePath,env,headless:true});
  for(const width of [1440,390])await audit(browser,width);
}catch(e){
  fatal=true;
  bug(phase,'Browser run stopped.','Check local Chromium availability, Preview access and the paper-mode boundary.',0);
  console.error('Paper discovery stopped at',phase,e.name);
}finally{
  await browser?.close();
  if(blocked.size)bug('Request guard',blocked.size+' unexpected routes were blocked.','Review all non-paper network requests.',0);
  await save();
  if(fatal||blocked.size||runs.some(r=>r.errors||r.runtime)||[...findings.values()].some(f=>f.level===0))process.exitCode=1;
}
