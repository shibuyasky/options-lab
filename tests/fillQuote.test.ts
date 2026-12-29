// The quote saved with a fill, and the fills the chart adds to the journal's, on the real tables with the site's own role.
import assert from 'node:assert/strict';
import test from 'node:test';
import {tenant} from '../src/db.ts';
import {marketDate} from '../src/market-date.ts';
import {hash} from '../src/security.ts';
import {marketDataEngine,publicMarketEngine} from '../src/services/marketDataEngine.ts';
import {snaptradeClient} from '../src/services/snaptrade.ts';
import {readWheelLedger,syncWithJournal} from '../src/services/wheelLedger.ts';
import {configured,leaderboardDatabase} from './leaderboardDatabase.ts';
// @ts-ignore Browser modules
const {nearFill} = await import('../public/components/tradeStatsDrawer.js');
// @ts-ignore Browser modules
const {liveFills} = await import('../public/liveFills.js');

const day = 86_400_000, iso = (at:number) => new Date(at).toISOString(), now = Date.now(), expiration = iso(now+30*day).slice(0,10);

test('a sale seen on its own day keeps the quote of that sync, through later syncs and for nobody else', {skip:!configured}, async t => {
  const {call,member} = await leaderboardDatabase(t);
  const keep = ['BROKER_ENCRYPTION_KEY','SNAPTRADE_CLIENT_ID','SNAPTRADE_CONSUMER_KEY'].map(k => [k,process.env[k]] as const);
  Object.assign(process.env,{BROKER_ENCRYPTION_KEY:'ab'.repeat(32),SNAPTRADE_CLIENT_ID:'test-client',SNAPTRADE_CONSUMER_KEY:'test-consumer-key'});
  t.after(() => { for (const [k,v] of keep) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  const me = await member(), other = await member(), sdk = snaptradeClient(), api = (part:object) => Object.getPrototypeOf(part), as_of = iso(now);
  const option = (id:string, type:string, at:number|string, strike:number, price:string, units = '1') => ({transaction_id:id,type,date:typeof at === 'number' ? iso(at) : at,units,price,amount:null,fee:'0',
    priced_in:{kind:'cash',code:'USD'},instrument:{kind:'option',option_type:'PUT',strike_price:String(strike),expiration_date:expiration,multiplier:100,underlying:{symbol:'ABC',currency:'USD'}}});
  const activities:object[] = [option('old','SELL_TO_OPEN',now-20*day,70,'0.9'),option('old-close','BUY_TO_CLOSE',iso(now-15*day).slice(0,10),70,'0.2')];
  t.mock.method(api(sdk.authentication),'registerSnapTradeUser',async () => ({data:{userSecret:'broker-user-secret-1'}}));
  t.mock.method(api(sdk.authentication),'loginSnapTradeUser',async () => ({data:{redirectURI:'https://connect.snaptrade.com/x'}}));
  t.mock.method(api(sdk.connections),'listBrokerageAuthorizations',async () => ({data:[]}));
  t.mock.method(api(sdk.accountInformation),'listAllUserAccounts',async () => ({data:{results:[{kind:'investment',id:'acct-'+me.id.slice(0,8),display_name:'Roth'}]}}));
  t.mock.method(api(sdk.accountInformation),'getAccountBalancesV2',async () => ({data:{cash:[{currency:'USD',amount:'50000'}],net_value:{currency:'USD',amount:'50000'},data_freshness:{as_of}}}));
  t.mock.method(api(sdk.accountInformation),'getAllAccountPositions',async () => ({data:{data_freshness:{as_of},results:[]}}));
  t.mock.method(api(sdk.accountInformation),'getAccountTransactions',async () => ({data:{data:activities,pagination:{offset:0,limit:1000,total:activities.length}}}));
  assert.equal((await call('broker/connect',{method:'POST',secret:me.secret})).status, 200);

  let asked = 0, bid = 1.1, quoteAt = iso(now), dataSource = 'live';
  const engine = {chain:async (symbol:string) => { asked++; return {symbol,dataSource,calls:[],puts:[{strike:80,expiration,bid,ask:bid+.1,quoteAt},{strike:75,expiration,bid:.5,ask:.6,quoteAt}]}; }} as unknown as typeof marketDataEngine;
  const run = <T>(work:Parameters<typeof tenant<T>>[1]) => tenant(hash(me.secret),work);
  const sync = async () => { assert.equal((await syncWithJournal(run,me.id,snaptradeClient(),engine)).journal.imported, true); return run(c => readWheelLedger(c,me.id)); };
  const contract = {ticker:'ABC',kind:'PUT',strike:80,expiration,accountId:'acct-'+me.id.slice(0,8)};

  let ledger = await sync();
  assert.deepEqual([asked,ledger.fillQuotes], [0,[]], 'no quote is asked for an old sale');
  // The journal skips history older than a week, so the ledger hands the chart those two. One has a time and one only a date.
  assert.deepEqual(ledger.fills.map(f => [f.trade.action,f.at === null]).sort(), [['Bought to close',true],['Sold to open',false]]);

  // Sold today. A simulated chain and a quote from another day are not evidence, and the next sync may still find a real one.
  activities.push(option('a','SELL_TO_OPEN',now,80,'1.2','2'));
  dataSource = 'simulated'; assert.deepEqual((await sync()).fillQuotes, []);
  dataSource = 'live'; quoteAt = iso(now-3*day); assert.deepEqual((await sync()).fillQuotes, []);
  quoteAt = iso(now); ledger = await sync();
  assert.deepEqual(ledger.fillQuotes, [{...contract,contracts:2,bid:1.1,ask:1.2000000000000002,at:quoteAt}]);
  assert.equal(ledger.fills.length, 2, 'a journaled fill is not listed twice');
  // Later prices never replace it, and the broker's own copy without a quote does not either.
  const before = asked; bid = .4;
  assert.deepEqual((await sync()).fillQuotes, ledger.fillQuotes);
  assert.equal(asked, before, 'one request per sale');
  const {rows} = await run(c => c.query("SELECT count(*)::int AS n FROM journal WHERE source='broker'"));
  assert.equal(rows[0].n, 1);

  assert.deepEqual(nearFill(ledger.fillQuotes,{...contract,contracts:2}), {fillBid:1.1,fillAsk:1.2000000000000002,fillAt:quoteAt});
  assert.deepEqual(nearFill(ledger.fillQuotes,{...contract,contracts:3}), {}, 'part of a position is not a comparison');
  assert.deepEqual(nearFill(ledger.fillQuotes,{...contract,contracts:2,accountId:'another'}), {});
  // A second sale the same day at another price: the average, weighted by contracts.
  activities.push(option('b','SELL_TO_OPEN',now,80,'0.45'));
  assert.ok(Math.abs(nearFill((await sync()).fillQuotes,{...contract,contracts:3}).fillBid-(1.1*2+.4)/3) < 1e-9);
  assert.deepEqual((await tenant(hash(other.secret),c => readWheelLedger(c,other.id))).fillQuotes, []);

  // Through the route, a member's sync asks the public feeds. The owner's Tradier token never answers for them.
  activities.push(option('d','SELL_TO_OPEN',now,75,'0.55'));
  const owners = t.mock.method(marketDataEngine,'chain',async () => { throw Error('owner feed used'); });
  const publics = t.mock.method(publicMarketEngine,'chain',async () => { throw Error('feed down'); });
  assert.equal((await call('brokers/sync',{method:'POST',secret:me.secret})).status, 200);
  assert.deepEqual([owners.mock.callCount(),publics.mock.callCount() > 0], [0,true]);

  // A feed outage never fails the sync.
  activities.push(option('c','SELL_TO_OPEN',now,75,'0.55'));
  engine.chain = async () => { throw Error('feed down'); };
  assert.ok((await sync()).fillQuotes.every(q => q.strike !== 75));
  assert.equal(marketDate(now), marketDate(Date.parse(quoteAt)));
});

test('the chart shows a ledger fill with its time, or says that only the date is known', async () => {
  const fill = (at:string|null, action:string) => ({source:'broker',tradedOn:'2026-11-02',at,trade:{ticker:'ABC',side:'PUT',action,strike:70,expiration:'2026-12-18',contracts:1,price:.9,realizedPnl:null}});
  let offline = false;
  const live = liveFills(async (path:string) => {
    if (path === 'wheel') { if (offline) throw Error('ledger offline'); return {data:{fills:[fill('2026-11-02T15:30:00.000Z','Sold to open'),fill(null,'Expired')]}}; }
    return {data:{entries:[fill(null,'Bought to close')]}};
  }, () => {});
  await live.load();
  assert.deepEqual(live.markers('ABC').map((m:{action:string;confirmedAt?:string}) => [m.action,m.confirmedAt]),
    [['Bought to close',undefined],['Sold to open','2026-11-02T15:30:00.000Z'],['Expired',undefined]]);
  offline = true;
  await live.load();
  assert.equal(live.markers('ABC').length, 1, 'the journal still draws alone');
});
