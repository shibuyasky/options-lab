import {analyzePortfolio} from './strategyScanner.ts';
import {syncedUsd} from './portfolioAnalytics.ts';
import type {ScannerAccount} from './strategyScanner.ts';
import {Snaptrade, SnaptradeAuth} from 'snaptrade-typescript-sdk';
import type {AccountBalancesV2Response,Activity} from 'snaptrade-typescript-sdk';
import type {PoolClient} from 'pg';
import {hash,seal,token,unseal,ValidationError} from '../security.ts';
import type {CredentialEnvelope} from '../types.ts';
import {marketDate} from '../market-date.ts';
import {positionChangeEntries,upsertAutoJournal,type SyncedPosition} from './journal.ts';

export class BrokerUnavailable extends Error { status?: number; code?: string; detail?: string; reconnect?: boolean; }
const requestOptions = {timeout: 8_000, maxRedirects: 0};

function safeMessage(value:unknown,secrets:readonly string[]=[]):string|undefined {
  if(typeof value!=='string') return undefined;
  let message=value.replace(/https?:\/\/[^\s]+/gi,'[URL redacted]');
  for(const [name,secret] of Object.entries(process.env)) {
    if(secret && secret.length>=4 && /KEY|SECRET|TOKEN|DATABASE_URL|CLIENT_ID/i.test(name)) message=message.split(secret).join('[redacted]');
  }
  for(const secret of secrets) if(secret) message=message.split(secret).join('[redacted]');
  return message.replace(/((?:userSecret|consumerKey|authorization|password|token)["']?\s*[:=]\s*)[^,\s}]+/gi,'$1[redacted]').slice(0,1000);
}
type SdkError={message?:unknown;code?:unknown;status?:unknown;responseBody?:unknown;response?:{status?:unknown;data?:unknown}};
// snaptrade-typescript-sdk throws SnaptradeError {status, responseBody}; raw axios errors carry {response:{status,data}}.
const errorBody=(e:SdkError)=>e?.responseBody ?? e?.response?.data;
export function logBrokerError(operation:string,error:unknown,secrets:readonly string[]=[] ) {
  const e=error as SdkError;
  const body=errorBody(e);
  const response=body && typeof body==='object' ? body as Record<string,unknown> : {};
  console.error(JSON.stringify({
    event:'broker_operation_failed',operation,
    status:e?.response?.status ?? e?.status,
    code:typeof e?.code==='string'?e.code:undefined,
    message:safeMessage(e?.message,secrets),
    sdkMessage:safeMessage(response.message ?? response.detail ?? response.error,secrets),
  }));
}
async function sdkCall<T>(operation:string,call:()=>Promise<T>,secrets:readonly string[]=[]):Promise<T> {
  try {return await call();}
  catch(error){
    logBrokerError(operation,error,secrets);
    const e=error as SdkError;
    const status=Number(e?.response?.status ?? e?.status);
    const body=errorBody(e);
    const {code,detail}=(body && typeof body==='object' ? body : {}) as {code?:unknown;detail?:unknown};
    const sdkCode=typeof code==='string'?code:Number.isInteger(code)?String(code).padStart(4,'0'):undefined;
    // SnapTrade's detail (never logged or returned) lets callers tell user errors from platform errors; status and code are safe to show.
    const reason=[Number.isInteger(status)?'HTTP '+status:'',sdkCode?'code '+sdkCode:''].filter(Boolean).join(' · ');
    throw Object.assign(new BrokerUnavailable('SnapTrade request failed'+(reason?' ('+reason+')':'')),Number.isInteger(status)?{status}:{},
      sdkCode?{code:sdkCode}:{},typeof detail==='string'?{detail}:{});
  }
}
function configurationFailure(message:string,diagnostic:string):never {
  logBrokerError('configuration',new Error(diagnostic));
  throw new BrokerUnavailable(message);
}
export function snaptradeClient() {
  const clientId=process.env.SNAPTRADE_CLIENT_ID,consumerKey=process.env.SNAPTRADE_CONSUMER_KEY;
  const missing=[!clientId?'SNAPTRADE_CLIENT_ID':null,!consumerKey?'SNAPTRADE_CONSUMER_KEY':null].filter(Boolean);
  if(missing.length) configurationFailure('Broker integration not configured','Missing environment variables: '+missing.join(', '));
  try {return new Snaptrade({auth:SnaptradeAuth.commercialApiKey({clientId:clientId!,consumerKey:consumerKey!})});}
  catch(error){logBrokerError('sdk.initialize',error);throw new BrokerUnavailable('Broker integration initialization failed');}
}
function configuredEncryptionKey() {
  const value=process.env.BROKER_ENCRYPTION_KEY;
  return value && /^[a-f0-9]{64}$/i.test(value) ? Buffer.from(value,'hex') : null;
}
function encryptionKey() {
  const key=configuredEncryptionKey();
  const value=process.env.BROKER_ENCRYPTION_KEY;
  if(!key) configurationFailure('Broker encryption not configured',
    !value?'Missing environment variable: BROKER_ENCRYPTION_KEY':'BROKER_ENCRYPTION_KEY must contain 64 hexadecimal characters');
  return key;
}
export function brokerEncryptionReady() {
  const key=configuredEncryptionKey();
  if(!key) return false;
  const probe=token();
  const envelope=seal(probe,'health','snaptrade','1',key);
  return unseal(envelope,'health','snaptrade',{'1':key})===probe;
}
export function snaptradeConfigured() {
  return Boolean(process.env.SNAPTRADE_CLIENT_ID?.trim() && process.env.SNAPTRADE_CONSUMER_KEY?.trim());
}
export function brokerConnectionConfigured() {
  const origin = URL.parse(process.env.APP_ORIGIN ?? '');
  return origin?.protocol === 'https:' && origin.origin === process.env.APP_ORIGIN &&
    snaptradeConfigured() && Boolean(configuredEncryptionKey());
}
export async function snaptradeReady() {
  if(!snaptradeConfigured()) return false;
  const client=snaptradeClient();
  const {data}=await client.referenceData.listAllBrokerages({timeout:4000,maxRedirects:0});
  return Array.isArray(data);
}
export function brokerUserId(tenantId:string) {return 'ol_'+hash(tenantId);}
/** Takes this workspace's sync lock or fails at once. Waiting would hold a pooled connection per waiter and starve other requests. */
export async function lockBrokerSync(c:PoolClient,tenantId:string) {
  const {rows}=await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',['snaptrade:'+tenantId]);
  if(rows?.[0]?.locked===false) throw new BrokerUnavailable('A brokerage sync is already running. Try again shortly.');
}
// Accounts keep their SnapTrade user in user_broker_connections; the owner's Auth0 workspace uses broker_users.
const savedUser=`SELECT user_id,secret FROM broker_users WHERE tenant_id=$1 UNION ALL
  SELECT external_user_id,external_user_secret_enc FROM user_broker_connections WHERE user_id=$1 AND status<>'disconnected'`;
async function forgetUser(c:PoolClient,tenantId:string,userId:string,client:ReturnType<typeof snaptradeClient>) {
  await c.query('DELETE FROM broker_authorizations WHERE tenant_id=$1',[tenantId]);
  await c.query('DELETE FROM broker_users WHERE tenant_id=$1',[tenantId]);
  await c.query("UPDATE user_broker_connections SET status='disconnected',external_user_id=NULL,external_user_secret_enc=NULL WHERE user_id=$1",[tenantId]);
  try {
    await sdkCall('deleteSnapTradeUser.stale',()=>client.authentication.deleteSnapTradeUser({userId},requestOptions));
  } catch {
    // Best effort: the old SnapTrade user may already be gone.
  }
}
/** Ends this workspace's brokerage link and clears its synced holdings. Journal and Wheel Ledger history stay. */
export async function disconnectBroker(c:PoolClient,tenantId:string,client=snaptradeClient()) {
  await lockBrokerSync(c,tenantId);
  const {rows:[saved]}=await c.query(savedUser,[tenantId]);
  if(saved) await forgetUser(c,tenantId,String(saved.user_id),client);
  await c.query('DELETE FROM broker_portfolios WHERE tenant_id=$1',[tenantId]);
  return disconnected;
}
// Stale-credential recovery: `reset` (or an undecryptable saved secret while connecting) replaces the SnapTrade user.
export async function credentials(c:PoolClient,tenantId:string,create:boolean,client= snaptradeClient(),reset=false) {
  const key=encryptionKey();
  if(create) await lockBrokerSync(c,tenantId);
  const {rows:[saved]}=await c.query(savedUser,[tenantId]);
  if(saved && !reset) {
    try {
      return {userId:String(saved.user_id),userSecret:unseal(saved.secret as CredentialEnvelope,tenantId,'snaptrade',{'1':key})};
    } catch {
      // Unreadable saved credentials (rotated key or corrupt row) can only be fixed by linking again.
      if(!create) throw Object.assign(new BrokerUnavailable('Broker credentials could not be decrypted. Reconnect your brokerage to resume syncing.'),{reconnect:true});
    }
  }
  if(!create) return null;
  if(saved) {
    // Synced holdings stay until the next sync; only the unusable SnapTrade identity is replaced.
    await forgetUser(c,tenantId,String(saved.user_id),client);
  }
  // A replacement gets a new id, so it never collides with a SnapTrade user still being deleted.
  let userId=saved ? brokerUserId(tenantId)+'_'+token().slice(0,12) : brokerUserId(tenantId);
  const register=()=>sdkCall('registerSnapTradeUser',()=>client.authentication.registerSnapTradeUser({userId},requestOptions));
  let data;
  try {({data}=await register());}
  catch(error) {
    // SnapTrade 400 1010 "already exist": this tenant's local identity row was lost but its SnapTrade user remains.
    if(saved || !(error instanceof BrokerUnavailable) || error.status!==400 ||
      !(error.code==='1010' || /already exist/i.test(error.detail ?? ''))) throw error;
    userId=brokerUserId(tenantId)+'_'+token().slice(0,12);
    ({data}=await register());
  }
  if(!data.userSecret) throw new BrokerUnavailable('Broker registration failed');
  const secret=seal(data.userSecret,tenantId,'snaptrade','1',key);
  try {
    const values=[tenantId,userId,JSON.stringify(secret)];
    const {rowCount}=await c.query(`INSERT INTO user_broker_connections(user_id,external_user_id,external_user_secret_enc,status)
      SELECT $1::uuid,$2::text,$3::jsonb,'pending' WHERE auth_api.is_account_workspace() ON CONFLICT (user_id,provider) DO UPDATE SET
      external_user_id=EXCLUDED.external_user_id,external_user_secret_enc=EXCLUDED.external_user_secret_enc,status='pending',
      connected_at=NULL,last_synced_at=NULL`,values);
    if(!rowCount) await c.query('INSERT INTO broker_users(tenant_id,user_id,secret) VALUES($1,$2,$3)',values);
  } catch (persistenceError) {
    logBrokerError('credentials.persist',persistenceError);
    try {
      await sdkCall('deleteSnapTradeUser.cleanup',()=>client.authentication.deleteSnapTradeUser({userId},requestOptions));
    } catch {
      // Cleanup is best effort. Preserve the original persistence failure.
    }
    throw persistenceError;
  }
  return {userId,userSecret:data.userSecret};
}
// SnapTrade 401s that mean this SnapTrade user or its userSecret is unknown: 0000 "User not found",
// 1083 "Invalid userID or userSecret provided". Partner-level 401s (1076 bad signature, wrong consumer key) never match.
const staleUserCodes=new Set(['0000','1083']);
function staleSnapTradeUser(error:unknown) {
  // 1083 also means "Invalid clientId provided": the site's own key is wrong, so nobody's link is stale.
  return error instanceof BrokerUnavailable && error.status===401 && !/client ?id/i.test(error.detail ?? '') &&
    (staleUserCodes.has(error.code ?? '') || /user not found|invalid user ?id or user ?secret/i.test(error.detail ?? ''));
}
// Resolve repair targets only from this tenant's authenticated broker session.
async function disabledLink(client:ReturnType<typeof snaptradeClient>,auth:{userId:string;userSecret:string}) {
  const {data}=await sdkCall('listBrokerageAuthorizations',()=>
    client.connections.listBrokerageAuthorizations(auth,requestOptions),[auth.userSecret]);
  if(!Array.isArray(data) || data.some(a=>!a?.id)) throw new BrokerUnavailable('Brokerage authorization status unavailable');
  return data.find(a=>a.disabled===true)?.id;
}
export async function connectBroker(loadCredentials:(client:ReturnType<typeof snaptradeClient>,reset?:boolean) =>
  ReturnType<typeof credentials>,client=snaptradeClient()) {
  const origin=URL.parse(process.env.APP_ORIGIN ?? '');
  if(origin?.protocol!=='https:' || origin.href!==origin.origin+'/') {
    configurationFailure('Broker integration not configured','APP_ORIGIN must be a valid HTTPS origin');
  }
  const login=async(reset:boolean)=>{
    const auth=await loadCredentials(client,reset);
    if(!auth) throw new BrokerUnavailable('Broker registration failed');
    const reconnect=await disabledLink(client,auth);
    return (await sdkCall('loginSnapTradeUser',()=>client.authentication.loginSnapTradeUser({
      ...auth,...(reconnect?{reconnect}:{}),connectionType:'read',customRedirect:new URL('/?broker=connected',origin).href,
    },requestOptions),[auth.userSecret])).data;
  };
  let data;
  try {data=await login(false);}
  catch(error) {
    if(!(error instanceof BrokerUnavailable) || error.status!==401) throw error;
    // Any other 401 is SnapTrade rejecting the partner keys or a passing auth outage: keep the saved user.
    if(!staleSnapTradeUser(error)) throw new BrokerUnavailable('SnapTrade could not verify this request. Try again in a few minutes.');
    // SnapTrade no longer recognizes the saved user or secret. Replace it once.
    data=await login(true);
  }
  const uri=data && 'redirectURI' in data && typeof data.redirectURI==='string' ? URL.parse(data.redirectURI) : null;
  if(uri?.protocol!=='https:' || uri.username || uri.password) throw new BrokerUnavailable('Broker portal unavailable');
  return {redirectUri:uri.href,status:'pending_connection'};
}
export async function listBrokers(c:PoolClient,tenantId:string) {
  const stored=async()=>({authorizations:(await c.query('SELECT "authorization" FROM broker_authorizations WHERE tenant_id=$1',[tenantId])).rows.map(r=>r.authorization),
    ...(await readPortfolio(c,tenantId))});
  if(!process.env.SNAPTRADE_CLIENT_ID || !process.env.SNAPTRADE_CONSUMER_KEY || !configuredEncryptionKey()) return stored();
  const client=snaptradeClient();
  // A sync in progress owns the lock; show what is stored rather than an error.
  try {await lockBrokerSync(c,tenantId);} catch(error) {if(error instanceof BrokerUnavailable) return stored(); throw error;}
  const auth=await credentials(c,tenantId,false,client);
  if(!auth) return stored();
  let authorizations;
  try {authorizations=(await sdkCall('listBrokerageAuthorizations',()=>client.connections.listBrokerageAuthorizations(auth,requestOptions),[auth.userSecret])).data;}
  catch {return stored();}
  if(!Array.isArray(authorizations) || authorizations.some(a=>!a?.id)) return stored();
  const normalized=[...new Map(authorizations.map(a=>[a.id,{id:a.id,brokerage:a.brokerage,disabled:a.disabled}])).values()];
  await c.query('DELETE FROM broker_authorizations WHERE tenant_id=$1',[tenantId]);
  for(const a of normalized) await c.query('INSERT INTO broker_authorizations(tenant_id,authorization_id,"authorization") VALUES($1,$2,$3)',[tenantId,a.id,JSON.stringify(a)]);
  return stored();
}
export async function readPortfolio(c:PoolClient,tenantId:string) {
  const {rows}=await c.query<ScannerAccount>('SELECT account_id,account,balances,positions,synced_at FROM broker_portfolios WHERE tenant_id=$1 ORDER BY account_id',[tenantId]);
  const registered=rows.length>0 || (await c.query<{registered:boolean}>(
    `SELECT EXISTS(${savedUser}) AS registered`,[tenantId])).rows[0]?.registered===true;
  return {connected:rows.length>0,syncAvailable:registered,accounts:rows,
    ...(rows.length ? {usd:syncedUsd(rows)} : {})};
}
export const disconnected={connected:false,accounts:[],positions:[],netLiquidity:0,cash:0,syncedAt:null};
/** GET broker/status, broker/portfolio and broker/accounts: one summary of this workspace's own link. */
export async function brokerSummary(c:PoolClient,tenantId:string) {
  const {connected,syncAvailable,accounts,usd}=await readPortfolio(c,tenantId);
  if(!connected) return {...disconnected,...(syncAvailable ? {status:'pending'} : {})};
  const cash=accounts.flatMap(a=>a.balances ?? []).filter(b=>b.currency==='USD' && b.cash!=null).map(b=>Number(b.cash));
  return {connected,status:'connected',accounts:accounts.map(a=>({id:a.account_id,...a.account,syncedAt:a.synced_at})),
    positions:accounts.flatMap(a=>(a.positions ?? []).map(p=>({accountId:a.account_id,...p}))),
    netLiquidity:usd?.netLiquidity ?? null,cash:cash.length ? cash.reduce((sum,n)=>sum+n,0) : null,syncedAt:usd?.syncedAt ?? null};
}
export function normalizePosition(position:{instrument:Record<string,unknown>;units?:string|null;price?:string|null;cost_basis?:string|null;currency?:string|null}) {
  const i=position.instrument;
  const underlying=i.underlying as {symbol?:string}|undefined;
  const quantity=typeof position.units==='string'&&position.units.trim()&&Number.isFinite(Number(position.units))
    ? position.units:null;
  const price=typeof position.price==='string'?position.price.trim():'';
  const reportedMultiplier=Number(i.multiplier);
  const multiplier=i.kind==='option'&&Number.isFinite(reportedMultiplier)&&reportedMultiplier>0?reportedMultiplier:null;
  const valueMultiplier=i.kind==='option'?multiplier??100:1;
  const pricedValue=quantity && price && Number(price)>=0
    ? Number(quantity)*Number(price)*valueMultiplier : NaN;
  const value=Number.isFinite(pricedValue)?String(pricedValue):null;
  return {kind:i.kind,symbol:i.symbol,ticker:underlying?.symbol ?? i.symbol,
    strike:i.kind==='option'?i.strike_price:null,expiration:i.kind==='option'?i.expiration_date:null,
    putCall:i.kind==='option'?i.option_type:null,quantity,averageCost:position.cost_basis ?? null,
    multiplier,
    marketValue:value,currency:position.currency ?? null};
}
function normalizeBalances(data: AccountBalancesV2Response | null | undefined) {
  if (!data) return [];
  const cash = data.cash ?? [];
  const buyingPower = data.buying_power ?? [];
  const loans = data.margin?.loan_balances;
  const netValue = data.net_value;
  const currencies = new Set([
    ...cash.map(balance => balance.currency), ...buyingPower.map(balance => balance.currency),
    ...(loans ?? []).map(balance => balance.currency), ...(netValue ? [netValue.currency] : []),
  ]);
  return [...currencies].map(currency => ({
    currency: currency ?? null,
    cash: cash.find(balance => balance.currency === currency)?.amount ?? null,
    buyingPower: buyingPower.find(balance => balance.currency === currency)?.amount ?? null,
    netValue: netValue?.currency === currency ? netValue?.amount ?? null : null,
    marginDebit: loans?.find(balance => balance.currency === currency)?.amount ??
      (loans || data.cash_or_margin === 'cash' ? '0' : null),
  }));
}
export async function syncBroker(c:PoolClient,tenantId:string,client=snaptradeClient()) {
  await lockBrokerSync(c,tenantId);
  const auth=await credentials(c,tenantId,false,client);
  if(!auth) throw Object.assign(new BrokerUnavailable('Brokerage link not found. Reconnect your brokerage to resume syncing.'),{reconnect:true});
  try {
    return await pullAccounts(c,tenantId,client,auth);
  } catch(error) {
    if(staleSnapTradeUser(error)) throw Object.assign(new BrokerUnavailable('SnapTrade no longer recognizes this brokerage link. Reconnect to resume syncing.'),{reconnect:true});
    if(error instanceof BrokerUnavailable && (error.status===401 || error.status===403 || /disabled/i.test(error.detail ?? '') || noAccounts(error))) {
      const disabled=await disabledLink(client,auth).catch(()=>null);
      if(disabled || /disabled/i.test(error.detail ?? '')) throw Object.assign(
        new BrokerUnavailable('SnapTrade authorization disabled. Reconnect your brokerage to resume syncing.'),{reconnect:true});
    }
    throw error;
  }
}

const NO_ACCOUNTS='No investment accounts returned by SnapTrade. Check the brokerage connection.';
// A disabled link often surfaces as an empty account list rather than a 401.
const noAccounts=(error:BrokerUnavailable)=>error.message===NO_ACCOUNTS;

/**
 * Provisional journal rows for holdings that changed since an earlier sync on the same New York trading date.
 * SnapTrade transaction history lags about a day; the official fill later replaces each row (settleProvisional).
 * Older snapshots are skipped: their changes may already have official fills, which would double-count.
 * shortcut: a second change to one ticker on the same day replaces the first row's text; merge rows if users trade a ticker repeatedly intraday.
 */
async function journalHoldingChanges(c:PoolClient,tenantId:string,previous:Map<string,{positions:SyncedPosition[];synced_at:Date|string}>,
  snapshots:{id:string;positions:SyncedPosition[]}[],now=Date.now()) {
  const today=marketDate(now);
  await c.query('SAVEPOINT holdings_journal');
  try {
    for(const s of snapshots) {
      const before=previous.get(s.id);
      if(!before||marketDate(new Date(before.synced_at).getTime())!==today) continue;
      for(const entry of positionChangeEntries(s.id,before.positions,s.positions,today)) {
        // The official fill already arrived (same-day history): never add a second row for it.
        const {rows}=await c.query(`SELECT 1 FROM journal WHERE user_id=$1 AND ticker=$2 AND traded_on=$3 AND source='broker'
          AND source_ref LIKE $4 LIMIT 1`,[tenantId,entry.trade.ticker,today,'broker:'+s.id.replace(/[%_\\]/g,'\\$&')+':%']);
        if(!rows.length) await upsertAutoJournal(c,tenantId,entry);
      }
    }
    await c.query('RELEASE SAVEPOINT holdings_journal');
  } catch(error) {
    // Journaling is best effort: the holdings sync itself must still commit.
    await c.query('ROLLBACK TO SAVEPOINT holdings_journal');
    logBrokerError('journal.holdings',error);
  }
}

async function pullAccounts(c:PoolClient,tenantId:string,client:ReturnType<typeof snaptradeClient>,auth:{userId:string;userSecret:string}) {
  const {data}=await sdkCall('listAllUserAccounts',()=>client.accountInformation.listAllUserAccounts(auth,requestOptions),[auth.userSecret]);
  if(!Array.isArray(data?.results) || data.results.some(account=>!account?.kind)) {
    throw new BrokerUnavailable('Brokerage account list is unavailable');
  }
  const accounts=data.results;
  const snapshots=[];
  const accountIds=new Set<string>();
  for(const account of accounts) {
    if(account.kind!=='investment') continue;
    if(!account.id || accountIds.has(account.id)) throw new BrokerUnavailable('Invalid broker account list');
    accountIds.add(account.id);
    const [balances,positions]=await Promise.all([
      sdkCall('getAccountBalancesV2',()=>client.accountInformation.getAccountBalancesV2({...auth,accountId:account.id!},requestOptions),[auth.userSecret]),
      sdkCall('getAllAccountPositions',()=>client.accountInformation.getAllAccountPositions({...auth,accountId:account.id!},requestOptions),[auth.userSecret])
    ]);
    const rawPositions=positions.data?.results;
    const positionsComplete=Array.isArray(rawPositions) && rawPositions.every(p=>p?.instrument);
    if(!balances.data || !positionsComplete) throw new BrokerUnavailable('Broker balances or positions still pending. Try syncing again later.');
    snapshots.push({id:account.id,account:{id:account.id,name:account.display_name ?? '',number:account.masked_account_number ?? '',
      dataFreshness:{balancesAsOf:balances.data?.data_freshness?.as_of ?? null,
        positionsAsOf:positions.data.data_freshness?.as_of ?? null}},
      balances:normalizeBalances(balances.data),
      positions:rawPositions.map(p=>normalizePosition(p))});
  }
  if(!snapshots.length) throw new BrokerUnavailable(NO_ACCOUNTS);
  const previous=new Map((await c.query<{account_id:string;positions:SyncedPosition[];synced_at:Date|string}>(
    'SELECT account_id,positions,synced_at FROM broker_portfolios WHERE tenant_id=$1',[tenantId])).rows.map(row=>[row.account_id,row]));
  for(const s of snapshots) await c.query(`INSERT INTO broker_portfolios(tenant_id,account_id,account,balances,positions)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,account_id) DO UPDATE SET
    account=EXCLUDED.account,balances=EXCLUDED.balances,positions=EXCLUDED.positions,synced_at=EXCLUDED.synced_at`,
    [tenantId,s.id,JSON.stringify(s.account),JSON.stringify(s.balances),JSON.stringify(s.positions)]);
  await c.query('DELETE FROM broker_portfolios WHERE tenant_id=$1 AND NOT (account_id=ANY($2::text[]))',
    [tenantId,[...accountIds]]);
  await c.query(`UPDATE user_broker_connections SET status='connected',connected_at=COALESCE(connected_at,now()),last_synced_at=now()
    WHERE user_id=$1 AND status<>'disconnected'`,[tenantId]);
  await journalHoldingChanges(c,tenantId,previous,snapshots);
  return readPortfolio(c,tenantId);
}

export async function readAccountTransactions(client:ReturnType<typeof snaptradeClient>,
  auth:{userId:string;userSecret:string},accountId:string):Promise<Activity[]> {
  const limit=1000;
  const activities:Activity[]=[];
  const seen=new Set<string>();
  const type='BUY,SELL,OPTIONASSIGNMENT,OPTIONEXPIRATION,OPTIONEXERCISE';
  while(true) {
    const offset=activities.length;
    if(offset>=20_000) throw new BrokerUnavailable('Brokerage transaction history is too long to import'); // SEC-13
    const {data}=await sdkCall('getAccountTransactions',()=>client.accountInformation.getAccountTransactions({
      ...auth,accountId,type,limit,offset,
    },requestOptions),[auth.userSecret]);
    if(!Array.isArray(data?.data)) throw new BrokerUnavailable('Brokerage transaction history is unavailable');
    if(data.pagination?.offset!=null && data.pagination.offset!==offset) {
      throw new BrokerUnavailable('Brokerage transaction history is incomplete');
    }
    const pageIds=new Set(data.data.flatMap(row=>row?.transaction_id?[row.transaction_id]:[]));
    if([...pageIds].some(id=>seen.has(id))) throw new BrokerUnavailable('Brokerage transaction history changed during import');
    for(const id of pageIds) seen.add(id);
    activities.push(...data.data);
    const total=data.pagination?.total;
    const pageSize=data.pagination?.limit??limit;
    if(total==null ? data.data.length<pageSize : Number.isSafeInteger(total)&&activities.length===total) return activities;
    if((total!=null && (!Number.isSafeInteger(total)||activities.length>total)) ||
       (total==null && data.pagination?.offset==null)) {
      throw new BrokerUnavailable('Brokerage transaction history is incomplete');
    }
    if(!data.data.length) throw new BrokerUnavailable('Brokerage transaction history is incomplete');
  }
}

export async function marketQuotes(c:PoolClient,tenantId:string,symbols:string,client=snaptradeClient(),signal?:AbortSignal) {
  const tickers=[...new Set(symbols.toUpperCase().split(',').map(s=>s.trim()).filter(Boolean))];
  if(!tickers.length||tickers.length>10||tickers.some(s=>!/^[A-Z][A-Z0-9.\-]{0,14}$/.test(s)))throw new ValidationError('Provide 1 to 10 ticker symbols');
  const auth=await credentials(c,tenantId,false,client);
  const portfolio=await readPortfolio(c,tenantId);
  const account=portfolio.accounts[0];
  if(!auth||!account)return {quotes:[],available:false,reason:'Connect and sync a brokerage first'};
  signal?.throwIfAborted();
  const {data}=await sdkCall('getUserAccountQuotes',()=>client.trading.getUserAccountQuotes({
    ...auth,accountId:account.account_id,symbols:tickers.join(','),useTicker:true
  },signal?{...requestOptions,signal}:requestOptions),[auth.userSecret]);
  const quotes=(data ?? []).map(q=>({ticker:q.symbol?.symbol ?? '',last:q.last_trade_price ?? null,bid:q.bid_price ?? null,ask:q.ask_price ?? null}));
  const prices=Object.fromEntries(quotes.filter(q=>q.last!==null).map(q=>[q.ticker,q.last!]));
  return {quotes,analysis:analyzePortfolio(portfolio.accounts,prices,Date.now()),available:true,retrievedAt:new Date().toISOString()};
}
