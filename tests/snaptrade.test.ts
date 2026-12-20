import {seal} from '../src/security.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {PoolClient} from 'pg';
import {BrokerUnavailable,brokerUserId,connectBroker,credentials,listBrokers,normalizePosition,readPortfolio,snaptradeClient,logBrokerError,readAccountTransactions,syncBroker} from '../src/services/snaptrade.ts';
import {EventEmitter} from 'node:events';
import {createDatabasePool} from '../src/db.ts';

const connections={listBrokerageAuthorizations:async()=>({data:[]})};

test('tenant-bound encrypted secrets and read-only portal never expose credentials',async t=>{
 t.mock.method(console,'error',()=>{});
 const previous=process.env.BROKER_ENCRYPTION_KEY, origin=process.env.APP_ORIGIN;
 process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);process.env.APP_ORIGIN='https://workspace.example';
 const rows=new Map<string,{user_id:string;secret:unknown}>();
 const c={query:async(sql:string,args:unknown[])=>{
  if(sql.startsWith('SELECT user_id'))return {rows:rows.has(String(args[0]))?[rows.get(String(args[0]))]:[]};
  if(sql.startsWith('INSERT INTO broker_users'))rows.set(String(args[0]),{user_id:String(args[1]),secret:JSON.parse(String(args[2]))});
  return {rows:[]};
 }} as unknown as PoolClient;
 let registrations=0;
 let loginFails=true;
 const sdk={connections,authentication:{
  registerSnapTradeUser:async({userId}:{userId:string})=>{registrations++;return {data:{userId,userSecret:'sensitive-secret'}};},
  loginSnapTradeUser:async(input:Record<string,unknown>)=>{
   assert.equal(input.connectionType,'read');
   assert.equal(input.customRedirect,'https://workspace.example/?broker=connected');
   if(loginFails) throw new Error('broker returned a transient error');
   return {data:{redirectURI:'https://connect.snaptrade.com/test'}};
  }
 }} as unknown as ReturnType<typeof snaptradeClient>;
 try{
  const load=(client:typeof sdk)=>credentials(c,'tenant-a',true,client);
  await assert.rejects(connectBroker(load,sdk),/SnapTrade request failed/);
  assert(rows.has('tenant-a'));
  loginFails=false;
  const response=await connectBroker(load,sdk);
  assert(!JSON.stringify(response).includes('secret'));
  assert(!JSON.stringify(rows.get('tenant-a')).includes('sensitive-secret'));
  assert.equal((await credentials(c,'tenant-a',false,sdk))?.userSecret,'sensitive-secret');
  assert.equal(await credentials(c,'tenant-b',false,sdk),null);
  await connectBroker(load,sdk);assert.equal(registrations,1);
  assert.notEqual(brokerUserId('tenant-a'),brokerUserId('tenant-b'));
  rows.set('tenant-b',rows.get('tenant-a')!);
  await assert.rejects(credentials(c,'tenant-b',false,sdk));
 }finally{
  if(previous===undefined)delete process.env.BROKER_ENCRYPTION_KEY;else process.env.BROKER_ENCRYPTION_KEY=previous;
  if(origin===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=origin;
 }
});
test('portfolio reads always bind tenant and normalize option economics',async()=>{
 const c={query:async(sql:string,args:unknown[])=>{
  assert.match(sql,/WHERE tenant_id=\$1/);assert.deepEqual(args,['tenant-b']);
  return {rows:sql.includes('EXISTS')?[{registered:false}]:[]};
 }} as unknown as PoolClient;
 assert.deepEqual(await readPortfolio(c,'tenant-b'),{connected:false,syncAvailable:false,accounts:[]});
 const p=normalizePosition({instrument:{kind:'option',symbol:'OCC',underlying:{symbol:'ABC'},strike_price:'100',expiration_date:'2027-01-01',option_type:'PUT',multiplier:'100'},units:'-2',price:'1.5',cost_basis:'2'});
 assert.equal(p.marketValue,'-300');assert.equal(p.putCall,'PUT');assert.equal(p.averageCost,'2');
});
test('registered brokerage remains eligible for sync before its first account appears',async()=>{
 const c={query:async(sql:string,args:unknown[])=>{
  assert.deepEqual(args,['tenant-a']);
  return {rows:sql.includes('EXISTS')?[{registered:true}]:[]};
 }} as unknown as PoolClient;
 assert.deepEqual(await readPortfolio(c,'tenant-a'),{connected:false,syncAvailable:true,accounts:[]});
});
test('read-only routes retain execution gate and schema uses active session RLS',()=>{
 const api=readFileSync(new URL('../api/[...route].ts',import.meta.url),'utf8');
 assert.match(api,/path==='orders\/submit'/);assert.match(api,/executionEnabled:false/);
 const sql=readFileSync(new URL('../database/003_snaptrade_readonly.sql',import.meta.url),'utf8');
 assert.match(sql,/FORCE ROW LEVEL SECURITY/);assert.match(sql,/tenant_id = \(SELECT auth_api.current_tenant/);
});


for (const cleanupFails of [false,true]) {
 test('registration persistence failure preserves the database error when cleanup '+(cleanupFails?'fails':'succeeds'),async t=>{
  t.mock.method(console,'error',()=>{});
  const previous=process.env.BROKER_ENCRYPTION_KEY;
  process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);
  const persistenceError=new Error('Credential persistence failed');
  const calls:string[]=[];
  const c={query:async(sql:string)=>{
   if(sql.startsWith('INSERT INTO broker_users')){calls.push('save');throw persistenceError;}
   return {rows:[]};
  }} as unknown as PoolClient;
  const sdk={connections,authentication:{
   registerSnapTradeUser:async(input:{userId:string})=>{
    assert.equal(input.userId,brokerUserId('tenant-a'));
    calls.push('register');return {data:{userSecret:'sensitive-secret'}};
   },
   deleteSnapTradeUser:async(input:{userId:string})=>{
    assert.deepEqual(input,{userId:brokerUserId('tenant-a')});
    calls.push('delete');
    if(cleanupFails)throw new Error('Cleanup unavailable');
    return {data:{}};
   }
  }} as unknown as ReturnType<typeof snaptradeClient>;
  try {
   await assert.rejects(credentials(c,'tenant-a',true,sdk),(error:unknown)=>error===persistenceError);
   assert.deepEqual(calls,['register','save','delete']);
  }finally{
   if(previous===undefined)delete process.env.BROKER_ENCRYPTION_KEY;
   else process.env.BROKER_ENCRYPTION_KEY=previous;
  }
 });
}

