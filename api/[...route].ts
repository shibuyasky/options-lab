import {parseStrikeLimit,sliceChain} from '../src/services/strikeWindow.ts';
import {randomUUID} from 'node:crypto';
import {appOrigins} from '../src/services/robinhoodSession.ts';
import {marketQuotes,brokerSummary,connectBroker,credentials,disconnectBroker,disconnected,readPortfolio,listBrokers,BrokerUnavailable,logBrokerError} from '../src/services/snaptrade.ts';
import {createOptionChainProvider,OptionChainUnavailable} from '../src/services/optionChainProvider.ts';
import {marketOverview} from '../src/services/marketOverview.ts';
import {marketDataEngine,publicEnv,publicMarketEngine} from '../src/services/marketDataEngine.ts';
import {scanPortfolio,scannerTemplates,syncedUnderlyingQuote} from '../src/services/strategyScanner.ts';
import {brokers} from '../src/services/brokers.ts';
import {strategies} from '../src/services/strategies.ts';
import {strategyTemplates} from '../src/services/strategyTemplates.ts';
import {calculatePayoff,calculateScenarioPayoff,PayoffInputError} from '../src/services/payoffEngine.ts';
import {portfolio} from '../src/services/portfolio.ts';
import {journal,tradeJournal} from '../src/services/journal.ts';
import {alertMarketQuotes,checkAlerts,createAlert,listAlerts,updateAlert} from '../src/services/alerts.ts';
import {cronAuthorized,runCoveredCallWatch,watchConfigured} from '../src/services/ccOpportunityEngine.ts';
import {deliver,deliveryStatus,testDeliveryLimit} from '../src/services/alertDelivery.ts';
import {simulateBacktest} from '../src/services/backtester.ts';
import {opportunities} from '../src/services/opportunities.ts';
import {orders} from '../src/services/orders.ts';
import {portfolioAnalysis} from '../src/services/portfolioAnalysis.ts';
import {autopilotInput,runAutopilot} from '../src/services/autopilot.ts';
import {computePortfolioTelemetry,telemetryMarketTickers} from '../src/services/portfolioAnalytics.ts';
import {readWheelLedger,refreshWheelLedger,syncWithJournal,updateWheelTracking} from '../src/services/wheelLedger.ts';
import {tradeProposals} from '../src/services/tradeProposals.ts';
import {DatabaseUnavailable,databaseConnectionString,tenant} from '../src/db.ts';
import {authConfig,oidcConfigurationError,identity,login,logout,InvalidExchange} from '../src/auth.ts';
import {userInsights} from '../src/services/userPerformanceStats.ts';
import {leaderboardPage,refreshLeaderboard} from '../src/services/leaderboardRefresh.ts';
import {settleFinishedWeeks} from '../src/services/leaderboardSettlement.ts';
import {LIVE_ROW_LIMIT,repriceRows} from '../src/services/leaderboardLive.ts';
import {marketDataRouter} from '../src/services/marketDataRouter.ts';
import {marketState} from '../src/services/marketCalendar.ts';
import {AccountError,accountWorkspace,botAccount,listAccounts,manageAccount,readAccount,readState,register,SESSION_DAYS,signIn,signOut,writeState} from '../src/services/userAuthStore.ts';
import {accountNameLimiter,quoteLimit,quotePaths,publicMarketLimiter,registerLimiter,signInLimiter,createTenantLimiter,edgeLimit,tenantLimit,Throttled,clientIP,failureLimit,publicTapeLimit} from '../src/rate-limit.ts';
import {boardQuery,myStanding,publicBoard,runUserLeaderboard,setPreferences} from '../src/services/userLeaderboard.ts';
import {placeRankedOrder,rankedAccount} from '../src/services/rankedPaper.ts';
import {botBoard} from '../src/services/botBoard.ts';
import type {RankedOrder} from '../src/services/rankedPaper.ts';
import {hash,ValidationError} from '../src/security.ts';
import {canRead} from '../src/risk.ts';
import {InvalidBody,readApiBody,resolveApiRoute} from '../src/api-input.ts';
import type {ApiRequest} from '../src/api-input.ts';
import {equityTape} from '../src/services/equityTape.ts';
import {usesAlpaca, alpacaMarketData, AlpacaDataError} from '../src/services/alpacaMarketData.ts';
import {chartQuery, equityChart} from '../src/services/equityChart.ts';
import {health} from '../src/health.ts';
import {bootstrap,offersLocalQuotes} from '../src/bootstrap.ts';
import type {ServerResponse} from 'node:http';

