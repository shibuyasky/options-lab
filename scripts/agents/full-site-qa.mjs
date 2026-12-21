import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {readFile,rm} from 'node:fs/promises';

// Dispatch inside the page so Playwright actionability waits cannot serialize the burst.
export async function rapidClicks(page, selectors, board=false){
  await page.evaluate(async ({selectors,board})=>{
    const errors=[];
    const observer=new MutationObserver(records=>{
      for(const record of records){
        for(const node of record.addedNodes){
          if(/Snapshot unavailable\.|AbortError|signal is aborted/i.test(node.textContent)) errors.push('Transient failure: '+node.textContent.slice(0,100));
        }
      }
      if(board && !document.querySelector('#stack-leaderboard tbody tr')) errors.push('Rows disappeared');
    });
    observer.observe(document.body,{subtree:true,childList:true});
    window.finishBurst=()=>{observer.disconnect();return errors;};
    for(const selector of selectors){
      const button=document.querySelector(selector);
      if(!button || button.disabled) throw Error('Missing rapid click target '+selector);
      button.click();
      await new Promise(resolve=>setTimeout(resolve,40));
    }
  },{selectors,board});
  await page.waitForLoadState('networkidle',{timeout:8000});
  // networkidle may have fired before this interaction. Also wait for delayed fixtures.
  await page.waitForTimeout(500);
  const errors=await page.evaluate(()=>window.finishBurst());
  if(errors.length) throw Error(errors.join(', '));
}

