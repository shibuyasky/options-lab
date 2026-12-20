import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore ES module with shared browser ranking rules
import {fillMatches,permitted,preview,qualify,ruleMatches,screenRows,ticketMatches} from '../scripts/agents/paper-wheel.mjs';
// @ts-ignore Browser ES module
import {lookupSymbols,resolveTicker} from '../public/tickerSuggest.js';

const now=Date.parse('2026-12-10T16:00:00Z');
const timestamp=new Date(now).toISOString();
const holding={ticker:'ABC',available:1,basis:54,shares:100};
const quote={kind:'PUT',deltaSource:'reported',expiration:'2027-01-09',strike:50,delta:-.25,quoteAt:timestamp,iv:.36,
  bid:2.5,ask:2.55,multiplier:100,volume:100,openInterest:500};
const call={...quote,kind:'CALL',strike:60,delta:.25,bid:2.75,ask:2.8};
const chain={provider:'Test only',symbol:'ABC',dataSource:'live',spot:55,expiration:quote.expiration,
  puts:[quote],calls:[call],asOf:timestamp,retrievedAt:timestamp};

test('paper agent only permits same-Preview read-only assets, public session and quote reads',()=>{
  for(const p of ['/','/app.js','/styles.css','/vendor/lightweight-charts.mjs','/api/auth/session','/api/market/chain?symbol=ABC','/api/market/chart?symbol=ABC&interval=5m']){
    assert.ok(permitted('GET',preview+p));
    assert.equal(permitted('POST',preview+p),false);
  }
  for(const url of ['https://options-lab-one.vercel.app/',preview+'.evil.test/',preview+'/api/brokers/connect',
    preview+'/api/orders/submit',preview+'/api/journal',preview+'/api/portfolio',preview+'/api/orders/submit.js',
    'http://localhost:49176/','https://example.com/app.js']){
    assert.equal(permitted('GET',url),false);
  }
});

test('two exact paper tickets pass the same Wheel gate using fresh test quotes',()=>{
  const put=qualify(chain,'PUT',holding,5000,now)[0];
  const cc=qualify(chain,'CALL',holding,0,now)[0];
  assert.equal(put.monthly,5);
  assert.equal(cc.monthly,5);
  assert.equal(ticketMatches('Jan 9, 2027 put · $50.00 strike · $250.00 simulated premium per contract.',put),true);
  assert.equal(ticketMatches('Jan 9, 2027 call · $60.00 strike · $275.00 simulated premium per contract.',cc),true);
  assert.equal(ticketMatches('Jan 9, 2027 call · $65.00 strike · $275.00 simulated premium per contract.',cc),false);
  assert.equal(qualify(chain,'PUT',holding,4999,now).length,0);
  for(const change of [{available:0},{shares:99},{basis:61},{basis:null}]){
    assert.deepEqual(qualify(chain,'CALL',{...holding,...change},100000,now),[]);
  }
});

test('rounding, modeled or old quotes, wrong kind and invalid DTE cannot authorize simulation',()=>{
  for(const change of [{dataSource:'simulated'},{dataSource:'delayed'},{asOf:null},{symbol:'XYZ'},
    {asOf:new Date(now-120001).toISOString()},{retrievedAt:'bad'}]){
    assert.deepEqual(qualify({...chain,...change},'PUT',holding,100000,now),[]);
  }
  for(const change of [{bid:2.49999},{delta:-.30001},{delta:.25},{deltaSource:'modeled'},{quoteAt:null},
    {deltaSource:undefined},{deltaSource:'unknown'},{kind:'CALL'},
    {volume:0},{multiplier:10},{ask:5},{expiration:'2026-12-10'},{expiration:'2027-02-17'}]){
    const q={...quote,...change};
    assert.deepEqual(qualify({...chain,puts:[q],expiration:q.expiration},'PUT',holding,100000,now),[]);
  }
  const result=screenRows([quote,{...quote,expiration:'2026-12-10'}],'PUT',55,holding,5000,now);
  assert.equal(result.inWindow,2);
  assert.equal(result.target,1);
});

test('ticker entry works without an account, and from the static directory when search is down',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async(url:string)=>{
    if(url.startsWith('/api/market/symbols?'))return new Response('{}',{status:503});
    if(url!=='/symbols.json')throw Error('Unexpected network call');
    return new Response(JSON.stringify([['NVDA','NVIDIA Corporation'],['OSCR','Oscar Health Inc.']]));
  });
  const old=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{getElementById:()=>({hidden:true})}});
  try{
    assert.equal(await lookupSymbols('NV',undefined,{typeahead:true}),null);
    assert.equal((await resolveTicker('nvda')).symbol,'NVDA');
    // A company name still resolves from the static directory.
    assert.deepEqual(await resolveTicker('oscar'),{symbol:'OSCR',name:'Oscar Health Inc.',corrected:true});
    assert.ok(fetch.mock.calls.some(call=>String(call.arguments[0]).startsWith('/api/market/symbols?')),'search needs no sign-in');
  }finally{
    if(old)Object.defineProperty(globalThis,'document',old);
    else Reflect.deleteProperty(globalThis,'document');
  }
});

test('paper evidence requires exact fill terms and two new enabled management rules',()=>{
  const row={...call,ticker:'ABC'};
  const cells=['Dec 10, 2026','ABC','Sold covered call · Jan 9, 2027','$60.00','$275.00'];
  assert.equal(fillMatches(cells,row),true);
  for(const change of [{kind:'PUT'},{expiration:'2027-01-10'},{strike:61},{ticker:'XYZ'},{bid:2.74}]){
    assert.equal(fillMatches(cells,{...row,...change}),false);
  }
  const rules=[{title:'ABC · Jan 9, 2027 · CALL $60.00',condition:'Profit target ≥ 50%',active:true},
    {title:'ABC · Jan 9, 2027',condition:'DTE ≤ 21 days',active:true}];
  assert.equal(ruleMatches([],rules,row),true);
  assert.equal(ruleMatches(rules,rules,row),false);
  assert.equal(ruleMatches([],rules,{...row,strike:65}),false);
  assert.equal(ruleMatches([],rules.slice(0,1),row),false);
});
