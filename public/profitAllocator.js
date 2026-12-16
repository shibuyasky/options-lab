export const presets = {
  'Cash Sweep':[100,0,0,0], 'Core Compounder':[50,50,0,0],
  'Wheel + Bull Call Upside':[40,30,30,0], 'Balanced Hybrid':[40,30,20,10]
};

export function allocate(account,preset,ivr) {
  const weights=Array.isArray(preset)?preset:presets[preset];
  if (!Array.isArray(weights) || weights.length!==4 || weights.some(n=>!Number.isInteger(n)||n<0) || weights.reduce((a,b)=>a+b,0)!==100 || !Number.isFinite(account.sweep)) throw Error('Invalid allocation');
  const cents=Math.floor(100*Math.max(0,Math.min(account.power,account.sweep))+.000001);
  const [,core,call,guard]=weights.map(w=>Math.floor(cents*w/100));
  const allowed=Number.isFinite(ivr) && ivr>=50 && ivr<=100 && account.net>0 && account.value<=.2*account.net;
  const put=allowed ? Math.min(guard,Math.floor(2*account.net)) : 0;
  return [cents-core-call-put,core,call,put].map(n=>n/100);
}
