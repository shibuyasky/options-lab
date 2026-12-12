import {appendFileSync,mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {registerLocalClient} from '../src/services/robinhoodSession.ts';
import {localQuotes} from '../src/services/robinhoodLocal.ts';

// Events are stage names and error categories only: never tokens, codes, cookies or URLs.
const folder=join(process.env.LOCALAPPDATA??join(homedir(),'.local','state'),'OptionsLab');
try { mkdirSync(folder,{recursive:true}); } catch {}
const file=join(folder,'local-quotes.log');
const log=message=>{
  const line=new Date().toISOString()+' '+message;
  console.log(line);
  try { appendFileSync(file,line+'\n'); } catch {}
};
const client=await registerLocalClient();
const server=localQuotes(client,fetch,log);
server.on('error',err=>{log('Cannot start local quotes '+err.code);process.exitCode=1;});
server.listen(49176,'127.0.0.1',()=>log('Options Lab Local Quotes ready on localhost:49176 (pid '+process.pid+')'));
