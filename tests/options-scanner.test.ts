import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createMarketDataEngine} from '../src/services/marketDataEngine.ts';
// @ts-ignore Browser ES module
import {chainContract,defaults,quoteBadge,rankPuts,relaxedLimits,scanDiagnosis} from '../public/csp.js';
// @ts-ignore Browser ES module
import {accountOption,accountSummary,maxContracts,portfolioPlan,position} from '../public/scannerPortfolio.js';
// @ts-ignore Browser ES module
import {liquidity,statusPill,takeaway} from '../public/scannerReview.js';
// @ts-ignore Browser ES module
import {parseRows} from '../public/cspWorkspace.js';
// @ts-ignore Browser ES module
import {normalizeTicker,parseTickers,readTickers} from '../public/tickerChips.js';
// @ts-ignore Browser ES module
import {suggestMatches} from '../public/tickerSuggest.js';
// @ts-ignore Browser ES module
import {rateContracts} from '../public/components/wheelScore.js';
// @ts-ignore Browser ES module
import {builderComparison,closingComparison,wheelDecision} from '../public/components/wheelSearch.js';
// @ts-ignore Browser ES module
import {qualified,strikeStatus} from '../public/components/strikeLadder.js';
// @ts-ignore Browser ES module
import {closeReviewUntil} from '../public/components/optionMath.js';

const directory=JSON.parse(readFileSync(new URL('../public/symbols.json',import.meta.url),'utf8')).map(([symbol,name]:string[])=>({symbol,name}));
const suggested=(query:string)=>suggestMatches(query,directory).map((m:{symbol:string})=>m.symbol);

test('autocomplete tolerates typos in tickers and company names',()=>{
  for(const q of ['figure','figre','figr','fgr'])assert.equal(suggested(q)[0],'FIGR',q);
  assert.ok(suggested('fig').includes('FIGR'));
  assert.equal(suggested('nvida')[0],'NVDA');
  assert.ok(suggested('aple').slice(0,2).includes('AAPL'),'APLE is itself a listed ticker, so AAPL follows it');
  assert.deepEqual(suggested('zzzzzz'),[]);
  const twice=suggestMatches('figre',[...directory,{symbol:'FIGR',name:'Figure Technology Solutions Inc.'}]).map((m:{symbol:string})=>m.symbol);
  assert.equal(twice.filter((s:string)=>s==='FIGR').length,1);
});

test('ticker lists accept commas, spaces and dot tickers, and never swap in a guess',()=>{
  assert.deepEqual(parseTickers(' figr, nvda;AMD  brk/b BRK-B $spy '),['FIGR','NVDA','AMD','BRK.B','SPY']);
  assert.equal(normalizeTicker(' brk.b '),'BRK.B');
  const listed=(symbol:string)=>['FIGR','NVDA'].includes(symbol);
  assert.deepEqual(readTickers('figr nvda',listed).symbols,['FIGR','NVDA']);
  assert.match(readTickers('figure technology',listed).error,/Pick a suggestion/);
  assert.deepEqual(readTickers('newco',listed,true).symbols,['NEWCO']);
});

const account=(id:string,over:object={})=>({account_id:id,synced_at:'2026-12-17T17:20:00Z',account:{id,name:'Robinhood Individual',number:'****8855'},
  balances:[{currency:'USD',netValue:'6641.68',cash:'0',buyingPower:'0'}],
  positions:[{kind:'equity',ticker:'FIGR',currency:'USD',quantity:'200',averageCost:'25.40',marketValue:'5484'}],...over});

test('account options show balances and the masked number, never the account id',()=>{
  const uid='3f0c9a52-77aa-4d1e-9b51-0a1b2c3d4e5f';
  assert.equal(accountOption([account(uid)]),'Robinhood Individual (••8855) — Net $6,641.68 · Cash $0.00 · 2 CC-ready');
  const bare=accountOption([{account_id:uid,account:{id:uid,name:''},balances:[],positions:[]}]);
  assert.equal(bare,'Brokerage account — Net unavailable · Cash unavailable');
  const both=[account('a'),account('b',{balances:[{currency:'USD',netValue:'1000',cash:'250.5',buyingPower:'250.5'}],positions:[]})];
  assert.equal(accountOption(both,'All Synced Accounts'),'All Synced Accounts — Net $7,641.68 · Cash $250.50 · 2 CC-ready');
  assert.equal(accountSummary([account('a'),{account_id:'c',account:{},balances:[],positions:[]}]).partial,true);
});

