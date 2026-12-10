import {analyzePortfolio} from './strategyScanner.ts';
import type {ScannerAccount} from './strategyScanner.ts';
import {Snaptrade, SnaptradeAuth} from 'snaptrade-typescript-sdk';
import type {AccountBalancesV2Response,Activity} from 'snaptrade-typescript-sdk';
import type {PoolClient} from 'pg';
import {hash,seal,token,unseal} from '../security.ts';
import type {CredentialEnvelope} from '../types.ts';

export class BrokerUnavailable extends Error {}

function safeMessage(value:unknown,secrets:readonly string[]=[]):string|undefined {
  if(typeof value!=='string') return undefined;
  let message=value.replace(/https?:\/\/[^\s]+/gi,'[URL redacted]');
  for(const [name,secret] of Object.entries(process.env)) {
    if(secret && secret.length>=4 && /KEY|SECRET|TOKEN|DATABASE_URL|CLIENT_ID/i.test(name)) message=message.split(secret).join('[redacted]');
  }
  for(const secret of secrets) if(secret) message=message.split(secret).join('[redacted]');
  return message.replace(/((?:userSecret|consumerKey|authorization|password|token)["']?\s*[:=]\s*)[^,\s}]+/gi,'$1[redacted]').slice(0,1000);
}
export function logBrokerError(operation:string,error:unknown,secrets:readonly string[]=[] ) {
  const e=error as {message?:unknown;code?:unknown;status?:unknown;response?:{status?:unknown;data?:unknown}};
  const body=e?.response?.data;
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
  catch(error){logBrokerError(operation,error,secrets);throw error;}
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
export async function snaptradeReady() {
  if(!process.env.SNAPTRADE_CLIENT_ID?.trim() || !process.env.SNAPTRADE_CONSUMER_KEY?.trim()) return false;
  const client=snaptradeClient();
  const {data}=await client.referenceData.listAllBrokerages({timeout:4000,maxRedirects:0});
  return Array.isArray(data);
}
export function brokerUserId(tenantId:string) {return 'ol_'+hash(tenantId);}
export async function credentials(c:PoolClient,tenantId:string,create:boolean,client= snaptradeClient()) {
  const key=encryptionKey();
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['snaptrade:'+tenantId]);
  const {rows:[saved]}=await c.query('SELECT user_id,secret FROM broker_users WHERE tenant_id=$1',[tenantId]);
  if(saved) return {userId:String(saved.user_id),userSecret:unseal(saved.secret as CredentialEnvelope,tenantId,'snaptrade',{'1':key})};
  if(!create) return null;
  const userId=brokerUserId(tenantId);
  const {data}=await sdkCall('registerSnapTradeUser',()=>client.authentication.registerSnapTradeUser({userId}));
  if(!data.userSecret) throw new BrokerUnavailable('Broker registration failed');
  const secret=seal(data.userSecret,tenantId,'snaptrade','1',key);
  try {
    await c.query('INSERT INTO broker_users(tenant_id,user_id,secret) VALUES($1,$2,$3)',[tenantId,userId,JSON.stringify(secret)]);
  } catch (persistenceError) {
    logBrokerError('credentials.persist',persistenceError);
    try {
      await sdkCall('deleteSnapTradeUser.cleanup',()=>client.authentication.deleteSnapTradeUser({userId}));
    } catch {
      // Cleanup is best effort. Preserve the original persistence failure.
    }
    throw persistenceError;
  }
  return {userId,userSecret:data.userSecret};
}
export async function connectBroker(c:PoolClient,tenantId:string,client=snaptradeClient()) {
  const origin=process.env.APP_ORIGIN;
  let validOrigin=false;
  try {validOrigin=!!origin && new URL(origin).protocol==='https:';} catch {}
  if(!validOrigin) configurationFailure('Broker integration not configured','APP_ORIGIN is missing or is not a valid HTTPS URL');
  const auth=await credentials(c,tenantId,true,client);
  const {data}=await sdkCall('loginSnapTradeUser',()=>client.authentication.loginSnapTradeUser({...auth!,connectionType:'read',customRedirect:origin+'/?broker=connected'}),[auth!.userSecret]);
  if(!('redirectURI' in data) || typeof data.redirectURI!=='string' || new URL(data.redirectURI).protocol!=='https:') throw new BrokerUnavailable('Broker portal unavailable');
  return {redirectUri:data.redirectURI,status:'pending_connection'};
}
export async function listBrokers(c:PoolClient,tenantId:string) {
  const stored=async()=>({authorizations:(await c.query('SELECT "authorization" FROM broker_authorizations WHERE tenant_id=$1',[tenantId])).rows.map(r=>r.authorization),
    ...(await readPortfolio(c,tenantId))});
  if(!process.env.SNAPTRADE_CLIENT_ID || !process.env.SNAPTRADE_CONSUMER_KEY) return stored();
  const client=snaptradeClient();
  const auth=await credentials(c,tenantId,false,client);
  if(!auth) return stored();
  let authorizations;
  try {authorizations=(await sdkCall('listBrokerageAuthorizations',()=>client.connections.listBrokerageAuthorizations(auth),[auth.userSecret])).data;}
  catch {return stored();}
  const normalized=authorizations.map(a=>({id:a.id,brokerage:a.brokerage,disabled:a.disabled}));
  await c.query('DELETE FROM broker_authorizations WHERE tenant_id=$1',[tenantId]);
  for(const a of normalized) await c.query('INSERT INTO broker_authorizations(tenant_id,authorization_id,"authorization") VALUES($1,$2,$3)',[tenantId,a.id,JSON.stringify(a)]);
  return stored();
}
export async function readPortfolio(c:PoolClient,tenantId:string) {
  const {rows}=await c.query<ScannerAccount>('SELECT account_id,account,balances,positions,synced_at FROM broker_portfolios WHERE tenant_id=$1 ORDER BY account_id',[tenantId]);
  return {connected:rows.length>0,accounts:rows};
}
export function normalizePosition(position:{instrument:Record<string,unknown>;units?:string|null;price?:string|null;cost_basis?:string|null;currency?:string|null}) {
  const i=position.instrument;
  const underlying=i.underlying as {symbol?:string}|undefined;
  const quantity=position.units ?? null, price=position.price ?? null;
  const reportedMultiplier=Number(i.multiplier);
  const multiplier=i.kind==='option'&&Number.isFinite(reportedMultiplier)&&reportedMultiplier>0?reportedMultiplier:null;
  const valueMultiplier=i.kind==='option'?multiplier??100:1;
  const value=quantity!==null && price!==null && Number.isFinite(Number(quantity)*Number(price)*valueMultiplier)
    ? String(Number(quantity)*Number(price)*valueMultiplier):null;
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
  const auth=await credentials(c,tenantId,false,client);
  if(!auth) return {connected:false,accounts:[]};
  const {data}=await sdkCall('listAllUserAccounts',()=>client.accountInformation.listAllUserAccounts(auth),[auth.userSecret]);
  const accounts=data?.results ?? [];
  const snapshots=[];
  for(const account of accounts) {
    if(account.kind!=='investment') continue;
    if(!account.id) throw new BrokerUnavailable('Invalid broker account');
    const [balances,positions]=await Promise.all([
      sdkCall('getAccountBalancesV2',()=>client.accountInformation.getAccountBalancesV2({...auth,accountId:account.id!}),[auth.userSecret]),
      sdkCall('getAllAccountPositions',()=>client.accountInformation.getAllAccountPositions({...auth,accountId:account.id!}),[auth.userSecret])
    ]);
    const rawPositions=positions.data?.results;
    const positionsComplete=Array.isArray(rawPositions) && rawPositions.every(p=>p?.instrument);
    snapshots.push({id:account.id,account:{id:account.id,name:account.display_name ?? '',number:account.masked_account_number ?? '',
      dataFreshness:{balancesAsOf:balances.data?.data_freshness?.as_of ?? null,
        positionsAsOf:positionsComplete?positions.data.data_freshness?.as_of ?? null:null}},
      balances:normalizeBalances(balances.data),
      positions:(rawPositions ?? []).filter(p=>p?.instrument).map(p=>normalizePosition(p))});
  }
  await c.query('DELETE FROM broker_portfolios WHERE tenant_id=$1',[tenantId]);
  for(const s of snapshots) await c.query('INSERT INTO broker_portfolios(tenant_id,account_id,account,balances,positions) VALUES($1,$2,$3,$4,$5)',
    [tenantId,s.id,JSON.stringify(s.account),JSON.stringify(s.balances),JSON.stringify(s.positions)]);
  return readPortfolio(c,tenantId);
}

export async function readAccountTransactions(client:ReturnType<typeof snaptradeClient>,
  auth:{userId:string;userSecret:string},accountId:string):Promise<Activity[]> {
  const limit=1000;
  const activities:Activity[]=[];
  const type='BUY,SELL,OPTIONASSIGNMENT,OPTIONEXPIRATION,OPTIONEXERCISE';
  while(true) {
    const {data}=await sdkCall('getAccountTransactions',()=>client.accountInformation.getAccountTransactions({
      ...auth,accountId,type,limit,offset:activities.length,
    }),[auth.userSecret]);
    if(!Array.isArray(data?.data)) throw new BrokerUnavailable('Brokerage transaction history is unavailable');
    activities.push(...data.data);
    const total=data.pagination?.total;
    const pageSize=data.pagination?.limit||limit;
    if(typeof total!=='number' ? data.data.length<pageSize : activities.length>=total) return activities;
    if(!data.data.length) throw new BrokerUnavailable('Brokerage transaction history is incomplete');
  }
}

export async function marketQuotes(c:PoolClient,tenantId:string,symbols:string,client=snaptradeClient()) {
  const tickers=[...new Set(symbols.toUpperCase().split(',').map(s=>s.trim()).filter(Boolean))];
  if(!tickers.length||tickers.length>10||tickers.some(s=>!/^[A-Z][A-Z0-9.\-]{0,14}$/.test(s)))throw new Error('Provide 1 to 10 ticker symbols');
  const auth=await credentials(c,tenantId,false,client);
  const portfolio=await readPortfolio(c,tenantId);
  const account=portfolio.accounts[0];
  if(!auth||!account)return {quotes:[],available:false,reason:'Connect and sync a brokerage first'};
  const {data}=await sdkCall('getUserAccountQuotes',()=>client.trading.getUserAccountQuotes({
    ...auth,accountId:account.account_id,symbols:tickers.join(','),useTicker:true
  }),[auth.userSecret]);
  const quotes=(data ?? []).map(q=>({ticker:q.symbol?.symbol ?? '',last:q.last_trade_price ?? null,bid:q.bid_price ?? null,ask:q.ask_price ?? null}));
  const prices=Object.fromEntries(quotes.filter(q=>q.last!==null).map(q=>[q.ticker,q.last!]));
  return {quotes,analysis:analyzePortfolio(portfolio.accounts,prices,Date.now()),available:true,retrievedAt:new Date().toISOString()};
}
