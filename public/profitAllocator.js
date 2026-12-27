export const presets = {
  'Cash Sweep':[100,0,0,0], 'Core Compounder':[50,50,0,0],
  'Wheel + Bull Call Upside':[40,30,30,0], 'Balanced Hybrid':[40,30,20,10]
};

/** The benchmark behind the T-bill bucket's rate. Shown only, never added to P&L. */
export const TBILL = {rate:4.39, source:'3-month Treasury 4.39% · FRED DGS3MO, Dec 14, 2026'};

/** Why no profit may go to bull put spreads right now, or '' when it may. */
export function creditBlock({net,value},ivr) {
  if (!Number.isFinite(ivr) || ivr<0 || ivr>100) return 'IV Rank unknown';
  if (ivr<50) return 'IV Rank '+Math.round(ivr)+' is under 50';
  return net>0 && value<=.2*net ? '' : 'Shares are over 20% of net';
}

export function allocate(account,preset,ivr) {
  const weights=Array.isArray(preset)?preset:presets[preset];
  if (!Array.isArray(weights) || weights.length!==4 || weights.some(n=>!Number.isInteger(n)||n<0) || weights.reduce((a,b)=>a+b,0)!==100 || !Number.isFinite(account.sweep)) throw Error('Invalid allocation');
  const cents=Math.floor(100*Math.max(0,Math.min(account.power,account.sweep))+.000001);
  // Split the whole pool, then take off what SPY already used, so a purchase never starts a fresh split of the rest.
  const spent=Math.round(100*(account.distributed??0)), [,coreShare,callShare,guard]=weights.map(w=>Math.floor((cents+spent)*w/100));
  let left=cents;
  const take=n=>{const part=Math.max(0,Math.min(left,n));left-=part;return part;};
  const core=take(coreShare-spent), call=take(callShare);
  const put=creditBlock(account,ivr) ? 0 : take(Math.min(guard,Math.floor(2*account.net)));
  return [left,core,call,put].map(n=>n/100);
}

/** Cents still free in a bucket (1 SPY, 2 bull calls, 3 bull puts) after open spreads, and what limits it.
    The ledger and the suggested sizes both use this, so a suggestion is never refused for its size. */
export function bucketRoom(account,preset,ivr,bucket) {
  const cents=n=>Math.round(n*100), open=(account.spreads??[]).filter(p=>!p.closed && !p.long);
  const used=list=>list.reduce((sum,p)=>sum+p.loss,0), kind=[,,'CALL','PUT'][bucket];
  const limits=[['in this bucket',cents(allocate(account,preset,ivr)[bucket])-used(open.filter(p=>p.kind===kind))],
    ['realized profit',cents(account.sweep)-used(open)],['available cash',cents(account.power)]];
  const [reason,room]=limits.reduce((a,b)=>b[1]<a[1]?b:a);
  return {room:Math.max(0,room),reason};
}