test('a negative balance reads as a margin debit, and the all-accounts total is the header total',()=>{
  const owing=account('a',{balances:[{currency:'USD',netValue:'6100.50',cash:'-5250.25',buyingPower:'0'}],positions:[]}),small=account('b',{balances:[{currency:'USD',netValue:'12.5',cash:'12.5',buyingPower:'12.5'}],positions:[]});
  assert.equal(accountOption([owing]),'Robinhood Individual (••8855) — Net $6,100.50 · Margin Debit $5,250.25 · Available Cash $0.00');
  // The debit of one account is not netted against the cash of another.
  const pending={...small,account_id:'c'},usd={netLiquidity:6113,incompleteAccounts:[{id:'c',name:'Pending'}]};
  const all=accountSummary([owing,small,pending],usd);
  assert.deepEqual([all.net,all.marginDebit,all.freeCash,all.partial],[6113,5250.25,12.5,true]);
  assert.equal(accountOption([owing,small,pending],'All',usd),'All — Net $6,113.00 (partial) · Margin Debit $5,250.25 · Available Cash $12.50');
});

test('portfolio import sizes covered calls from free lots and puts from free cash',()=>{
  const main=account('a',{balances:[{currency:'USD',netValue:'20000',cash:'6000',buyingPower:'6000'}],positions:[
    {kind:'equity',ticker:'FIGR',currency:'USD',quantity:'250',averageCost:'25.40',marketValue:'6855'},
    {kind:'equity',ticker:'SOFI',currency:'USD',quantity:'40',averageCost:'12',marketValue:'600'},
    {kind:'equity',ticker:'AMD',currency:'USD',quantity:'100',averageCost:'100',marketValue:'14000'},
    {kind:'option',ticker:'AMD',currency:'USD',putCall:'CALL',quantity:'-1',strike:160,multiplier:100},
    {kind:'option',ticker:'INTC',currency:'USD',putCall:'PUT',quantity:'-1',strike:30,multiplier:100}]});
  const plan=portfolioPlan([main],['NVDA','F'],new Map([['SOFI',15],['NVDA',136],['F',11]]));
  // $6,000 cash less $3,000 reserved by the INTC put secures two SOFI at $1,500 and two F at $1,100. AMD is already covered; NVDA is too expensive.
  assert.deepEqual(plan.map((p:{ticker:string;kind:string;contracts:number})=>[p.ticker,p.kind,p.contracts]),[['FIGR','CALL',2],['SOFI','PUT',2],['F','PUT',2]]);
  assert.equal(plan[0].basis,25.4);
  assert.deepEqual(maxContracts({kind:'CALL',ticker:'FIGR'},[main]),{contracts:2,best:{accountId:'a',contracts:2}});
  assert.equal(maxContracts({kind:'PUT',ticker:'F',collateral:1100},[main,account('b')]).contracts,2);
  assert.equal(maxContracts({kind:'PUT',ticker:'F',collateral:1100},[]).contracts,null);
});

const now=Date.parse('2026-12-17T17:30:00Z'), iso=(ms=0)=>new Date(now+ms).toISOString();
const yahoo={symbol:'FIGR',dataSource:'delayed',provider:'Yahoo',marketState:'open',spot:27.4,asOf:iso(-60000),retrievedAt:iso()};
const call=(over:object={})=>({...chainContract(yahoo,{symbol:'FIGR270115C00030000',strike:30,expiration:'2027-01-15',bid:1.4,ask:1.5,multiplier:100,
  volume:40,openInterest:200,iv:.8,delta:.35,deltaSource:'modeled',quoteAt:null},'CALL'),...over});
const research={...defaults,research:true};

