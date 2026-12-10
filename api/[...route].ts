import {marketQuotes,connectBroker,syncBroker,readPortfolio,listBrokers,BrokerUnavailable,logBrokerError} from '../src/services/snaptrade.ts';
import {createOptionChainProvider,OptionChainUnavailable} from '../src/services/optionChainProvider.ts';
import {scanPortfolio,scannerTemplates,syncedUnderlyingQuote} from '../src/services/strategyScanner.ts';
import {brokers} from '../src/services/brokers.ts';
import {strategies} from '../src/services/strategies.ts';
import {strategyTemplatePath,strategyTemplates} from '../src/services/strategyTemplates.ts';
import {calculatePayoff,PayoffInputError} from '../src/services/payoffEngine.ts';
import {portfolio} from '../src/services/portfolio.ts';
import {journal,journalEntryRoute,tradeJournal} from '../src/services/journal.ts';
import {alertRoute,alertMarketQuotes,checkAlerts,createAlert,listAlerts,updateAlert} from '../src/services/alerts.ts';
import {simulateBacktest} from '../src/services/backtester.ts';
import {opportunities} from '../src/services/opportunities.ts';
import {orders} from '../src/services/orders.ts';
import {portfolioAnalysis} from '../src/services/portfolioAnalysis.ts';
import {readWheelLedger,refreshWheelLedger,updateWheelTracking} from '../src/services/wheelLedger.ts';
import {tradeProposalRoute,tradeProposals} from '../src/services/tradeProposals.ts';
import {tenant} from '../src/db.ts';
import {identity,login,logout,InvalidExchange} from '../src/auth.ts';
import {edgeLimit,windowLimit,Throttled,clientIP,failureLimit} from '../src/rate-limit.ts';
import {hash,ValidationError} from '../src/security.ts';
import {canRead} from '../src/risk.ts';
import type {IncomingMessage,ServerResponse} from 'node:http';
type Req=IncomingMessage & {body?:unknown;query?:Record<string,string|string[]>};
export default async function handler(req:Req,res:ServerResponse){
res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');
const send=(status:number,data:unknown)=>{res.statusCode=status;res.end(JSON.stringify(data));};
const path=new URL(req.url??'/', 'http://localhost').pathname.replace(/^\/api\//,'');
const method=req.method??'';
const templatePath=strategyTemplatePath(path);
const tradePath=tradeProposalRoute(path);
const journalPath=journalEntryRoute(path);
const alertsPath=alertRoute(path);
const allow:readonly string[]=alertsPath?.allow??journalPath?.allow??tradePath?.allow??templatePath?.allow??
 (path==='wheel'?['GET','POST','PATCH']:path==='strategies/payoff'||path==='backtest'?['POST']:['GET','POST']);
const cookie=(req.headers.cookie??'').match(/(?:^|;\s*)__Host-ol=([A-Za-z0-9_-]{43})(?=;|$)/)?.[1]??'';
try{
if(!allow.includes(method)){res.setHeader('Allow',allow.join(', '));return send(405,{error:'Method not allowed'});}
if(method!=='GET'&&(!process.env.APP_ORIGIN||req.headers.origin!==process.env.APP_ORIGIN||String(req.headers['content-type']).split(';')[0].trim().toLowerCase()!=='application/json'))return send(403,{error:'Forbidden'});
const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body??{});
if(Buffer.byteLength(raw)>(path==='backtest'?1024*1024:32768))return send(413,{error:'Body too large'});
let b:Record<string,unknown>;try{b=JSON.parse(raw);if(!b||typeof b!=='object'||Array.isArray(b))throw Error();}catch{return send(400,{error:'Invalid body'});}
if(path.startsWith('auth/'))await edgeLimit(req.headers);
if(path==='auth/config'&&method==='GET'){const {OIDC_CLIENT_ID:clientId,OIDC_ISSUER:issuer,OIDC_AUDIENCE:audience}=process.env;return send(200,clientId?{configured:true,issuer:issuer??'',audience:audience??'',clientId}:{configured:false});}
if(path==='auth/session'&&method==='POST'){const ip=clientIP(req.headers);await failureLimit('invalid-ip',ip);const bearer=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];try{if(!bearer||bearer.length>8192)throw new InvalidExchange('Token required');const secret=await login(bearer);res.setHeader('Set-Cookie',`__Host-ol=${secret}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=28800`);return send(200,{authenticated:true});}catch(e){if(!(e instanceof InvalidExchange))throw e;console.warn(JSON.stringify({event:'auth_exchange_failed'}));await failureLimit('invalid-ip',ip,true);return send(401,{error:'Authentication failed'});}}
const u=await identity(cookie);if(!u||!canRead(u.role))return send(401,{error:'Authentication required'});await windowLimit('session-user',u.id,60,60000);
if(path==='auth/logout'&&method==='POST'){await logout(cookie);res.setHeader('Set-Cookie','__Host-ol=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');return send(200,{authenticated:false});}if(path==='auth/session'&&method==='GET')return send(200,{user:u});
if(path==='risk/status'&&method==='GET')return send(200,{executionEnabled:false,paperConfirmationEnabled:true,reason:'Live execution is unavailable.'});
if(journalPath||alertsPath||path==='backtest'){
 try{
  if(path==='backtest')return send(200,{data:simulateBacktest(b)});
  const data=await tenant(hash(cookie),async c=>{
   if(journalPath)return tradeJournal(c,u.id,method,journalPath.id,b);
   if(alertsPath?.action==='rule')return updateAlert(c,u.id,alertsPath.id,method,b);
   if(alertsPath?.action==='check')return checkAlerts(c,u.id,tickers=>alertMarketQuotes(c,u.id,tickers));
   return method==='GET'?listAlerts(c,u.id):createAlert(c,u.id,b);
  });
  const status=method==='POST'&&alertsPath?.action!=='check'?201:200;
  return data===null?send(404,{error:'Record not found'}):send(status,{data});
 }catch(error){
  if(error instanceof ValidationError)return send(400,{error:error.message});
  throw error;
 }
}
if(tradePath){
 const sessionHash=hash(cookie);
 try{
  const {status,body}=await tenant(sessionHash,c=>tradeProposals(c,u.id,sessionHash,tradePath,method,b));
  return send(status,body);
 }catch(error){
  if(error instanceof ValidationError)return send(400,{error:error.message});
  throw error;
 }
}
if(path==='wheel'){
 const sessionHash=hash(cookie);
 try{
  if(method==='GET')return send(200,{data:await tenant(sessionHash,c=>readWheelLedger(c,u.id))});
  if(method==='POST'){
   const data=await tenant(sessionHash,c=>refreshWheelLedger(c,u.id));
   return data===null?send(409,{error:'Sync a brokerage account before refreshing the Wheel ledger.'}):send(200,{data});
  }
  const data=await tenant(sessionHash,c=>updateWheelTracking(c,u.id,b));
  return data===null?send(404,{error:'Wheel cycle not found'}):send(200,{data});
 }catch(error){
  if(error instanceof ValidationError)return send(400,{error:error.message});
  throw error;
 }
}
if(templatePath||path==='strategies/payoff'){
 try{
  if(!templatePath)return send(200,{data:calculatePayoff(b)});
  const data=await tenant(hash(cookie),c=>strategyTemplates(c,u.id,method,templatePath.id,b));
  return data===null?send(404,{error:'Template not found'}):send(method==='POST'?201:200,{data});
 }catch(error){
  if(error instanceof ValidationError||error instanceof PayoffInputError)return send(400,{error:error.message});
  throw error;
 }
}
if(path==='analysis/portfolio'){
 if(method!=='POST'){res.setHeader('Allow','POST');return send(405,{error:'Method not allowed'});}
 if(req.body==null || Object.keys(b).length || new URL(req.url??'/', 'http://localhost').search)
  return send(400,{error:'Send an empty JSON object with no query parameters.'});
 const analysis=await portfolioAnalysis(hash(cookie));
 return analysis?send(201,analysis):send(409,{error:'Sync a brokerage account before running portfolio analysis.'});
}
if(path==='market/quotes'&&method==='GET')return send(200,await tenant(hash(cookie),c=>marketQuotes(c,u.id,new URL(req.url??'/', 'http://localhost').searchParams.get('symbols')??'')));
if(path.startsWith('market/options/')&&method==='GET'){
 const symbol=path.slice('market/options/'.length).toUpperCase();
 const params=new URL(req.url??'/', 'http://localhost').searchParams;
 const requestedTemplate=params.get('template')??scannerTemplates[0];
 const template=scannerTemplates.find(value=>value===requestedTemplate);
 const kind=params.get('kind')??'all';
 if(!/^[A-Z][A-Z0-9.\-]{0,14}$/.test(symbol)||!template||(kind!=='all'&&kind!=='CALL'&&kind!=='PUT')){
  return send(400,{error:'Provide a valid ticker, scanner template, and option type.'});
 }
 const sessionHash=hash(cookie);
 const {accounts}=await tenant(sessionHash,c=>readPortfolio(c,u.id));
 try{
  const provider=createOptionChainProvider(process.env,{referenceQuote:async ticker=>{
   const synced=syncedUnderlyingQuote(accounts,ticker);
   if(synced||!accounts.length)return synced;
   try{
    const result=await tenant(sessionHash,c=>marketQuotes(c,u.id,ticker));
    const quote=result.quotes.find(q=>q.ticker.toUpperCase()===ticker);
    if(quote?.last==null||quote.last<=0)return null;
    return {price:quote.last,bid:quote.bid,ask:quote.ask,source:'SnapTrade brokerage quote',asOf:null};
   }catch(error){
    logBrokerError('scanner.referenceQuote',error);
    return null;
   }
  }});
  const now=Date.now();
  const chain=await provider.getChain(symbol,now);
  return send(200,{...chain,...scanPortfolio(chain,accounts,template,kind,now),template,kind,
   retrievedAt:new Date(now).toISOString()});
 }catch(error){
  if(error instanceof OptionChainUnavailable)return send(503,{error:error.message});
  throw error;
 }
}
if(path==='orders/submit')return send(409,{error:'Capability not enabled in Phase 2'});
if(path==='brokers/connect'&&method==='POST')return send(200,await tenant(hash(cookie),c=>connectBroker(c,u.id)));
if(path==='brokers/sync'&&method==='POST')return send(200,await tenant(hash(cookie),c=>syncBroker(c,u.id)));
if(path==='brokers'&&method==='GET')return send(200,await tenant(hash(cookie),c=>listBrokers(c,u.id)));
if(path==='portfolio'&&method==='GET')return send(200,await tenant(hash(cookie),c=>readPortfolio(c,u.id)));
const services=new Map([['brokers',brokers],['strategies',strategies],['portfolio',portfolio],['journal',journal],['opportunities',opportunities],['orders',orders]]);const service=services.get(path.split('/')[0]);const result=service?await tenant(hash(cookie),c=>service(c,u,method!,path,b)):null;return result===null?send(404,{error:'Not found'}):send(method==='POST'?201:200,{data:result});}catch(e){if(path==='portfolio'||path==='brokers'||path.startsWith('brokers/'))logBrokerError('http.'+path,e);if(e instanceof BrokerUnavailable)return send(503,{error:e.message});if(e instanceof Throttled){res.setHeader('Retry-After',String(e.retryAfter));console.warn(JSON.stringify({event:'rate_limited',scope:e.scope,retryAfter:e.retryAfter}));return send(429,{error:'Too many requests',retryAfter:e.retryAfter});}const code=(e as {code?:string}).code;return send(e instanceof ValidationError||code==='23503'||code==='23514'?400:503,{error:'Request rejected or service unavailable'});}}