const securityHeaders = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
const loggableMethods = new Set(['GET','POST','PUT','PATCH','DELETE','OPTIONS','HEAD']);
const sessionCookie = '__Host-ol';
const cookieFlags = 'Path=/; Secure; HttpOnly; SameSite=Strict';
// Username accounts use their own cookie, so they never carry an Auth0 workspace session. Plain HTTP is for local runs only.
const accountCookie = () => process.env.VERCEL ? '__Host-ol-user' : 'ol-user';
const accountFlags = () => 'Path=/; HttpOnly; SameSite=Lax' + (process.env.VERCEL ? '; Secure' : '');
const services = new Map([['brokers',brokers],['strategies',strategies],['portfolio',portfolio],
  ['journal',journal],['opportunities',opportunities],['orders',orders]]);

// Ticker lookups and delayed chains hold nobody's data, so signed-out visitors and members may read them.
const openMarket = new Set(['market/chain','market/overview','market/screener','market/symbols']);
type Brokerage = Parameters<typeof marketDataEngine.overview>[1];
async function marketRoute(engine: typeof marketDataEngine, path: string, params: URLSearchParams, brokerage?: Brokerage): Promise<[number, object]> {
 const includeClosed = params.get('includeClosed')==='true';
 if(path==='market/overview')return [200,await marketOverview(engine,params.get('symbols'),brokerage,includeClosed)];
 if(path==='market/screener')return [200,await engine.screener(params.get('rank'),params.get('maxPrice'))];
 if(path==='market/symbols')return [200,await engine.symbols(params.get('q'),params.get('mode')==='typeahead')];
 // ?strikes=10|20|30|40|all returns an ATM-centered window plus counter metadata. Omitted: the full chain, which
 // scorers, draft legs and rolls need.
 const strikes=parseStrikeLimit(params.get('strikes'));
 if(strikes===null)return [400,{error:'strikes must be 10, 20, 30, 40 or all',code:'invalid_strikes'}];
 const chain=await engine.chain(params.get('symbol'),params.get('expiration'),includeClosed);
 if(params.get('marketOnly')==='true' && chain.dataSource==='simulated'){
  const {code,message}=(chain as {unavailable?:{code:string;message:string}}).unavailable ?? {code:'market_feed_unavailable',message:'Option quotes are temporarily unavailable. Try again shortly.'};
  return [code==='market_feed_unavailable'?503:404,{error:message,code}];
 }
 return [200,strikes===undefined?chain:sliceChain(chain,strikes)];
}

const boardReadLimit=createTenantLimiter({max:600,scope:'public-leaderboard'});
const adminRefreshLimit=createTenantLimiter({max:2,windowMs:300_000,scope:'leaderboard-refresh'});
const userBoardLimit=createTenantLimiter({max:600,scope:'public-user-leaderboard'});
const rankedOrderLimit=createTenantLimiter({max:10,scope:'ranked-order'});
/** Runs in whatever the watch left of the 300 s limit. Its failure never reaches the watch's own answer. */
async function userLeaderboardJob(startedAt:number){
  const budgetMs=Math.min(60_000,240_000-(performance.now()-startedAt));
  if(budgetMs<5_000) return {status:'skipped'};
  try { return await runUserLeaderboard({budgetMs}); }
  catch(error) {
    console.error(JSON.stringify({event:'user_leaderboard_failed',name:(error as Error)?.name,code:(error as {code?:unknown})?.code}));
    return {status:'failed'};
  }
}
async function leaderboardJob(route:string){
  // Option chains need a paced sweep that outlasts a request, so a manual settlement marks open contracts at the real close.
  if(route==='leaderboard/settle') return {settled:await settleFinishedWeeks({quotes:false})};
  const snapshots=await refreshLeaderboard(true);
  return {updated:snapshots.map(({strategy,total_contracts,status})=>({strategy,total_contracts,status}))};
}

