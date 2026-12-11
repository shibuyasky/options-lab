import {rankPuts} from '../csp.js';
import {node} from '../ui.js';
import {usd} from './optionChainTable.js';

export function wheelFit(absDelta, return30dPct, dte) {
    if (![absDelta,return30dPct,dte].every(Number.isFinite)) return null;
    let deltaScore = 0;
    if (absDelta <= 0.30 && absDelta >= 0.14) {
      deltaScore = 45 - Math.abs(0.25 - absDelta) * 55;
    } else if (absDelta < 0.14) {
      deltaScore = 24 + (absDelta / 0.14) * 14;
    } else {
      deltaScore = Math.max(0, 40 - (absDelta - 0.30) * 160);
    }

    // 2. Capital & Time Efficiency score (45 pts): 5% - 10% per 30 days sweet spot
    let yieldScore = 0;
    if (return30dPct >= 5 && return30dPct <= 10) {
      yieldScore = 45;
    } else if (return30dPct >= 2.5 && return30dPct < 5) {
      yieldScore = 26 + ((return30dPct - 2.5) / 2.5) * 19;
    } else if (return30dPct > 10 && return30dPct <= 16) {
      yieldScore = 42 - ((return30dPct - 10) / 6) * 12;
    } else if (return30dPct > 16) {
      yieldScore = 22; // Elevated event/tail risk
    } else {
      yieldScore = Math.max(4, (return30dPct / 2.5) * 24);
    }

    // 3. DTE Wheel cadence score (10 pts): 14-45 DTE sweet spot
    const dteScore = (dte >= 14 && dte <= 45) ? 10 : (dte >= 7 && dte <= 60 ? 6 : 2);

    const totalScore = Math.round(Math.min(100, Math.max(0, deltaScore + yieldScore + dteScore)));
    return totalScore;
}

