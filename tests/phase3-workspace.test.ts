import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {createDispatch} from '../api/dispatch.ts';
import {apiRoute} from '../src/api-routing.ts';
import {AlpacaPaperTransport} from '../src/adapters/alpaca.ts';
import {BrokerHttpError, CapabilityNotSupportedError} from '../src/adapters/http.ts';
import {SnapTradeTransport} from '../src/adapters/snaptrade.ts';
import {occContract} from '../src/risk.ts';
import {FixtureMarketData, InMemoryPaperBroker} from '../src/services/brokers.ts';
import {AuditLog} from '../src/services/audit.ts';
import {OfflineWorkspace} from '../src/services/workspace.ts';

const origin = 'https://preview.example';
const definition = {template:'wheel',description:'Fixture wheel'};
const cookie = 'x'.repeat(43);
const start = Date.UTC(2026,0,1,20);
function client(input?:ConstructorParameters<typeof OfflineWorkspace>[2]) {
  let now = start;
  const workspace = new OfflineWorkspace('member-a',()=>now,input);
  const dispatch = createDispatch({origin:()=>origin,
    authenticate:async session => session === cookie ? {id:'member-a',role:'member',assurance:'test'} : null,
    throttle:async () => {},
    workspace:() => workspace,
    legacy:async (_req,_res,_path,_method,_body,_cookie,send) => send(404,{error:'unknown'}),
  });
  return {
    dispatch,workspace,advance:(ms:number) => {now += ms;},
    call:async (path:string,method='GET',body?:unknown,authenticated=true,requestOrigin=origin,
      query?:Record<string,string|string[]>) => {
      const req = {url:'/api/'+path,method,query,body,
        headers:{'content-type':'application/json',origin:requestOrigin,...(authenticated && {cookie:'__Host-ol='+cookie})}};
      let output = '';
      const res = {statusCode:0,setHeader(){},end(text:string){output=text;}};
      await dispatch(req as Parameters<typeof dispatch>[0],res as unknown as Parameters<typeof dispatch>[1]);
      return {status:res.statusCode,...JSON.parse(output)};
    },
  };
}
async function propose(c:ReturnType<typeof client>,mode='paper',key='proposal-one') {
  const strategy = (await c.call('strategies','POST',{definition,mode})).data;
  const scan = await c.call('opportunities/scan','POST',{strategyId:strategy.id});
  const quote = scan.data[0].quote;
  const body = {strategyId:strategy.id,idempotencyKey:key,symbol:quote.symbol,quantity:1,minCredit:quote.bid};
  return {strategy,body,response:await c.call('orders/proposals','POST',body)};
}

test('dispatch keeps original nested paths and nonrouting query values through rewrite', async () => {
  const actual = apiRoute({url:'/api/dispatch?routeArea=orders&routeAction=proposals%2Fid%2Fapprove&tag=x&tag=y',
    query:{sort:'rank',routeArea:'orders',routeAction:'proposals/id/approve'}});
  assert.equal(actual?.path,'orders/proposals/id/approve');
  assert.deepEqual(actual?.query.getAll('tag'),['x','y']);
  assert.equal(actual?.query.get('sort'),'rank');
  assert.equal(actual?.query.has('routeAction'),false);
  assert.equal(apiRoute({url:'/api/journal?routeArea=orders'})?.query.get('routeArea'),'orders');
  assert.equal(apiRoute({url:'/api/dispatch?routeArea=orders',query:{routeArea:'strategies'}}),null);
  const c = client();
  const {data:s} = await c.call('strategies','POST',{definition});
  assert.equal((await c.call('dispatch?routeArea=strategies&id='+s.id)).data.versions[0].id,s.id);
  assert.equal((await c.call('dispatch?routeArea=journal')).status,200);
});

