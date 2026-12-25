import {test} from 'node:test';
import assert from 'node:assert/strict';
import {robinhoodChain} from '../src/services/robinhoodChain.ts';
import {quoteTools} from '../src/services/robinhoodTools.ts';
import {registerLocalClient,localOrigin,previewOrigin,resource} from '../src/services/robinhoodSession.ts';
import {localQuotes} from '../src/services/robinhoodLocal.ts';
import {request} from 'node:http';
import {createHash} from 'node:crypto';

const time = '2026-12-11T17:00:00Z';
const expiration = '2027-01-08';
const now = Date.parse(time);

test('Robinhood reads both option sides across pages and joins only fresh standard contracts by ID', async () => {
  const seen: string[] = [];
  const chain = await robinhoodChain(async (tool, args) => {
    seen.push(tool);
    if (tool === 'get_equity_quotes') return {results:[{quote:{symbol:'NVDA',has_traded:true,state:'active',
      venue_last_trade_time:time,last_trade_price:'130'}}]};
    if (tool === 'get_option_chains') return {chains:[{id:'chain',symbol:'NVDA',can_open_position:true,
      trade_value_multiplier:'100',underlying_instruments:[{symbol:''}],expiration_dates:[expiration,'2027-03-19']}]};
    if (tool === 'get_option_instruments') {
      assert.equal(args.expiration_dates,expiration);
      assert.ok(!('tradability' in args));
      const type = args.cursor ? 'call' : 'put';
      const row = {id:type,chain_id:'chain',chain_symbol:'NVDA',underlying_type:'equity',expiration_date:expiration,
        trade_value_multiplier:'100',state:'active',tradability:'tradable',strike_price:type==='call'?'135':'125',type};
      return {instruments:[row,{...row,id:'expired'},{...row,id:'halted',tradability:'untradable'},
        {...row,id:'adjusted',trade_value_multiplier:'50'}],next:args.cursor?'':'page2'};
    }
    assert.equal(tool,'get_option_quotes');
    const ids = args.instrument_ids as string[];
    assert.deepEqual(ids,[ids[0],'expired']);
    return {results:[{quote:{instrument_id:'expired',updated_at:'2026-12-11T15:00:00Z'}},
      {quote:{instrument_id:ids[0],updated_at:time,bid_price:'3.05',ask_price:'3.10',delta:ids[0]==='call'?'.21':'-.26',volume:100,open_interest:200,
        implied_volatility:ids[0]==='call'?'0':'.4'}}]}; // An IV of 0 must not fail the chain (MATH-16).
  },'nvda',null,now);
  assert.deepEqual(chain.expirations.map(e=>e.date),[expiration,'2027-03-19']);
  assert.equal(chain.calls.length,1);
  assert.equal(chain.puts.length,1);
  assert.equal(chain.puts[0].deltaSource,'reported');
  assert.equal(chain.puts[0].delta,-.26);
  assert.equal(chain.calls[0].bid,3.05);
  assert.equal(chain.calls[0].symbol,'NVDA270108C00135000');
  assert.equal(chain.calls[0].iv,null,'IV 0 is treated as missing');
  assert.equal(seen.length,6);
});

test('Robinhood rejects stale underlying trades before requesting instruments',async()=>{
  await assert.rejects(robinhoodChain(async tool=>tool==='get_equity_quotes'?
    {results:[{quote:{symbol:'NVDA',state:'active',has_traded:true,last_trade_price:120,venue_last_trade_time:time}}]}:
    {chains:[]},'NVDA',null,now+121000),/older than two minutes/);
});

