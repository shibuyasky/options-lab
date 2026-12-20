import {isIP} from 'node:net';
import {createHmac} from 'node:crypto';
import {command,redisConfig} from './redis.ts';
import {hash,token} from './security.ts';
export class Throttled extends Error { retryAfter:number; scope:string; constructor(retryAfter:number,scope:string){super('Rate limit');this.retryAfter=retryAfter;this.scope=scope;} }
export function clientIP(headers:Record<string,string|string[]|undefined>,vercel=process.env.VERCEL==='1'){
 // Only use platform-overwritten header on a Vercel-hosted function. No raw XFF fallback.
 const ip=headers['x-vercel-forwarded-for'];
 if(!vercel||typeof ip!=='string'||!isIP(ip.trim())||ip.includes('%'))throw Error('Trusted client IP unavailable');
 const value=ip.trim().toLowerCase();
 return isIP(value)===6?new URL(`http://[${value}]/`).hostname.slice(1,-1):value;
}
function rateLimitKey() {
  const key = process.env.RATE_LIMIT_HMAC_KEY?.trim();
  return key && /^[a-f0-9]{64}$/i.test(key) ? Buffer.from(key, 'hex') : null;
}
export function opaqueKey(value:string){const key=rateLimitKey();if(!key)throw Error('Rate key unavailable');return createHmac('sha256',key).update(value).digest('hex');}
export const WINDOW=`local t=redis.call('TIME'); local now=t[1]*1000+math.floor(t[2]/1000); local w=tonumber(ARGV[1]); redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now-w); if redis.call('ZCARD',KEYS[1])>=tonumber(ARGV[2]) then local first=redis.call('ZRANGE',KEYS[1],0,0,'WITHSCORES'); return math.max(1,math.ceil((tonumber(first[2])+w-now)/1000)) end; redis.call('ZADD',KEYS[1],now,ARGV[3]); redis.call('PEXPIRE',KEYS[1],w); return 0`;
export async function windowLimit(scope:string,key:string,max:number,ms:number){const wait=await command<number>(['EVAL',WINDOW,1,`ol:v22:${scope}:${key}`,ms,max,token()]);if(!Number.isInteger(wait)||wait<0)throw Error('Invalid Redis response');if(wait)throw new Throttled(wait,scope);}

export function createTenantLimiter({
  max = 60, windowMs = 60_000, maxTenants = 10_000, now = () => performance.now(),
  redisLimit = windowLimit, scope = 'session-user',
} = {}) {
  const buckets = new Map<string, number[]>();
  let nextSweep = 0;
  let redisRetryAt = 0;

  function limitInMemory(tenantId: string) {
    const time = now();
    const cutoff = time - windowMs;
    if (time >= nextSweep) {
      for (const [key, timestamps] of buckets) {
        if (timestamps[timestamps.length - 1] <= cutoff) buckets.delete(key);
      }
      nextSweep = time + windowMs;
    }
    const previous = buckets.get(tenantId);
    // Preserve existing windows when the in-process store reaches capacity.
    if (!previous && buckets.size >= maxTenants) {
      throw new Throttled(Math.max(1, Math.ceil((nextSweep - time) / 1000)), scope);
    }
    const recent = previous?.filter(timestamp => timestamp > cutoff) ?? [];
    if (recent.length >= max) {
      throw new Throttled(Math.max(1, Math.ceil((recent[0] - cutoff) / 1000)), scope);
    }
    recent.push(time);
    buckets.set(tenantId, recent);
  }

  return async function limit(tenantId: string): Promise<'redis' | 'memory'> {
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN && now() >= redisRetryAt) {
      try {
        await redisLimit(scope, hash(tenantId), max, windowMs);
        return 'redis';
      } catch (error) {
        if (error instanceof Throttled) throw error;
        redisRetryAt = now() + 5_000;
      }
    }
    limitInMemory(tenantId);
    return 'memory';
  };
}