test('incomplete account discovery preserves the latest stored snapshots',async t=>{
 t.mock.method(console,'error',()=>{});
 const previous=process.env.BROKER_ENCRYPTION_KEY;
 process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);
 t.after(()=>{
  if(previous===undefined) delete process.env.BROKER_ENCRYPTION_KEY;
  else process.env.BROKER_ENCRYPTION_KEY=previous;
 });
 const envelope=seal('secret','tenant-a','snaptrade','1',Buffer.from('ab'.repeat(32),'hex'));
 const writes:string[]=[];
 const c={query:async(sql:string)=>{
  if(sql.startsWith('SELECT user_id'))return {rows:[{user_id:'derived',secret:envelope}]};
  if(/^(INSERT|UPDATE|DELETE)/.test(sql)) writes.push(sql);
  return {rows:[]};
 }} as unknown as PoolClient;
 const sdk={connections,accountInformation:{listAllUserAccounts:async()=>({data:{results:null}})}} as unknown as
  ReturnType<typeof snaptradeClient>;
 await assert.rejects(syncBroker(c,'tenant-a',sdk),/account list is unavailable/);
 const empty={connections,accountInformation:{listAllUserAccounts:async()=>({data:{results:[]}})}} as unknown as ReturnType<typeof snaptradeClient>;
 await assert.rejects(syncBroker(c,'tenant-a',empty),/No investment accounts/);
 assert.deepEqual(writes,[]);
});