test('Monday premarket uses the previous regular close, excludes overnight prints and keeps empty dates navigable',async()=>{
  const close='2026-12-11T20:59:59.999908988Z',monday=Date.parse('2026-12-14T13:40:00Z');
  const chain=await robinhoodChain(async tool=>{
    if(tool==='get_equity_quotes') return {results:[{quote:{symbol:'NVDA',has_traded:true,state:'active',
      venue_last_trade_time:close,last_trade_price:'130',last_non_reg_trade_price:'140',venue_last_non_reg_trade_time:'2026-12-14T13:39:59Z'}}]};
    if(tool==='get_option_chains') return {chains:[{id:'main',symbol:'NVDA',can_open_position:true,
      trade_value_multiplier:'100',underlying_instruments:[{symbol:'NVDA'}],expiration_dates:['2026-12-18',expiration]}]};
    assert.equal(tool,'get_option_instruments');
    return {instruments:null};
  },'NVDA',null,monday);
  assert.equal(chain.dataSource,'close');
  assert.equal(chain.reviewAt,'2026-12-11T21:00:00.000Z');
  assert.equal(chain.spot,130);
  assert.equal(chain.expirations.length,2);
  assert.deepEqual(chain.puts,[]);
});

test('Robinhood rejects conflicting equity tickers and adjusted or multiple deliverables',async()=>{
  for(const underlying_instruments of [[{symbol:'OTHER'}],[{symbol:''},{symbol:'NVDA'}],[]]){
    await assert.rejects(robinhoodChain(async tool=>tool==='get_equity_quotes'?
      {results:[{quote:{symbol:'NVDA',state:'active',has_traded:true,last_trade_price:130,venue_last_trade_time:time}}]}:
      {chains:[{symbol:'NVDA',id:'id',underlying_instruments,trade_value_multiplier:'100',can_open_position:true,expiration_dates:[expiration]}]},
      'NVDA',null,now),/No standard equity/);
  }
});

test('Robinhood MCP initializes once and consumes JSON and event-stream responses',async()=>{
  const call=await quoteTools('test',async(url,init)=>{
    assert.equal(url,resource);
    const message=JSON.parse(String(init?.body));
    if(message.method==='initialize') return Response.json({id:message.id,result:{protocolVersion:'2025-03-26'}},{headers:{'mcp-session-id':'session'}});
    assert.equal(new Headers(init?.headers).get('mcp-session-id'),'session');
    if(message.method==='notifications/initialized') return new Response(null,{status:202});
    assert.equal(message.params.name,'get_option_chains');
    const body={id:message.id,result:{structuredContent:{data:{chains:[]}}}};
    return new Response('data: '+JSON.stringify(body)+'\n\n',{headers:{'content-type':'text/event-stream'}});
  });
  assert.deepEqual(await call('get_option_chains',{underlying_symbol:'NVDA'}),{chains:[]});
});

test('registration requires the exact desktop redirect',async()=>{
  await assert.rejects(registerLocalClient(async()=>Response.json({
    client_id:'test',token_endpoint_auth_method:'none',redirect_uris:[previewOrigin+'/callback'],
  })),/local callback/);
});

