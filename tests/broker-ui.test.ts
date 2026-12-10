import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('sync button stays disabled until connected and during sync',()=>{
 const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const prefix=source.slice(source.indexOf('let portfolioConnected'),source.indexOf("const authOrigin"));
 const button={disabled:false,title:''},help={textContent:''};
 const context=vm.createContext({document:{getElementById:(id:string)=>id==='sync-broker'?button:help}});
 vm.runInContext(prefix+'updateSyncButton();',context);
 assert.equal(button.disabled,true);assert.equal(help.textContent,'Connect a brokerage first');
 vm.runInContext('portfolioConnected=true;updateSyncButton();',context);
 assert.equal(button.disabled,false);assert.equal(help.textContent,'');
 vm.runInContext('brokerageSyncing=true;updateSyncButton();',context);
 assert.equal(button.disabled,true);
});

test('scanner submits selected filters for every watch ticker and labels estimates',async()=>{
 const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const node=()=>({textContent:'',children:[] as unknown[],append(child:unknown){this.children.push(child);},
  replaceChildren(){this.children.length=0;}});
 let click:()=>Promise<void>=async()=>assert.fail('Scan handler missing');
 const target=node();
 const elements:Record<string,unknown>={
  'scan-market':{disabled:false,addEventListener:(_type:string,handler:()=>Promise<void>)=>{click=handler;}},
  'scanner-status':node(),
  'scanner-results':target,
  'watch-symbols':{value:'abc, XYZ, abc'},
  'scanner-template':{value:'wheel',selectedOptions:[{textContent:'Wheel Strategy'}]},
  'scanner-kind':{value:'PUT'},
 };
 const requests:string[]=[];
 const context=vm.createContext({
  document:{getElementById:(id:string)=>elements[id],createElement:node},URLSearchParams,
  currency:(value:number)=>`$${value}`,accountLabel:(account:{name:string})=>account.name,
  portfolioTable:(title:string,headers:string[],rows:unknown[][])=>({title,headers,rows}),
  brokerApi:async(path:string)=>{
   requests.push(path);
   if(path==='portfolio')return {accounts:[]};
   if(path.includes('/XYZ?'))throw Error('Market data unavailable');
   return {source:'theoretical',sourceLabel:'Theoretical / Estimated Chain (No Live Chain API Key)',
    available:true,underlying:null,assumptions:{volatility:0.3,riskFreeRate:0.04,dividendYield:0},analysis:[],
    candidates:[{kind:'PUT',account:{name:'Cash account'},expiration:'2026-01-16',strike:95,estimatedPrice:1.25,
     dte:12,annualizedYield:0.4,maxContracts:1}]};
  },
 });
 vm.runInContext(source.slice(source.indexOf('function appendScannerText')),context);
 await click();
 assert.deepEqual(requests,['portfolio','market/options/ABC?template=wheel&kind=PUT','market/options/XYZ?template=wheel&kind=PUT']);
 const rendered=JSON.stringify(target.children);
 assert.match(rendered,/Theoretical \/ Estimated Chain \(No Live Chain API Key\)/);
 assert.match(rendered,/Estimated premium \/ share/);
 assert.match(rendered,/Market data unavailable/);
 assert.match(rendered,/\$1.25/);
 assert.doesNotMatch(rendered,/"Bid"|"Ask"/);
});