test('SnapTrade migration table and index creation is guarded for reruns',()=>{
 const sql=readFileSync(new URL('../database/003_snaptrade_readonly.sql',import.meta.url),'utf8');
 const statements=sql.match(/CREATE\s+(?:TABLE|(?:UNIQUE\s+)?INDEX)\b[^;]*/gi) ?? [];
 assert.equal(statements.length,3);
 for(const statement of statements)assert.match(statement,/^CREATE\s+(?:TABLE|(?:UNIQUE\s+)?INDEX)\s+IF NOT EXISTS\b/i);
});

test('broker diagnostics preserve status and message while removing secrets and request URLs',()=>{
 const original=console.error;
 const logs:string[]=[];
 console.error=(value:unknown)=>{logs.push(String(value));};
 try{
  logBrokerError('listUserAccounts',{message:'Request failed at https://example.com/?userSecret=hidden',
    response:{status:403,data:{message:'Access denied for runtime-secret',userSecret:'runtime-secret'}}},['runtime-secret']);
  const entry=JSON.parse(logs[0]);
  assert.equal(entry.status,403);
  assert.equal(entry.operation,'listUserAccounts');
  assert.match(entry.sdkMessage,/Access denied/);
  assert(!logs[0].includes('runtime-secret'));
  assert(!logs[0].includes('https://example'));
 }finally{console.error=original;}
});

for(const pending of [true,false]){
 test('modern account sync handles '+(pending?'pending null':'populated')+' balances and positions',async()=>{
  const previous=process.env.BROKER_ENCRYPTION_KEY;
  process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);
  const envelope=seal('secret','tenant-a','snaptrade','1',Buffer.from('ab'.repeat(32),'hex'));
  let persisted:unknown[]=[];
  const c={query:async(sql:string,args:unknown[])=>{
   if(sql.startsWith('SELECT user_id'))return {rows:[{user_id:'derived',secret:envelope}]};
   if(sql.startsWith('INSERT INTO broker_portfolios'))persisted=args;
   if(sql.startsWith('SELECT account_id,account,balances,positions,synced_at')) {
    assert.equal(args[0],persisted[0]);
    const [account,balances,positions]=persisted.slice(2).map(value=>JSON.parse(String(value)));
    return {rows:[{account_id:persisted[1],account,balances,positions,synced_at:new Date('2026-01-01T00:00:05Z')}]};
   }
   return {rows:[]};
  }} as unknown as PoolClient;
  let checks=0;
  const sdk={connections:{listBrokerageAuthorizations:async()=>{checks++;return {data:[]};}},accountInformation:{
   listAllUserAccounts:async()=>({data:{results:[{id:'account',kind:'investment',display_name:null,masked_account_number:null}]}}),
   getAccountBalancesV2:async()=>({data:pending?null:{cash:[{currency:'USD',amount:'42'}],buying_power:null,
    net_value:{currency:'USD',amount:'7315.50'},
    data_freshness:{as_of:'2026-01-01T00:00:00Z'}}}),
   getAllAccountPositions:async()=>({data:pending?null:{results:[{instrument:{kind:'stock',symbol:'ABC'},units:'2',price:'10',cost_basis:null}],
    data_freshness:{as_of:'2026-01-01T00:00:01Z'}}})
  }} as unknown as ReturnType<typeof snaptradeClient>;
  try{
   if(pending){
    await assert.rejects(syncBroker(c,'tenant-a',sdk),/still pending/);
    assert.deepEqual(persisted,[]);
    return;
   }
   const snapshot=await syncBroker(c,'tenant-a',sdk);
   assert.equal(checks,0,'healthy sync skips the authorization lookup');
   assert.ok('usd' in snapshot);
   assert.equal(snapshot.usd?.netLiquidity,7315.50);
   assert.equal(snapshot.usd?.syncedAt,'2026-01-01T00:00:05.000Z');
   assert.equal(snapshot.usd?.balancesAsOf,'2026-01-01T00:00:00.000Z');
   assert.equal(snapshot.usd?.positionsAsOf,'2026-01-01T00:00:01.000Z');
   assert.equal(persisted[0],'tenant-a');
   assert.deepEqual(JSON.parse(String(persisted[2])),{id:'account',name:'',number:'',
    dataFreshness:{balancesAsOf:'2026-01-01T00:00:00Z',positionsAsOf:'2026-01-01T00:00:01Z'}});
   const balances=JSON.parse(String(persisted[3])),positions=JSON.parse(String(persisted[4]));
   assert.equal(balances.length,1);
   assert.equal(positions.length,1);
   assert.equal(balances[0].buyingPower,null);assert.equal(positions[0].marketValue,'20');
  }finally{if(previous===undefined)delete process.env.BROKER_ENCRYPTION_KEY;else process.env.BROKER_ENCRYPTION_KEY=previous;}
 });
}