export function inspect(){
  const paper=document.getElementById('paper-workspace');
  const errors=new Set(), ids=new Set(), range=document.createRange();
  for (const card of document.querySelectorAll('.cc-workspace, .cc-toast')) {
    if (!card.offsetWidth) continue;
    const rect=card.getBoundingClientRect();
    if (rect.left<0 || rect.right>innerWidth || card.scrollWidth>card.clientWidth) errors.add('Covered call overflow '+card.id);
    if (card.matches('.cc-workspace') && !card.querySelector('h2')?.textContent.includes('Covered Call Opportunities')) errors.add('Missing opportunity title');
    if (card.matches('.cc-workspace') && card.querySelectorAll('.cc-open').length!==Number(document.querySelector('#cc-count')?.textContent)) errors.add('Covered call bell mismatch');
  }
  for(const table of document.querySelectorAll('.lb-table')){
    if(table.offsetWidth && table.scrollWidth>table.clientWidth) errors.add('Leaderboard overflow');
  }
  if([...document.querySelectorAll('button,a')].filter(e=>e.offsetWidth && e.textContent.trim()==='Leaderboard').length>1) errors.add('Duplicate Leaderboard tab');
  const scanner=document.querySelector('.scan-workspace');
  if(scanner?.offsetWidth){
    if(document.documentElement.scrollWidth>innerWidth)errors.add('Scanner viewport overflow');
    if([...scanner.querySelectorAll('[data-scan=account] option')].some(o=>o.value&&(!/Net .+ · (Cash|BP|Margin Debit) /.test(o.textContent)||/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(o.textContent))))errors.add('Scanner account without balances');
    const table=scanner.querySelector('.scan-table'),body=table?.querySelector('tbody');
    if(table?.offsetWidth&&table.scrollWidth>table.clientWidth)errors.add('Scanner table scrolls sideways');
    if(/Avg cost unknown|percentage points|fall to zero|normaliz|Delayed · Yahoo/i.test(body?.innerText??''))errors.add('Scanner table jargon or repeated quote');
  }
  const ladder=document.querySelector('.strike-scroll');
  if(ladder?.offsetWidth&&ladder.scrollWidth>ladder.clientWidth)errors.add('Strike ladder scrolls sideways');
  const views=[...document.querySelectorAll('#wheel-view > [role=tabpanel]')].filter(e=>e.offsetWidth);
  if(document.querySelector('.wheel-tabs')?.offsetWidth&&(views.length!==1||document.querySelector('.wheel-tabs [aria-selected=true]')?.getAttribute('aria-controls')!==views[0].id))errors.add('Strategy Builder tab and panel disagree');
  if(paper?.offsetWidth){
    const tabs=paper.querySelectorAll('[data-paper]'),selected=paper.querySelector('[data-paper][aria-pressed=true]');
    const panels=paper.querySelectorAll('[data-desk]:not([hidden])');
    if(tabs.length!==5||panels.length!==1||panels[0].dataset.desk!==selected?.dataset.paper)errors.add('Paper tab and panel disagree');
    if(document.documentElement.scrollWidth>innerWidth)errors.add('Paper viewport overflow');
  }
  for(const e of document.querySelectorAll('[id]')){
    if(ids.has(e.id)) errors.add('duplicate #'+e.id);
    ids.add(e.id);
  }
  for(const e of document.body.querySelectorAll('*')){
    const r=e.getBoundingClientRect();
    if(!r.width || !r.height || (r.width<=1 && r.height<=1 && getComputedStyle(e).clipPath==='inset(50%)') || !e.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})) continue;
    // SVG text sizes are in viewBox units; scale them to the pixels actually drawn.
    const s=getComputedStyle(e), size=parseFloat(s.fontSize)*(e instanceof SVGElement && e.ownerSVGElement ? e.ownerSVGElement.getScreenCTM()?.a ?? 1 : 1);
    const label=[e,e.parentElement,e.parentElement?.parentElement,e.closest('table')].filter(Boolean)
      .map(x=>x.id || x.classList[0] || x.localName).join('/')+' '+Math.round(r.width)+'x'+Math.round(r.height);
    const fail=reason=>errors.add(reason+' '+label+' '+e.textContent.trim().slice(0,45));
    if(e.matches('img') && e.complete && !e.naturalWidth || e.matches('svg') && !e.querySelector('path,use,circle,line,rect,polyline,polygon,text,ellipse')) fail('broken graphic');
    if(innerWidth>=1024 && e.matches('td,th') && !e.closest('.tv-lightweight-charts') && r.height>95) fail('tall cell');
    if(e.clientWidth && e.scrollWidth>e.clientWidth+2 && !['auto','scroll'].includes(s.overflowX) && e.matches('button,td,th,table,dialog,[class*=badge],[class*=card],[class*=drawer]')) fail('overflow');
    if(s.display.includes('flex') || s.display.includes('grid')){
      const boxes=[];
      for(const child of e.children){
        if(['fixed','absolute'].includes(getComputedStyle(child).position)) continue;
        const b=child.getBoundingClientRect();
        if(!b.width || !b.height) continue;
        if(boxes.some(a=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>2 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2)) fail('overlap');
        boxes.push(b);
      }
    }
    for(const node of e.childNodes){
      if(node.nodeType!==3 || !node.data.trim()) continue;
      range.selectNodeContents(node);
      if(![...range.getClientRects()].some(b=>b.width && b.height)) continue;
      const t=node.data;
      if(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(t)) fail('ISO');
      if(size<11) fail('small');
      if(size<=13 && +s.fontWeight>=700) fail('heavy');
      if(/\d/.test(t) && (e.closest('td,th,[class*=metric],[class*=price],strong') || /[$%]/.test(t)) &&
        (!s.fontFamily.includes('Inter') || !s.fontVariantNumeric.includes('tabular-nums'))) fail('numeric font');
      for(const m of t.matchAll(/(?<!\d)[+$-]?\d[\d,.]*%?|\p{L}+/gu)){
        range.setStart(node,m.index);range.setEnd(node,m.index+m[0].length);
        const rects=[...range.getClientRects()].filter(a=>a.width);
        if(rects.some(a=>Math.abs(a.top-rects[0].top)>2)) fail('wrap');
        if(!e.matches('.sr-only') && s.overflowX==='hidden' && rects.some(a=>a.right>r.right+2 || a.left<r.left-2)) fail('clip');
      }
    }
  }
  return [...errors];
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const results=await Promise.all([1920,1440,1280,1024,390,360].map(async width=>{
    const file='dist/audit/qa-'+width+(width<=767?'-mobile':'')+'.json';
    await rm(file,{force:true});
    const env={...process.env,QA_WIDTH:String(width),AUDIT_PREVIEW_URL:'',WHEEL_QUOTE_FILE:''};
    const child=spawn(process.execPath,['scripts/audit-site.mjs',...(width<=767?['--mobile']:[])],{env,stdio:['ignore','ignore','inherit']});
    const code=await new Promise(resolve=>child.on('close',resolve));
    const result=JSON.parse(await readFile(file,'utf8'));
    console.log(width,result.checks.length,'checks',result.errors.length,'errors',file);
    const ran=name=>result.checks.some(check=>check.startsWith(name));
    const tickets=['Leaderboard','Options Scanner','Strategy Builder'].every(source=>ran('Review Ticket · '+source));
    return !tickets || (width<=767 && !ran('Mobile bottom navigation')) || code!==0 || !['Leaderboard','Options Scanner','Strategy Builder','Journal'].every(view=>ran('Rapid clicks · '+view)) || !['signed-out Paper','signed-in Paper','Live sidebar'].every(mode=>ran('Leaderboard · '+mode)) || !ran('Leaderboard finished week Nov 30–Dec 4') || !ran('Covered Call Opportunities') || !ran('Options Scanner:') || !ran('Options Scanner table:') || !ran('Live Strategy Builder: FIGR') || !ran('Live Strategy Builder: delta cap') || result.errors.length;
  }));
  const accounts=spawn(process.execPath,['scripts/agents/auth-owner-qa.mjs'],{stdio:'inherit'});
  if(await new Promise(resolve=>accounts.on('close',resolve)) || results.some(Boolean)) process.exitCode=1;
}
