import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAlpacaMarketData} from '../src/services/alpacaMarketData.ts';
import {createMarketDataEngine} from '../src/services/marketDataEngine.ts';
import {createOptionChainProvider} from '../src/services/optionChainProvider.ts';
// @ts-ignore Browser ranking module.
import {rankPuts} from '../public/csp.js';
const now=Date.parse('2026-12-11T16:00:00Z'),stamp=new Date(now).toISOString();
const put='ABC261218P00095000',call='ABC261218C00105000';
const env={OPTION_CHAIN_PROVIDER:'alpaca',ALPACA_MARKET_DATA_KEY:'test-key',ALPACA_MARKET_DATA_SECRET:'test-secret'};
function fixture(repeat=false){
 const urls:URL[]=[];
 const fetcher=(async(input:URL,init:RequestInit)=>{
  const u=new URL(input);urls.push(u);
  assert.equal(init.method,'GET');assert.equal(init.redirect,'error');
  assert.equal((init.headers as Record<string,string>)['APCA-API-KEY-ID'],'test-key');
  assert.equal((init.headers as Record<string,string>)['APCA-API-SECRET-KEY'],'test-secret');
  assert(!u.href.includes('test-secret'));
  if(u.pathname==='/v2/stocks/snapshots'){
   assert.equal(u.searchParams.get('feed'),'sip');
   return Response.json({ABC:{latestTrade:{p:100,t:stamp},latestQuote:{bp:99.99,ap:100.01,t:stamp},prevDailyBar:{c:99}}});
  }
  if(u.pathname==='/v2/options/contracts'){
   assert.equal(u.hostname,'paper-api.alpaca.markets');
   return Response.json({option_contracts:[{symbol:put,type:'put',strike_price:'95'},{symbol:call,type:'call',strike_price:'105'}]
    .map(c=>({...c,underlying_symbol:'ABC',root_symbol:'ABC',expiration_date:'2026-12-18',size:'100',open_interest:'200'}))});
  }
  if(u.pathname==='/v1beta1/options/snapshots/ABC'){
   assert.equal(u.searchParams.get('feed'),'opra');
   const second=u.searchParams.has('page_token');
   return Response.json({snapshots:{[second?call:put]:{latestQuote:{bp:2,ap:2.1,t:stamp},impliedVolatility:0.3,greeks:{delta:second?.25:-.25}}},
    next_page_token:repeat||!second?'next':null});
  }
  if(u.pathname==='/v1beta1/options/bars')return Response.json({bars:{[put]:[{t:'2026-12-11T05:00:00Z',v:30}],[call]:[{t:'2026-12-11T05:00:00Z',v:40}]}});
  if(u.pathname==='/v1beta1/options/quotes/latest'){
   assert.equal(u.searchParams.get('feed'),'opra');
   return Response.json({quotes:{[put]:{bp:2,ap:2.1,t:stamp}}});
  }
  assert.fail('Unexpected endpoint '+u.pathname);
 }) as unknown as typeof fetch;
 return {fetcher,urls};
}
test('SIP and OPRA requests map paginated real quotes, metadata, volume and Greeks to both scanners',async()=>{
 const {fetcher,urls}=fixture();
 const engine=createMarketDataEngine({env,fetcher,now:()=>now});
 const chain=await engine.chain('ABC');
 assert.equal(urls.find(u=>u.pathname==='/v2/options/contracts')?.searchParams.get('expiration_date_lte'),'2027-12-11');
 assert.equal(urls.find(u=>u.pathname.endsWith('/snapshots/ABC'))?.searchParams.get('expiration_date_lte'),'2027-02-09');
 assert.equal(chain.dataSource,'live');assert.equal(chain.provider,'Alpaca SIP');
 assert.equal(chain.calls[0].delta,.25);assert.equal(chain.puts[0].delta,-.25);
 assert.equal(chain.puts[0].volume,30);assert.equal(chain.calls[0].multiplier,100);
 assert.equal(chain.puts[0].quoteAt,stamp);
 const ranked=rankPuts([...chain.puts,...chain.calls].map(c=>({...c,ticker:'ABC',spot:chain.spot,source:chain.dataSource,asOf:chain.asOf,retrievedAt:chain.retrievedAt})),undefined,now);
 assert.equal(ranked.length,2);
 for(const c of ranked){assert.deepEqual(c.reasons,[]);assert.equal(c.status,'In target');}
 const legacy=await createOptionChainProvider(env,{fetcher}).getChain('ABC',now);
 assert.equal(legacy.source,'market');assert.equal(legacy.contracts.length,2);
 assert.equal(legacy.contracts[0].contractSize,100);
 assert(urls.every(u=>u.hostname.endsWith('.alpaca.markets')));
});
test('stock requests coalesce, cache briefly and option quotes retain their own timestamp',async()=>{
 const {fetcher,urls}=fixture();let clock=now;
 const feed=createAlpacaMarketData(env,fetcher,()=>clock);
 await Promise.all([feed.stocks(['ABC']),feed.stocks(['ABC'])]);assert.equal(urls.length,1);
 clock+=2001;await feed.stocks(['ABC']);assert.equal(urls.length,2);
 const quotes=await feed.optionQuotes([put]);assert.equal(quotes[0].asOf,stamp);assert.equal(quotes[0].bid,2);
});
test('missing keys, permission failures and rate limits never fall back or expose provider bodies',async t=>{
 t.mock.method(console,'error',()=>{});
 await assert.rejects(createAlpacaMarketData({}).stocks(['ABC']),/ALPACA_MARKET_DATA_KEY/);
 for(const status of [401,403,429,500]){
  let calls=0;
  const fetcher=(async()=>{calls++;return new Response('secret provider body',{status,headers:{'Retry-After':'60'}});}) as typeof fetch;
  const feed=createAlpacaMarketData(env,fetcher,()=>now);
  await assert.rejects(feed.stocks(['ABC']),e=>e instanceof Error&&!e.message.includes('secret provider body'));
  if(status===429){await assert.rejects(feed.stocks(['ABC']),/rate limit/);assert.equal(calls,1);}
 }
});
test('repeated chain pagination is rejected rather than showing an incomplete chain',async()=>{
 const {fetcher}=fixture(true);
 await assert.rejects(createAlpacaMarketData(env,fetcher,()=>now).chain('ABC'),/pagination/);
});
