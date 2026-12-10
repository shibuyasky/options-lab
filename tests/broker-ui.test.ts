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

