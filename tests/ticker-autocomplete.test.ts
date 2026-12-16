import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
// @ts-ignore Browser ES module
import {attachTickerSuggest,loadDirectory,rankMatches} from '../public/tickerSuggest.js';
// @ts-ignore Browser ES module
import {loadChain, previewChain, practiceSpot, spotUnavailable} from '../public/components/chainData.js';

const directory=JSON.parse(readFileSync(new URL('../public/symbols.json',import.meta.url),'utf8'))
  .map(([symbol,name,type]:string[])=>({symbol,name,type:type??'stock'}));
const top=(q:string)=>rankMatches(q,directory)[0]?.symbol;

test('autocomplete finds companies by name, case-insensitive',()=>{
  for(const q of ['oscar','Oscar','OSCAR'])assert.equal(top(q),'OSCR');
  for(const q of ['apple','Apple','APPLE'])assert.equal(top(q),'AAPL');
  assert.equal(top('webull'),'BULL');
});

test('autocomplete ranks exact ticker, then ticker prefix, then name',()=>{
  const rows=[{symbol:'AMAT',name:'Applied Materials'},{symbol:'APLE',name:'Apple Hospitality'},
    {symbol:'APP',name:'AppLovin'},{symbol:'AAPL',name:'Apple Inc.'},{symbol:'APPF',name:'AppFolio'}];
  assert.deepEqual(rankMatches('app',rows).map((m:{symbol:string})=>m.symbol),['APP','APPF','AMAT','APLE','AAPL']);
  assert.deepEqual(rankMatches('',rows),[]);
  assert.equal(rankMatches('a',directory).length,8);
});

test('practice chains anchor to the real spot and never invent one',async()=>{
  const now=Date.parse('2026-12-14T16:00:00Z');
  const chain=previewChain('OSCR',undefined,23.56,now);
  assert.equal(chain.spot,23.56);
  const strikes=chain.puts.map((q:{strike:number})=>q.strike);
  assert.ok(Math.min(...strikes)>10&&Math.max(...strikes)<40,'strikes sit around the $23.56 spot');
  assert.throws(()=>previewChain('OSCR',undefined,undefined,now),{message:spotUnavailable('OSCR')});

  const calls:string[]=[];
  const api=async(path:string)=>{calls.push(path);return {quotes:[{symbol:'OSCR',price:23.56}]};};
  assert.equal((await loadChain({api,mode:'paper',symbol:'OSCR'})).spot,23.56);
  assert.deepEqual(calls,['market/tape?symbols=OSCR']);
  const down=async()=>{throw Error('offline');};
  await assert.rejects(practiceSpot(down,'FWDI'),{message:spotUnavailable('FWDI')});
  await assert.rejects(loadChain({api:async()=>({quotes:[]}),mode:'paper',symbol:'ZZZQ'}),{message:/Unable to fetch spot price for ZZZQ/});
});

test('a non-OK directory response is retried',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>++calls===1 ? new Response(null,{status:503}) : Response.json([['TEST','Test']]));
  assert.deepEqual(await loadDirectory(),[]);
  assert.equal((await loadDirectory())[0].symbol,'TEST');
  assert.equal(calls,2);
});

test('Escape dismisses a pending remote match even if the response ignores abort',async t=>{
  class Element extends EventTarget {
    hidden=true;
    value='TEST';
    parentElement={classList:{add(){}}};
    closest(){return null;}
    querySelectorAll(){return [];}
    setAttribute(){} removeAttribute(){} append(){} after(){} replaceChildren(){}
  }
  const input=new Element(),list=new Element();
  const doc={activeElement:input,createElement:(tag:string)=>tag==='ul'?list:new Element(),getElementById:()=>({hidden:false})};
  Object.defineProperty(globalThis,'document',{value:doc,configurable:true});
  t.after(()=>{Reflect.deleteProperty(globalThis,'document');});
  let answer!:(r:Response)=>void;
  const response=new Promise<Response>(resolve=>{answer=resolve;});
  const started=new Promise<void>(resolve=>{t.mock.method(globalThis,'fetch',()=>{resolve();return response;});});
  attachTickerSuggest(input);
  input.dispatchEvent(new Event('input'));
  await started;
  input.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'}));
  answer(Response.json({available:true,suggestions:[{symbol:'TEST',name:'Test'}]}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(list.hidden);
});
