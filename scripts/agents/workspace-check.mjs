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
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}
