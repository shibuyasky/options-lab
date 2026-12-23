import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser module exercised directly by Node.
import {liveNetLiquidity,markHoldings,markSummary,startPortfolioMarks} from '../public/portfolioMarks.js';
test('market marks use real timestamped quotes without mutating broker holdings',()=>{
 const now=Date.now();
 const accounts=[{account:{name:'Broker'},positions:[
  {kind:'equity',ticker:'ABC',quantity:'2',currency:'USD',marketValue:'10'},
  {kind:'option',ticker:'ABC',quantity:'-1',currency:'USD',marketValue:'-100'}]}];
 const q={symbol:'ABC',price:12,asOf:new Date(now).toISOString(),dataSource:'delayed'};
 assert.equal(markHoldings(accounts,[q],now)[0].value,24);
 assert.equal(markHoldings(accounts,[q],now)[1].value,null);
 assert.equal(accounts[0].positions[0].marketValue,'10');
 for(const patch of [{dataSource:'theoretical'},{price:NaN},{asOf:new Date(now-3600000).toISOString()}])
  assert.equal(markHoldings(accounts,[{...q,...patch}],now)[0].value,null);
 assert.equal(markHoldings(accounts,[],now)[0].value,null);
});
test('option marks use signed quantities, verified multiplier and fresh two-sided quotes',()=>{
 const now=Date.now(),symbol='ABC261218P00095000';
 const accounts=[{account:{name:'Broker'},positions:[{kind:'option',symbol,ticker:'ABC',quantity:'-2',multiplier:100,currency:'USD'}]}];
 const quote={symbol,bid:2,ask:2.2,asOf:new Date(now).toISOString(),dataSource:'live'};
 assert.equal(markHoldings(accounts,[quote],now)[0].value,-420);
 assert.equal(markHoldings(accounts,[{...quote,bid:3}],now)[0].value,null);
 assert.equal(markHoldings(accounts,[quote],now+120001)[0].value,null);
});
test('live net liquidity moves the broker value by each repriced holding and keeps unmarked ones at sync value',()=>{
 const accounts=[{positions:[
  {kind:'equity',ticker:'ABC',currency:'USD',marketValue:'1000'},
  {kind:'option',ticker:'ABC',currency:'USD',marketValue:'-200'},
  {kind:'equity',ticker:'XYZ',currency:'USD',marketValue:'500'},
  {kind:'equity',ticker:'CAD',currency:'CAD',marketValue:'50'}]}];
 const rows=[{value:1300,asOf:'2026-12-11T15:00:00Z'},{value:-150,asOf:'2026-12-11T15:00:05Z'},{value:null},{value:80}];
 const live=liveNetLiquidity(6082,accounts,rows);
 assert.equal(live.value,6082+300+50);
 assert.deepEqual([live.marked,live.total,live.asOf],[2,3,'2026-12-11T15:00:05Z']);
 assert.equal(liveNetLiquidity(6082,accounts,[{value:null},{value:null},{value:null},{value:80}]),null);
 assert.equal(liveNetLiquidity(NaN,accounts,rows),null);
 assert.equal(liveNetLiquidity(6082,accounts,null),null);
 assert.equal(liveNetLiquidity(6082,[{positions:[{currency:'USD',marketValue:null}]}],[{value:10}]),null);
});
test('live net liquidity keeps an underlying at its synced value until every leg has a fresh mark',()=>{
 const accounts=[{positions:[
  {kind:'equity',ticker:'ABC',currency:'USD',marketValue:'10000'},
  {kind:'option',ticker:'ABC',currency:'USD',marketValue:'-300'},
  {kind:'equity',ticker:'XYZ',currency:'USD',marketValue:'500'}]}];
 // Option quotes failed: ABC shares rose but the short call is unmarked, so ABC is not repriced.
 const partial=liveNetLiquidity(6082,accounts,[{value:11000},{value:null},{value:550}]);
 assert.deepEqual([partial.value,partial.marked,partial.total],[6082+50,1,3]);
 const full=liveNetLiquidity(6082,accounts,[{value:11000},{value:-900},{value:550}]);
 assert.deepEqual([full.value,full.marked],[6082+1000-600+50,3]);
});

test('OPRA is opt-in and 429/503 deadlines survive rerender',async t=>{
  const element={append(){},replaceChildren(){},getClientRects:()=>[{}]};
  Object.defineProperty(globalThis,'document',{value:{createElement:()=>({...element})},configurable:true});
  t.after(()=>{Reflect.deleteProperty(globalThis,'document');});
  let now=1000,calls=0;
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:++calls===1 ? 429 : 503,headers:{'Retry-After':'120'}}));
  const accounts=[{account:{name:'Test'},positions:[{kind:'option',currency:'USD',symbol:'AAPL270108C00100000'}]}];
  async function render(enabled:boolean){
    const stop=startPortfolioMarks(element,accounts,()=>{},enabled);
    await new Promise(resolve=>setImmediate(resolve));
    stop();
  }
  await render(false);
  assert.equal(calls,0);
  await render(true);
  now+=90000;
  await render(true);
  assert.equal(calls,1);
  now+=31000;
  await render(true);
  await render(true);
  assert.equal(calls,2);
});