test('the scanner defaults to 0.40 delta while Wheel scoring keeps 0.30 and reported deltas',()=>{
  assert.equal(defaults.maxDelta,.4);
  assert.ok(rankPuts([call()],research,now)[0].pick);
  assert.equal(rankPuts([call({delta:.41})],research,now)[0].pick,undefined);
  assert.equal(rankPuts([call()],defaults,now)[0].pick,undefined,'modeled delta needs research mode');
  const live={symbol:'FIGR',dataSource:'live',provider:'Tradier',spot:27.4,asOf:iso(),retrievedAt:iso(),calls:[],
    puts:[.3,.31].map(d=>({symbol:'p'+d,strike:25,expiration:'2027-01-15',bid:1.4,ask:1.45,multiplier:100,volume:40,openInterest:200,delta:-d,deltaSource:'reported',quoteAt:iso()}))};
  const rated=rateContracts(live,'PUT',now);
  assert.deepEqual(rated.map((r:{symbol:string;reasons:string[]})=>[r.symbol,r.reasons.length]).sort(),[['p0.3',0],['p0.31',1]]);
});

test('covered calls below the average cost are never picks',()=>{
  const [row]=rankPuts([call({basis:32})],research,now);
  assert.equal(row.pick,undefined);
  assert.ok(row.reasons.includes('Strike below your average cost'));
  assert.ok(rankPuts([call({basis:25.4})],research,now)[0].pick);
});

test('filters that hid every contract are told apart from quotes that cannot be ranked',()=>{
  const strict=rankPuts([call({delta:.5}),call({openInterest:3})],research,now);
  const hidden=scanDiagnosis('FIGR',strict,research);
  assert.equal(hidden.relax,true);
  assert.equal(hidden.text,"Found 2 contracts for FIGR, but 0 matched your filters (Delta ≤ 0.40, OI ≥ 10). Click 'Relax Filters' to view them.");
  // Relaxing shows the thin contract and keeps the delta cap.
  assert.equal('maxDelta' in relaxedLimits,false);
  assert.deepEqual(rankPuts([call({delta:.5}),call({openInterest:null,volume:null})],{...research,...relaxedLimits},now).map((r:{failed:string[]})=>r.failed),[[],['maxDelta']]);
  const deltaOnly=scanDiagnosis('FIGR',rankPuts([call({delta:.5})],research,now),research);
  assert.deepEqual([deltaOnly.relax,deltaOnly.text],[false,'Found 1 contract for FIGR, but 0 matched your filters (Delta ≤ 0.40). Raise Max absolute delta to view them.']);
  const broken=scanDiagnosis('FIGR',rankPuts([call({bid:0})],research,now),research);
  assert.equal(broken.relax,false);
  assert.match(broken.text,/none can be ranked: Missing, crossed or wide quote \(1\)/);
  assert.equal(scanDiagnosis('FIGR',rankPuts([call()],research,now),research),null);
});

test('delayed quotes expire after 20 minutes and after hours rank as the last close',()=>{
  const [fresh]=rankPuts([call()],research,now);
  assert.equal(fresh.freshUntil,now-60000+20*60000);
  assert.equal(rankPuts([call()],research,fresh.freshUntil+1)[0].pick,undefined);
  const close=Date.parse('2026-12-17T21:00:00Z'),evening=close+3*3600000;
  const [last]=rankPuts([call({asOf:new Date(close).toISOString(),retrievedAt:new Date(evening).toISOString()})],research,evening);
  assert.ok(last.pick&&last.lastClose);
  assert.equal(quoteBadge(last,evening).text,'Last close · Yahoo · 4:00 PM ET');
  assert.equal(quoteBadge(fresh,now).text,'Delayed · Yahoo · 12:29 PM ET · 1m old');
  assert.match(quoteBadge({source:'live',provider:'Tradier',quoteAt:iso()},now).text,/^Live · Tradier · /);
  assert.match(quoteBadge({source:'live',provider:'Robinhood',quoteAt:iso()},now).text,/^Local · Robinhood · /);
});

