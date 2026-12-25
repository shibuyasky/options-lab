import {createServer} from 'node:http';
import {z} from 'zod';
import {token} from '../security.ts';
import {appOrigins,authorization,localOrigin,QuoteConnectionError,redeem,resource} from './robinhoodSession.ts';
import {quoteTools,type QuoteTool} from './robinhoodTools.ts';
import {robinhoodChain} from './robinhoodChain.ts';
/** "application/json; charset=utf-8" → "application/json". */
export const mediaType=(value:string|string[]|undefined)=>typeof value==='string'?value.split(';')[0].trim().toLowerCase():'';

const ticker=z.string().regex(/^[A-Z][A-Z0-9.-]{0,14}$/);
const selection=z.strictObject({symbol:ticker,expiration:z.iso.date().nullable()});
// Extra provider parameters (for example scope) are ignored; only code, state and iss are used.
const callback=z.object({state:z.string().regex(/^[\w-]{43}$/),code:z.string().min(1).max(4096),iss:z.literal(resource).optional()});
const providerError=z.string().regex(/^[a-z_]{1,64}$/);
const pendingTtl=600000;
type Pending=ReturnType<typeof authorization> & {
  binding:string; launch:string; browser:string; expires:number; symbol:string; origin:string;
};
// tools caches the initialized MCP session; it is dropped on any failure and ends with the session.
type Session={binding:string;expires:number;access:string;tools?:Promise<QuoteTool>};

