'use strict';
const el = id => document.getElementById(id);
const displayModes = {paper:'PAPER',analysis_only:'ANALYSIS',approval_required:'APPROVAL',auto_scoped:'AUTO'};
const dollars = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const money = cents => Number.isFinite(cents) ? dollars.format(cents/100) : '?';
const demoKey = 'options-lab-paper-v1';
const demoOnly = location.protocol === 'file:';
const ui = {strategies:[],proposals:[],opportunities:[],halted:false,busy:false};
let demo = {strategies:[],proposals:[],audit:[],halted:false,premium:0};
try {
  const prior = JSON.parse(localStorage.getItem(demoKey) || 'null');
  if (prior && Array.isArray(prior.strategies) && Array.isArray(prior.proposals) && Array.isArray(prior.audit)) demo = prior;
  el('demo').checked = demoOnly || localStorage.getItem(demoKey + '-enabled') !== 'false';
} catch { el('demo').checked = true; }
el('demo').disabled = demoOnly;

function persistDemo() {
  try { localStorage.setItem(demoKey,JSON.stringify(demo)); } catch { /* This browser may restrict file storage. */ }
}
function audit(kind,id) { demo.audit.push({kind,details:{id}}); persistDemo(); }
function newId() { return globalThis.crypto?.randomUUID?.() ?? 'paper-'+Date.now()+'-'+Math.random().toString(36).slice(2); }

function demoScan(definition) {
  const rules = definition.rules || {};
  const template = definition.template;
  const rows = [
    {days:18,strike:9000,kind:'put',bid:120,ask:125,delta:-0.23,gamma:0.022,theta:-0.09,vega:0.12},
    {days:26,strike:8800,kind:'put',bid:155,ask:161,delta:-0.19,gamma:0.017,theta:-0.07,vega:0.15},
    {days:20,strike:10800,kind:'call',bid:90,ask:94,delta:0.21,gamma:0.018,theta:-0.05,vega:0.11},
  ];
  const minDays = rules.minDays ?? (template === 'portfolio-recovery' ? 14 : 7);
  const maxDays = rules.maxDays ?? (template === 'time-efficiency' ? 21 : template === 'portfolio-recovery' ? 35 : 45);
  const minBuffer = rules.minBufferBps ?? (['capital-protection','portfolio-recovery'].includes(template) ? 500 : 100);
  return rows.filter(q => q.days >= minDays && q.days <= maxDays && q.bid >= (rules.minCredit ?? 1)
    && Math.abs(q.strike - 10000) >= minBuffer && (template !== 'wheel' || q.kind === 'put')).map(q => {
    const expiresAt = Date.now()+q.days*86_400_000;
    const date = new Date(expiresAt).toISOString().slice(2,10).replaceAll('-','');
    const symbol = 'DEMO  '+date+(q.kind === 'put' ? 'P' : 'C')+String(q.strike*10).padStart(8,'0');
    return {quote:{...q,symbol,expiresAt},premiumPerDay:q.bid*100/q.days,bufferBps:Math.abs(q.strike-10000),
      annualizedYield:q.bid/(q.kind === 'put' ? q.strike : 9500)*365/q.days};
  }).sort((a,b) => {
    const rank = rules.rankBy === 'premium-per-day' || template === 'time-efficiency' ? 'premiumPerDay'
      : ['capital-protection','portfolio-recovery'].includes(template) ? 'bufferBps' : 'annualizedYield';
    return b[rank]-a[rank] || a.quote.symbol.localeCompare(b.quote.symbol);
  });
}