test('stale SnapTrade credentials are replaced once on connect, never on reads or transient errors',async t=>{
 t.mock.method(console,'error',()=>{});
 const previous=process.env.BROKER_ENCRYPTION_KEY, origin=process.env.APP_ORIGIN;
 process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);process.env.APP_ORIGIN='https://workspace.example';
 const rows=new Map<string,{user_id:string;secret:unknown}>();
 const deletes:string[]=[];
 const c={query:async(sql:string,args:unknown[])=>{
  if(sql.startsWith('SELECT user_id'))return {rows:rows.has(String(args[0]))?[rows.get(String(args[0]))]:[]};
  if(sql.startsWith('INSERT INTO broker_users'))rows.set(String(args[0]),{user_id:String(args[1]),secret:JSON.parse(String(args[2]))});
  if(sql.startsWith('DELETE FROM broker_users')){deletes.push('users');rows.delete(String(args[0]));}
  if(sql.startsWith('DELETE FROM broker_authorizations'))deletes.push('authorizations');
  if(sql.includes('broker_portfolios')&&sql.startsWith('DELETE'))deletes.push('portfolios');
  return {rows:[]};
 }} as unknown as PoolClient;
 const registered:string[]=[], deleted:string[]=[];
 let loginResponse:{status:number;data?:object}|null=null;
 const sdk={connections,authentication:{
  registerSnapTradeUser:async({userId}:{userId:string})=>{registered.push(userId);return {data:{userId,userSecret:'secret-'+registered.length}};},
  deleteSnapTradeUser:async({userId}:{userId:string})=>{deleted.push(userId);return {data:{}};},
  loginSnapTradeUser:async(input:{userSecret:string})=>{
   if(loginResponse!==null&&input.userSecret==='secret-1')throw Object.assign(new Error('rejected'),{response:loginResponse});
   return {data:{redirectURI:'https://connect.snaptrade.com/test'}};
  },
 }} as unknown as ReturnType<typeof snaptradeClient>;
 const load=(client:typeof sdk,reset?:boolean)=>credentials(c,'tenant-a',true,client,reset);
 try{
  await connectBroker(load,sdk);
  assert.deepEqual(registered,[brokerUserId('tenant-a')]);
  // A transient SnapTrade error never resets the user.
  loginResponse={status:500};
  await assert.rejects(connectBroker(load,sdk),/SnapTrade request failed/);
  assert.equal(registered.length,1);assert.deepEqual(deletes,[]);
  // 401 "Invalid userID or userSecret": SnapTrade no longer knows this user. Replace it once with a new id; synced holdings are kept.
  loginResponse={status:401,data:{detail:'Invalid userID or userSecret provided',status_code:401,code:'1083'}};
  assert.equal((await connectBroker(load,sdk)).status,'pending_connection');
  assert.equal(registered.length,2);
  assert.notEqual(registered[1],registered[0]);assert.ok(registered[1].startsWith(brokerUserId('tenant-a')+'_'));
  assert.deepEqual(deleted,[registered[0]]);
  assert.deepEqual(deletes,['authorizations','users']);
  assert.equal(rows.get('tenant-a')?.user_id,registered[1]);
  // An undecryptable secret: reads still fail closed, connecting replaces it.
  rows.set('tenant-a',{user_id:registered[1],secret:{...(rows.get('tenant-a')!.secret as object),ciphertext:'AAAA'}});
  await assert.rejects(credentials(c,'tenant-a',false,sdk),/could not be decrypted/);
  loginResponse=null;
  await connectBroker(load,sdk);
  assert.equal(registered.length,3);assert.equal(rows.get('tenant-a')?.user_id,registered[2]);
 }finally{
  if(previous===undefined)delete process.env.BROKER_ENCRYPTION_KEY;else process.env.BROKER_ENCRYPTION_KEY=previous;
  if(origin===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=origin;
 }
});