test('the position cell says what a contract means for the synced shares and cash',()=>{
  const call={kind:'CALL',ticker:'FIGR',strike:27.5,spot:27.44,bid:.45,premium:45,collateral:2744}, text=(row:object,accounts:object[])=>position(row,accounts).text;
  const held=(quantity:string,averageCost:string|null,extra:object[]=[])=>[account('a',{positions:[{kind:'equity',ticker:'FIGR',currency:'USD',quantity,averageCost,marketValue:'2744'},...extra]})];
  assert.equal(text(call,held('100','25.40')),'100 sh · +$255 max profit');
  const two=position(call,held('200','25.40'));
  assert.deepEqual([two.count,two.credit,two.maxProfit.toFixed(2),two.note],[2,90,'510.00','Avg $25.40']);
  assert.equal(text(call,held('100','30')),'100 sh · -$205 if called');
  assert.equal(text(call,held('100',null)),'100 sh held · 1 CC ready');
  assert.equal(text(call,held('100','25.40',[{kind:'option',ticker:'FIGR',currency:'USD',putCall:'CALL',quantity:'-1',strike:30,multiplier:100}])),'100 sh held · already covering calls');
  assert.equal(text(call,held('40','25.40')),'Needs 60 more sh ($1,646)');
  assert.equal(text(call,[]),'Needs 100 sh ($2,744)');
  const put={kind:'PUT',ticker:'F',strike:11,spot:12,bid:.2,premium:20,collateral:1100}, cash=(amount:string)=>[account('a',{balances:[{currency:'USD',netValue:'9000',cash:amount,buyingPower:amount}],positions:[]})];
  assert.deepEqual([text(put,cash('2500')),text(put,cash('500')),text(put,[])],['Fits cash · 2x','$1,100 cash needed','$1,100 collateral']);
});

test('the drawer takeaway is plain English and warns only about real risks',()=>{
  const [calm]=rankPuts([call()],research,now);
  assert.deepEqual(statusPill(calm),['Top Pick','positive']);
  assert.deepEqual(statusPill(rankPuts([call({bid:.9,ask:.95})],research,now)[0]),['Below Target',''],'the closest match is not a top pick');
  assert.deepEqual(takeaway(calm,25.4),{text:'Within your target yield. Strike is $2.60 above current price ($27.40).',warnings:[]});
  const [risky]=rankPuts([call({bid:1,ask:1.3,basis:32})],research,now);
  assert.deepEqual(statusPill(risky),['Filtered Out','']);
  const {text,warnings}=takeaway(risky,32);
  assert.match(warnings.join(' '),/below your average cost \(\$32\.00\).*Wide spread \(26\.1%\).*Outside your filters: spread\./);
  assert.doesNotMatch(text+warnings.join(' '),/percentage points|fall to zero|normaliz/);
  assert.deepEqual([4,12,28.6,NaN].map(spread=>liquidity(spread)[0]),['Good','Fair','Wide','Unknown']);
});

// Provider waterfall
const expiry='2027-01-15', epoch=Date.parse(expiry)/1000;
const yahooBody=(symbol:string)=>({optionChain:{result:[{expirationDates:[epoch],quote:{regularMarketPrice:27.4,regularMarketTime:now/1000},
  options:[{expirationDate:epoch,calls:[{contractSymbol:symbol+'270115C00030000',strike:30,bid:1.4,ask:1.5,volume:40,openInterest:200,impliedVolatility:.8,contractSize:'REGULAR'}],
    puts:[{contractSymbol:symbol+'1270115P00025000',strike:25,bid:1,ask:1.1,impliedVolatility:.00001,contractSize:'REGULAR'}]}]}]}});