export function setupWheelTerminal(root) {
  const find=id=>root.querySelector('#wheel-'+id);
  const card=find('best-card'), puts=find('cat-csp'), calls=find('cat-cc'), filter=find('only-good');
  let side='PUT', goodOnly=true, snapshot;
  const controls=find('terminal-controls');
  const picker=node('input');picker.type='file';picker.accept='.json';
  const fileLabel=node('label','Robinhood quote snapshot ');fileLabel.append(picker);
  const symbols=node('select');symbols.setAttribute('aria-label','Wheel quote source');
  symbols.add(new Option('Use current chain',''));
  const message=node('span');message.setAttribute('role','status');
  controls.append(fileLabel,symbols,message);
  let imported=new Map();
  picker.onchange=async()=>{
    const file=picker.files[0];
    if(!file)return;
    try{
      if(file.size>5000000)throw Error('Maximum snapshot size is 5 MB.');
      const data=JSON.parse(await file.text());
      if(data.format!=='options-lab-quotes-v1'||!Array.isArray(data.rows)||data.rows.length>15000)throw Error('Unsupported quote snapshot.');
      const groups=new Map();
      for(const row of data.rows){
        if(!row||!['PUT','CALL'].includes(row.kind)||!/^\w[\w.-]{0,14}$/.test(row.ticker)||!Number.isFinite(row.spot)||row.spot<=0||!Number.isFinite(row.strike)||row.strike<=0||!/^\d{4}-\d\d-\d\d$/.test(row.expiration))throw Error('Invalid quote record.');
        const group=groups.get(row.ticker)??{symbol:row.ticker,provider:'Imported Robinhood snapshot',dataSource:'manual',spot:row.spot,expiration:'0–45 DTE',calls:[],puts:[]};
        if(group.spot!==row.spot)throw Error('Inconsistent spot prices.');
        group[row.kind==='PUT'?'puts':'calls'].push(row);
        groups.set(row.ticker,group);
      }
      if(!groups.size)throw Error('Snapshot is empty.');
      imported=groups;
      symbols.length=1;for(const key of groups.keys())symbols.add(new Option(key,key));
      symbols.selectedIndex=1;message.textContent=data.rows.length+' quote records loaded locally.';render(snapshot);
    }catch(error){message.textContent=error.message;}
  };
  symbols.onchange=()=>render(snapshot);
  function render(chain) {
    snapshot=chain;
    chain=imported.get(symbols.value)??chain;
    puts.setAttribute('aria-pressed',String(side==='PUT'));
    calls.setAttribute('aria-pressed',String(side==='CALL'));
    puts.classList.toggle('button-primary',side==='PUT');
    calls.classList.toggle('button-primary',side==='CALL');
    filter.setAttribute('aria-pressed',String(goodOnly));
    card.replaceChildren();
    if (!chain) {card.textContent='Search a ticker to rank its contracts.';return;}
    const rows=rankPuts((side==='PUT'?chain.puts:chain.calls).map(c=>({...c,kind:side,ticker:chain.symbol,spot:chain.spot,source:chain.dataSource})));
    for(const row of rows) row.score=row.reasons.length?null:wheelFit(Math.abs(row.delta),row.monthly,row.dte);
    rows.sort((a,b)=>(b.score??-1)-(a.score??-1));
    const best=rows.find(r=>r.score>=65 && r.gap===0);
    const label=side==='PUT'?'cash-secured put':'covered call';
    card.append(node('strong',best?'Best '+label+' for '+chain.symbol+' · '+usd(best.strike)+' strike':'No qualifying '+label+' for '+chain.symbol+' on '+chain.expiration));
    if(chain.dataSource==='manual')card.append(node('p',rows.length+' contracts inspected · '+rows.filter(r=>r.reasons.some(reason=>reason.includes('20 minutes'))).length+' stale or missing quote times.'));
    if(best) card.append(node('p',best.expiration+' · '+best.dte+' DTE · '+usd(best.premium)+' estimated gross credit on '+usd(best.collateral)+(side==='PUT'?' cash reserved':' of covering shares')+' · '+best.actual.toFixed(2)+'% term premium yield · '+best.monthly.toFixed(2)+'% per 30 days · delta '+best.delta.toFixed(2)));
    card.append(node('p',chain.provider+' · '+chain.dataSource+' · Fit score weights: delta 45 points, 30-day premium yield 45, expiration 10. Good contracts meet the yield target, score at least 65 and pass quote and risk checks.'));
    const visible=goodOnly?rows.filter(r=>r.score>=65 && r.gap===0):rows;
    if(!visible.length){card.append(node('p',Array.from(new Set(rows.flatMap(r=>r.reasons))).join('. ') || 'No contracts meet the fit threshold.'));return;}
    const table=node('table',undefined,'wheel-ranked-table'), head=table.createTHead().insertRow();
    for(const title of ['Expiration','Strike','Bid','Quote time','Delta','Term yield','30-day yield','Fit','Reason'])head.append(node('th',title));
    const body=table.createTBody();
    for(const r of visible){
      const tr=body.insertRow();
      const percent=n=>Number.isFinite(n)?n.toFixed(2)+'%':'—';
      for(const value of [r.expiration,usd(r.strike),Number.isFinite(r.bid)?usd(r.bid):'—',r.quoteAt??'—',r.delta??'—',percent(r.actual),percent(r.monthly)])tr.insertCell().textContent=value;
      tr.insertCell().append(node('span',r.score===null?'Unrated':r.score+'%', 'wheel-score-pill wheel-score-'+(r.score>=65?'good':r.score>=45?'warn':'bad')));
      tr.insertCell().textContent=r.reasons.join('. ')||r.status;
    }
    card.append(table);
  }
  puts.onclick=()=>{side='PUT';render(snapshot);};
  calls.onclick=()=>{side='CALL';render(snapshot);};
  filter.onclick=()=>{goodOnly=!goodOnly;render(snapshot);};
  return render;
}
