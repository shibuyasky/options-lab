import {token} from './security.ts';
export function redisConfig(env = process.env) {
  const url = URL.parse(env.UPSTASH_REDIS_REST_URL?.trim() ?? '');
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return url?.protocol === 'https:' && token ? {url, token} : null;
}

export async function command<T>(args:(string|number)[],env = process.env,timeoutMs = 5000):Promise<T>{const config=redisConfig(env);if(!config)throw Error('Redis unavailable');const r=await fetch(config.url.href,{method:'POST',headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(timeoutMs)});if(!r.ok)throw Error('Redis unavailable');const j=await r.json();if(j.error)throw Error('Redis command failed');return j.result as T;}
export async function rate(key:string,max=60){return await command<number>(['EVAL',"local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n",1,'rate:'+key])<=max;}
export async function acquire(key:string,seconds=30){const owner=token();return await command<string|null>(['SET','lock:'+key,owner,'NX','EX',seconds])==='OK'?owner:null;}
export async function release(key:string,owner:string){return command<number>(['EVAL',"if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,'lock:'+key,owner]);}
export async function cacheQuote(key:string,value:object){await command(['SET','quote:'+key,JSON.stringify(value),'EX',15]);}
export async function readQuote(key:string){const v=await command<string|null>(['GET','quote:'+key]);return v?JSON.parse(v):null;}