const missing=()=>new Response(null,{status:404});
function yahooServer(status=200,body:object|null=null){
  const log:string[]=[];let crumbs=0;
  const fetcher=async(input:URL|RequestInfo,init?:RequestInit)=>{
    const url=new URL(String(input)),headers=init?.headers as Record<string,string>;
    if(url.hostname==='fc.yahoo.com')return new Response(null,{status:404,headers:{'Set-Cookie':'A3=session; Path=/; Secure'}});
    if(url.pathname==='/v1/test/getcrumb'){assert.equal(headers.Cookie,'A3=session');return new Response('crumb'+ ++crumbs);}
    if(url.pathname.startsWith('/v7/finance/options/')){
      const crumb=url.searchParams.get('crumb')!;log.push(crumb);
      assert.match(headers['User-Agent'],/^Mozilla/);
      if(crumb==='crumb1'&&status===401)return new Response('Invalid Crumb',{status:401});
      if(status>=500)return new Response(null,{status});
      return Response.json(body??yahooBody(decodeURIComponent(url.pathname.split('/').at(-1)!).replace('-','')));
    }
    return missing();
  };
  return {fetcher:fetcher as typeof fetch,log,crumbs:()=>crumbs};
}

test('Yahoo answers when Tradier is not configured, with a cookie and crumb reused across tickers',async()=>{
  const server=yahooServer(),engine=createMarketDataEngine({env:{},now:()=>now,fetcher:server.fetcher});
  const chain=await engine.chain(' figr ',null,true);
  assert.deepEqual([chain.symbol,chain.provider,chain.dataSource,chain.expiration,chain.calls.length],['FIGR','Yahoo','delayed',expiry,1]);
  const [option]=chain.calls;
  assert.deepEqual([option.bid,option.ask,option.iv,option.openInterest,option.volume,option.multiplier,option.quoteAt,option.deltaSource],[1.4,1.5,.8,200,40,100,null,'estimated_bs']);
  assert.ok(option.delta!==null&&option.delta>0&&option.delta<1);
  assert.deepEqual([chain.puts[0].multiplier,chain.puts[0].iv,chain.puts[0].delta],[null,null,null],'adjusted roots and empty IV stay unverified');
  assert.equal((await engine.chain('BRK.B',null,true)).calls[0].multiplier,100);
  assert.equal(server.crumbs(),1);
});

test('a rejected crumb is replaced once and the request retried',async()=>{
  const server=yahooServer(401),engine=createMarketDataEngine({env:{},now:()=>now,fetcher:server.fetcher});
  assert.equal((await engine.chain('FIGR',null,true)).provider,'Yahoo');
  assert.deepEqual(server.log,['crumb1','crumb2']);
});

test('Tradier wins when it answers, and a rejected token falls through to Yahoo',async()=>{
  const server=yahooServer();let tradierStatus=200;
  const fetcher=(async(input:URL|RequestInfo,init?:RequestInit)=>{
    const url=new URL(String(input));
    if(url.hostname!=='api.tradier.com')return server.fetcher(input,init);
    if(tradierStatus!==200)return new Response(null,{status:tradierStatus});
    if(url.pathname.endsWith('/quotes'))return Response.json({quotes:{quote:{last:27.5,trade_date:now}}});
    if(url.pathname.endsWith('/expirations'))return Response.json({expirations:{date:[expiry]}});
    return Response.json({options:{option:{symbol:'FIGR270115C00030000',root_symbol:'FIGR',option_type:'call',strike:30,contract_size:100,bid:1.4,ask:1.5,bid_date:now,ask_date:now}}});
  }) as typeof fetch;
  const env={TRADIER_API_TOKEN:'test-token'};
  assert.deepEqual(await createMarketDataEngine({env,now:()=>now,fetcher}).chain('FIGR',null,true).then(c=>[c.provider,c.dataSource]),['Tradier','live']);
  assert.equal(server.log.length,0);
  tradierStatus=401;
  assert.equal((await createMarketDataEngine({env,now:()=>now,fetcher}).chain('FIGR',null,true)).provider,'Yahoo');
});

