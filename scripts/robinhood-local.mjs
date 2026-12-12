import {registerLocalClient} from '../src/services/robinhoodSession.ts';
import {localQuotes} from '../src/services/robinhoodLocal.ts';

const log=message=>console.log(new Date().toISOString(),message);
const client=await registerLocalClient();
const server=localQuotes(client,fetch,log);
server.on('error',err=>{console.error('Cannot start local quotes',err.code);process.exitCode=1;});
server.listen(49176,'127.0.0.1',()=>log('Options Lab Local Quotes ready on localhost:49176'));
