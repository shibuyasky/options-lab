import {command,redisConfig} from '../redis.ts';
import {marketDate} from '../market-date.ts';

// One atomic request per overview. Score by market date and replace the member
// for that date, so equal IVs on different dates remain distinct observations.
// ARGV: day, one IV per key, then one exclusive baseline bound per key.
const observe = `
local result = {}
local day = ARGV[1]
for i,key in ipairs(KEYS) do
  local iv = ARGV[i+1]
  local bound = ARGV[#KEYS+1+i]
  if iv ~= '' then
    redis.call('ZREMRANGEBYSCORE',key,day,day)
    redis.call('ZADD',key,day,day..':'..iv)
    redis.call('ZREMRANGEBYRANK',key,0,-253)
    redis.call('EXPIRE',key,34560000)
  end
  result[i] = redis.call('ZRANGEBYSCORE',key,'-inf','('..bound)
end
return result`;

/**
 * Exclusive upper bound of a symbol's baseline: today, or the Eastern date of its quote when earlier. Pre-market or
 * on a holiday the current IV30 is the prior close's, which must not sit inside its own baseline.
 */
export function historyBound(date:string,asOf?:string|null) {
  const quoted=asOf && Number.isFinite(Date.parse(asOf)) ? marketDate(Date.parse(asOf)) : null;
  return (quoted && quoted<date ? quoted : date).replaceAll('-','');
}

export async function ivHistory(env:NodeJS.ProcessEnv,date:string,samples:{symbol:string;iv:number|null;asOf?:string|null}[]) {
  if (!samples.length || !redisConfig(env)) return null;
  const day=date.replaceAll('-','');
  const bounds=samples.map(s=>historyBound(date,s.asOf));
  try {
    const rows=await command<string[][]>(['EVAL',observe,samples.length,
      ...samples.map(s=>'iv30:{daily}:'+s.symbol),day,...samples.map(s=>s.iv ?? ''),...bounds],env,800);
    if (!Array.isArray(rows) || rows.length!==samples.length) return null;
    return rows.map((row,index)=>{
      if (!Array.isArray(row) || row.length>252) throw Error('Invalid IV history');
      return row.map(entry=>{
        const [stamp,value]=entry.split(':');
        if (!/^\d{8}$/.test(stamp) || stamp>=bounds[index] || !Number.isFinite(Number(value)) || Number(value)<=0)
          throw Error('Invalid IV observation');
        return Number(value);
      });
    });
  } catch {
    return null; // Optional analytics must never interrupt quotes or alter the shared limiter.
  }
}
