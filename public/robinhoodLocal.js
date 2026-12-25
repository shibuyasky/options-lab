const endpoint='http://localhost:49176';
// Must match appOrigins in src/services/robinhoodSession.ts.
const origins=['https://optionslab-preview.vercel.app','https://options-lab-one.vercel.app'];
const preference='rh-local-wheel';
const renewBefore=15*60_000;

export function selected() {
  try { return sessionStorage.getItem(preference)==='1'; } catch { return false; }
}
export function forget() { try { sessionStorage.removeItem(preference); } catch { /* Storage may be disabled. */ } }

async function local(action,body,signal) {
  if(!origins.includes(location.origin)) throw Error('Use a registered Options Lab address for Robinhood quotes.');
  const start=action==='connect';
  const response=await fetch('/api/quotes/robinhood/'+(start?'connect':'status'),{
    method:start?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal,
    ...(start?{headers:{'Content-Type':'application/json'},body:'{}'}:{}),
  });
  const session=await response.json();
  if(!response.ok || !/^[a-f0-9]{64}$/.test(session.binding)) throw Error(session.error||'Sign in to Options Lab again.');
  const timeout=AbortSignal.timeout(action==='chain'?30000:action==='status'?1500:5000);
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

// Chrome asks before a site may reach this PC. Only the Connect button may raise that prompt, never a background check.
async function allowed() {
  if(sessionStorage.getItem(preference)) return true;
  try { return (await navigator.permissions.query({name:'loopback-network'})).state==='granted'; } catch { return false; }
}

/**
 * Asks the connector quietly and selects it when it holds a session for this sign-in.
 * off: no answer · idle: running without a session · connected · reconnect: expired, or within 15 minutes of it.
 */
export async function check(signal) {
  let state='off';
  try {
    if(!origins.includes(location.origin) || !await allowed()) return state;
    const {connected,expired,expiresAt}=await local('status',{},signal);
    if(signal?.aborted) return state;
    if(connected===true) {
      sessionStorage.setItem(preference,'1');
      return expiresAt-Date.now()<=renewBefore ? 'reconnect' : 'connected';
    }
    state=expired===true ? 'reconnect' : 'idle';
  } catch { /* A stopped connector is normal. The server's quotes answer instead. */ }
  if(!signal?.aborted) forget();
  return state;
}

export async function disconnect() {
  try { await local('disconnect',{}); } finally { forget(); }
}

export function localChain(path,signal) {
  const params=new URLSearchParams(path.split('?')[1]);
  return local('chain',{symbol:params.get('symbol'),expiration:params.get('expiration')},signal);
}