test('strategy HTTP handlers authorize requests, preserve versions, duplicate, dry-run and archive', async () => {
  const c = client();
  assert.equal((await c.call('strategies','GET',undefined,false)).status,401);
  assert.equal((await c.call('strategies','PUT',{},true,'https://wrong.example')).status,403);
  const saved = await c.call('strategies','POST',{definition});
  assert.equal(saved.status,201);
  const {id,version} = saved.data;
  assert.equal((await c.call('strategies','PUT',{id,version,active:false})).data.version,2);
  assert.equal((await c.call('strategies','PUT',{id,version})).status,409);
  assert.equal((await c.call('strategies?id='+id)).data.versions.length,2);
  assert.equal((await c.call('opportunities/scan','POST',{strategyId:id})).status,409);
  const duplicate = await c.call('strategies','POST',{id,action:'duplicate'});
  assert.equal(duplicate.status,201);
  assert.notEqual(duplicate.data.id,id);
  const run = await c.call('strategies','POST',{definition,action:'dry-run'});
  assert(run.data.length > 0);
});

test('proposal approval is paper-only, idempotent, audited and rechecks kill/expiry', async () => {
  const c = client();
  const {response,body,strategy} = await propose(c);
  assert.equal(response.status,201);
  assert.equal((await c.call('orders/proposals','POST',body)).status,200);
  assert.equal((await c.call('orders/proposals','POST',{...body,quantity:2})).status,409);
  const action = 'orders/proposals/proposal-one/approve';
  await c.call('risk/kill-switch','POST',{strategyId:strategy.id,halted:true});
  assert.equal((await c.call(action,'POST')).error,'kill-switch');
  await c.call('risk/kill-switch','POST',{strategyId:strategy.id,halted:false});
  await c.call('risk/kill-switch','POST',{halted:true});
  assert.equal((await c.call(action,'POST')).error,'kill-switch');
  await c.call('risk/kill-switch','POST',{halted:false});
  assert.equal((await c.call(action,'POST')).data.state,'filled');
  assert.equal((await c.call(action,'POST')).data.state,'filled');
  assert.equal((await c.call('orders/proposals')).data.length,1);
  const log = (await c.call('journal')).data.audit.map((e:{kind:string})=>e.kind);
  assert.equal(log.filter((kind:string)=>kind==='paper-fill').length,1);
  assert.equal(log.filter((kind:string)=>kind==='revalidation-failure').length,3);
  assert((await c.call('recovery')).data.cumulativePremium > 0);
  assert.equal((await c.call('orders/submit','POST')).status,409);
  const expiring = client();
  await propose(expiring);
  expiring.advance(300_001);
  assert.equal((await expiring.call(action,'POST')).error,'proposal-expired');
});

test('approval mode cannot execute and decline is terminal and idempotent', async () => {
  const c = client();
  const {response} = await propose(c,'approval_required');
  assert.equal(response.data.state,'awaiting_approval');
  assert.equal((await c.call('orders/proposals/proposal-one/approve','POST')).error,'paper-mode-required');
  const decline = 'orders/proposals/proposal-one/decline';
  assert.equal((await c.call(decline,'POST')).data.state,'cancelled');
  assert.equal((await c.call(decline,'POST')).data.state,'cancelled');
  assert.equal(c.workspace.audit.entries().filter(event=>event.kind==='decline').length,1);
});

test('approval uses fresh injected quotes and enforces the account paper gate', async () => {
  const contract = occContract('DEMO  260119P00090000');
  const quote = {...contract,bid:120,ask:125,openInterest:300,volume:100,observedAt:start};
  const market = new FixtureMarketData([quote]);
  const create = (accountMode:'paper'|'analysis_only') => client({
    market,broker:new InMemoryPaperBroker('member-a',2_000_000),accountMode,
  });
  const c = create('paper');
  assert.equal((await propose(c)).response.status,201);
  const action = 'orders/proposals/proposal-one/approve';
  market.setQuote({...quote,ask:170});
  assert.equal((await c.call(action,'POST')).error,'wide-spread');
  market.setQuote(quote);
  c.advance(31_000);
  assert.equal((await c.call(action,'POST')).error,'stale-quote');
  assert.equal(c.workspace.audit.entries().at(-1)?.kind,'revalidation-failure');
  const analysis = create('analysis_only');
  assert.equal((await propose(analysis)).response.status,201);
  assert.equal((await analysis.call(action,'POST')).error,'paper-mode-required');
});

test('audit events, detail maps and returned snapshots are immutable', () => {
  const audit = new AuditLog();
  const detail = {id:'abc'};
  const item = audit.append('actor',start,'scan',detail);
  detail.id = 'tampered';
  const seen = audit.entries();
  assert(Object.isFrozen(item) && Object.isFrozen(item.details) && Object.isFrozen(seen));
  assert.equal(Reflect.set(item.details,'id','tampered'),false);
  audit.append('actor',start,'proposal',{id:'other'});
  assert.equal(seen.length,1);
  assert.deepEqual(audit.entries().map(e=>e.sequence),[1,2]);
  assert.equal(item.details.id,'abc');
});

