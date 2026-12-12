const endpoint='http://localhost:49176';
// Must match appOrigins in src/services/robinhoodSession.ts.
const origins=['https://options-lab-phase2-kevinmontoya459-5762.vercel.app','https://options-lab-one.vercel.app'];
const preference='rh-local-wheel';

export function selected() {
  try { return sessionStorage.getItem(preference)==='1'; } catch { return false; }
}
export function forget() { sessionStorage.removeItem(preference); }

async function local(action,body,signal) {
  if(!origins.includes(location.origin)) throw Error('Use a registered Options Lab address for Robinhood quotes.');
  const start=action==='connect';
  const response=await fetch('/api/quotes/robinhood/'+(start?'connect':'status'),{
    method:start?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal,
    ...(start?{headers:{'Content-Type':'application/json'},body:'{}'}:{}),
  });
  const session=await response.json();
  if(!response.ok || !/^[a-f0-9]{64}$/.test(session.binding)) throw Error(session.error||'Sign in to Options Lab again.');
  const timeout=AbortSignal.timeout(action==='chain'?30000:5000);
  let result;
  try {
    result=await fetch(endpoint+'/'+action,{method:'POST',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',
      referrerPolicy:'no-referrer',signal:signal?AbortSignal.any([signal,timeout]):timeout,
      headers:{'Content-Type':'application/json','X-Options-Session':session.binding},body:JSON.stringify(body)});
  } catch(error) {
    if(signal?.aborted) throw error;
    throw Error(timeout.aborted?'Robinhood quotes timed out. Retry the scan.':'Local connector unavailable. Use the PC running Options Lab Local Quotes and allow local network access.');
  }
  const data=await result.json();
  if(!result.ok) throw Error(data.error||'Robinhood quotes unavailable.');
  return data;
}

export async function connect(symbol) {
  const {launch}=await local('connect',{symbol:/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)?symbol:'NVDA'});
  if(!/^[\w-]{43}$/.test(launch)) throw Error('Invalid local sign-in link.');
  sessionStorage.setItem(preference,'pending');
  location.assign(endpoint+'/launch?id='+launch);
}

export async function restore(signal) {
  if(!sessionStorage.getItem(preference)) return false;
  const {connected}=await local('status',{},signal);
  if(signal?.aborted) return false;
  if(connected===true) sessionStorage.setItem(preference,'1');
  else forget();
  return connected===true;
}

export async function disconnect() {
  try { await local('disconnect',{}); } finally { forget(); }
}

export function localChain(path,signal) {
  const params=new URLSearchParams(path.split('?')[1]);
  return local('chain',{symbol:params.get('symbol'),expiration:params.get('expiration')},signal);
}
