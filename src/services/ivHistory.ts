import {command,redisConfig} from '../redis.ts';

// One atomic request per overview. Score by market date and replace the member
// for that date, so equal IVs on different dates remain distinct observations.
const observe = `
local result = {}
local day = ARGV[1]
for i,key in ipairs(KEYS) do
  local iv = ARGV[i+1]
  if iv ~= '' then
    redis.call('ZREMRANGEBYSCORE',key,day,day)
    redis.call('ZADD',key,day,day..':'..iv)
    redis.call('ZREMRANGEBYRANK',key,0,-253)
    redis.call('EXPIRE',key,34560000)
  end
  result[i] = redis.call('ZRANGEBYSCORE',key,'-inf','('..day)
end
return result`;

export async function ivHistory(env:NodeJS.ProcessEnv,date:string,samples:{symbol:string;iv:number|null}[]) {
  if (!samples.length || !redisConfig(env)) return null;
  const day=date.replaceAll('-','');
  try {
    const rows=await command<string[][]>(['EVAL',observe,samples.length,
      ...samples.map(s=>'iv30:{daily}:'+s.symbol),day,...samples.map(s=>s.iv ?? '')],env,800);
    if (!Array.isArray(rows) || rows.length!==samples.length) return null;
    return rows.map(row=>{
      if (!Array.isArray(row) || row.length>252) throw Error('Invalid IV history');
      return row.map(entry=>{
        const [stamp,value]=entry.split(':');
        if (!/^\d{8}$/.test(stamp) || stamp>=day || !Number.isFinite(Number(value)) || Number(value)<=0)
          throw Error('Invalid IV observation');
        return Number(value);
      });
    });
  } catch {
    return null; // Optional analytics must never interrupt quotes or alter the shared limiter.
  }
}
