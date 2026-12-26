import assert from 'node:assert/strict';
import test from 'node:test';
import {createMarketOverview} from '../src/services/marketOverview.ts';
import {createMarketDataEngine} from '../src/services/marketDataEngine.ts';
// @ts-ignore Browser modules
import {scoreRow} from '../public/components/scoreBreakdown.js';
// @ts-ignore Browser modules
import {rankPuts,defaults} from '../public/csp.js';
// @ts-ignore Browser modules
import {pricedAt,targetPrice} from '../public/components/priceNegotiator.js';
// @ts-ignore Browser modules
import * as scanner from '../public/scannerReview.js';
// @ts-ignore Browser modules
import * as board from '../public/components/leaderboardView.js';
// @ts-ignore Browser modules
import * as desk from '../public/paperDesk.js';

const now = Date.parse('2026-12-25T17:00Z');
const expiry = '2026-12-31';
function fixture(offline = false, nasdaq = false) {
  const earnings = Date.parse('2027-02-24T21:00Z') / 1000;
  const fetcher:typeof fetch=async input=>{
    const url = new URL(String(input));
    if (nasdaq && url.hostname==='api.nasdaq.com' && url.pathname.endsWith('/info'))
      return Response.json({data:{primaryData:{lastSalePrice:'$142.00'}}});
    if (!offline) {
      if (url.pathname === '/v8/finance/chart/NVDA') return Response.json({chart:{result:[{meta:{symbol:'NVDA'},
        timestamp:Array.from({length:22},(_,i)=>now/1000-(21-i)*86400),
        indicators:{quote:[{close:Array.from({length:22},(_,i)=>i%2?505:500)}]}}]}});
      if (url.hostname === 'fc.yahoo.com') return new Response('', {status:404,headers:{'Set-Cookie':'A3=test; Path=/'}});
      if (url.pathname === '/v1/test/getcrumb') return new Response('fixture');
      if (url.pathname.endsWith('/options/KO')) {
        const date=Date.parse('2027-02-09T21:00Z')/1000;
        return Response.json({optionChain:{result:[{quote:{regularMarketPrice:65,earningsTimestampStart:date,earningsTimestampEnd:date}}]}});
      }
      if (url.pathname.endsWith('/AMD')) return new Response(null,{status:403});
      if (url.pathname.startsWith('/v7/finance/options/')) return Response.json({optionChain:{result:[{quote:{
        regularMarketPrice:url.pathname.endsWith('/SPY') ? 740.23 : 141.83, regularMarketTime:now/1000,
        earningsTimestampStart:earnings, earningsTimestampEnd:earnings}}]}});
    }
    return new Response(null,{status:403});
  };
  const engine=createMarketDataEngine({env:{}, now:()=>now, fetcher});
  return {overview:createMarketOverview(fetcher,()=>now,{}).bind(null,engine)};
}

test('1.1 overview tries Yahoo before simulating seeded symbols when Cboe and Nasdaq refuse',async()=>{
  const engine=fixture();
  const data=await engine.overview('SPY,NVDA',undefined,true);
  assert.equal(data.dataSource,'delayed');
  assert.deepEqual(data.quotes.map(q=>[q.provider,q.price,q.analyticsSource]),[['Yahoo',740.23,'delayed'],['Yahoo',141.83,'delayed']]);
  const nvda=data.quotes[1];
  assert.equal(nvda.ivRank,null);
  assert.ok('hv30' in nvda && nvda.hv30! > 15 && nvda.hv30! < 17);
  const mixed=await engine.overview('NVDA,AMD',undefined,true);
  assert.equal(mixed.dataSource,'simulated');
  assert.deepEqual(mixed.quotes.map(q=>q.dataSource),['delayed','simulated']);
  assert.equal((await engine.overview('NVDA')).dataSource,'simulated','closed opt-out');
  assert.equal((await fixture(true).overview('NVDA',undefined,true)).quotes[0].dataSource,'simulated');
});

test('1.2 simulated IV rank and realized volatility cannot affect a real contract',()=>{
  const real={ticker:'NVDA',kind:'PUT',source:'delayed',spot:141.83,strike:138,expiration:expiry,
    bid:1.2,ask:1.25,delta:-.25,iv:.43,volume:200,openInterest:600};
  const volatility={analyticsSource:'simulated',ivRank:54,hv30:26.5};
  assert.deepEqual(scoreRow(real,{now,volatility}),scoreRow(real,{now}));
  assert.notDeepEqual(scoreRow({...real,source:'simulated'},{now,volatility}),scoreRow(real,{now}));
});