test('a SnapTrade "user not found" 401 also replaces the saved user once',async t=>{
 t.mock.method(console,'error',()=>{});
 const previous=process.env.BROKER_ENCRYPTION_KEY, origin=process.env.APP_ORIGIN;
 process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);process.env.APP_ORIGIN='https://workspace.example';
 t.after(()=>{
  if(previous===undefined)delete process.env.BROKER_ENCRYPTION_KEY;else process.env.BROKER_ENCRYPTION_KEY=previous;
  if(origin===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=origin;
 });
 const key=Buffer.from('ab'.repeat(32),'hex');
 const rows=new Map([['tenant-a',{user_id:'ol_old',secret:seal('old-secret','tenant-a','snaptrade','1',key)}]]);
 const c={query:async(sql:string,args:unknown[])=>{
  if(sql.startsWith('SELECT user_id'))return {rows:rows.has(String(args[0]))?[rows.get(String(args[0]))]:[]};
  if(sql.startsWith('INSERT INTO broker_users'))rows.set(String(args[0]),{user_id:String(args[1]),secret:JSON.parse(String(args[2]))});
  if(sql.startsWith('DELETE FROM broker_users'))rows.delete(String(args[0]));
  return {rows:[]};
 }} as unknown as PoolClient;
 const sdk={connections,authentication:{
  registerSnapTradeUser:async({userId}:{userId:string})=>({data:{userId,userSecret:'new-secret'}}),
  deleteSnapTradeUser:async()=>({data:{}}),
  loginSnapTradeUser:async(input:{userSecret:string})=>{
   if(input.userSecret==='old-secret')throw Object.assign(new Error('rejected'),{response:{status:401,data:{detail:'User not found',code:'0000'}}});
   return {data:{redirectURI:'https://connect.snaptrade.com/test'}};
  },
 }} as unknown as ReturnType<typeof snaptradeClient>;
 assert.equal((await connectBroker((client,reset)=>credentials(c,'tenant-a',true,client,reset),sdk)).status,'pending_connection');
 assert.ok(rows.get('tenant-a')?.user_id.startsWith(brokerUserId('tenant-a')+'_'));
});

for(const [name,data] of [
 ['an invalid partner signature',{detail:'Unable to verify signature sent',status_code:401,code:'1076'}],
 ['a wrong site client id',{detail:'Invalid clientId provided - WRONG',status_code:401,code:'1083'}],
 ['an invalid consumer key with no error code',{detail:'Invalid consumer key'}],
 ['an empty body',undefined],
] as const){
 test(`a platform 401 (${name}) keeps the saved SnapTrade user and returns a retryable error`,async t=>{
  t.mock.method(console,'error',()=>{});
  const previous=process.env.BROKER_ENCRYPTION_KEY, origin=process.env.APP_ORIGIN;
  process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);process.env.APP_ORIGIN='https://workspace.example';
  t.after(()=>{
   if(previous===undefined)delete process.env.BROKER_ENCRYPTION_KEY;else process.env.BROKER_ENCRYPTION_KEY=previous;
   if(origin===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=origin;
  });
  const saved={user_id:'ol_saved',secret:seal('saved-secret','tenant-a','snaptrade','1',Buffer.from('ab'.repeat(32),'hex'))};
  const writes:string[]=[];
  const c={query:async(sql:string)=>{
   if(sql.startsWith('SELECT user_id'))return {rows:[saved]};
   if(/^(INSERT|UPDATE|DELETE)/.test(sql))writes.push(sql);
   return {rows:[]};
  }} as unknown as PoolClient;
  const calls:string[]=[];
  const sdk={connections,authentication:{
   registerSnapTradeUser:async()=>{calls.push('register');return {data:{userSecret:'replacement'}};},
   deleteSnapTradeUser:async()=>{calls.push('delete');return {data:{}};},
   loginSnapTradeUser:async()=>{calls.push('login');throw Object.assign(new Error('rejected'),{response:{status:401,data}});},
  }} as unknown as ReturnType<typeof snaptradeClient>;
  await assert.rejects(connectBroker((client,reset)=>credentials(c,'tenant-a',true,client,reset),sdk),(error:unknown)=>
   error instanceof BrokerUnavailable && /could not verify this request\. Try again/.test(error.message) &&
   !error.message.includes('saved-secret'));
  assert.deepEqual(calls,['login'],'logged in once, never re-registered or deleted the SnapTrade user');
  assert.deepEqual(writes,[],'broker_users and broker_authorizations are untouched');
 });
}