function localApi(path,method,b) {
  if (path === 'strategies') {
    if (method === 'GET') return {strategies:demo.strategies};
    if (b.action === 'dry-run') { audit('scan','dry-run'); return demoScan(b.definition); }
    const previous = demo.strategies.find(item => item.id === b.id);
    if (method === 'PUT' && (!previous || previous.version !== b.version)) throw Error('Strategy version changed.');
    if (method === 'PUT' && previous.definition.template !== b.definition.template) throw Error('Duplicate the strategy to change its template.');
    const strategy = {id:method === 'PUT' ? previous.id : newId(),version:method === 'PUT' ? previous.version+1 : 1,
      mode:b.mode || 'paper',active:true,definition:b.definition || previous.definition};
    demo.strategies = [...demo.strategies.filter(i => i.id !== strategy.id),strategy];
    persistDemo();
    return strategy;
  }
  if (path === 'opportunities/scan') {
    if (demo.halted) { audit('scan','halted'); throw Error('Execution is halted.'); }
    const data = demoScan(demo.strategies.find(i => i.id === b.strategyId).definition);
    audit('scan',b.strategyId);
    return data;
  }
  if (path === 'risk/kill-switch') { demo.halted=b.halted; audit('kill-switch',b.halted?'halted':'resumed'); return {halted:demo.halted}; }
  if (path === 'recovery') return {accountMode:'paper',halted:demo.halted,startingLoss:50000,remainingLoss:50000,
    costBasis:9500,realizedPnl:0,unrealizedPnl:50000,cumulativePremium:demo.premium,marginReduction:0};
  if (path === 'journal') return {audit:demo.audit};
  if (path === 'orders/proposals') {
    if (method === 'GET') return demo.proposals;
    const strategy = demo.strategies.find(item => item.id === b.strategyId);
    if (!strategy || demo.halted || strategy.mode === 'auto_scoped') throw Error('Strategy cannot queue proposals now.');
    if (demo.proposals.some(item => item.proposal.contract.symbol === b.symbol && ['queued','filled','awaiting_approval'].includes(item.state))) {
      throw Error('An active proposal already uses this contract.');
    }
    const contract = demoScan(strategy.definition).find(row => row.quote.symbol === b.symbol)?.quote;
    if (!contract) throw Error('Re-scan for a current contract.');
    const proposal = {key:b.idempotencyKey,contract,strategyId:strategy.id,strategyVersion:strategy.version,mode:strategy.mode,
      expiresAt:Date.now()+300000,minCredit:b.minCredit};
    const row = {proposal,state:strategy.mode === 'paper' ? 'queued' : strategy.mode === 'analysis_only' ? 'analysis' : 'awaiting_approval'};
    demo.proposals.push(row);
    audit('proposal',proposal.key);
    return row;
  }
  const [,id,action] = /^orders\/proposals\/([^/]+)\/(approve|decline)$/.exec(path);
  const row = demo.proposals.find(item => item.proposal.key === id);
  if (action === 'decline') {
    if (!['queued','awaiting_approval','cancelled'].includes(row.state)) throw Error('Proposal cannot be declined.');
    if (row.state !== 'cancelled') { row.state = 'cancelled'; audit('decline',id); }
    return row;
  }
  if (row.state === 'filled') return row;
  const {proposal} = row;
  const strategy = demo.strategies.find(item => item.id === proposal.strategyId);
  const filled = demo.proposals.filter(item => item.state === 'filled');
  const reservedCash = filled.reduce((n,item) => n+(item.proposal.contract.kind === 'put' ? item.proposal.contract.strike*100 : 0),0);
  const quote = strategy && demoScan(strategy.definition).find(item => item.quote.symbol === proposal.contract.symbol)?.quote;
  if (row.state !== 'queued' || demo.halted || strategy?.mode !== 'paper' || strategy.version !== proposal.strategyVersion
    || Date.now() >= proposal.expiresAt || !quote || quote.bid < proposal.minCredit || filled.length >= 3
    || filled.filter(item => item.proposal.strategyId === proposal.strategyId).length >= 2
    || (quote.kind === 'put' && reservedCash+quote.strike*100 > 2500000)
    || (quote.kind === 'call' && (quote.strike < 9500 || filled.some(item => item.proposal.contract.kind === 'call')))) {
    audit('revalidation-failure',id);
    throw Error('Proposal failed paper revalidation.');
  }
  row.state = 'filled';
  demo.premium += quote.bid*100;
  audit('approval',id);
  audit('paper-fill',id);
  return row;
}