test('an outage and a ticker without options are reported differently',async()=>{
  const down=await createMarketDataEngine({env:{TRADIER_API_TOKEN:'x'},now:()=>now,fetcher:(async(input:URL|RequestInfo,init?:RequestInit)=>
    new URL(String(input)).hostname==='api.tradier.com'?new Response(null,{status:401}):yahooServer(500).fetcher(input,init)) as typeof fetch}).chain('SPY',null,true) as {dataSource:string;unavailable?:{code:string;message:string}};
  assert.equal(down.dataSource,'simulated');
  assert.equal(down.unavailable?.code,'market_feed_unavailable');
  assert.match(down.unavailable!.message,/Tradier rejected the request \(401\): check that the token matches the production environment/);
  const none=await createMarketDataEngine({env:{},now:()=>now,fetcher:yahooServer(200,{optionChain:{result:[{expirationDates:[],quote:{regularMarketPrice:10,regularMarketTime:now/1000},options:[]}]}}).fetcher})
    .chain('SPY',null,true) as typeof down;
  assert.deepEqual(none.unavailable,{code:'no_listed_options',message:'SPY has no listed options.'});
});

// Strategy Builder on a delayed feed: no greeks, no time per option quote, last trades that are old or missing.
type Row={kind:string;strike:number;delta:number;deltaSource:string;reasons:string[];failed:string[];lastClose:boolean;closeAt?:string};
const builder={maxDelta:.4};
async function yahooChain(symbol:string,spot:number,at=now,marketTime=at){
  const step=spot*.02, strikes=Array.from({length:21},(_,i)=>Math.round((spot+(i-10)*step)*100)/100);
  const side=(letter:string)=>strikes.map((strike,i)=>({contractSymbol:symbol+'270115'+letter+String(Math.round(strike*1000)).padStart(8,'0'),strike,bid:spot*.05,ask:spot*.051,
    ...(i%2?{lastTradeDate:at/1000-5*86400,volume:3}:{}),openInterest:200,impliedVolatility:.45,contractSize:'REGULAR'}));
  const calls=side('C'),puts=side('P');
  // The first two out-of-the-money strikes inside the cap: one crossed, one without a bid.
  calls[14].ask=calls[14].bid-.01;calls[15].bid=0;puts[6].ask=puts[6].bid-.01;puts[5].bid=0;
  const body={optionChain:{result:[{expirationDates:[epoch],quote:{regularMarketPrice:spot,regularMarketTime:marketTime/1000},options:[{expirationDate:epoch,calls,puts}]}]}};
  return createMarketDataEngine({env:{},now:()=>at,fetcher:yahooServer(200,body).fetcher}).chain(symbol,null,true);
}

test('Strategy Builder finds covered calls and cash-secured puts on a delayed Yahoo chain with estimated deltas',async()=>{
  for(const [symbol,spot] of [['FIGR',27.19],['SPY',680]] as const)for(const side of ['CALL','PUT']){
    const chain=await yahooChain(symbol,spot), name=symbol+' '+side;
    const strict=wheelDecision([chain],side,now);
    assert.equal(strict.match??strict.closest,undefined,name+': Radar, Paper and alerts still need a reported delta');
    const {match,rows}=wheelDecision([chain],side,now,null,{builder}) as {match:Row;rows:Row[]};
    assert.ok(match,name);
    assert.equal(match.deltaSource,'estimated_bs');
    assert.ok(side==='CALL'?match.delta>0&&match.delta<=.4:match.delta<0&&match.delta>=-.4,name+' '+match.delta);
    assert.ok(rows.every(r=>r.deltaSource==='estimated_bs'&&(side==='CALL'?r.delta>=0&&r.delta<=1:r.delta<=0&&r.delta>=-1)));
    const broken=rows.filter(r=>r.reasons.includes('Missing, crossed or wide quote'));
    assert.equal(broken.length,2,name+': crossed and zero-bid quotes stay out');
    // The tighter preset is a subset, and a snapshot older than 20 minutes ranks nothing.
    const eligible=(maxDelta:number)=>(wheelDecision([chain],side,now,null,{builder:{maxDelta}}).rows as Row[]).filter(r=>!r.reasons.length);
    assert.ok(eligible(.3).length<eligible(.4).length&&eligible(.3).every(r=>Math.abs(r.delta)<=.3));
    const late=wheelDecision([chain],side,now+21*60000,null,{builder});
    assert.equal(late.match??late.closest,undefined,name+': stale snapshot');
  }
});

