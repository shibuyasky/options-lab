import {QuoteConnectionError,resource} from './robinhoodSession.ts';

type Name='get_option_chains'|'get_equity_quotes'|'get_option_instruments'|'get_option_quotes';
export type QuoteTool=(name:Name,args:Record<string,unknown>)=>Promise<Record<string,any>>;
export async function quoteTools(token:string,request=fetch):Promise<QuoteTool> {
  let serial=0,session='',version='2025-03-26';
  async function rpc(method:string,params:Record<string,unknown>,notification=false) {
    const id=notification?undefined:++serial;
    const res=await request(resource,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream',
        ...(method==='initialize'?{}:{'MCP-Protocol-Version':version}),...(session?{'Mcp-Session-Id':session}:{})},
      body:JSON.stringify({jsonrpc:'2.0',method,params,id})});
    if(!res.ok) throw new QuoteConnectionError('Robinhood quotes returned HTTP '+res.status+(res.status===401?' — reconnect Robinhood quotes.':'.'));
    if(method==='initialize') session=res.headers.get('mcp-session-id')??'';
    if(notification) { await res.body?.cancel(); return; }
    function read(msg:any) {
      if(msg?.id!==id||msg.error||!msg.result) throw new QuoteConnectionError('Robinhood could not complete the quote request.');
      return msg.result;
    }
    if(!res.headers.get('content-type')?.includes('text/event-stream')) return read(await res.json());
    const reader=res.body?.getReader();
    if(!reader) throw new QuoteConnectionError('Missing Robinhood response.');
    const decoder=new TextDecoder();
    let buffer='';
    try {
      while(true) {
        const {done,value}=await reader.read();
        buffer+=decoder.decode(value,{stream:!done});
        const events=buffer.split(/\r?\n\r?\n/);
        buffer=events.pop()??'';
        for(const event of events) {
          const data=event.split(/\r?\n/).filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trimStart()).join('\n');
          if(data) { const msg=JSON.parse(data); if(msg.id===id) return read(msg); }
        }
        if(done||buffer.length>4_000_000) break;
      }
    } finally { await reader.cancel(); }
    throw new QuoteConnectionError('Incomplete Robinhood quote response.');
  }
  const hello=await rpc('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'options-lab-preview',version:'1'}});
  version=hello.protocolVersion;
  await rpc('notifications/initialized',{},true);
  return async(name,args)=>{
    const reply=await rpc('tools/call',{name,arguments:args});
    if(reply.isError) throw new QuoteConnectionError('Robinhood declined '+name+'. Check your connection and quote access.');
    const payload=reply.structuredContent??JSON.parse(reply.content.find((row:{type:string})=>row.type==='text').text);
    return payload.data??payload;
  };
}