test('1.3 a single Yahoo earnings date is an estimate and ETFs stay exempt',async()=>{
  const {quotes}=await fixture().overview('NVDA,SPY',undefined,true);
  assert.deepEqual(quotes[0].earnings,{date:'2027-02-24',status:'estimated'});
  assert.deepEqual(quotes[1].earnings,{date:null,status:'not-applicable'});
  const ko=await fixture().overview('KO',undefined,true);
  assert.deepEqual(ko.quotes[0].earnings,{date:'2027-02-09',status:'estimated'});
  const preferred=await fixture(false,true).overview('NVDA',undefined,true);
  assert.equal(preferred.quotes[0].provider,'Nasdaq');
  assert.equal(preferred.quotes[0].price,142);
  assert.deepEqual(preferred.quotes[0].earnings,quotes[0].earnings);
});

const sofi={ticker:'SOFI',kind:'PUT',spot:14,strike:13,expiration:expiry,bid:.12,ask:.14,
  multiplier:100,delta:-.2,volume:200,openInterest:500,source:'manual',quoteAt:new Date(now).toISOString()};
test('1.4 crossing the selected band shows target and bid yields without changing the verdict',()=>{
  const [row]=rankPuts([sofi],{...defaults,research:true},now);
  const shown=pricedAt(row,targetPrice(row));
  assert.equal(shown.limit,.13);
  assert.equal(scanner.statusPill(shown)[0],'Below Target');
  assert.equal(scanner.yieldComparison(shown),'5.00% at target · 4.62% at the bid');
  assert.equal(scanner.yieldComparison(pricedAt(row,row.bid)),null);
  const [wide]=rankPuts([sofi],{...defaults,low:4,research:true},now);
  assert.equal(scanner.yieldComparison(pricedAt(wide,.13)),null);
  const [upper]=rankPuts([sofi],{...defaults,low:4,high:4.9,research:true},now);
  assert.equal(scanner.yieldComparison(pricedAt(upper,.13)),'5.00% at target · 4.62% at the bid');
});

test('1.5 the concentration guide counts held shares and open puts and leaves capacity intact',()=>{
  const account={net:100000,power:100000}, row={...sofi,collateral:1300};
  assert.equal(scanner.maxLabel('76',row,account),'76 · 20% guide: 15');
  assert.equal(scanner.maxLabel('7',{...row,collateral:13800},account),'7 · 20% guide: 1');
  assert.equal(scanner.maxLabel('76',row,{net:null}),'76');
  assert.equal(scanner.maxLabel('76',row,{...account,complete:false}),'76');
  const trades=[{...sofi,contracts:2},{...sofi,ticker:'OTHER',contracts:8}];
  assert.equal(scanner.maxLabel('74',row,{...account,trades,holdings:[{ticker:'SOFI',shares:100}]}),'74 · 20% guide: 12');
  assert.equal(scanner.maxLabel('76',row,{...account,holdings:[{ticker:'SOFI',shares:1500}]}),'76 · 20% guide: 0');
});

test('1.6 Practice journal discloses excluded fees even before the first trade',()=>{
  assert.deepEqual(desk.journalStats([],0).at(-1),['Commissions / fees','Not simulated · about $0.65 per contract']);
});

test('1.7 repeated loads leave the in-flight request alive, changes supersede, retries and reopen work',()=>{
  const pending=board.leaderboardRequests();
  const first=pending.start('strategy=cc');
  assert.equal(pending.start('strategy=cc'),null);
  assert.ok(first.current());
  const second=pending.start('strategy=csp');
  assert.ok(first.signal.aborted);
  pending.finish(first);
  assert.equal(pending.start('strategy=csp'),null);
  pending.finish(second);
  assert.ok(pending.start('strategy=csp'));
  pending.cancel();
  assert.ok(pending.start('strategy=csp'));
});

test('1.8 Leaderboard shows New York days left and keeps snapshot DTE in the tooltip',()=>{
  const row=Object.freeze({expiration_date:expiry,dte:7});
  assert.deepEqual(board.expiryDisplay(row,Date.parse('2026-12-26T04:59Z')),{days:6,title:'7 DTE at snapshot'});
  assert.equal(board.expiryDisplay(row,Date.parse('2026-12-26T05:00Z')).days,5);
  assert.equal(board.expiryDisplay(row,Date.parse('2027-01-01T17:00Z')).days,0);
  const active={...row};
  board.applyTick({querySelectorAll:()=>[],querySelector:()=>null},active,{dte:6});
  assert.equal(board.expiryDisplay(active,now).title,'7 DTE at snapshot');
});
