import {marketQuotes,optionChainAvailability,connectBroker,syncBroker,readPortfolio,listBrokers,BrokerUnavailable,logBrokerError} from '../src/services/snaptrade.ts';
import {brokers} from '../src/services/brokers.ts';
import {strategies} from '../src/services/strategies.ts';
import {portfolio} from '../src/services/portfolio.ts';
import {journal} from '../src/services/journal.ts';
import {opportunities} from '../src/services/opportunities.ts';
import {orders} from '../src/services/orders.ts';
import {tenant} from '../src/db.ts';
import {identity,login,logout,InvalidExchange} from '../src/auth.ts';
import {edgeLimit,windowLimit,Throttled,clientIP,failureLimit} from '../src/rate-limit.ts';
import {hash,ValidationError} from '../src/security.ts';
import {canRead} from '../src/risk.ts';
import type {IncomingMessage,ServerResponse} from 'node:http';
type Req=IncomingMessage & {body?:unknown;query?:Record<string,string|string[]>};
export default async function handler(req:Req,res:ServerResponse){res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');const send=(status:number,data:unknown)=>{res.statusCode=status;res.end(JSON.stringify(data));};const path=new URL(req.url??'/', 'http://localhost').pathname.replace(/^\/api\//,'');const method=req.method;const cookie=(req.headers.cookie??'').match(/(?:^|;\s*)__Host-ol=([A-Za-z0-9_-]{43})(?=;|$)/)?.[1]??'';try{if(!['GET','POST'].includes(method??''))return send(405,{error:'Method not allowed'});if(method==='POST'&&(!process.env.APP_ORIGIN||req.headers.origin!==process.env.APP_ORIGIN||String(req.headers['content-type']).split(';')[0].trim().toLowerCase()!=='application/json'))return send(403,{error:'Forbidden'});const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body??{});if(Buffer.byteLength(raw)>32768)return send(413,{error:'Body too large'});let b:Record<string,unknown>;try{b=JSON.parse(raw);if(!b||typeof b!=='object'||Array.isArray(b))throw Error();}catch{return send(400,{error:'Invalid body'});}
if(path.startsWith('auth/'))await edgeLimit(req.headers);
if(path==='auth/config'&&method==='GET'){const {OIDC_CLIENT_ID:clientId,OIDC_ISSUER:issuer,OIDC_AUDIENCE:audience}=process.env;return send(200,clientId?{configured:true,issuer:issuer??'',audience:audience??'',clientId}:{configured:false});}
if(path==='auth/session'&&method==='POST'){const ip=clientIP(req.headers);await failureLimit('invalid-ip',ip);const bearer=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];try{if(!bearer||bearer.length>8192)throw new InvalidExchange('Token required');const secret=await login(bearer);res.setHeader('Set-Cookie',`__Host-ol=${secret}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=28800`);return send(200,{authenticated:true});}catch(e){if(!(e instanceof InvalidExchange))throw e;console.warn(JSON.stringify({event:'auth_exchange_failed'}));await failureLimit('invalid-ip',ip,true);return send(401,{error:'Authentication failed'});}}
const u=await identity(cookie);if(!u||!canRead(u.role))return send(401,{error:'Authentication required'});await windowLimit('session-user',u.id,60,60000);
if(path==='auth/logout'&&method==='POST'){await logout(cookie);res.setHeader('Set-Cookie','__Host-ol=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');return send(200,{authenticated:false});}if(path==='auth/session'&&method==='GET')return send(200,{user:u});
if(path==='risk/status'&&method==='GET')return send(200,{executionEnabled:false,reason:'Phase 2: no execution engine'});
if(path==='market/quotes'&&method==='GET')return send(200,await tenant(hash(cookie),c=>marketQuotes(c,u.id,new URL(req.url??'/', 'http://localhost').searchParams.get('symbols')??'')));
if(path.startsWith('market/options/')&&method==='GET')return send(200,optionChainAvailability(path.slice('market/options/'.length)));
if(path==='orders/submit')return send(409,{error:'Capability not enabled in Phase 2'});
if(path==='brokers/connect'&&method==='POST')return send(200,await tenant(hash(cookie),c=>connectBroker(c,u.id)));
if(path==='brokers/sync'&&method==='POST')return send(200,await tenant(hash(cookie),c=>syncBroker(c,u.id)));
if(path==='brokers'&&method==='GET')return send(200,await tenant(hash(cookie),c=>listBrokers(c,u.id)));
if(path==='portfolio'&&method==='GET')return send(200,await tenant(hash(cookie),c=>readPortfolio(c,u.id)));
const services=new Map([['brokers',brokers],['strategies',strategies],['portfolio',portfolio],['journal',journal],['opportunities',opportunities],['orders',orders]]);const service=services.get(path.split('/')[0]);const result=service?await tenant(hash(cookie),c=>service(c,u,method!,path,b)):null;return result===null?send(404,{error:'Not found'}):send(method==='POST'?201:200,{data:result});}catch(e){if(path==='portfolio'||path==='brokers'||path.startsWith('brokers/'))logBrokerError('http.'+path,e);if(e instanceof BrokerUnavailable)return send(503,{error:e.message});if(e instanceof Throttled){res.setHeader('Retry-After',String(e.retryAfter));console.warn(JSON.stringify({event:'rate_limited',scope:e.scope,retryAfter:e.retryAfter}));return send(429,{error:'Too many requests',retryAfter:e.retryAfter});}const code=(e as {code?:string}).code;return send(e instanceof ValidationError||code==='23503'||code==='23514'?400:503,{error:'Request rejected or service unavailable'});}}
