import assert from 'node:assert/strict';
import {preview,assertPaper} from './paper-wheel.mjs';

// Local only. Fulfill every API request in memory, including the simulated failed POST.
export async function checkWorkspace(ctx) {
  const page=await ctx.newPage();
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  const syncedAt=new Date().toISOString();
  const portfolio={connected:true,usd:{netLiquidity:6082,syncedAt,balancesAsOf:syncedAt,positionsAsOf:syncedAt,
    buyingPower:582,putCollateral:0,unreservedCash:582},accounts:[{account_id:'sample',account:{id:'sample',name:'Sample USD'},
    positions:[{kind:'stock',ticker:'NVDA',currency:'USD',quantity:100,averageCost:48,marketValue:5500}],
    balances:[{currency:'USD',cash:582,buyingPower:582}]}]};
  await page.route(preview+'/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/brokers/sync')return route.fulfill({status:503,json:{error:'Authorization disabled',data:{reconnect:true}}});
    const json=path==='/api/auth/session'?{authenticated:true,user:{id:'fixture',role:'member'},mode:'live',
      workspace:{state:'ready'},capabilities:{paper:true,signIn:false,snaptrade:true}}:
      path==='/api/auth/me'?{authenticated:true,user:{id:'owner',username:'owner',displayName:'Owner',role:'owner'}}:path==='/api/account/state'?{revision:0}:
      path==='/api/portfolio'?portfolio:path==='/api/portfolio/telemetry'?{data:{currencies:[],missingBetaTickers:[]}}:{data:[],quotes:[]};
    return route.fulfill({json});
  });
  try {
    await page.goto(preview+'/#paper');
    await page.locator('#paper-workspace').waitFor();
    await assertPaper(page);
    assert.equal(await page.locator('#paper-source option[value=reported]').evaluate(o=>o.disabled),false);
    for(const name of ['finder','chain','paper']){
      await page.evaluate(n=>location.hash=n,name);
      await page.locator('#stack-tab-'+(name==='finder'?'chain':name)+'[aria-selected=true]').waitFor({state:'attached'});
      await assertPaper(page);
    }
    // QA-11: the tab survives a reload.
    for(const name of ['finder','chain','paper']){
      await page.evaluate(n=>location.hash=n,name);
      await page.reload();
      await page.locator('#stack-tab-'+(name==='finder'?'chain':name)+'[aria-selected=true]').waitFor({state:'attached'});
      assert.equal(new URL(page.url()).hash,'#'+name);
    }
    await page.goto(preview+'/?fixture=live');
    await page.locator('#mode-live[aria-pressed=true]').waitFor({state:'attached'});
    await page.locator('#tab-portfolio').evaluate(b=>b.click());
    await page.waitForFunction(()=>document.querySelector('#broker-tables').textContent.includes('NVDA'));
    const opportunities=page.locator('#panel-portfolio #live-cc');
    await opportunities.getByText('Covered Call Opportunities · Today').waitFor();
    assert.equal(await opportunities.evaluate(e=>Math.max(0,e.scrollWidth-e.clientWidth,document.documentElement.scrollWidth-innerWidth)),0);
    const net=page.locator('#account-net');
    assert.equal(await net.textContent(),'$6,082.00');
    await page.locator('#sync-broker').evaluate(b=>b.click());
    await page.waitForFunction(()=>document.querySelector('#broker-status').textContent.includes('Authorization disabled'));
    assert.equal(await net.textContent(),'$6,082.00');
    assert.match(await page.locator('#broker-tables').textContent(),/NVDA/);
    assert.equal(await page.locator('#broker-connection').textContent(),'Reconnect needed');
    const card=page.locator('#market-card');
    await page.locator('.watch-item').first().evaluate(b=>b.click());
    for(const dismiss of [
      ()=>page.locator('#market-hide').click(),
      ()=>page.locator('.watch-item[aria-pressed=true]').evaluate(b=>b.click()),
      ()=>page.locator('#market-heading').dblclick(),
      ()=>page.keyboard.press('Escape')
    ]){
      await page.locator('.brand').evaluate(b=>b.click());
      await card.waitFor();
      await dismiss();
      await card.waitFor({state:'hidden'});
    }
    // QA-10: with the chart open, Esc closes the command palette first and only then the chart.
    await page.locator('.brand').evaluate(b=>b.click());
    await card.waitFor();
    await page.keyboard.press('Control+k');
    await page.locator('#command-palette[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#command-palette').waitFor({state:'hidden'});
    assert.ok(await card.isVisible(),'Esc closed only the palette');
    await page.keyboard.press('Escape');
    await card.waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}