test('real SnaptradeError shape (status + responseBody) keeps code for stale recovery and the visible reason',async t=>{
 t.mock.method(console,'error',()=>{});
 const previous=process.env.BROKER_ENCRYPTION_KEY;
 process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);
 t.after(()=>{if(previous===undefined)delete process.env.BROKER_ENCRYPTION_KEY;else process.env.BROKER_ENCRYPTION_KEY=previous;});
 const rows=new Map<string,{user_id:string;secret:unknown}>();
 const writes:string[]=[];
 const c={query:async(sql:string,args:unknown[])=>{
  if(sql.startsWith('SELECT user_id'))return {rows:rows.has(String(args[0]))?[rows.get(String(args[0]))]:[]};
  if(sql.startsWith('INSERT INTO broker_users'))rows.set(String(args[0]),{user_id:String(args[1]),secret:JSON.parse(String(args[2]))});
  if(/^(INSERT|UPDATE|DELETE)/.test(sql))writes.push(sql);
  return {rows:[]};
 }} as unknown as PoolClient;
 const sdkError=(status:number,body:object)=>Object.assign(new Error('Request failed with status code '+status),{name:'SnaptradeError',status,responseBody:body});
 // No local identity: sync keeps the cache (no writes) and asks to reconnect.
 await assert.rejects(syncBroker(c,'tenant-a',{} as ReturnType<typeof snaptradeClient>),
  (e:unknown)=>e instanceof BrokerUnavailable && e.reconnect===true);
 assert.deepEqual(writes,[]);
 // Lost local row while SnapTrade still holds ol_<hash>: register retries once with a suffixed id.
 const registered:string[]=[];
 const sdk={connections,authentication:{registerSnapTradeUser:async({userId}:{userId:string})=>{
  registered.push(userId);
  if(userId===brokerUserId('tenant-a'))throw sdkError(400,{detail:'User with the following userId already exist',status_code:400,code:'1010'});
  return {data:{userId,userSecret:'fresh'}};
 }},accountInformation:{listAllUserAccounts:async()=>{throw sdkError(401,{detail:'Invalid userID or userSecret provided',code:'1083'});}}} as unknown as ReturnType<typeof snaptradeClient>;
 assert.deepEqual(await credentials(c,'tenant-a',true,sdk),{userId:registered[1],userSecret:'fresh'});
 assert.ok(registered[1].startsWith(brokerUserId('tenant-a')+'_'));
 // A stale-user 401 on sync is recognized from responseBody and keeps the stored snapshot.
 writes.length=0;
 await assert.rejects(syncBroker(c,'tenant-a',sdk),(e:unknown)=>e instanceof BrokerUnavailable && e.reconnect===true);
 assert.deepEqual(writes,[]);
 // Disabled connections must use the tenant's existing authorization, without registration.
 const repair={accountInformation:{listAllUserAccounts:async()=>{throw sdkError(403,{detail:'Forbidden'});}},connections:{listBrokerageAuthorizations:async()=>({data:[{id:'active'},{id:'repair-me',disabled:true}]})},
  authentication:{loginSnapTradeUser:async(input:{reconnect:string})=>{
   assert.equal(input.reconnect,'repair-me');
   return {data:{redirectURI:'https://portal.example/'}};
  }}} as unknown as ReturnType<typeof snaptradeClient>;
 const brokenLookup={accountInformation:{listAllUserAccounts:async()=>{throw sdkError(403,{detail:'Authorization disabled'});}},
  connections:{listBrokerageAuthorizations:async()=>{throw Error('offline');}}} as unknown as ReturnType<typeof snaptradeClient>;
 await assert.rejects(syncBroker(c,'tenant-a',brokenLookup),(e:unknown)=>e instanceof BrokerUnavailable && e.reconnect===true);
 await assert.rejects(syncBroker(c,'tenant-a',repair),(e:unknown)=>e instanceof BrokerUnavailable && e.reconnect===true && /disabled/.test(e.message));
 const origin=process.env.APP_ORIGIN;
 try{
  process.env.APP_ORIGIN='https://workspace.example';
  await connectBroker((client,reset)=>credentials(c,'tenant-a',true,client,reset),repair);
 }finally{if(origin===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=origin;}
 assert.deepEqual(writes,[]);
 // Other failures surface status and code, never the detail.
 const failing={connections,accountInformation:{listAllUserAccounts:async()=>{throw sdkError(500,{detail:'secret-ish detail',code:'5000'});}}} as unknown as ReturnType<typeof snaptradeClient>;
 await assert.rejects(syncBroker(c,'tenant-a',failing),(e:unknown)=>e instanceof BrokerUnavailable &&
  e.message==='SnapTrade request failed (HTTP 500 · code 5000)' && !e.message.includes('secret-ish'));
});