const symbol = 'ABC260121P00090000';
const contractResponse = {id:'option-id',symbol,underlying_symbol:'ABC',status:'active',tradable:true};
test('Alpaca reads fixed paper host with auth and produces validated single/mleg payloads', async () => {
  const paths:string[] = [];
  const alpaca = new AlpacaPaperTransport('test-key','test-secret',async (input,init) => {
    const url = new URL(String(input));
    paths.push(url.pathname);
    assert.equal(url.hostname,'paper-api.alpaca.markets');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('APCA-API-KEY-ID'),'test-key');
    assert.equal(headers.get('APCA-API-SECRET-KEY'),'test-secret');
    assert.equal(init?.method,'GET');
    if (url.pathname === '/v2/assets/ABC') return Response.json({symbol:'ABC',has_options_extended_hours:true});
    if (url.searchParams.has('underlying_symbols')) return Response.json({option_contracts:[contractResponse],next_page_token:null});
    return Response.json(contractResponse);
  });
  assert.equal((await alpaca.lookupContract(symbol)).id,'option-id');
  assert.equal((await alpaca.listContracts('ABC')).contracts.length,1);
  const base = {qty:2,timeInForce:'day',type:'limit',limitPrice:'1.25',extended_hours:true} as const;
  assert.deepEqual(await alpaca.buildSingleOrder({...base,symbol,side:'sell'}),{
    qty:'2',time_in_force:'day',type:'limit',extended_hours:true,limit_price:'1.25',symbol,side:'sell',
  });
  const multi = await alpaca.buildMultiLegOrder({...base,extended_hours:false,legs:[
    {symbol,ratioQty:1,side:'sell',positionIntent:'sell_to_open'},
    {symbol:'ABC260121P00088000',ratioQty:1,side:'buy',positionIntent:'buy_to_open'},
  ]});
  assert.equal(multi.order_class,'mleg');
  assert.equal(multi.legs[1].ratio_qty,'1');
  assert.equal(paths.filter(path=>path.startsWith('/v2/assets')).length,1);
  assert.throws(()=>alpaca.submitOrder(),CapabilityNotSupportedError);
});

test('Alpaca rejects unsupported order inputs and normalizes transport and 429 errors', async () => {
  const broker = new AlpacaPaperTransport('key','secret',async () => Response.json({symbol:'ABC',attributes:['has_options_extended_hours']}));
  const base = {symbol,timeInForce:'day',qty:1,type:'limit',limitPrice:'1.00',side:'sell',extended_hours:true} as const;
  await assert.rejects(broker.buildSingleOrder(base),/alpaca-extended-hours-disabled/);
  await assert.rejects(broker.buildSingleOrder({...base,timeInForce:'gtc'}),/alpaca-extended-hours-disabled/);
  await assert.rejects(broker.buildSingleOrder({...base,qty:1.5}),/unsupported-alpaca-option-order/);
  await assert.rejects(broker.buildSingleOrder({...base,notional:100} as unknown as typeof base),/unsupported-alpaca-option-order/);
  await assert.rejects(broker.buildSingleOrder({...base,symbol:'ABC260231P00090000'}),/invalid-occ-contract/);
  const limited = new AlpacaPaperTransport('k','s',async () => new Response('',{status:429,headers:{'Retry-After':'12'}}));
  await assert.rejects(limited.lookupContract(symbol),(error:unknown)=>error instanceof BrokerHttpError && error.status===429 && error.retryAfter===12);
  const unavailable = new AlpacaPaperTransport('k','s',async () => {throw Error('must not leak credentials');});
  await assert.rejects(unavailable.lookupContract(symbol),(error:unknown)=>error instanceof BrokerHttpError && error.status===0);
});