test('loopback consent, per-session isolation, quote verification and disconnect',async t=>{
  const redirect=localOrigin+'/callback';
  let challenge='', exchanges=0, ttl=600;
  const upstream:typeof fetch=async (url,init)=>{
    if(String(url).endsWith('/register')) {
      const data=JSON.parse(String(init?.body));
      assert.deepEqual(data.redirect_uris,[redirect]);
      return Response.json({...data,client_id:'desktop'});
    }
    if(String(url).endsWith('/token/')) {
      exchanges++;
      const form=new URLSearchParams(String(init?.body));
      assert.equal(form.get('redirect_uri'),redirect);
      assert.equal(form.get('client_id'),'desktop');
      assert.equal(createHash('sha256').update(form.get('code_verifier')!).digest('base64url'),challenge);
      return Response.json({access_token:'only-in-memory',token_type:'Bearer',expires_in:ttl});
    }
    assert.equal(url,resource);
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer only-in-memory');
    const {id,method,params}=JSON.parse(String(init?.body));
    if(method==='notifications/initialized') return new Response(null,{status:202});
    if(method==='initialize') return Response.json({id,result:{protocolVersion:'2025-03-26'}});
    assert.equal(params.name,'get_equity_quotes');
    return Response.json({id,result:{structuredContent:{data:{results:[{quote:{symbol:'NVDA',has_traded:true}}]}}}});
  };
  const server=localQuotes(await registerLocalClient(upstream),upstream);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();});
  const address=server.address();
  assert.ok(address && typeof address==='object');
  const port=address.port;
  const alice='a'.repeat(64),bob='b'.repeat(64);
  async function call(path:string,method='POST',binding=alice,cookie='',origin=previewOrigin,host='localhost:49176'){
    return new Promise<{status:number;body:string;location:string;cookie:string}>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path,method,headers:{host,origin,cookie,'Content-Type':'application/json',
        'X-Options-Session':binding}},res=>{
        let body='';
        res.on('data',part=>body+=part);
        res.on('end',()=>resolve({status:res.statusCode!,body,location:res.headers.location??'',
          cookie:res.headers['set-cookie']?.[0]?.split(';')[0]??''}));
      });
      req.on('error',reject);
      req.end(method==='POST'?JSON.stringify(path==='/chain'?{symbol:'NVDA',expiration:null}:path==='/connect'?{symbol:'NVDA'}:{}):undefined);
    });
  }
  assert.equal((await call('/connect','OPTIONS')).status,204);
  assert.equal((await call('/connect','POST',alice,'','https://other.invalid')).status,403);
  assert.equal((await call('/connect','POST',alice,'',previewOrigin,'other.invalid')).status,403);
  const launch='/launch?id='+JSON.parse((await call('/connect')).body).launch;
  const page=await call(launch,'GET');
  assert.equal((await call(launch,'GET')).status,400);
  const link=new URL(page.location);
  assert.equal(link.origin,'https://robinhood.com');
  assert.equal(link.searchParams.get('redirect_uri'),redirect);
  assert.equal(link.searchParams.get('code_challenge_method'),'S256');
  challenge=link.searchParams.get('code_challenge')!;
  const path='/callback?code=example&state='+link.searchParams.get('state');
  assert.equal((await call(path,'GET')).status,400);
  assert.equal((await call(path+'x','GET',alice,page.cookie)).status,400);
  const done=await call(path,'GET',alice,page.cookie);
  assert.equal(done.location,previewOrigin+'/?wheel=robinhood&symbol=NVDA');
  assert.equal((await call(path,'GET',alice,page.cookie)).status,400);
  assert.equal(exchanges,1);
  assert.equal(JSON.parse((await call('/status')).body).connected,true);
  assert.equal(JSON.parse((await call('/status','POST',bob)).body).connected,false);
  assert.deepEqual(JSON.parse((await call('/status','POST',bob)).body),{connected:false,expiresAt:null,expired:false},'another sign-in learns nothing');
  const left=JSON.parse((await call('/status')).body).expiresAt-Date.now();
  assert.ok(left>590_000&&left<=600_000,'the site can see the expiry coming');
  assert.equal((await call('/chain','POST',bob)).status,401);
  assert.equal((await call('/order')).status,404);
  await call('/disconnect');
  assert.equal((await call('/chain')).status,401);
  assert.equal(JSON.parse((await call('/status')).body).expired,false,'a chosen disconnect does not ask for a reconnect');
  ttl=1;
  const again=await call('/launch?id='+JSON.parse((await call('/connect')).body).launch,'GET'), next=new URL(again.location).searchParams;
  challenge=next.get('code_challenge')!;
  await call('/callback?code=example&state='+next.get('state'),'GET',alice,again.cookie);
  await new Promise(resolve=>setTimeout(resolve,1100));
  assert.deepEqual(JSON.parse((await call('/status')).body),{connected:false,expiresAt:null,expired:true});
  assert.equal(JSON.parse((await call('/status','POST',bob)).body).expired,false);
});

