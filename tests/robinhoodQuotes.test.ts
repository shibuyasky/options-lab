import {test} from 'node:test';
import assert from 'node:assert/strict';
import {robinhoodChain} from '../src/services/robinhoodChain.ts';
import {quoteTools} from '../src/services/robinhoodTools.ts';
import {begin, exchange, access, disconnect, resource, quoteStatus} from '../src/services/robinhoodSession.ts';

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
      {quote:{instrument_id:ids[0],updated_at:time,bid_price:'3.05',ask_price:'3.10',delta:ids[0]==='call'?'.21':'-.26',volume:100,open_interest:200}}]};
  },'nvda',null,now);
  assert.equal(chain.expirations.length,1);
  assert.equal(chain.calls.length,1);
  assert.equal(chain.puts.length,1);
  assert.equal(chain.puts[0].deltaSource,'reported');
  assert.equal(chain.puts[0].delta,-.26);
  assert.equal(chain.calls[0].bid,3.05);
  assert.equal(chain.calls[0].symbol,'NVDA270108C00135000');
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

test('Robinhood authorization binds single-use state and encrypted access to a single session',async t=>{
  const store=new Map<string,string>();
  const env={...process.env};
  t.after(()=>{process.env=env;});
  process.env.APP_ORIGIN='https://options-lab-phase2-kevinmontoya459-5762.vercel.app';
  process.env.BROKER_ENCRYPTION_KEY='a'.repeat(64);
  process.env.UPSTASH_REDIS_REST_URL='https://cache.invalid/';
  process.env.UPSTASH_REDIS_REST_TOKEN='fixture';
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    if(url==='https://api.robinhood.com/oauth2/token/') {
      assert.ok(new URLSearchParams(String(init.body)).get('code_verifier'));
      return Response.json({access_token:'test-only-secret',token_type:'Bearer',expires_in:600});
    }
    assert.equal(url,'https://cache.invalid/');
    const [op,id,value]=JSON.parse(String(init.body));
    const result=op==='EXISTS'?Number(store.has(id)):store.get(id)??null;
    if(op==='SET') store.set(id,value);
    if(op==='GETDEL'||op==='DEL') store.delete(id);
    return Response.json({result});
  });
  const login=new URL((await begin('alice')).url);
  const state=login.searchParams.get('state')!;
  assert.equal(login.searchParams.get('code_challenge_method'),'S256');
  await assert.rejects(exchange('bob',state,'code'),/expired/);
  await exchange('alice',state,'code');
  assert.deepEqual(await quoteStatus('alice'),{connected:true});
  assert.deepEqual(await quoteStatus('bob'),{connected:false});
  await assert.rejects(exchange('alice',state,'code'),/expired/);
  assert.ok(!Array.from(store.values()).join('').includes('test-only-secret'));
  assert.equal(await access('alice'),'test-only-secret');
  await assert.rejects(access('bob'),/Reconnect/);
  await disconnect('alice');
  assert.deepEqual(await quoteStatus('alice'),{connected:false});
  await assert.rejects(access('alice'),/Reconnect/);
});