test('Strategy Builder keeps a broker delta, estimates only a missing one, and relaxes liquidity but never the cap',()=>{
  const option=(over:object)=>({strike:30,expiration:expiry,bid:1.4,ask:1.45,multiplier:100,volume:40,openInterest:200,iv:.45,quoteAt:iso(),...over});
  const decide=(over:object,options:object=builder)=>wheelDecision([{symbol:'FIGR',expiration:expiry,dataSource:'live',provider:'Tradier',spot:27.4,asOf:iso(),retrievedAt:iso(),puts:[],calls:[option(over)]}],'CALL',now,null,{builder:options}).rows[0] as Row;
  assert.deepEqual([decide({delta:.22,deltaSource:'reported'}).delta,decide({delta:.22,deltaSource:'reported'}).deltaSource],[.22,'reported']);
  assert.equal(decide({delta:null}).deltaSource,'estimated_bs');
  assert.ok(decide({delta:-.22,deltaSource:'reported'}).reasons.length,'a reported delta with the wrong sign is rejected, not replaced');
  assert.deepEqual(decide({delta:null,iv:null}).reasons,['No usable delta or implied volatility']);
  const wide={delta:.22,ask:2.2,openInterest:2,volume:0};
  assert.deepEqual(decide(wide).failed,['spread','oi']);
  assert.deepEqual(decide(wide,{maxDelta:.4,relaxed:true}).reasons,[]);
  assert.deepEqual(decide({...wide,delta:.45},{maxDelta:.4,relaxed:true}).failed,['maxDelta']);
});

test('after the close the Strategy Builder times a Yahoo chain by its snapshot and labels it last close',async()=>{
  const close=Date.parse('2026-12-17T21:00:01Z'),night=close+5*3600000;
  const chain=await yahooChain('FIGR',27.19,night,close);
  for(const side of ['CALL','PUT']){
    assert.equal(closingComparison([chain],side,null,{}).match,undefined);
    const {match}=closingComparison([chain],side,null,{builder}) as {match:Row};
    assert.ok(match?.lastClose&&match.closeAt);
  }
  // Between 4 and 8 PM the market state is "after", not "closed".
  const evening=close+2*3600000,after=wheelDecision([await yahooChain('FIGR',27.19,evening,close)],'PUT',evening,null,{builder});
  assert.ok(after.match.lastClose&&Number.isFinite(Date.parse(after.match.closeAt)));
});

test('Builder separates research rows from strict picks and keeps them when IV Rank only warns',async()=>{
  const chain=await yahooChain('FIGR',27.19);
  const compare=(ivRank:number)=>builderComparison([chain],'CALL',now,25,{ivRank},builder);
  const rated=compare(45);
  assert.ok(rated.match?.researchOnly && rated.match.reviewOnly);
  assert.ok(rated.strictRows.every((row:Row)=>row.reasons.length));
  assert.equal(strikeStatus(rated.match)[0],'Research');
  const flagged=compare(71);
  assert.equal(flagged.ivWarning,'IV Rank 71 outside 30–70');
  assert.deepEqual([flagged.match.strike,flagged.rows.filter(qualified).length],[rated.match.strike,rated.rows.filter(qualified).length]);
  assert.equal(strikeStatus(flagged.match)[0],'Research');
  const reported={...chain,dataSource:'live',marketState:'open',calls:[
    {strike:30,expiration:expiry,bid:1.4,ask:1.45,multiplier:100,volume:40,openInterest:200,iv:.45,quoteAt:iso(),delta:.22,deltaSource:'reported'},
    ...chain.calls]};
  const repair=builderComparison([reported],'CALL',now,31,{ivRank:50,premium:1},builder);
  assert.ok(repair.match?.repair && !repair.match.researchOnly);
  assert.equal(strikeStatus(repair.match)[0],'Repair call');
  assert.equal(builderComparison([reported],'CALL',now,31,{ivRank:50,premium:.99},builder).match,undefined);
});