test('loopback callback reports provider denial without exchanging and ignores extra provider parameters',async t=>{
  let exchanges=0;
  const upstream:typeof fetch=async (url,init)=>{
    if(String(url).endsWith('/token/')) { exchanges++; return Response.json({access_token:'mem',token_type:'Bearer',expires_in:600}); }
    const {id,method}=JSON.parse(String(init?.body));
    if(method==='notifications/initialized') return new Response(null,{status:202});
    if(method==='initialize') return Response.json({id,result:{protocolVersion:'2025-03-26'}});
    return Response.json({id,result:{structuredContent:{data:{results:[{quote:{symbol:'NVDA',has_traded:true}}]}}}});
  };
  const events:string[]=[];
  const server=localQuotes('desktop',upstream,event=>events.push(event));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();});
  const port=(server.address() as {port:number}).port;
  const binding='c'.repeat(64);
  function call(path:string,method='POST',cookie=''){
    return new Promise<{status:number;body:string;location:string;cookie:string}>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path,method,headers:{host:'localhost:49176',origin:previewOrigin,cookie,
        'Content-Type':'application/json','X-Options-Session':binding}},res=>{
        let body='';
        res.on('data',part=>body+=part);
        res.on('end',()=>resolve({status:res.statusCode!,body,location:res.headers.location??'',
          cookie:res.headers['set-cookie']?.[0]?.split(';')[0]??''}));
      });
      req.on('error',reject);
      req.end(method==='POST'?JSON.stringify(path==='/connect'?{symbol:'NVDA'}:{}):undefined);
    });
  }
  async function consent() {
    const page=await call('/launch?id='+JSON.parse((await call('/connect')).body).launch,'GET');
    return {state:new URL(page.location).searchParams.get('state')!,cookie:page.cookie};
  }
  let tx=await consent();
  // A provider error with the wrong state must not consume the pending connection.
  assert.equal((await call('/callback?error=access_denied&state='+'x'.repeat(43),'GET',tx.cookie)).status,400);
  const odd=await call('/callback?error=BAD%0Aline&state='+tx.state,'GET',tx.cookie);
  assert.match(odd.body,/did not complete consent/);
  assert.ok(events.includes('Robinhood returned OAuth error: unrecognized'));
  assert.equal((await call('/callback?error=BAD&state='+tx.state,'GET',tx.cookie)).status,400);
  tx=await consent();
  const denied=await call('/callback?error=access_denied&error_description=User+said+no&state='+tx.state,'GET',tx.cookie);
  assert.equal(denied.status,400);
  assert.match(denied.body,/declined/);
  assert.equal(exchanges,0);
  assert.ok(events.includes('Robinhood returned OAuth error: access_denied'));
  assert.ok(!events.some(event=>event.includes('said')));
  assert.equal(JSON.parse((await call('/status')).body).connected,false);
  tx=await consent();
  const done=await call('/callback?code=example&scope=internal&iss='+encodeURIComponent(resource)+'&state='+tx.state,'GET',tx.cookie);
  assert.equal(done.location,previewOrigin+'/?wheel=robinhood&symbol=NVDA');
  assert.equal(exchanges,1);
  assert.equal(JSON.parse((await call('/status')).body).connected,true);
  assert.ok(events.includes('Token exchange succeeded'));
  for(const secret of ['example','mem',tx.state,tx.cookie.split('=')[1],'BAD']) assert.ok(!events.some(event=>event.includes(secret)));
});

