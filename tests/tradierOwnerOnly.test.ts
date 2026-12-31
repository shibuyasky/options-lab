// The owner's Tradier token is licensed to the owner. Runs the real API handler with that token set and records every upstream request.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import pg from 'pg';
import {OWNER,ownerCookies,ownerRow,readsAccount} from './ownerAccount.ts';

const TOKEN = 'owner-tradier-token-for-tests';
// Both are set before the services load, because the engines copy the environment and keep the fetch they start with.
const local = globalThis.fetch, sent:string[] = [];
globalThis.fetch = async (url,init) => {
  const target = url instanceof Request ? url.url : String(url);
  if (/tradier\.com/.test(target) || JSON.stringify([...new Headers(init?.headers)]).includes(TOKEN)) sent.push(target);
  return new Response('{}',{status:404});
};
Object.assign(process.env,{TRADIER_API_TOKEN:TOKEN,TRADIER_ACCESS_TOKEN:TOKEN,OPTION_CHAIN_PROVIDER:'',OPTION_CHAIN_API_KEY:TOKEN,AUTH_DATABASE_URL:'postgresql://auth@localhost/example',
  APP_DATABASE_URL:'postgresql://runtime@localhost/example',UPSTASH_REDIS_REST_URL:'',UPSTASH_REDIS_REST_TOKEN:'',VERCEL:'',DATABASE_URL:'',OWNER_USERNAMES:OWNER});
const {default:handler} = await import('../api/[...route].ts');
const {scanMarket} = await import('../src/services/leaderboardRefresh.ts');
// @ts-ignore Plain script
const {checkTradier} = await import('../scripts/check-tradier.mjs');
const {createMarketDataEngine} = await import('../src/services/marketDataEngine.ts');

test('only the owner\'s requests carry the Tradier token', async t => {
  // After hours the chain can skip all providers, making the owner positive control meaningless.
  t.mock.method(Date,'now',()=>Date.parse('2026-12-29T16:00:30Z'));
  for (const level of ['info','warn','error'] as const) t.mock.method(console,level,() => {});
  let role = 'member';
  const user = {id:'00000000-0000-4000-8000-0000000000bb',role:'member'};
  t.mock.method(pg.Pool.prototype,'query',async (query:string|{text:string}) => {
    const sql = typeof query === 'string' ? query : query.text;
    // The leaderboard archive is there and empty, so a read has to scan.
    if (/weekly_leaderboard/.test(sql)) return {rows:/pg_attribute/.test(sql) ? [{ready:true}] : []};
    return {rows:readsAccount(sql) ? [{...ownerRow,role,username:role === 'owner' ? OWNER : 'second'}] : [user]};
  });
  const server = createServer(handler).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = 'http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/';
  const asks = async (path:string, cookie = '') => {
    sent.length = 0;
    const {status} = await local(base+path,{headers:cookie ? {Cookie:cookie} : {}});
    return {status,tradier:sent.length};
  };
  const auth0 = '; __Host-ol='+'a'.repeat(43);
  let n = 0;
  const ticker = () => 'T'+String.fromCharCode(65+n++); // A new one each time, so no answer comes from a cache.

  for (const env of ['production','preview']) {
    process.env.VERCEL_ENV = env;
    for (const cookie of ['',ownerCookies,...(env === 'preview' ? [ownerCookies+auth0] : [])]) {
      for (const path of ['market/chain?symbol=','market/overview?symbols=']) {
        const {status,tradier} = await asks(path+ticker(),cookie);
        assert.equal(tradier, 0, env+' '+path+(cookie ? ' member' : ' signed out')+(cookie.includes('__Host-ol=') ? ' with Auth0' : ''));
        assert.notEqual(status, 401);
      }
    }
    assert.equal((await asks('leaderboard?strategy=csp')).tradier, 0, env+' This Week on a cold archive');
  }
  // The same routes do reach Tradier for the owner, so the zeros above mean something.
  role = 'owner';
  for (const env of ['production','preview']) {
    process.env.VERCEL_ENV = env;
    assert.ok((await asks('market/chain?symbol='+ticker(),ownerCookies+auth0)).tradier > 0, env+' owner');
    if (env === 'preview') assert.ok((await asks('market/chain?symbol='+ticker(),auth0.slice(2))).tradier > 0, 'the owner\'s Auth0 session alone, behind Vercel Authentication');
  }
  sent.length = 0;
  await scanMarket({fast:true,symbols:['SPY'],env:process.env});
  assert.ok(sent.length > 0, 'a scan told to use the owner\'s environment');
  sent.length = 0;
  await scanMarket({fast:true,symbols:['SPY']});
  assert.equal(sent.length, 0, 'a scan by default');
  delete process.env.VERCEL_ENV;
});