// One local desktop session. Nothing is persisted, forwarded to Vercel or
// accessible as a general MCP proxy. Only the normalized chain can leave here.
export function localQuotes(client:string,request=fetch,log:(event:string)=>void=()=>{}) {
  let pending:Pending|undefined,session:Session|undefined;
  let lapsed=''; // The sign-in whose Robinhood session ran out, so the site can ask for a reconnect.
  let windowEnd=0,count=0,active=0;
  function expire() {
    if(pending && pending.expires<=Date.now()) pending=undefined;
    if(session && session.expires<=Date.now()) { lapsed=session.binding; session=undefined; log('Authorization expired'); }
  }
  const server=createServer(async(req,res)=>{
    expire();
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    function send(status:number,data:object) {
      res.writeHead(status,{'Content-Type':'application/json'});
      res.end(JSON.stringify(data));
    }
    function redirect(location:string) {
      res.writeHead(303,{location});
      res.end();
    }
    try {
      if(req.headers.host!==new URL(localOrigin).host || !req.url?.startsWith('/') || req.url.startsWith('//')) return send(403,{error:'Wrong host'});
      const url=new URL(req.url,localOrigin);
      if(req.method==='GET' && url.pathname==='/launch') {
        if(!pending || pending.browser || url.searchParams.get('id')!==pending.launch) return send(400,{error:'Restart the quote connection in Options Lab.'});
        pending.browser=token();
        res.setHeader('Set-Cookie','ol_rh='+pending.browser+'; HttpOnly; SameSite=Lax; Path=/callback; Max-Age=600');
        log('Opening Robinhood consent');
        return redirect(pending.url);
      }
      if(req.method==='GET' && url.pathname==='/callback') {
        const tx=pending;
        log('Callback received');
        if(!tx?.browser || !req.headers.cookie?.split(/;\s*/).includes('ol_rh='+tx.browser) ||
          url.searchParams.get('state')!==tx.state || url.searchParams.getAll('state').length!==1) {
          log('Callback rejected: '+(!tx?'no pending connection':!tx.browser?'launch not opened':
            !req.headers.cookie?.includes('ol_rh=')?'browser cookie missing':'state or cookie mismatch'));
          return send(400,{error:'Connection expired or wrong browser. Restart the quote connection in Options Lab.'});
        }
        pending=undefined;
        res.setHeader('Set-Cookie','ol_rh=; HttpOnly; SameSite=Lax; Path=/callback; Max-Age=0');
        const denied=url.searchParams.get('error');
        if(denied!==null) {
          // Only the provider's error code is logged, never descriptions or URLs.
          const code=providerError.safeParse(denied);
          log('Robinhood returned OAuth error: '+(code.success?code.data:'unrecognized'));
          return send(400,{error:code.success&&code.data==='access_denied'
            ?'Robinhood authorization was declined. Return to Options Lab to try again.'
            :'Robinhood did not complete consent. Return to Options Lab.'});
        }
        const result=callback.safeParse(Object.fromEntries(url.searchParams));
        if(!result.success || url.searchParams.getAll('code').length!==1 || url.searchParams.getAll('iss').length>1) {
          log('Callback rejected: malformed code, state or issuer');
          return send(400,{error:'Robinhood did not complete consent. Return to Options Lab.'});
        }
        const grant=await redeem(client,tx.verifier,result.data.code,request);
        log('Token exchange succeeded');
        const read=await quoteTools(grant.access,request);
        log('Quote tools initialized');
        const test=await read('get_equity_quotes',{symbols:['NVDA']});
        if(!test.results?.some((row:any)=>row?.quote?.symbol==='NVDA' && row.quote.has_traded))
          throw new QuoteConnectionError('Robinhood did not return a verified NVDA quote.');
        session={binding:tx.binding,...grant,tools:Promise.resolve(read)};
        lapsed='';
        log('Authorization and NVDA quote verified');
        // Return to the Options Lab site that started this connection.
        return redirect(tx.origin+'/?wheel=robinhood&symbol='+tx.symbol);
      }

      const origin=req.headers.origin;
      if(typeof origin!=='string' || !appOrigins.includes(origin)) return send(403,{error:'Wrong origin'});
      res.setHeader('Access-Control-Allow-Origin',origin);
      res.setHeader('Vary','Origin');
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type, X-Options-Session',
          'Access-Control-Allow-Private-Network':'true','Access-Control-Max-Age':'300'});
        return res.end();
      }
      const binding=req.headers['x-options-session'];
      if(req.method!=='POST' || typeof binding!=='string' || !/^[a-f0-9]{64}$/.test(binding) ||
        mediaType(req.headers['content-type'])!=='application/json') return send(403,{error:'Invalid session'});
      if(Date.now()>=windowEnd) {windowEnd=Date.now()+60000;count=0;}
      if(++count>120) return send(429,{error:'Retry in one minute.'});
      let body='';
      for await(const part of req) {
        body+=part;
        if(body.length>512) return send(413,{error:'Request too large'});
      }
      const input=JSON.parse(body);
      if(url.pathname==='/connect') {
        const {symbol}=z.strictObject({symbol:ticker}).parse(input);
        pending={...authorization(client),binding,symbol,origin,browser:'',launch:token(),expires:Date.now()+pendingTtl};
        log('Connection requested from '+new URL(origin).host);
        return send(200,{launch:pending.launch});
      }
      if(url.pathname==='/status') {
        z.strictObject({}).parse(input);
        const own=session?.binding===binding;
        return send(200,{connected:own,expiresAt:own?session!.expires:null,expired:!own&&lapsed===binding});
      }
      if(url.pathname==='/disconnect') {
        z.strictObject({}).parse(input);
        if(pending?.binding===binding) pending=undefined;
        if(lapsed===binding) lapsed='';
        if(session?.binding===binding) {session=undefined;log('Disconnected');}
        return send(200,{connected:false});
      }
      if(url.pathname!=='/chain') return send(404,{error:'Unknown route'});
      const {symbol,expiration}=selection.parse(input);
      if(!session || session.binding!==binding) return send(401,{error:'Reconnect Robinhood quotes on this computer.'});
      if(active>=4) return send(429,{error:'Too many scans. Retry shortly.'});
      const current=session;
      const reused=Boolean(current.tools);
      let tools=current.tools??=quoteTools(current.access,request);
      active++;
      try {
        let chain;
        try {
          chain=await robinhoodChain(await tools,symbol,expiration);
        } catch(error) {
          // A cached MCP session can expire upstream. Reconnect once in this request; a 401 ends the grant instead.
          if(!reused || !(error instanceof QuoteConnectionError) || !/returned HTTP (?!401)/.test(error.message)) throw error;
          if(current.tools===tools) current.tools=undefined;
          tools=current.tools??=quoteTools(current.access,request);
          chain=await robinhoodChain(await tools,symbol,expiration);
        }
        expire();
        if(current!==session) return send(401,{error:'Quote session ended.'});
        log('Chain '+symbol+' '+chain.expiration+' '+chain.dataSource+' puts='+chain.puts.length+' calls='+chain.calls.length);
        return send(200,chain);
      } catch(error) {
        // Reinitialize on the next scan in case Robinhood ended the MCP session.
        if(current.tools===tools) current.tools=undefined;
        if(current===session && error instanceof QuoteConnectionError && error.message.includes('HTTP 401')) { lapsed=current.binding; session=undefined; }
        throw error;
      } finally {active--;}
    } catch(error) {
      if(error instanceof SyntaxError || error instanceof z.ZodError) return send(400,{error:'Invalid quote request'});
      const message=error instanceof QuoteConnectionError ? error.message : 'Robinhood quote connection failed. Retry from Options Lab.';
      log(message);
      send(502,{error:message});
    }
  });
  const timer=setInterval(expire,15000).unref();
  server.on('close',()=>{clearInterval(timer);pending=undefined;session=undefined;});
  return server;
}