test('connector reuses one Robinhood MCP session across scans and reinitializes after a failure',async t=>{
  const {lastRegularClose,marketState,chainDte}=await import('../src/services/marketCalendar.ts');
  const {marketDate}=await import('../src/market-date.ts');
  let initializes=0,failNext=false;
  const upstream:typeof fetch=async (url,init)=>{
    if(String(url).endsWith('/token/')) return Response.json({access_token:'mem',token_type:'Bearer',expires_in:600});
    const {id,method,params}=JSON.parse(String(init?.body));
    if(method==='notifications/initialized') return new Response(null,{status:202});
    if(method==='initialize') { initializes++; return Response.json({id,result:{protocolVersion:'2025-03-26'}}); }
    if(failNext) { failNext=false; return new Response(null,{status:404}); }
    const now=Date.now(),traded=marketState(now)==='open'?now-1000:lastRegularClose(now)-1000;
    let expiry=now+10*86_400_000;
    while (!(chainDte(marketDate(expiry),now)>0)) expiry+=86_400_000;
    const expiration=marketDate(expiry);
    const data=params.name==='get_equity_quotes'?{results:[{quote:{symbol:'NVDA',has_traded:true,state:'active',
      venue_last_trade_time:new Date(traded).toISOString(),last_trade_price:'130'}}]}:
      params.name==='get_option_chains'?{chains:[{id:'c',symbol:'NVDA',can_open_position:true,trade_value_multiplier:'100',
        underlying_instruments:[{symbol:'NVDA'}],expiration_dates:[expiration]}]}:{instruments:[]};
    return Response.json({id,result:{structuredContent:{data}}});
  };
  const server=localQuotes('desktop',upstream);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();});
  const port=(server.address() as {port:number}).port;
  const binding='d'.repeat(64);
  function call(path:string,method='POST',cookie='',body:object={}){
    return new Promise<{status:number;location:string;cookie:string}>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path,method,headers:{host:'localhost:49176',origin:previewOrigin,cookie,
        'Content-Type':'application/json','X-Options-Session':binding}},res=>{
        res.resume();
        res.on('end',()=>resolve({status:res.statusCode!,location:res.headers.location??'',cookie:res.headers['set-cookie']?.[0]?.split(';')[0]??''}));
      });
      req.on('error',reject);
      req.end(method==='POST'?JSON.stringify(body):undefined);
    });
  }
  const {launch}=await new Promise<{launch:string}>((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path:'/connect',method:'POST',headers:{host:'localhost:49176',origin:previewOrigin,
      'Content-Type':'application/json','X-Options-Session':binding}},res=>{let b='';res.on('data',p=>b+=p);res.on('end',()=>resolve(JSON.parse(b)));});
    req.on('error',reject);req.end(JSON.stringify({symbol:'NVDA'}));
  });
  const page=await call('/launch?id='+launch,'GET');
  const state=new URL(page.location).searchParams.get('state');
  await call('/callback?code=example&state='+state,'GET',page.cookie);
  assert.equal(initializes,1);
  const scan={symbol:'NVDA',expiration:null};
  assert.equal((await call('/chain','POST','',scan)).status,200);
  assert.equal((await call('/chain','POST','',scan)).status,200);
  assert.equal(initializes,1,'scans reuse the MCP session from authorization');
  failNext=true;
  assert.equal((await call('/chain','POST','',scan)).status,200,'an expired MCP session reconnects within the same scan');
  assert.equal(initializes,2);
  assert.equal((await call('/chain','POST','',scan)).status,200);
  assert.equal(initializes,2,'the new session is cached');
  assert.equal((await call('/status','POST')).status,200);
});