test('Tradier\'s hourly Greeks have their own time and never age or renew a quote', async () => {
  const now = Date.parse('2026-12-29T16:00:30Z'), bidAt = now-14_000;
  const option = {symbol:'SPY270115P00500000',root_symbol:'SPY',option_type:'put',strike:500,expiration_date:'2027-01-15',contract_size:100,bid:2.1,ask:2.2,bid_date:bidAt,ask_date:bidAt+4_000,
    volume:50,open_interest:500,greeks:{delta:-.25,mid_iv:.2,updated_at:'2026-12-29 15:00:02'}};
  const read = async (change:object) => {
    const fetcher = (async (url:string|URL) => {
      const path = String(url);
      return Response.json(path.includes('options/chains') ? {options:{option:[{...option,...change}]}} : path.includes('options/expirations') ? {expirations:{date:['2027-01-15']}} :
        path.includes('tradier.com/v1/markets/quotes') ? {quotes:{quote:{symbol:'SPY',last:510,bid:509.9,ask:510.1,bid_date:bidAt,ask_date:bidAt,trade_date:bidAt}}} : {});
    }) as typeof fetch;
    const {puts:[put]} = await createMarketDataEngine({env:{TRADIER_API_TOKEN:TOKEN} as unknown as NodeJS.ProcessEnv,fetcher,now:() => now}).chain('SPY','2027-01-15');
    return [put.quoteAt,put.greeksAt];
  };
  assert.deepEqual(await read({}), [new Date(bidAt).toISOString(),'2026-12-29T15:00:02.000Z'], 'the older side of the quote, and Greeks an hour old');
  assert.deepEqual(await read({bid_date:0,ask_date:0}), [null,'2026-12-29T15:00:02.000Z'], 'Greeks never stand in for a missing quote time');
  assert.deepEqual((await read({greeks:null}))[1], null);
});

test('the token check names a sandbox token, measures quote and Greeks separately, and never prints the token', async () => {
  const now = Date.parse('2026-12-29T16:00:30Z'), lines:string[] = [], asked:string[] = [], log = (line:string) => { lines.push(line); };
  const answers = (sandbox:boolean) => (async (input:string) => {
    const url = new URL(input), path = url.pathname;
    asked.push(url.host);
    if (sandbox !== (url.host === 'sandbox.tradier.com')) return new Response('Invalid Access Token',{status:401});
    return Response.json(path.endsWith('quotes') ? {quotes:{quote:{last:510,bid_date:now-2_000,ask_date:now-1_000}}} :
      path.endsWith('expirations') ? {expirations:{date:['2027-01-08','2027-01-15','2027-01-22','2027-02-19']}} :
      {options:{option:[{option_type:'put',strike:500,bid:2.1,ask:2.2,bid_date:now-5_000,ask_date:now-3_000,greeks:{delta:-.3,updated_at:'2026-12-29 15:00:30'}}]}},
      {headers:{'X-Ratelimit-Allowed':'120','X-Ratelimit-Used':'3','X-Ratelimit-Available':'117'}});
  }) as unknown as typeof fetch;
  const live = await checkTradier({token:TOKEN,fetcher:answers(false),now:() => now,log});
  assert.deepEqual([live.environment,live.expiration,live.option,live.greeksMinutes,live.fresh], ['Production','2027-01-15',{bid:5,ask:3},60,true]);
  const test = await checkTradier({token:TOKEN,fetcher:answers(true),now:() => now,log});
  assert.deepEqual([test.environment,test.greeksMinutes], ['Sandbox',60]);
  const before = asked.length;
  assert.equal(await checkTradier({token:undefined,fetcher:answers(false),log}), null);
  assert.equal(asked.length, before, 'no token, no request');
  assert.ok(lines.length > 10 && !lines.join('\n').includes(TOKEN));
});