test('holdings marks skip a hidden panel and honour a tape Retry-After (PERF-05)',async t=>{
  let visible=false;
  const element={append(){},replaceChildren(){},getClientRects:()=>visible?[{}]:[]};
  Object.defineProperty(globalThis,'document',{value:{createElement:()=>({...element,getClientRects:()=>[{}]})},configurable:true});
  t.after(()=>{Reflect.deleteProperty(globalThis,'document');});
  t.mock.timers.enable({apis:['setTimeout']});
  const urls:string[]=[], rows:unknown[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{urls.push(url);return Response.json({error:'busy'},{status:429,headers:{'Retry-After':'30'}});});
  const accounts=[{account:{name:'Test'},positions:[{kind:'equity',ticker:'ABC',currency:'USD',quantity:'10',marketValue:'100'}]}];
  const flush=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};
  const stop=startPortfolioMarks(element,accounts,(r:unknown)=>rows.push(r),false);
  await flush();
  assert.deepEqual([urls.length,rows],[0,[null]],'hidden panel: no request, no stale estimate');
  visible=true;
  t.mock.timers.tick(5000); await flush();
  assert.equal(urls.length,1);
  t.mock.timers.tick(29000); await flush();
  assert.equal(urls.length,1,'waits out the 30 s Retry-After');
  t.mock.timers.tick(1000); await flush();
  assert.equal(urls.length,2);
  stop();
});

// @ts-ignore Browser module exercised directly by Node.
import {groupHoldings,holdingChoices} from '../public/portfolioOverview.js';

test('ticker totals preserve account boundaries, short call reservations, tiny options and dust',()=>{
  const share={ticker:'ABC',owner:0,units:5000,book:100000,value:120000,pnl:20000,currency:'USD'};
  const short={...share,units:-19,isOption:true,optionKind:'CALL',size:100,value:-12,pnl:38};
  const {main:[g],small}=groupHoldings([share,short,{...share,owner:1,units:50},
    {...share,ticker:'BTC',crypto:true},{...share,ticker:'XYZ',units:.3,value:24.99}]);
  assert.deepEqual([g.units,g.lots,g.covered,g.free,g.options.length,g.pnl],[5050,50,19,31,1,40038]);
  assert.equal(groupHoldings([{...share,units:100},{...short,currency:null}]).main[0].free,0);
  assert.equal(groupHoldings([{...share,units:200,value:24}]).small.length,1);
  assert.equal(groupHoldings([share,{...short,size:null}]).main[0].free,0);
  assert.equal(groupHoldings([{...share,units:50},{...share,owner:1,units:50}]).main[0].free,0);
  assert.deepEqual(small.map((p:typeof share)=>p.ticker),['BTC','XYZ']);
});

test('an option can be rolled and closed until the bell on its expiration day',()=>{
  const short={ticker:'ABC',isOption:true,currency:'USD',size:100,units:-1,strike:29,optionKind:'CALL',expiry:'2026-12-24'};
  const at=(time:string)=>holdingChoices(short,Date.parse(time));
  assert.deepEqual(at('2026-12-24T17:59Z'),['Roll','Stats','Manage','Close','Hedge'],'Christmas Eve closes at 1 PM ET');
  assert.deepEqual(at('2026-12-24T18:01Z'),['Hedge']);
});

test('summary uses broker USD net and signed option P&L, expires live marks before delayed shares',()=>{
  const now=Date.now(), asOf=new Date(now).toISOString();
  const positions=[{kind:'equity',ticker:'ABC',quantity:100,currency:'USD',marketValue:1000},
    {kind:'option',ticker:'ABC',symbol:'ABC270115C00012000',quantity:-1,averageCost:2,multiplier:100,currency:'USD',marketValue:-120}];
  const accounts=[{positions}];
  const quotes=[{symbol:'ABC',marketState:'open',price:11,previousClose:10,asOf,dataSource:'delayed',provider:'Yahoo Finance'},
    {symbol:positions[1].symbol,bid:.9,ask:1.1,asOf,dataSource:'live',marketState:'open'}];
  const summary=(age:number)=>markSummary(5000,accounts,markHoldings(accounts,quotes,now+age));
  const close=Date.parse('2026-12-24T18:03Z');
  const after=markHoldings(accounts,quotes.map(q=>({...q,marketState:undefined,asOf:new Date(close-180000).toISOString()})),close);
  assert.equal(markSummary(5000,accounts,after).status,'Market Closed');
  assert.equal(markSummary(5000,accounts,after).optionValue,null);
  const a=summary(120000);
  assert.deepEqual([a.live.value,a.day,a.sharesOnly,a.optionValue,a.optionPnl,a.status],[5120,100,true,-100,100,'Delayed · Yahoo']);
  assert.deepEqual([summary(120001).live,summary(120001).optionValue,summary(120001).optionPnl],[null,null,null]);
  assert.deepEqual([summary(1200001).day,summary(1200001).status],[null,'Unavailable']);
});
