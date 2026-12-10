import type {IncomingMessage,ServerResponse} from 'node:http';
import {apiRoute} from '../src/api-routing.ts';
import {Throttled} from '../src/rate-limit.ts';
import {canRead, RiskBlock} from '../src/risk.ts';
import {hash, ValidationError} from '../src/security.ts';
import {isWorkspacePath, LIVE_EXECUTION_ENABLED, OfflineWorkspace} from '../src/services/workspace.ts';
import type {Identity} from '../src/types.ts';

type Req = IncomingMessage & {body?:unknown;query?:Record<string,string|string[]>};
type Method = 'GET'|'POST'|'PUT';
type Body = Record<string,unknown>;
type Reply = (status:number, data:unknown)=>void;
interface Dependencies {
  origin:()=>string|undefined;
  authenticate:(cookie:string)=>Promise<Identity|null>;
  throttle:(id:string)=>Promise<void>;
  workspace:(id:string)=>OfflineWorkspace;
  legacy:(req:Req,res:ServerResponse,path:string,method:Method,body:Body,session:string,send:Reply)=>Promise<void>;
}

export function createDispatch(deps:Dependencies) {
  return async function dispatch(req:Req,res:ServerResponse) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json');
    const send:Reply = (status,data) => {
      res.statusCode = status;
      res.end(JSON.stringify(data));
    };
    try {
      const route = apiRoute(req);
      if (!route) return send(404,{error:'Not found'});
      const {path,query} = route;
      const {method} = req;
      if (method !== 'GET' && method !== 'POST' && method !== 'PUT') return send(405,{error:'Method not allowed'});
      const origin = deps.origin();
      if (method !== 'GET' && (!origin || req.headers.origin !== origin
        || String(req.headers['content-type']).split(';')[0].trim().toLowerCase() !== 'application/json')) {
        return send(403,{error:'Forbidden'});
      }
      const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
      if (Buffer.byteLength(raw) > 32768) return send(413,{error:'Body too large'});
      let body:Body;
      try {
        const parsed:unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
        body = parsed as Body;
      } catch { return send(400,{error:'Invalid body'}); }

      const cookie = (req.headers.cookie ?? '').match(/(?:^|;\s*)__Host-ol=([A-Za-z0-9_-]{43})(?=;|$)/)?.[1] ?? '';
      if (!isWorkspacePath(path) && path !== 'orders/submit') return await deps.legacy(req,res,path,method,body,cookie,send);
      const user = await deps.authenticate(cookie);
      if (!user || !canRead(user.role)) return send(401,{error:'Authentication required'});
      await deps.throttle(user.id);
      if (path === 'orders/submit' && !LIVE_EXECUTION_ENABLED) return send(409,{error:'Live execution disabled'});
      const result = deps.workspace(user.id).route(method,path,query,body);
      return result ? send(result.status,{data:result.data}) : send(405,{error:'Method not allowed'});
    } catch (error) {
      if (error instanceof Throttled) {
        res.setHeader('Retry-After',String(error.retryAfter));
        return send(429,{error:'Too many requests',retryAfter:error.retryAfter});
      }
      if (error instanceof RiskBlock) {
        return send(error.code.endsWith('not-found') ? 404 : 409,{error:error.code});
      }
      if (error instanceof ValidationError || ['23503','23514'].includes((error as {code?:string})?.code ?? '')) {
        return send(400,{error:'Request rejected'});
      }
      return send(503,{error:'Service unavailable'});
    }
  };
}

const workspaces = new Map<string,OfflineWorkspace>();
export default createDispatch({
  origin:() => process.env.APP_ORIGIN,
  authenticate:async cookie => cookie ? (await import('../src/auth.ts')).identity(cookie) : null,
  throttle:async id => (await import('../src/rate-limit.ts')).windowLimit('session-user',id,60,60000),
  workspace:id => {
    let workspace = workspaces.get(id);
    if (!workspace) {
      workspace = new OfflineWorkspace(id);
      workspaces.set(id,workspace);
    }
    return workspace;
  },
  legacy:async (req,res,path,method,body,cookie,send) => {
    const {edgeLimit,windowLimit,clientIP,failureLimit} = await import('../src/rate-limit.ts');
    if (path.startsWith('auth/')) await edgeLimit(req.headers);
    if (path === 'auth/session' && method === 'POST') {
      const {login,InvalidExchange} = await import('../src/auth.ts');
      const ip = clientIP(req.headers);
      await failureLimit('invalid-ip',ip);
      const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      try {
        if (!bearer || bearer.length > 8192) throw new InvalidExchange('Token required');
        const secret = await login(bearer);
        res.setHeader('Set-Cookie',`__Host-ol=${secret}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=28800`);
        return send(200,{authenticated:true});
      } catch (error) {
        if (!(error instanceof InvalidExchange)) throw error;
        await failureLimit('invalid-ip',ip,true);
        return send(401,{error:'Authentication failed'});
      }
    }
    const user = cookie ? await (await import('../src/auth.ts')).identity(cookie) : null;
    if (!user || !canRead(user.role)) return send(401,{error:'Authentication required'});
    await windowLimit('session-user',user.id,60,60000);
    if (path === 'auth/session' && method === 'GET') return send(200,{user});
    if (path === 'auth/logout' && method === 'POST') {
      await (await import('../src/auth.ts')).logout(cookie);
      res.setHeader('Set-Cookie','__Host-ol=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
      return send(200,{authenticated:false});
    }
    if (path === 'market/quotes' || path === 'brokers/connect') return send(409,{error:'Capability disabled'});
    const services = {
      brokers:() => import('../src/services/brokers.ts').then(m => m.brokers),
      strategies:() => import('../src/services/strategies.ts').then(m => m.strategies),
      portfolio:() => import('../src/services/portfolio.ts').then(m => m.portfolio),
      journal:() => import('../src/services/journal.ts').then(m => m.journal),
      opportunities:() => import('../src/services/opportunities.ts').then(m => m.opportunities),
      orders:() => import('../src/services/orders.ts').then(m => m.orders),
    };
    const group = path.split('/')[0] as keyof typeof services;
    if (!Object.hasOwn(services,group)) return send(404,{error:'Not found'});
    const service = await services[group]();
    const {tenant} = await import('../src/db.ts');
    const result = await tenant(hash(cookie),c => service(c,user,method,path,body));
    return result === null ? send(404,{error:'Not found'}) : send(method === 'POST' ? 201 : 200,{data:result});
  },
});