export const tenantLimit = createTenantLimiter();
/** Signed-in quote polling (tape, chart, option quotes) has its own budget, so polls never starve chain scans. */
export const quoteLimit = createTenantLimiter({max: 120, scope: 'quotes'});
export const quotePaths = new Set(['market/tape', 'market/chart', 'market/option-quotes']);
// Signed-out quote tape (Practice spot, market home): per client IP, Redis-backed with an in-memory fallback.
const tapeLimiter = createTenantLimiter({max: 120, scope: 'public-tape'});
export function publicTapeLimit(headers: Record<string, string | string[] | undefined>, limiter = tapeLimiter) {
  let ip: string;
  try { ip = clientIP(headers); } catch { ip = 'unverified'; } // Off Vercel (local dev) every caller shares one bucket.
  return limiter('ip:' + ip);
}
// One scan asks for up to 48 chains, so this leaves room for a scan and some browsing.
export const publicMarketLimiter = createTenantLimiter({max: 90, scope: 'public-market'});
// Account sign-in: per address, then per account so many addresses cannot share one guess list.
export const registerLimiter = createTenantLimiter({max: 20, windowMs: 3_600_000, scope: 'account-register'});
export const signInLimiter = createTenantLimiter({max: 20, windowMs: 900_000, scope: 'account-sign-in'});
export const accountNameLimiter = createTenantLimiter({max: 20, windowMs: 900_000, scope: 'account-name'});
export function emergencyLimit(){const raw=process.env.AUTH_GLOBAL_LIMIT_PER_MINUTE??'10000';const n=Number(raw);if(!/^[1-9][0-9]*$/.test(raw)||!Number.isSafeInteger(n)||n>1000000)throw Error('Invalid emergency limit');return n;}
export function exchangeLimiterConfigured() {
  if (process.env.VERCEL !== '1' || !rateLimitKey() || !redisConfig()) return false;
  try { return emergencyLimit() > 0; }
  catch { return false; }
}
export async function edgeLimit(headers:Record<string,string|string[]|undefined>){await windowLimit('ip',opaqueKey(clientIP(headers)),10,60000);await windowLimit('emergency','global',emergencyLimit(),60000);}
// Atomic failure gate: check without mutation, or record a confirmed failure.
export const FAILURE=`local t=redis.call('TIME'); local now=t[1]*1000+math.floor(t[2]/1000); local w=900000; local untilAt=tonumber(redis.call('GET',KEYS[2]) or '0'); if untilAt>now then return math.ceil((untilAt-now)/1000) end; redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now-w); if ARGV[1]=='record' then redis.call('ZADD',KEYS[1],now,ARGV[2]); redis.call('PEXPIRE',KEYS[1],w) end; if redis.call('ZCARD',KEYS[1])>=5 then local first=redis.call('ZRANGE',KEYS[1],0,0,'WITHSCORES'); local strikes=redis.call('INCR',KEYS[3]); redis.call('PEXPIRE',KEYS[3],3600000); local delay=math.max(tonumber(first[2])+w-now,math.min(w,30000*2^math.min(strikes-1,5))); redis.call('PSETEX',KEYS[2],delay,now+delay); return math.ceil(delay/1000) end; return 0`;
export async function failureLimit(scope:'invalid-ip'|'verified-account',identifier:string,record=false){const k=`ol:v22:failure:{${opaqueKey(JSON.stringify([scope,identifier]))}}`;const wait=await command<number>(['EVAL',FAILURE,3,k+':attempts',k+':block',k+':strikes',record?'record':'check',token()]);if(!Number.isInteger(wait)||wait<0)throw Error('Invalid Redis response');if(wait)throw new Throttled(wait,scope);}
export function accountIdentifier(issuer:string,subject:string){return JSON.stringify([issuer,subject]);}
// Reserve capacity before session creation; concurrent exchanges cannot exceed the cap.
export async function accountLimit(issuer:string,subject:string){const id=accountIdentifier(issuer,subject);await failureLimit('verified-account',id);await windowLimit('verified-exchange',opaqueKey(id),30,900000);}
