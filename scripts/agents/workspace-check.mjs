import assert from 'node:assert/strict';
import {preview,assertPaper} from './paper-wheel.mjs';
import {activeWeek} from '../../src/services/leaderboardEngine.ts';
import {pageFrom} from '../../src/services/leaderboardStore.ts';
import {sampleSnapshots} from '../../src/services/leaderboardRefresh.ts';
import {repriceRows} from '../../src/services/leaderboardLive.ts';
import {tapeSession} from '../../src/services/marketCalendar.ts';
import {sessionHours} from '../../public/components/sessionHours.js';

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

// The first full New York session of the active week, so holidays and half days never move these checks.
function fullSession() {
  let day=Date.parse(activeWeek());
  while (sessionHours(day)?.close!==16) day+=86400000;
  return tapeSession(day+17*3600000);
}

// Live Market QA 1. Real server session rules and the real page poller: closed is a 5-minute check, open is 15 seconds.
export async function checkMarketOpen(ctx) {
  const {open,close}=fullSession(), week=sampleSnapshots();
  const page=await ctx.newPage();
  page.setDefaultTimeout(6000);
  let now=open-60000, polls=0, capturedAt=open-86400000;
  await page.clock.install({time:new Date(now)});
  await page.route(preview+'/api/**',route=>{
    const url=new URL(route.request().url()), path=url.pathname;
    if(path==='/api/leaderboard/live-quotes'){
      polls++;
      const data=pageFrom(week,url.searchParams), rows=data.rows.slice(0,25);
      const spots=new Map(rows.map(r=>[r.ticker,{symbol:r.ticker,price:r.stock_price,asOf:new Date(now).toISOString(),provider:'Fixture',isRealtime:true,previousClose:r.stock_price}]));
      return route.fulfill({json:repriceRows({...data.snapshot,refreshed_at:new Date(capturedAt).toISOString()},data.marketContext,rows,spots,now)});
    }
    return route.fulfill({json:path==='/api/leaderboard'?pageFrom(week,url.searchParams):path==='/api/leaderboard/weeks'?pageFrom(week,url.searchParams).availableWeeks:
      path==='/api/market/tape'?{dataSource:'delayed',quotes:[]}:{authenticated:false,mode:'demo',workspace:{state:'ready'},capabilities:{paper:true,signIn:false,snaptrade:false}}});
  });
  const advance=async ms=>{now+=ms;await page.clock.fastForward(ms);};
  const polled=async n=>{for(let i=0;i<60&&polls<n;i++)await new Promise(r=>setTimeout(r,50));assert.equal(polls,n);};
  const badge=page.locator('.lb-live-badge');
  try {
    await page.goto(preview+'/#leaderboard');
    await page.locator('#stack-leaderboard tbody tr').first().waitFor();
    await advance(1000);
    await polled(1);
    await badge.filter({hasText:/^Market Closed/}).waitFor();
    await advance(200000);
    await page.waitForTimeout(200);
    assert.equal(polls,1,'closed market is not polled every 15 seconds');
    await advance(100000);
    await polled(2);
    await badge.filter({hasText:/^Delayed/}).waitFor(); // A chain from an earlier session never prices live.
    capturedAt=now;
    await advance(15000);
    await polled(3);
    await badge.filter({hasText:/^● Live/}).waitFor();
    await advance(close-now);
    await polled(4);
    await badge.filter({hasText:/^Market Closed/}).waitFor();
    await advance(60000);
    await page.waitForTimeout(200);
    assert.equal(polls,4,'polling slows again after the close');
  } finally {await page.close();}
}

// QA-12. After the close a reported chain is labelled as a last close, and that exact quote can fill a Paper put.
export async function checkLastClose(ctx) {
  const {close}=fullSession(), now=close+3600000, at=new Date(close).toISOString(), day=86400000;
  const dates=[15,30].map(n=>new Date(close+n*day).toISOString().slice(0,10));
  const page=await ctx.newPage();
  page.setDefaultTimeout(6000);
  await page.clock.install({time:new Date(now)});
  await page.route(preview+'/api/**',route=>{
    const url=new URL(route.request().url()), path=url.pathname, symbol=url.searchParams.get('symbol');
    const expiration=url.searchParams.get('expiration')||dates[0];
    const quote=(kind,strike,bid)=>({symbol:kind+expiration,kind,strike,expiration,bid,ask:bid+.05,delta:kind==='PUT'?-.25:.25,deltaSource:'reported',iv:.38,
      multiplier:100,volume:50,openInterest:100,quoteAt:at});
    const json=path==='/api/auth/session'?{authenticated:true,user:{id:'fixture',role:'member'},mode:'live',workspace:{state:'ready'},capabilities:{paper:true,signIn:false,snaptrade:false}}:
      path==='/api/auth/me'?{authenticated:true,user:{id:'owner',username:'owner',displayName:'Owner',role:'owner'}}:path==='/api/account/state'?{revision:0}:
      path==='/api/market/chain'?{symbol,provider:'Fixture',dataSource:'live',marketState:'closed',spot:55,asOf:at,retrievedAt:new Date(now).toISOString(),expiration,
        expirations:dates.map((date,i)=>({date,dte:i?30:15})),puts:[quote('PUT',50,2.5)],calls:[quote('CALL',60,2.75)]}:{data:[],quotes:[]};
    return route.fulfill({json});
  });
  try {
    await page.goto(preview+'/#paper');
    await page.locator('#paper-workspace').waitFor();
    await page.click('[data-paper=scanner]');
    await page.selectOption('#paper-source','reported');
    await page.click('#paper-scan');
    const ticket=page.locator('#paper-candidates button[data-ticket]').first();
    await ticket.waitFor();
    assert.match(await page.locator('#paper-candidates .ticket-source').first().innerText(),/Market Closed · Last Close · Fixture/);
    await ticket.click();
    const drawer=page.locator('dialog.contract-review[open]');
    assert.equal(await drawer.locator('.review-source').first().innerText(),'Last close');
    await drawer.getByRole('button',{name:'Confirm paper trade'}).click();
    await drawer.waitFor({state:'hidden'});
    assert.equal(await page.locator('#paper-management [data-trade]').count(),1);
  } finally {await page.close();}
}