test('connector serves only the registered Preview and production sites and returns to the one that connected',async t=>{
  const {appOrigins,productionOrigin}=await import('../src/services/robinhoodSession.ts');
  const {readFile}=await import('node:fs/promises');
  const browser=await readFile(new URL('../public/robinhoodLocal.js',import.meta.url),'utf8');
  assert.deepEqual(JSON.parse(browser.match(/const origins=(\[[^\]]*\])/)![1].replaceAll("'",'"')),[...appOrigins],'browser and connector allowlists match');
  assert.deepEqual([...appOrigins],[previewOrigin,productionOrigin]);
  const upstream:typeof fetch=async (url,init)=>{
    if(String(url).endsWith('/token/')) return Response.json({access_token:'mem',token_type:'Bearer',expires_in:600});
    const {id,method}=JSON.parse(String(init?.body));
    if(method==='notifications/initialized') return new Response(null,{status:202});
    if(method==='initialize') return Response.json({id,result:{protocolVersion:'2025-03-26'}});
    return Response.json({id,result:{structuredContent:{data:{results:[{quote:{symbol:'NVDA',has_traded:true}}]}}}});
  };
  const server=localQuotes('desktop',upstream);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();});
  const port=(server.address() as {port:number}).port;
  const binding='e'.repeat(64);
  function call(path:string,origin:string,method='POST',cookie=''){
    return new Promise<{status:number;body:string;location:string;cookie:string;allow:string}>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path,method,headers:{host:'localhost:49176',origin,cookie,
        'Content-Type':'application/json','X-Options-Session':binding}},res=>{
        let body='';res.on('data',p=>body+=p);
        res.on('end',()=>resolve({status:res.statusCode!,body,location:res.headers.location??'',
          cookie:res.headers['set-cookie']?.[0]?.split(';')[0]??'',allow:String(res.headers['access-control-allow-origin']??'')}));
      });
      req.on('error',reject);
      req.end(method==='POST'?JSON.stringify(path==='/connect'?{symbol:'AAPL'}:{}):undefined);
    });
  }
  for(const origin of ['https://options-lab-one.vercel.app.evil.test','http://options-lab-one.vercel.app','https://evil.test'])
    assert.equal((await call('/connect',origin)).status,403,origin);
  const preflight=await call('/status',productionOrigin,'OPTIONS');
  assert.equal(preflight.status,204);
  assert.equal(preflight.allow,productionOrigin);
  const connect=await call('/connect',productionOrigin);
  assert.equal(connect.allow,productionOrigin);
  const page=await call('/launch?id='+JSON.parse(connect.body).launch,'','GET');
  const state=new URL(page.location).searchParams.get('state');
  const done=await call('/callback?code=example&state='+state,'','GET',page.cookie);
  assert.equal(done.location,productionOrigin+'/?wheel=robinhood&symbol=AAPL');
  assert.equal(JSON.parse((await call('/status',productionOrigin)).body).connected,true);
});

test('review keeps 4:15 PM ET option quotes (SPY 16:14:55) and a closing cross stamped seconds after 4:00; live tolerates 5 s skew',async()=>{
  const evening=Date.parse('2026-12-11T22:00:00Z');
  const tool=(stockAt:string,quotes:Record<string,string>)=>async(name:string,args:Record<string,unknown>)=>{
    if(name==='get_equity_quotes') return {results:[{quote:{symbol:'SPY',has_traded:true,state:'active',venue_last_trade_time:stockAt,last_trade_price:'600'}}]};
    if(name==='get_option_chains') return {chains:[{id:'spy',symbol:'SPY',can_open_position:true,trade_value_multiplier:'100',
      underlying_instruments:[{symbol:'SPY'}],expiration_dates:[expiration]}]};
    if(name==='get_option_instruments') return {instruments:Object.keys(quotes).map((id,i)=>({id,chain_id:'spy',chain_symbol:'SPY',underlying_type:'equity',
      expiration_date:expiration,trade_value_multiplier:'100',state:'active',tradability:'tradable',strike_price:String(590-i),type:'put'}))};
    return {results:(args.instrument_ids as string[]).map(id=>({quote:{instrument_id:id,updated_at:quotes[id],bid_price:'5',ask_price:'5.1',delta:'-.2'}}))};
  };
  const review=await robinhoodChain(tool('2026-12-11T21:00:03Z',{late:'2026-12-11T21:14:55Z',after:'2026-12-11T21:20:10Z',early:'2026-12-11T21:00:01Z'}),'SPY',expiration,evening);
  assert.equal(review.dataSource,'close');
  assert.deepEqual(review.puts.map(p=>p.strike),[590],'16:14:55 kept, 16:20:10 dropped');
  const live=await robinhoodChain(tool(new Date(now+4_000).toISOString(),{ahead:new Date(now+4_000).toISOString(),far:new Date(now+6_000).toISOString()}),'SPY',expiration,now);
  assert.equal(live.dataSource,'live');
  assert.deepEqual(live.puts.map(p=>p.strike),[590],'4 s ahead accepted, 6 s ahead rejected');
});