test('Builder rejects bad snapshot times, clears expired deadlines and drops close reviews at reopen',async()=>{
  const chain=await yahooChain('FIGR',27.19);
  for (const stamp of [null,iso(-1200001),iso(5001)]) {
    const stale=builderComparison([{...chain,retrievedAt:stamp}],'CALL',now,25,{},builder);
    assert.equal(stale.match??stale.closest,undefined);
    assert.ok(stale.rows.every((r:{freshUntil:unknown})=>r.freshUntil==null));
  }
  const night=Date.parse('2026-12-18T02:00:00Z'), open=Date.parse('2026-12-18T14:30:00Z');
  const snapshot=await yahooChain('FIGR',27.19,night,Date.parse('2026-12-17T21:00:01Z'));
  const review=(at:number)=>builderComparison([{...snapshot,marketState:'closed'}],'CALL',at,25,{},builder);
  assert.equal(review(night).match?.freshUntil,open);
  assert.equal(review(open).rows.length,0);
});

test('Yahoo stock snapshot cannot stand in for the later SPY options close',()=>{
  for (const asOf of ['2026-12-17T21:00:01Z','2026-11-27T18:00:01Z']) {
    const snapshot={ticker:'SPY',provider:'Yahoo',snapshotTimed:true,asOf,retrievedAt:asOf};
    for (const minutes of [1,16]) assert.equal(closeReviewUntil(snapshot,Date.parse(asOf)+minutes*60000),0);
  }
});

test('Yahoo research uses the fetched snapshot despite an old strike trade and rejects stale snapshots on both sides',async()=>{
  const chain=await yahooChain('FIGR',27.19);
  for (const side of ['CALL','PUT']) {
    const key=side==='CALL'?'calls':'puts';
    const strikes=(chain[key] as object[]).map(c=>({...c,delta:null,quoteAt:iso(-7*86400000),lastTradeDate:iso(-7*86400000)}));
    const snapshot={...chain,[key]:strikes,asOf:undefined,retrievedAt:undefined,fetchedAt:iso()};
    const result=builderComparison([snapshot],side,now,null,{},builder);
    assert.ok(result.match && result.match.researchOnly && result.match.reviewOnly);
    assert.equal(result.match.deltaSource,'estimated_bs');
    assert.ok(side==='CALL'?result.match.delta>0:result.match.delta<0);
    assert.ok(result.rows.every((r:Row & {bid:number;ask:number})=>r.bid>0 && r.ask>=r.bid || r.reasons.length));
    const late=builderComparison([snapshot],side,now+21*60000,null,{},builder);
    assert.equal(late.match??late.closest,undefined);
  }
});

const manualRow=(over:Record<string,string>={})=>{
  const row={ticker:'SPY',expiration:'2026-12-18',strike:'500',bid:'1.25',ask:'1.35',multiplier:'100',quoteAt:'2026-12-14T15:00:00Z',spot:'510.5',volume:'10',openInterest:'200',delta:'-0.2',...over};
  return Object.values(row).join(',');
};
test('manual rows take whole contract counts only',()=>{
  for(const key of ['volume','openInterest']){
    for(const [text,value] of [['0',0],['12',12],['',null]] as const)assert.equal(parseRows(manualRow({[key]:text}))[0][key],value,key+' '+text);
    for(const text of ['-1','1.5','0.2'])
      assert.throws(()=>parseRows(manualRow()+'\n'+manualRow({[key]:text})),new RegExp(key+' on row 2'),key+' '+text);
  }
  assert.deepEqual([parseRows(manualRow())[0].bid,parseRows(manualRow())[0].spot],[1.25,510.5],'prices stay decimal');
});
test('manual rows reject dates that do not exist and times without a zone',()=>{
  for(const quoteAt of ['2026-02-30T15:00:00Z','2026-02-29T15:00:00Z','2026-02-30T23:30:00-05:00','2026-12-14T15:00:00','2026-12-14'])
    assert.throws(()=>parseRows(manualRow({quoteAt})),/Check row 1/,quoteAt);
  // The second time is already March 1 in UTC.
  for(const quoteAt of ['2028-02-29T15:00:00Z','2028-02-29T23:30:00-05:00','2026-12-14T00:30:00+05:30'])
    assert.equal(parseRows(manualRow({quoteAt}))[0].quoteAt,quoteAt);
});