// QA-03, QA-04. Local only: every request is fulfilled in memory. The header net must equal the account rows, a
// 12-minute-old snapshot is stale, the 10-minute loop syncs on its own, Pause stops it, and returning to the tab resumes.
export async function checkAutoSync(ctx) {
  const page=await ctx.newPage();
  page.setDefaultTimeout(6000);
  let now=Date.now(), pulls=0, values=[4000,3000];
  const snapshot=at=>{
    const time=new Date(at).toISOString(), total=values.reduce((a,b)=>a+b,0);
    return {connected:true,usd:{netLiquidity:total,syncedAt:time,balancesAsOf:time,positionsAsOf:time,buyingPower:total,putCollateral:0,unreservedCash:total},
      accounts:values.map((value,i)=>({account_id:'a'+i,synced_at:time,account:{id:'a'+i,name:'Account '+i,dataFreshness:{balancesAsOf:time,positionsAsOf:time}},
        positions:[],balances:[{currency:'USD',netValue:value,cash:value,buyingPower:value}]}))};
  };
  await page.clock.install({time:new Date(now)});
  await page.route(preview+'/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/brokers/sync'){pulls++;values=[4000+100*pulls,3000];return route.fulfill({json:snapshot(now)});}
    const json=path==='/api/auth/session'?{authenticated:true,user:{id:'fixture',role:'member'},mode:'live',
      workspace:{state:'ready'},capabilities:{paper:true,signIn:false,snaptrade:true}}:
      path==='/api/auth/me'?{authenticated:true,user:{id:'owner',username:'owner',displayName:'Owner',role:'owner'}}:path==='/api/account/state'?{revision:0}:
      path==='/api/portfolio'?snapshot(now-12*60000):path==='/api/portfolio/telemetry'?{data:{currencies:[],missingBetaTickers:[]}}:{data:[],quotes:[]};
    return route.fulfill({json});
  });
  const dollars=n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2});
  const reconciled=async total=>{
    await page.waitForFunction(text=>document.querySelector('#account-net').textContent===text,dollars(total));
    const rows=await page.locator('.overview-accounts tbody tr').evaluateAll(list=>list.map(r=>Number(r.cells[2].textContent.replace(/[$,]/g,''))));
    assert.equal(rows.length,2);
    assert.equal(rows.reduce((a,b)=>a+b,0),total,'header net equals the account rows');
  };
  const advance=async ms=>{now+=ms;await page.clock.fastForward(ms);};
  const pulled=async n=>{for(let i=0;i<60&&pulls<n;i++)await new Promise(r=>setTimeout(r,50));assert.equal(pulls,n);};
  try {
    await page.goto(preview+'/?fixture=autosync');
    await page.locator('#tab-portfolio').evaluate(b=>b.click());
    await reconciled(7000);
    const age=page.locator('#account-age');
    assert.equal(await age.getAttribute('data-stale'),'true','a 12-minute-old snapshot is stale');
    assert.equal(pulls,0);
    await advance(601000);
    await pulled(1);
    await reconciled(7100);
    await page.locator('#account-age[data-stale=false]').waitFor({state:'attached'});
    assert.match(await age.textContent(),/Synced (just now|\d+s ago)/);
    await page.locator('#toggle-live-stream').evaluate(b=>b.click());
    await advance(1300000);
    await page.waitForTimeout(300); // Give a wrongly scheduled sync time to arrive.
    assert.equal(pulls,1,'paused means no sync');
    await page.locator('#toggle-live-stream').evaluate(b=>b.click());
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await pulled(2);
    await reconciled(7200);
  } finally {await page.close();}
}
