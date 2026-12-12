const params=new URLSearchParams(location.search);
history.replaceState(null,'',location.pathname);
async function finish() {
  if(params.has('error')||!params.get('state')||!params.get('code')) throw Error('Robinhood authorization was not completed. Return to Options Lab to try again.');
  const response=await fetch('/api/quotes/robinhood/callback',{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({state:params.get('state'),code:params.get('code')})});
  const data=await response.json();
  if(!response.ok||data.connected!==true) throw Error(data.error||'Could not finish connecting Robinhood quotes.');
  sessionStorage.setItem('rh-wheel','1');
  const ticker=sessionStorage.getItem('rh-ticker')||'NVDA';
  sessionStorage.removeItem('rh-ticker');
  location.replace('/?wheel=robinhood&symbol='+encodeURIComponent(ticker));
}
finish().catch(error=>{document.getElementById('result').textContent=error.message;});