export default async function handler(req:ApiRequest,res:ServerResponse) {
 const started = performance.now();
 const requestId = randomUUID();
 for (const [name,value] of Object.entries(securityHeaders)) res.setHeader(name,value);
 res.setHeader('X-Request-Id', requestId);
 const method = req.method ?? '';
 let route = 'unknown';
 let rateLimitStore: 'redis' | 'memory' | undefined;
 let errorClass: {name?: string; code?: unknown} | undefined;
 const send = (status: number, data: object, errorCode?: string) => {
  const body = JSON.stringify(status >= 400 ? {...data, requestId} : data);
  res.statusCode = status;
  res.end(method === 'HEAD' ? undefined : body);
  const entry = JSON.stringify({
   event: status >= 400 ? 'api_request_failed' : 'api_request_completed',
   timestamp: new Date().toISOString(), requestId, route, method: loggableMethods.has(method) ? method : 'OTHER',
   status, durationMs: Math.round((performance.now() - started) * 100) / 100, rateLimitStore, errorCode, ...errorClass,
  });
  if (status >= 500) console.error(entry);
  else if (status >= 400) console.warn(entry);
  else console.info(entry);
 };
 try {
  let url: URL;
  try { url = new URL(req.url ?? '/', 'http://localhost'); }
  catch { return send(400, {error:'Invalid request URL'}, 'invalid_url'); }

  if (!url.pathname.startsWith('/api/')) return send(404, {error:'Not found'});
  let path = url.pathname.slice('/api/'.length);
  // Vercel can forward the rewritten function URL. Direct requests keep their original path.
  if (path === '[...route]' || path === '%5B...route%5D') path = url.searchParams.get('__path') ?? '';
  url.searchParams.delete('__path');
  const resolved = resolveApiRoute(path);
  if (!resolved) return send(404, {error:'Not found'});
  const {name, methods, templatePath, tradePath, journalPath, alertsPath, adminUserId} = resolved;
  route = name;
  if (!Object.hasOwn(methods,method)) {
   res.setHeader('Allow',Object.keys(methods).join(', '));
   return send(405,{error:'Method not allowed'});
  }
  if(route==='market/tape' && !usesAlpaca()){
   const symbols=[...new Set((url.searchParams.get('symbols')??'').split(',').map(s=>s.trim().toUpperCase()))];
   if(symbols.length>16||symbols.some(s=>!/^[A-Z][A-Z0-9.-]{0,14}$/.test(s)))return send(400,{error:'Invalid ticker list'});
   await publicTapeLimit(req.headers);
   return send(200,await equityTape(symbols));
  }
  if(route==='market/chart' && !usesAlpaca()){
   // Throttle before validating, so malformed requests spend the same per-IP budget.
   await publicTapeLimit(req.headers);
   const query=chartQuery(url.searchParams);
   if(!query)return send(400,{error:'Invalid symbol or range'});
   const chart=await equityChart(query.symbol,query.interval,query.range);
   return chart?send(200,chart):send(404,{error:'Chart data unavailable for '+query.symbol});
  }
  if (route === 'health') {
   const diagnostics = await health();
   // The probe loads a chain and the screener upstream, so only the cron secret may run it (SEC-06).
   if(url.searchParams.get('probe')==='market' && !usesAlpaca() && cronAuthorized(req.headers.authorization)){
    const chain=await marketDataEngine.chain('INTC',null,true);
    const calls=chain.dataSource==='simulated'?[]:chain.calls.filter(c=>c.bid!==null && c.bid>0 && c.ask!==null && c.ask>=c.bid && c.deltaSource==='reported' && c.delta!==null);
    const quoted=chain.dataSource==='simulated'?[]:chain.puts.filter(p=>p.bid!==null && p.bid>0 && p.ask!==null && p.ask>=p.bid && p.deltaSource==='reported' && p.delta!==null);
    const screen=await marketDataEngine.screener('active',null);
    return send(200,{...diagnostics,screenerUniverse:screen.universe,marketProbe:{symbol:'INTC',expiration:chain.expiration,provider:chain.dataSource==='simulated'?null:chain.provider,
     source:['Cboe','Yahoo'].includes(chain.provider)?'public_fallback':quoted.length?chain.dataSource:'unavailable',
     contracts:chain.dataSource==='simulated'?0:chain.puts.length+chain.calls.length,
     missingQuoteAt:[...chain.puts,...chain.calls].filter(c=>!c.quoteAt).length,
     missingMultiplier:[...chain.puts,...chain.calls].filter(c=>c.multiplier==null).length,quotedPutsWithDelta:quoted.length,quotedCallsWithDelta:calls.length,
     verifiedStandardWithTimestamp:quoted.filter(p=>p.multiplier===100 && p.quoteAt).length}});
   }
   return send(200, diagnostics);
  }
  if (route==='leaderboard' || route==='leaderboard/weeks') {
   rateLimitStore=await publicTapeLimit(req.headers,boardReadLimit);
   const page=await leaderboardPage(url.searchParams);
   const settled=route==='leaderboard' && url.searchParams.has('week') && page.snapshot?.snapshot_mode==='settled';
   if(page.snapshot) res.setHeader('Cache-Control',settled
     ? 'public, max-age=0, s-maxage=300, stale-while-revalidate=600'
     : 'public, max-age=0, s-maxage=30, stale-while-revalidate=120');
   return send(200,route==='leaderboard'?page:page.availableWeeks);
  }
  if (route==='leaderboard/users') {
   rateLimitStore=await publicTapeLimit(req.headers,userBoardLimit);
   const query=boardQuery(url.searchParams);
   if(!query) return send(400,{error:'Choose paper or live, and weekly, monthly or all.',code:'invalid_query'});
   const [board,bots]=await Promise.all([publicBoard(query.mode,query.window),query.mode==='paper' ? botBoard() : []]);
   res.setHeader('Cache-Control','public, max-age=10, stale-while-revalidate=20');
   return send(200,{...board,bots});
  }
  if (route==='leaderboard/live-quotes') {
   // Same query as the visible page, so the ticks match its rows. Read-only: nothing here writes a snapshot.
   rateLimitStore=await publicTapeLimit(req.headers,boardReadLimit);
   const page=await leaderboardPage(url.searchParams), s=page.snapshot, now=Date.now();
   const current=!!s && s.snapshot_mode!=='settled' && page.availableWeeks.some((w:{current?:boolean;week_start:string})=>w.current && w.week_start===s.week_start);
   if(!current) return send(404,{error:'Live ticks cover only This Week'});
   const rows=page.rows.slice(0,LIVE_ROW_LIMIT);
   const spots=marketState(now)==='open' ? await marketDataRouter.getLiveSpotQuotes(rows.map((r:{ticker:string})=>r.ticker)) : new Map();
   res.setHeader('Cache-Control','no-store');
   const maxDelta=Number(url.searchParams.get('maxDelta')?.trim() || NaN);
   return send(200,repriceRows(s,page.marketContext,rows,spots,now,Number.isFinite(maxDelta)?maxDelta:undefined));
  }
  const boardJob = route==='leaderboard/refresh' || route==='leaderboard/settle';
  if (boardJob) {
   if (cronAuthorized(req.headers.authorization)) return send(200,await leaderboardJob(route));
   if (req.headers.authorization || !/(?:^|;\s*)__Host-ol=[A-Za-z0-9_-]{43}(?=;|$)/.test(req.headers.cookie??''))
    return send(401,{error:'Unauthorized'});
  }
  if (route === 'cron/covered-call-watch') {
   if (!cronAuthorized(req.headers.authorization)) return send(401,{error:'Unauthorized'},'cron_unauthorized');
   const watch=await runCoveredCallWatch();
   return send(200,{...watch,leaderboard:await userLeaderboardJob(started)});
  }
  if (method !== 'GET') {
   const appOrigin = process.env.APP_ORIGIN?.trim();
   if (!appOrigin) return send(503,{error:'Workspace writes are unavailable on this deployment.',code:'origin_unconfigured'}, 'origin_unconfigured');
   if (req.headers.origin !== appOrigin || req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return send(403,{error:'Forbidden'});
   }
  }

  const schema = methods[method];
  if (path === 'auth/config') {
   const config = authConfig();
   if (!config) {
    const error = oidcConfigurationError();
    return send(200,{configured:false,...(error ? {error} : {})});
   }
   const {issuer,audience,clientId,appOrigin} = config;
   return send(200,{configured:true,issuer,audience,clientId,appOrigin});
  }
  const cookie = (req.headers.cookie ?? '').match(/(?:^|;\s*)__Host-ol=([A-Za-z0-9_-]{43})(?=;|$)/)?.[1] ?? '';
  const accountSecret = (req.headers.cookie ?? '').match(new RegExp('(?:^|;\\s*)'+accountCookie()+'=([A-Za-z0-9_-]{43})(?=;|$)'))?.[1] ?? '';
  const clearSession = `${sessionCookie}=; ${cookieFlags}; Max-Age=0`;
  if (path === 'auth/logout' && schema) {
   await readApiBody(req, route, schema);
   await Promise.all([cookie && logout(cookie), accountSecret && signOut(accountSecret)]);
   res.setHeader('Set-Cookie',[clearSession,...(accountSecret ? [`${accountCookie()}=; ${accountFlags()}; Max-Age=0`] : [])]);
   return send(200,{authenticated:false});
  }
  if ((path === 'auth/register' || path === 'auth/login') && schema) {
   await publicTapeLimit(req.headers, path === 'auth/register' ? registerLimiter : signInLimiter);
   const input = await readApiBody(req, route, schema);
   const agent = req.headers['user-agent'];
   if (path === 'auth/login') await accountNameLimiter(String(input.identifier).trim().toLowerCase());
   const {secret, user} = path === 'auth/register' ? await register(input as Parameters<typeof register>[0], agent)
    : await signIn(input.identifier as string, input.password as string, agent);
   // A member on a shared computer must not inherit the live workspace someone else left open.
   const endLive = user.role === 'member' && cookie;
   if (endLive) await logout(cookie);
   if (accountSecret) await signOut(accountSecret);
   res.setHeader('Set-Cookie',[`${accountCookie()}=${secret}; ${accountFlags()}; Max-Age=${SESSION_DAYS * 86400}`,...(endLive ? [clearSession] : [])]);
   return send(path === 'auth/register' ? 201 : 200,{user});
  }
  const account = await readAccount(accountSecret);
  if (path === 'auth/me') return send(200,{authenticated:Boolean(account),user:account});
  // Signing out is above. Everything else a bot session can change, a brokerage link included, stays closed.
  if (account?.bot && method !== 'GET') return send(403,{error:'This account trades automatically and is read-only.',code:'bot_account'});
  if (path.startsWith('admin/')) {
   if (!account) return send(401,{error:'Authentication required',code:'authentication_required'});
   if (account.role !== 'owner') return send(403,{error:'Owner access required',code:'owner_required'});
   await tenantLimit(account.id);
   if (path === 'admin/users') return send(200,await listAccounts(url.searchParams));
   if (path === 'admin/leaderboard/users/reconcile') {
    await readApiBody(req, route, schema!);
    return send(200,await runUserLeaderboard());
   }
   if (route === 'admin/users/:id/trades') return send(200,await userInsights(accountSecret, adminUserId!));
   if (route === 'admin/users/:id/ranked') {
    // Bots only: the owner never reads a person's ranked positions.
    const bot = await botAccount(adminUserId!);
    return bot ? send(200,{...await rankedAccount(bot.id,true),bot:{strategyId:bot.strategyId,strategyLabel:bot.strategyLabel}}) : send(404,{error:'Account not found.',code:'account_missing'});
   }
   const {status} = schema ? await readApiBody(req, route, schema) as {status?: 'active' | 'disabled'} : {};
   await manageAccount(account, adminUserId!, status);
   return send(200,{ok:true});
  }
  if (path === 'account/state') {
   if (!account) return send(401,{error:'Authentication required',code:'authentication_required'});
   await tenantLimit(account.id);
   if (!schema) return send(200,await readState(account.id, accountSecret));
   const {revision, ...data} = await readApiBody(req, route, schema);
   return send(200,{revision:await writeState(account.id, data, revision as number, accountSecret)});
  }
  if (path.startsWith('leaderboard/users/') || path.startsWith('ranked-paper/')) {
   if (!account) return send(401,{error:'Authentication required',code:'authentication_required'});
   rateLimitStore = await (path === 'ranked-paper/orders' ? rankedOrderLimit : tenantLimit)(account.id);
   if (path === 'ranked-paper/account') return send(200,{...await rankedAccount(account.id,Boolean(account.bot)),...(account.bot && {bot:account.bot})});
   if (path === 'leaderboard/users/me') {
    const query = boardQuery(url.searchParams);
    return query ? send(200,await myStanding(account.id, query.mode, query.window))
     : send(400,{error:'Choose paper or live, and weekly, monthly or all.',code:'invalid_query'});
   }
   const input = await readApiBody(req, route, schema!);
   if (path === 'leaderboard/users/preferences') return send(200,await setPreferences(account.id, input as Parameters<typeof setPreferences>[1]));
   // The same entitlements as every other quote: the owner's Tradier token answers only the owner, and Alpaca only listed accounts.
   const own = account.role === 'owner';
   if (usesAlpaca() && !own && !(process.env.MARKET_DATA_ALLOWED_TENANT_IDS ?? '').split(',').some(id => id.trim() === account.id)) {
    return send(403,{error:'Real-time market data is not enabled for this account.',code:'market_data_access_required'});
   }
   const filled = await placeRankedOrder(account.id, input as RankedOrder, {chain:(own ? marketDataEngine : publicMarketEngine).chain});
   return send(filled.replayed ? 200 : 201,filled);
  }
  // The owner role comes from the server's own account record. Without it an Auth0 session opens nothing.
  // A member's workspace hangs on their own account session, so it can never resolve to the owner's Auth0 workspace.
  const owner = account?.role === 'owner';
  // On Preview, Vercel Authentication already admits only the team, so the Auth0 sign-in alone opens Live.
  // Leaderboard jobs still need the owner account.
  const auth0 = owner || process.env.VERCEL_ENV === 'preview';
  // The Tradier token is licensed to the owner alone. A member who also holds an Auth0 session on Preview still gets the public feeds.
  const ownerFeed = owner || (auth0 && !account);
  const ownerOnly = () => account ? send(403,{error:'Owner access required',code:'owner_required'}) : send(401,{error:'Authentication required',code:'authentication_required'});
  if (path === 'auth/session' && schema) {
   if (!auth0) return ownerOnly();
   await readApiBody(req, route, schema);
   const config = authConfig();
   if (!config) return send(503,{error:'Sign-in is unavailable on this deployment.',code:'auth_unconfigured'}, 'auth_unconfigured');
   await edgeLimit(req.headers);
   const ip = clientIP(req.headers);
   await failureLimit('invalid-ip',ip);
   const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
   try {
    if (!bearer || bearer.length > 8192) throw new InvalidExchange('Token required');
    const secret = await login(bearer, config);
    res.setHeader('Set-Cookie',`${sessionCookie}=${secret}; ${cookieFlags}; Max-Age=28800`);
    return send(200,{authenticated:true});
   } catch (error) {
    if (!(error instanceof InvalidExchange)) throw error;
    await failureLimit('invalid-ip', ip, true);
    return send(401,{error:'Authentication failed'}, 'auth_exchange_failed');
   }
  }

  if (path === 'auth/session' && method === 'GET') {
   const session = await bootstrap(auth0 ? cookie : account ? accountSecret : '', url.searchParams.get('mode') === 'demo',
    auth0 ? {} : {readIdentity:accountWorkspace});
   const localQuotes = await offersLocalQuotes(session, ownerFeed, appOrigins.includes(process.env.APP_ORIGIN?.trim() ?? ''), marketDataEngine.tradierLive);
   return send(200,{...session,capabilities:{...session.capabilities,localQuotes,...(auth0 ? {} : {signIn:false})}});
  }
  if (boardJob && !owner) return ownerOnly();
  const open = openMarket.has(path) && !usesAlpaca();
  const u = auth0 ? await identity(cookie) : account && !open ? await accountWorkspace(accountSecret) : null;
  if (!u && open) {
   await publicTapeLimit(req.headers, publicMarketLimiter);
   return send(...await marketRoute(publicMarketEngine, path, url.searchParams));
  }
  if (!u || !canRead(u.role)) return send(401,{error:'Authentication required',code:'authentication_required'});
  rateLimitStore = await (quotePaths.has(path) ? quoteLimit : tenantLimit)(u.id);
  if (boardJob) {
   if(u.role!=='admin') return send(401,{error:'Unauthorized'});
   await adminRefreshLimit(u.id);
   return send(200,await leaderboardJob(route));
  }
  const b = schema ? await readApiBody(req, route, schema) : {};
  const sessionHash = hash(auth0 ? cookie : accountSecret);
  const engine = ownerFeed ? marketDataEngine : publicMarketEngine;
  if(path==='quotes/robinhood/connect'||path==='quotes/robinhood/status') {
    if(!appOrigins.includes(process.env.APP_ORIGIN?.trim() ?? '')) return send(409,{error:'Open a registered Options Lab address for Robinhood quotes.'});
    // Separate from the session cookie and RLS session hash. Never accepts an OAuth token.
    return send(200,{binding:hash('options-lab:local-quotes:v1:'+sessionHash)});
  }
  if(path==='market/chain'&&url.searchParams.get('feed')==='robinhood') {
    return send(409,{error:'Open the Wheel scanner and connect Robinhood on this computer.'});
  }
  // Autopilot returns quotes from the same feed, so it needs the same entitlement (SEC-08).
  if(usesAlpaca() && (path.startsWith('market/') || path==='analysis/autopilot')){
   const allowed=(process.env.MARKET_DATA_ALLOWED_TENANT_IDS??'').split(',').map(v=>v.trim()).filter(Boolean);
   if(!allowed.includes(u.id))return send(403,{error:'Real-time market data is not enabled for this account.',code:'market_data_access_required'});
  }
  if(path==='market/tape'){
   const symbols=[...new Set((url.searchParams.get('symbols')??'').split(',').map(s=>s.trim().toUpperCase()))];
   if(symbols.length>16||symbols.some(s=>!/^[A-Z][A-Z0-9.-]{0,14}$/.test(s)))return send(400,{error:'Invalid ticker list'});
   return send(200,await equityTape(symbols));
  }
  if(path==='market/chart'){
   const query=chartQuery(url.searchParams);
   if(!query)return send(400,{error:'Invalid symbol or range'});
   const chart=await equityChart(query.symbol,query.interval,query.range);
   return chart?send(200,chart):send(404,{error:'Chart data unavailable for '+query.symbol});
  }
  if(path==='market/option-quotes'){
   if(!usesAlpaca())return send(503,{error:'Real-time OPRA access has not been configured.'});
   const symbols=[...new Set((url.searchParams.get('symbols')??'').split(',').map(s=>s.trim().toUpperCase()))];
   if(symbols.length>100||symbols.some(s=>!/^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(s)))return send(400,{error:'Invalid option symbols'});
   return send(200,{quotes:await alpacaMarketData.optionQuotes(symbols)});
  }
  // Email, push and webhook targets are the owner's. Members neither see nor reach them.
  if(path==='alerts/status'&&!auth0)return send(200,{data:{channels:{email:false,push:false,webhook:false},background:false}});
  if(path==='alerts/test'&&!auth0)return ownerOnly();
  if(path==='alerts/status')return send(200,{data:{channels:deliveryStatus(),background:watchConfigured()}});
  if(path==='alerts/test'){
   await testDeliveryLimit('all');
   return send(200,{data:{channels:await deliver({title:'Options Lab test notification',lines:['Covered Call alerts can reach this channel. No trade was placed.']})}});
  }
  if(path==='risk/status'&&method==='GET')return send(200,{executionEnabled:false,paperConfirmationEnabled:true,reason:'Live execution is unavailable.'});
  if(journalPath||alertsPath||path==='backtest'){
   try{
    if(path==='backtest')return send(200,{data:simulateBacktest(b)});
    const data=await tenant(sessionHash,async c=>{
     // Listing reads limit, cursor and source from the query string.
     if(journalPath)return tradeJournal(c,u.id,method,journalPath.id,method==='GET'?Object.fromEntries(url.searchParams):b);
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
   try{
    const {status,body}=await tenant(sessionHash,c=>tradeProposals(c,u.id,sessionHash,tradePath,method,b));
    return send(status,body);
   }catch(error){
    if(error instanceof ValidationError)return send(400,{error:error.message});
    throw error;
   }
  }
  if(path==='wheel'){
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
  if(templatePath||path==='strategies/payoff'||path==='analytics/payoff'){
   try{
    if(path==='analytics/payoff')return send(200,{data:calculateScenarioPayoff(b)});
    if(!templatePath)return send(200,{data:calculatePayoff(b)});
    const data=await tenant(sessionHash,c=>strategyTemplates(c,u.id,method,templatePath.id,b));
    return data===null?send(404,{error:'Template not found'}):send(method==='POST'?201:200,{data});
   }catch(error){
    if(error instanceof ValidationError||error instanceof PayoffInputError)return send(400,{error:error.message});
    throw error;
   }
  }
  if(path==='analysis/autopilot'){
   const {accounts}=await tenant(sessionHash,c=>readPortfolio(c,u.id));
   return send(200,{data:await runAutopilot(autopilotInput.parse(b),accounts,engine)});
  }
  if(path==='analysis/portfolio'){
   if(url.search)
    return send(400,{error:'Send an empty JSON object with no query parameters.'});
   const analysis=await portfolioAnalysis(sessionHash);
   return analysis?send(201,analysis):send(409,{error:'Sync a brokerage account before running portfolio analysis.'});
  }
  if(path==='market/quotes'&&method==='GET'){
   if(usesAlpaca()){
    const symbols=(url.searchParams.get('symbols')??'').split(',').map(s=>s.trim().toUpperCase());
    if(symbols.length>10||symbols.some(s=>!/^[A-Z][A-Z0-9.-]{0,14}$/.test(s)))return send(400,{error:'Invalid ticker list'});
    const quotes=await alpacaMarketData.stocks(symbols);
    return send(200,{available:quotes.length>0,quotes:quotes.map(q=>({...q,ticker:q.symbol,last:q.price}))});
   }
   return send(200,await tenant(sessionHash,c=>marketQuotes(c,u.id,url.searchParams.get('symbols')??'')));
  }
  if(path==='market/overview'){
   const brokerage=process.env.SNAPTRADE_CLIENT_ID && process.env.SNAPTRADE_CONSUMER_KEY ? {
    scope:u.id,
    load:async (symbols:string[],signal:AbortSignal)=>
     (await tenant(sessionHash,c=>marketQuotes(c,u.id,symbols.join(','),undefined,signal))).quotes,
   } : undefined;
   return send(...await marketRoute(engine,path,url.searchParams,brokerage));
  }
  if(openMarket.has(path))return send(...await marketRoute(engine,path,url.searchParams));
  if(path.startsWith('market/options/')&&method==='GET'){
   const symbol=path.slice('market/options/'.length).toUpperCase();
   const params=url.searchParams;
   const requestedTemplate=params.get('template')??scannerTemplates[0];
   const template=scannerTemplates.find(value=>value===requestedTemplate);
   const kind=params.get('kind')??'all';
   if(!/^[A-Z][A-Z0-9.\-]{0,14}$/.test(symbol)||!template||(kind!=='all'&&kind!=='CALL'&&kind!=='PUT')){
    return send(400,{error:'Provide a valid ticker, scanner template, and option type.'});
   }
   const {accounts}=await tenant(sessionHash,c=>readPortfolio(c,u.id));
   try{
    const provider=createOptionChainProvider(ownerFeed?process.env:publicEnv,{referenceQuote:async ticker=>{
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
  if(path==='orders/submit')return send(409,{error:'Live order submission is unavailable.'});
  if(path==='broker/disconnect')return send(200,await tenant(sessionHash,c=>disconnectBroker(c,u.id)));
  if(path.startsWith('broker/')&&method==='GET'){
   // shortcut: a local run without a database reports no brokerage; connecting needs APP_DATABASE_URL.
   if(!process.env.VERCEL&&!databaseConnectionString('APP_DATABASE_URL'))return send(200,disconnected);
   return send(200,await tenant(sessionHash,c=>brokerSummary(c,u.id)));
  }
  if(/^brokers?\/connect$/.test(path))return send(200,await connectBroker((client,reset)=>
   tenant(sessionHash,c=>credentials(c,u.id,true,client,reset))));
  if(/^brokers?\/sync$/.test(path)){
   return send(200,await syncWithJournal(work=>tenant(sessionHash,work),u.id,undefined,engine));
  }
  if(path==='brokers'&&method==='GET')return send(200,await tenant(sessionHash,c=>listBrokers(c,u.id)));
  if(path==='portfolio'&&method==='GET')return send(200,await tenant(sessionHash,c=>readPortfolio(c,u.id)));
  if(path==='portfolio/telemetry'){
   const {accounts}=await tenant(sessionHash,c=>readPortfolio(c,u.id));
   const now=Date.now();
   const market=await engine.portfolioMarketData(telemetryMarketTickers(accounts));
   return send(200,{data:computePortfolioTelemetry(accounts,now,market)});
  }
  const service = services.get(path.split('/')[0]);
  const result = service ? await tenant(sessionHash,c=>service(c,u,method,path,b)) : null;
  return result === null ? send(404,{error:'Not found'}) : send(method === 'POST' ? 201 : 200,{data:result});
 } catch (error) {
  if (error instanceof AccountError) return send(error.status,{error:error.message,code:error.code,field:error.field},error.code);
  if (error instanceof AlpacaDataError) return send(503,{error:error.message,code:error.code},error.code);
  if (error instanceof InvalidBody) return send(error.status,{error:error.message}, 'invalid_body');
  if (error instanceof BrokerUnavailable) return send(503,{error:error.message,...(error.reconnect?{data:{reconnect:true}}:{})}, 'broker_unavailable');
  if (error instanceof Throttled) {
   res.setHeader('Retry-After',String(error.retryAfter));
   return send(429,{error:'Too many requests',retryAfter:error.retryAfter}, 'rate_limited:' + error.scope);
  }
  const code = (error as {code?: unknown} | null)?.code;
  if (error instanceof ValidationError || code === '23503' || code === '23514') {
   return send(400,{error:'Invalid request data.'}, 'invalid_input');
  }
  if (route === 'auth/session' && method === 'POST') {
   return send(503,{error:'Sign-in is temporarily unavailable. Try again later.',code:'sign_in_unavailable'}, 'sign_in_unavailable');
  }
  if (route === 'auth/session' || route === 'auth/logout') {
   return send(503,{error:'The session service is temporarily unavailable. Try again later.',code:'session_unavailable'}, 'session_unavailable');
  }
  if (error instanceof DatabaseUnavailable) {
   return send(503,{error:error.message,code:'database_unavailable'}, 'database_unavailable');
  }
  // The class and code only, never the message: it can carry upstream details (SEC-14).
  errorClass = {name: (error as Error)?.name, code: (error as {code?: unknown})?.code};
  return send(503,{error:'The requested service is temporarily unavailable.',code:'dependency_failure'}, 'dependency_failure');
 }
}
