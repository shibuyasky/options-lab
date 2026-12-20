import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser ES module
import {selectAccount} from '../public/accountState.js';
// @ts-ignore Browser ES module
import {parseTickers} from '../public/tickerChips.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('sync button stays disabled until connected and during sync',()=>{
 const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const prefix=source.slice(source.indexOf('let portfolioConnected'),source.indexOf("const authOrigin"));
 const button={disabled:false,title:''},help={textContent:''};
 const context=vm.createContext({selectAccount,document:{getElementById:(id:string)=>id==='sync-broker'?button:help}});
 vm.runInContext(prefix+'updateSyncButton();',context);
 assert.equal(button.disabled,true);assert.equal(help.textContent,'Connect a brokerage first');
 vm.runInContext('portfolioSyncAvailable=true;updateSyncButton();',context);
 assert.equal(button.disabled,false);assert.equal(help.textContent,'');
 vm.runInContext('portfolioConnected=false;updateSyncButton();',context);
 assert.equal(button.disabled,false);
 vm.runInContext('brokerageSyncing=true;updateSyncButton();',context);
 assert.equal(button.disabled,true);
});

test('scanner submits selected filters for every watch ticker and labels estimates',async()=>{
 const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const node=(tag:string,textContent='',className='')=>({tag,textContent,className,dataset:{} as Record<string,string>,
  children:[] as unknown[],append(...children:unknown[]){this.children.push(...children);}});
 let submit:(event:{preventDefault:()=>void})=>Promise<void>=async()=>assert.fail('Scan handler missing');
 const target={...node('div'),replaceChildren(...children:unknown[]){this.children=children;}};
 const status=node('p');
 const elements:Record<string,unknown>={
  'scanner-form':{contains:()=>false,addEventListener:(type:string,handler:typeof submit)=>{assert.equal(type,'submit');submit=handler;}},
  'scan-market':{disabled:false},
  'scanner-status':status,
  'scanner-results':target,
  'watch-symbols':{value:'abc, XYZ, abc'},
  'scanner-template':{value:'wheel',selectedOptions:[{textContent:'Wheel Strategy'}]},
  'scanner-kind':{value:'PUT'},
 };
 const requests:string[]=[];
 const context=vm.createContext({
  document:{getElementById:(id:string)=>elements[id]},URLSearchParams,AbortController,node,parseTickers,
  money:(value:number)=>'$'+value,accountLabel:(account:{name:string})=>account.name,
  number:String,dateLabel:String,badge:(text:string)=>node('span',text,'badge'),
  dataTable:(title:string,headers:string[],rows:unknown[][])=>({title,headers,rows}),
  busy:()=>{},
  skeleton:()=>({replaceWith(this:unknown,element:unknown){target.children[target.children.indexOf(this)]=element;}}),
  emptyState:(title:string,description:string)=>({title,description}),
  feedback:(element:typeof status,text:string,state:string)=>{element.textContent=text;element.dataset.state=state;},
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
 vm.runInContext(source.slice(source.indexOf('function optionType'),source.indexOf('const portfolioInsights ='))+
  '\nsetupScanner(brokerApi);',context);
 await submit({preventDefault(){}});
 assert.deepEqual(requests,['portfolio','market/options/ABC?template=wheel&kind=PUT','market/options/XYZ?template=wheel&kind=PUT']);
 const rendered=JSON.stringify(target.children);
 assert.match(rendered,/Theoretical · Black–Scholes/);
 assert.match(rendered,/Estimated premium \/ share/);
 assert.match(rendered,/Market data unavailable/);
 assert.match(rendered,/\$1.25/);
 assert.doesNotMatch(rendered,/"Bid"|"Ask"/);
 assert.equal(status.dataset.state,'error');
 assert.match(status.textContent,/1 of 2 tickers scanned/);
});