test('SnapTrade normalizes Robinhood accounts, balances, positions and signs mocked requests', async () => {
  const auth = {clientId:'cid',userId:'uid',userSecret:'sec',consumerKey:'signing-key'};
  let count = 0;
  const adapter = new SnapTradeTransport(auth,async (input,init) => {
    count++;
    const url = new URL(String(input));
    const path = url.pathname;
    assert.equal(url.hostname,'api.snaptrade.com');
    assert.equal(url.searchParams.get('userSecret'),'sec');
    const signed = createHmac('sha256',auth.consumerKey)
      .update(JSON.stringify({content:null,path,query:url.search.slice(1)})).digest('base64');
    assert.equal(new Headers(init?.headers).get('Signature'),signed);
    if (path.endsWith('/authorizations')) return Response.json([{id:'auth1',brokerage:{slug:'ROBINHOOD'}},{id:'auth2',brokerage:{slug:'OTHER'}}]);
    if (path.endsWith('/accounts')) return Response.json([{id:'a',name:'Test',brokerage_authorization:'auth1'},{id:'b',name:'Other',brokerage_authorization:'auth2'}]);
    if (path.endsWith('/a/balances')) return Response.json([{currency:{code:'USD'},cash:25.5,buying_power:50}]);
    if (path.endsWith('/a/positions')) return Response.json([{symbol:{symbol:{symbol:'ABC'}},units:100,price:100,average_purchase_price:95}]);
    assert.fail('Unexpected request');
  },()=>start);
  const [row] = await adapter.syncRobinhood();
  assert.equal(count,4);
  assert.equal(row.account.readOnly,true);
  assert.deepEqual(row.balances,[{currency:'USD',cash:'25.5',buyingPower:'50'}]);
  assert.equal(row.positions[0].averagePurchasePrice,'95');
  for (const action of ['submitOrder','previewOrder','cancelOrder'] as const) {
    assert.throws(()=>adapter[action](row.account),CapabilityNotSupportedError);
  }
  assert.equal(count,4);
});

test('SnapTrade normalizes rate limits and malformed upstream data', async () => {
  const auth = {clientId:'cid',userId:'uid',userSecret:'sec',consumerKey:'key'};
  const limited = new SnapTradeTransport(auth,async ()=>new Response('',{status:429,headers:{'Retry-After':'4'}}));
  await assert.rejects(limited.accounts(),(e:unknown)=>e instanceof BrokerHttpError && e.status===429 && e.retryAfter===4);
  const malformed = new SnapTradeTransport(auth,async ()=>Response.json({unexpected:true}));
  await assert.rejects(malformed.positions('id'),(e:unknown)=>e instanceof BrokerHttpError && e.status===502);
});

test('staged migration has balanced SQL delimiters, scoped RLS, composite keys and append-only audit', () => {
  const sql = readFileSync(new URL('../database/002_phase3_trading.sql',import.meta.url),'utf8');
  assert.match(sql,/\bBEGIN;[\s\S]*\bCOMMIT;\s*$/);
  assert.equal(sql.match(/\$migration\$/g)?.length,2);
  const stripped = sql.replace(/--[^\n]*/g,'').replace(/'(?:''|[^'])*'/g,'');
  let depth = 0;
  for (const token of stripped) {
    if (token === '(') depth++;
    if (token === ')') assert(--depth >= 0);
  }
  assert.equal(depth,0);
  for (const table of ['strategies','strategy_versions','order_proposals','idempotency_keys','trade_executions',
    'journal_entries','portfolio_recovery_snapshots','audit_events']) {
    assert(sql.includes("'"+table+"'"));
    const original = ['strategies','strategy_versions'].includes(table);
    assert(sql.includes((original?'ALTER TABLE public.':'CREATE TABLE IF NOT EXISTS public.')+table));
  }
  assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
  assert.match(sql,/FORCE ROW LEVEL SECURITY/);
  assert.match(sql,/USING \(user_id = \(SELECT auth_api.current_tenant\(\)\)\)/);
  assert.match(sql,/WITH CHECK \(user_id = \(SELECT auth_api.current_tenant\(\)\)\)/);
  assert.match(sql,/FOREIGN KEY \(user_id,account_id,proposal_id\)/);
  assert.match(sql,/CREATE TRIGGER phase3_append_only BEFORE UPDATE OR DELETE/);
  assert.match(sql,/CREATE TRIGGER phase3_no_truncate BEFORE TRUNCATE/);
  assert.match(sql,/CHECK \(execution_mode = 'paper'\)/);
});