test('a sync already holding the lock fails fast, and listing brokers shows stored data instead',async t=>{
 const env={...process.env};
 t.after(()=>{process.env=env;});
 process.env.SNAPTRADE_CLIENT_ID='id';process.env.SNAPTRADE_CONSUMER_KEY='key';process.env.BROKER_ENCRYPTION_KEY='ab'.repeat(32);
 const sql:string[]=[];
 const c={query:async(text:string)=>{
  sql.push(text);
  if(text.includes('pg_try_advisory_xact_lock'))return {rows:[{locked:false}]};
  return {rows:text.includes('EXISTS')?[{registered:true}]:[]};
 }} as unknown as PoolClient;
 let calls=0;
 const client=new Proxy({},{get:()=>{calls++;return {};}}) as ReturnType<typeof snaptradeClient>;
 await assert.rejects(syncBroker(c,'tenant-a',client),(e:unknown)=>e instanceof BrokerUnavailable&&/already running/.test((e as Error).message));
 assert.equal(calls,0,'no SnapTrade call without the lock');
 assert.ok(!sql.some(text=>text.includes('pg_advisory_xact_lock(')),'never waits on the lock');
 const listed=await listBrokers(c,'tenant-a');
 assert.deepEqual(listed.authorizations,[]);
 assert.equal(listed.syncAvailable,true);
});
test('app queries are bounded and a connection lost mid-transaction does not crash the process',()=>{
 const app=createDatabasePool('APP_DATABASE_URL','postgres://u@localhost/db'), auth=createDatabasePool('AUTH_DATABASE_URL','postgres://u@localhost/db');
 assert.equal(app.options.max,10);assert.equal(app.options.query_timeout,15000);
 assert.equal(auth.options.max,3);assert.equal(auth.options.query_timeout,5000);
 const checkedOut=new EventEmitter();
 const errors=console.error; console.error=()=>{};
 try { app.emit('connect',checkedOut); assert.doesNotThrow(()=>checkedOut.emit('error',Error('Connection terminated unexpectedly'))); }
 finally { console.error=errors; }
 void app.end(); void auth.end();
});

test('a transaction history that never ends stops at 20,000 rows (SEC-13)', async () => {
  let pages = 0;
  const sdk = {accountInformation: {getAccountTransactions: async ({offset}: {offset: number}) => {
    pages++;
    return {data: {data: Array.from({length: 1000}, (_, i) => ({transaction_id: 't' + (offset + i)})), pagination: {offset}}};
  }}} as unknown as Parameters<typeof readAccountTransactions>[0];
  await assert.rejects(readAccountTransactions(sdk, {userId: 'u', userSecret: 's'}, 'acct'), /too long to import/);
  assert.equal(pages, 20);
});