async function request(path,method='GET',body={}) {
  if (el('demo').checked) return localApi(path,method,body);
  const response = await fetch('/api/'+path,{method,credentials:'same-origin',
    ...(method !== 'GET' && {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const payload = await response.json();
  if (!response.ok) throw Error(payload.error || 'Workspace unavailable');
  return payload.data;
}

function builderDefinition() {
  const template = el('template').value;
  const description = el('description').value.trim();
  if (!description) throw Error('Enter a strategy name or notes.');
  const result = {schemaVersion:1,template,description};
  if (template === 'custom') {
    const [minDays,maxDays,minBufferBps,minCredit] = ['min-days','max-days','min-buffer','min-credit'].map(id => el(id).valueAsNumber);
    if (![minDays,maxDays,minBufferBps,minCredit].every(Number.isInteger) || minDays < 1 || maxDays > 365
      || minDays > maxDays || minBufferBps < 0 || minBufferBps > 10000 || minCredit < 1 || minCredit > 10000000) {
      throw Error('Enter whole values and an ordered 1?365 day range.');
    }
    result.rules = {minDays,maxDays,minBufferBps,minCredit,blackoutDays:1,kind:'either',rankBy:'premium-per-day'};
  }
  return result;
}

function node(tag,value,className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}
function button(label,handler,className) {
  const element = node('button',label,className);
  element.type='button';
  element.onclick = handler;
  return element;
}
function run(work) {
  if (ui.busy) return;
  ui.busy = true;
  document.body.setAttribute('aria-busy','true');
  el('demo').disabled = true;
  el('status').textContent = '';
  Promise.resolve().then(work).catch(error => { el('status').textContent=error.message; })
    .finally(() => {
      ui.busy=false;
      document.body.removeAttribute('aria-busy');
      el('demo').disabled=demoOnly;
    });
}
const selected = () => ui.strategies.find(item => item.id === el('saved-strategy').value);
const selectionKey = () => demoKey + (el('demo').checked ? '-selection' : '-api-selection');
function rememberSelection() {
  try { localStorage.setItem(selectionKey(),el('saved-strategy').value); } catch { /* optional storage */ }
}
function rememberedSelection() {
  try { return localStorage.getItem(selectionKey()); } catch { return null; }
}

function renderRows(container,items,proposal) {
  const holder=el(container);
  holder.replaceChildren();
  if (!items.length) { holder.append(node('p',proposal?'No proposals yet.':'Scan a saved strategy or run a dry run.','subtle')); return; }
  for (const item of items) {
    const quote=proposal?item.proposal.contract:item.quote;
    const row=node('div','','queue-row');
    const summary=node('div','');
    summary.append(node('strong',quote.symbol),node('small',proposal?item.state.replaceAll('_',' '):money(item.premiumPerDay)+' / day'));
    row.append(summary,button('Preview',()=>preview(item,proposal),'secondary'));
    holder.append(row);
  }
}

function preview(item,isProposal) {
  const quote = isProposal ? item.proposal.contract : item.quote;
  const market = ui.opportunities.find(row => row.quote.symbol === quote.symbol);
  const reference = market?.quote ?? item.preview ?? quote;
  const spread = Number.isFinite(reference.bid) && Number.isFinite(reference.ask) ? 200*(reference.ask-reference.bid)/(reference.ask+reference.bid) : null;
  const daysLeft = (reference.expiresAt-Date.now())/86_400_000;
  const estimatedPremium = daysLeft > 0 ? reference.bid*100/daysLeft : undefined;
  const basis = quote.kind === 'put' ? 'Cash-secured put' : quote.strike >= ui.basis ? 'Above original basis' : 'Verify original basis';
  el('preview-title').textContent=quote.symbol;
  const details=el('preview-data');
  details.replaceChildren();
  for (const [label,value,css] of [
    ['Strike',money(quote.strike)],['Premium per day',money(item.premiumPerDay ?? market?.premiumPerDay ?? estimatedPremium)],
    ['Bid?ask spread',spread === null ? 'Unavailable' : spread.toFixed(2)+'%',spread > 5 ? 'warn' : ''],
    ['Cost-basis check',basis,basis.startsWith('Verify')?'warn':'safe'],
    ...['delta','gamma','theta','vega'].map(key => [key[0].toUpperCase()+key.slice(1),reference[key] ?? '?']),
  ]) details.append(node('dt',label),node('dd',value,css));
  const actions=el('preview-actions');
  actions.replaceChildren();
  if (!isProposal && selected() && !ui.halted && !ui.dryRun) {
    actions.append(button('Queue proposal',()=>run(async()=>{
      await request('orders/proposals','POST',{idempotencyKey:newId(),strategyId:selected().id,symbol:quote.symbol,quantity:1,minCredit:reference.bid});
      el('preview').close(); await refresh();
    })));
  }
  if (isProposal && ['queued','awaiting_approval'].includes(item.state)) {
    const decision=action=>run(async()=>{
      await request('orders/proposals/'+encodeURIComponent(item.proposal.key)+'/'+action,'POST');
      el('preview').close(); await refresh();
    });
    const approve=button('Approve paper fill',()=>decision('approve'));
    approve.disabled=ui.halted || item.proposal.mode !== 'paper';
    actions.append(approve,button('Decline',()=>decision('decline'),'secondary'));
  }
  el('preview').showModal();
}

function builderState() {
  const custom=el('template').value === 'custom';
  el('custom-rules').hidden=!custom;
  el('builder-note').textContent=el('template').value === 'portfolio-recovery'
    ? 'Recovery losses never loosen risk limits or change ranking.' : '';
  el('mode-label').textContent=displayModes[el('mode').value];
}
function loadSelected() {
  const strategy=selected();
  el('template').disabled=Boolean(strategy);
  el('description').value=strategy?.definition.description ?? '';
  el('template').value=strategy?.definition.template ?? 'time-efficiency';
  el('mode').value=strategy?.mode ?? 'paper';
  const rules=strategy?.definition.rules;
  if (rules) for (const [id,value] of [['min-days',rules.minDays],['max-days',rules.maxDays],['min-buffer',rules.minBufferBps],['min-credit',rules.minCredit]]) el(id).value=value;
  ui.opportunities=[];ui.dryRun=false;
  renderRows('opportunities',[],false);
  builderState();
}

async function refresh(preferred) {
  const id=preferred ?? selected()?.id ?? rememberedSelection();
  const [catalog,proposals,recovery,journal]=await Promise.all(['strategies','orders/proposals','recovery','journal'].map(path=>request(path)));
  ui.strategies=catalog.strategies;ui.proposals=proposals;ui.halted=recovery.halted;ui.basis=recovery.costBasis;
  el('saved-strategy').replaceChildren(new Option('New strategy',''),...ui.strategies.map(s=>new Option(s.definition.description,s.id)));
  if (id && ui.strategies.some(s=>s.id===id)) el('saved-strategy').value=id;
  if (preferred || (id && !el('description').value)) { loadSelected(); rememberSelection(); }
  const progress=Math.round(Math.max(0,Math.min(100,100*(1-recovery.remainingLoss/recovery.startingLoss)))) || 0;
  for (const [key,value] of Object.entries({basis:recovery.costBasis,realized:recovery.realizedPnl,
    unrealized:recovery.unrealizedPnl,premium:recovery.cumulativePremium,margin:recovery.marginReduction})) el(key).textContent=money(value);
  el('loss').textContent=money(recovery.remainingLoss)+' remaining';
  el('recovery-progress').value=progress;el('progress-value').textContent=progress+'%';
  el('mode-note').textContent=(el('demo').checked?'Offline fixtures':'Authenticated fixture workspace')+(ui.halted?' ? HALTED':'');
  el('banner').classList.toggle('halted',ui.halted);
  el('kill').textContent=ui.halted?'Resume paper execution':'Halt all execution';
  el('kill').setAttribute('aria-pressed',String(ui.halted));
  renderRows('opportunities',ui.opportunities,false);renderRows('proposals',ui.proposals,true);
  el('journal').replaceChildren(...(journal.audit.length ? [...journal.audit].reverse().slice(0,30)
    .map(e=>node('li',e.kind+(e.details?.id?' ? '+e.details.id:''))) : [node('li','No activity recorded.')]));
}

async function saveStrategy(action) {
  try {
    const active=selected();
    const definition=builderDefinition();
    el('validation').textContent='';
    if (action==='dry-run') {
      ui.opportunities=await request('strategies','POST',{action,definition});ui.dryRun=true;
      await refresh();el('status').textContent='Dry run complete. Results are illustrative.';
      return;
    }
    const duplicate=action==='duplicate';
    const result=await request('strategies',active&&!duplicate?'PUT':'POST',{definition,mode:el('mode').value,
      ...(active&&!duplicate&&{id:active.id,version:active.version}),...(duplicate&&{action})});
    await refresh(result.id);
  } catch (error) { el('validation').textContent=error.message; }
}

el('demo').onchange=()=>run(async()=>{
  try { localStorage.setItem(demoKey+'-enabled',String(el('demo').checked)); } catch { /* file mode may restrict storage */ }
  ui.strategies=[];ui.opportunities=[];ui.proposals=[];ui.halted=false;ui.basis=undefined;
  el('saved-strategy').replaceChildren(new Option('New strategy',''));loadSelected();
  renderRows('proposals',[],true);el('journal').replaceChildren();
  for (const id of ['basis','realized','unrealized','premium','margin','loss','progress-value']) el(id).textContent='?';
  el('recovery-progress').value=0;el('mode-note').textContent='Loading workspace';
  el('banner').classList.remove('halted');el('kill').textContent='Halt all execution';el('kill').setAttribute('aria-pressed','false');
  await refresh();
});
el('kill').onclick=()=>run(async()=>{await request('risk/kill-switch','POST',{halted:!ui.halted});await refresh();});
el('scan').onclick=()=>run(async()=>{
  if (!selected()) throw Error('Save and select a strategy before scanning.');
  ui.opportunities=await request('opportunities/scan','POST',{strategyId:selected().id});ui.dryRun=false;
  await refresh();
});
el('strategy-form').onsubmit=event=>{event.preventDefault();run(()=>saveStrategy());};
el('dry-run').onclick=()=>run(()=>saveStrategy('dry-run'));
el('duplicate').onclick=()=>run(()=>saveStrategy('duplicate'));
el('template').onchange=builderState;el('mode').onchange=builderState;
el('saved-strategy').onchange=()=>{loadSelected();rememberSelection();};
el('close-preview').onclick=()=>el('preview').close();
builderState();
run(()=>refresh());
