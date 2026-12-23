import assert from 'node:assert/strict';
import {amount} from './paper-wheel.mjs';

// The 6.4 trader screens, recomputed from the contracts the agent sold. Nothing here imports the app's own maths.
const cents = n => Math.round(n*100);
const signed = text => { const n = amount(text.replace(/^[+−]/,'')); return n===null ? null : text.startsWith('−') ? -n : n; };
const near = (label,shown,expected,slack = .0051) => assert.ok(shown!==null && Math.abs(shown-expected)<=slack,label+' shows '+shown+', expected '+expected);
const facts = card => card.locator('dl > div').evaluateAll(list => Object.fromEntries(list.map(d => [d.querySelector('dt').textContent,d.querySelector('dd').textContent])));

/** `lot` is an assigned put with a covered call on its shares; `put` is a separate open put. Every contract count is 1. */
export async function checkLifecycle(page,{lot,call,put}) {
  const card = page.locator('#paper-lifecycle .life-card[data-ticker="'+lot.r.ticker+'"]'), shown = await facts(card);
  const premium = (lot.credit+call.credit)/100, extra = put.r.ticker===lot.r.ticker ? put.credit/100-put.r.ask*100 : 0;
  assert.equal(await card.locator('[aria-current=step]').innerText(),'CC Active');
  near('Premium collected',signed(shown['Premium collected']),premium);
  near('Original cost basis',amount(shown['Original cost basis']),lot.r.strike);
  near('Net wheel breakeven',amount(shown['Net wheel breakeven']),lot.r.strike-premium/100);
  near('Unrealized P&L',signed(shown['Unrealized P&L']),100*(call.r.spot-lot.r.strike)+call.credit/100-call.r.ask*100+extra);
  if (put.r.ticker!==lot.r.ticker) {
    const other = page.locator('#paper-lifecycle .life-card[data-ticker="'+put.r.ticker+'"]'), its = await facts(other);
    assert.equal(await other.locator('[aria-current=step]').innerText(),'CSP Open');
    near('Breakeven of the open put',amount(its['Net wheel breakeven']),put.r.strike-put.credit/1e4);
  }
}

/** After two minutes no quote is fresh, so an unrealized figure is a guess. Returns the cards that still show one. */
export async function staleLifecycle(page) {
  const values = await page.locator('#paper-lifecycle .life-grid').first().locator('.life-card').evaluateAll(list =>
    list.map(c => [c.dataset.ticker,[...c.querySelectorAll('dt')].find(d => d.textContent==='Unrealized P&L').nextElementSibling.textContent]));
  assert.ok(values.length);
  return values.filter(([,value]) => value!=='—').map(card => card.join(' '));
}

/** Market drops: change in account value at expiration, and the cash that assignment takes. */
export async function checkStress(page,{lot,call,put,cash}) {
  const rows = await page.locator('#paper-shocks .stress-table tbody tr').evaluateAll(list => list.map(r => [...r.cells].map(c => (c.querySelector('span') ?? c).textContent)));
  assert.deepEqual(rows.map(r => r[0]),['−5%','−10%','−15%','−20%']);
  for (const [name,change,need,verdict] of rows) {
    const left = 1-Number(name.slice(1,-1))/100, stock = call.r.spot*left, under = put.r.spot*left;
    const expected = 100*(stock-call.r.spot+call.r.ask-Math.max(0,stock-call.r.strike)+put.r.ask-Math.max(0,put.r.strike-under));
    near(name+' account change',signed(change.split(' (')[0]),expected,.011);
    const assigned = under<put.r.strike ? 100*put.r.strike : 0;
    near(name+' assignment cash',amount(need.split(' · ')[0]),assigned,.5);
    near(name+' cash left',amount(verdict.match(/\$[\d,.]+/)[0]),Math.abs(cash-assigned),.5);
    assert.match(verdict,cash<assigned ? /Deficit/ : /Surplus/);
  }
}

/** Three cards, each either a roll that the full list also offers on the same terms, or the reason there is none. */
export async function checkRollCards(drawer,leg) {
  const cards = await drawer.locator('.roll-card').evaluateAll(list => list.map(c => ({style:c.dataset.style,name:c.querySelector('strong')?.textContent,net:c.querySelector('.roll-net')?.textContent,
    twin:Boolean(c.querySelector('.roll-twin')),ticket:Boolean(c.querySelector('button')),text:c.innerText,
    days:[...c.querySelectorAll('dt')].find(d => d.textContent==='Added days')?.nextElementSibling.textContent})));
  assert.deepEqual(cards.map(c => c.style),['defensive','time-yield','repair']);
  const list = await drawer.locator('article.paper-alert').evaluateAll(all => all.map(a => a.textContent));
  for (const card of cards) {
    if (!card.ticket) { assert.ok(card.text.trim().split('\n').length>1,card.style+' card gives no reason'); continue; }
    const strike = card.name.split(' ')[0], days = Number(card.days.slice(1)), net = signed(card.net.replace(/^Net debit /,'−').replace(/^Net credit /,''));
    const same = list.filter(text => text.includes(leg.r.kind+' · '+strike) && text.includes('· +'+days+' days'));
    assert.equal(same.length,1,card.style+' card is not in the list of eligible rolls: '+card.name);
    const [,side,value] = same[0].match(/(Credit|Debit) (\$[\d,.]+)/);
    assert.equal(cents(net),cents(amount(value))*(side==='Debit' ? -1 : 1),card.style+' net differs from the list');
  }
  const offered = cards.filter(c => c.ticket).map(c => c.name);
  assert.equal(new Set(offered).size,offered.length,'one contract is offered as two choices');
  return offered.length;
}

/** The sheet's own factors and weights must give the score on the badge. */
export async function checkScoreSheet(page,badge) {
  const score = Number((await badge.innerText()).match(/\d+/)[0]);
  await badge.click();
  const sheet = page.locator('dialog.score-sheet[open]');
  await sheet.waitFor();
  assert.match(await sheet.locator('h2').innerText(),new RegExp('^Wheel Score '+score+'\\b'));
  const rows = await sheet.locator('[data-factor]').evaluateAll(list => list.map(f => ({name:f.dataset.factor,known:f.dataset.known==='true',points:f.querySelector('strong').textContent,weight:f.querySelector('.score-line small').textContent})));
  assert.equal(rows.length,5);
  let total = 0, weights = 0;
  for (const row of rows) {
    if (!row.known) { assert.deepEqual([row.points,row.weight],['not known','left out of the score'],row.name+' is unknown but shown as a value'); continue; }
    const weight = Number(row.weight.match(/^(\d+)% of the score$/)[1]);
    total += Number(row.points)*weight/100;
    weights += weight;
  }
  assert.ok(Math.abs(weights-100)<=2,'factor weights add up to '+weights+'%');
  if (await sheet.locator('.score-flags').count()) assert.ok(score<=44,'a disqualified contract scores '+score);
  else assert.ok(Math.abs(total-score)<=2,'factors give '+total.toFixed(1)+', badge says '+score);
  await page.keyboard.press('Escape');
  await sheet.waitFor({state:'detached'}).catch(() => sheet.waitFor({state:'hidden'}));
  return score;
}

/** Signed out, fixture answers: unknown figures stay unknown, a name is text, and no private route is asked. */
export async function checkTraders(ctx,url) {
  const page = await ctx.newPage(), asked = [];
  page.setDefaultTimeout(6000);
  let status = 'cohort_building';
  const row = (rank,pseudonym,known) => ({rank,pseudonym,score:known ? 80 : null,twrPct:known ? -1.25 : null,maxDrawdownPct:known ? 2 : null,winRatePct:null,closedCycles:known ? 3 : null});
  await page.route(url+'/api/**',route => {
    const {pathname} = new URL(route.request().url());
    asked.push(route.request().method()+' '+pathname);
    return route.fulfill({json:pathname==='/api/leaderboard/users' ? {mode:'paper',window:'weekly',status,asOf:'2026-12-18T21:30:00Z',minCohort:10,eligibleCount:status==='published' ? 12 : 4,
      rows:status==='published' ? [row(1,'<img src=x>',true),row(2,'Quiet Fox',false)] : []} :
      {authenticated:false,mode:'demo',workspace:{state:'ready'},capabilities:{paper:true,signIn:false,snaptrade:false},data:[],quotes:[]}});
  });
  try {
    await page.goto(url+'/#leaderboard');
    const board = page.locator('#stack-leaderboard'), ranking = board.locator('.traders-ranking');
    await board.locator('[data-board=traders]').click();
    await ranking.locator('text=/4 of 10/').waitFor();
    assert.equal(await ranking.locator('li').count(),0,'nobody is ranked before the cohort is full');
    status = 'published';
    await board.locator('.traders-controls [data-value=monthly]').click();
    await ranking.locator('li').first().waitFor();
    const text = await ranking.locator('li').evaluateAll(list => list.map(li => li.textContent));
    assert.match(text[0],/<img src=x>[^]*Return-1\.3%|<img src=x>[^]*Return-1\.2%/);
    assert.match(text[0],/Win rate—/);
    assert.match(text[1],/Return—[^]*Max drawdown—[^]*Win rate—[^]*Closed cycles—/);
    assert.equal(await ranking.locator('img').count(),0,'a pseudonym is text, never markup');
    assert.deepEqual(asked.filter(call => /users\/me|ranked-paper|preferences/.test(call)),[],'a visitor asks for no private data');
    assert.equal(await page.evaluate(() => Math.max(0,document.documentElement.scrollWidth-innerWidth)),0);
  } finally { await page.close(); }
}

/** Practice sells three puts, buys one back, then the other two. Cash, reserve and realized P&L are recomputed to the cent. */
export async function checkPartialClose(page,{ledger,expand,canFill}) {
  const drawer = page.locator('dialog.contract-review[open]'), outcome = page.locator('#paper-outcome'), before = await ledger(), sold = 3;
  await page.click('[data-paper=positions]');
  await page.click('[data-paper=scanner]');
  await page.locator('#paper-scan').click();
  const tickets = page.locator('#paper-candidates button[data-ticket]');
  await tickets.first().waitFor();
  const rows = await tickets.evaluateAll(list => list.map(b => JSON.parse(b.dataset.ticket)));
  const i = rows.findIndex(r => r.kind==='PUT' && canFill(r,sold));
  assert.ok(i>=0,'no practice put fits three contracts');
  const r = rows[i];
  await tickets.nth(i).click();
  while (await drawer.getByText(/^\d+ contracts$/).innerText()!==sold+' contracts') await drawer.getByRole('button',{name:'+',exact:true}).click();
  await drawer.getByRole('button',{name:'Confirm paper trade'}).click();
  await tickets.nth(i).filter({hasText:/^Filled P-\d+$/}).waitFor();
  const id = (await tickets.nth(i).innerText()).replace('Filled ','');
  const books = async (closed,cost,label) => { const now = await ledger();
    assert.deepEqual([now.cash,now.reserved,now.realized].map(cents),
      [cents(before.cash)+cents(r.bid)*100*sold-cost*100*closed,cents(before.reserved)+cents(r.strike)*100*(sold-closed),cents(before.realized)+(cents(r.bid)-cost)*100*closed],label); };
  await books(0,0,'three puts sold at the bid');
  async function close(n,left) {
    await (await expand(id)).getByRole('button',{name:'Close',exact:true}).click();
    const confirm = drawer.getByRole('button',{name:'Confirm paper close'});
    await confirm.waitFor({timeout:15000});
    const updated = drawer.getByRole('button',{name:'Review updated quote'});
    if (await updated.count()) await updated.click();
    const field = drawer.getByLabel(/^Contracts to close/), held = n+left;
    assert.equal(await field.inputValue(),String(held),'the form starts on the whole position');
    for (const wrong of ['0',String(held+1),'1.5','']) {
      await field.fill(wrong);
      assert.equal(await field.getAttribute('aria-invalid'),'true',JSON.stringify(wrong)+' contracts looks valid');
      if (await confirm.isEnabled()) await confirm.click();
      assert.ok(await drawer.isVisible(),JSON.stringify(wrong)+' contracts was accepted');
    }
    await field.fill(String(n));
    const text = await drawer.innerText(), debit = cents(amount(text.match(/Est\. debit (\$[\d,.]+)/)[1]));
    assert.ok(text.includes(left ? left+(left===1 ? ' stays' : ' stay')+' open' : 'Closes the whole position'));
    await confirm.click();
    await outcome.filter({hasText:new RegExp('^'+id+' Closed'+(left ? ' '+n+' of '+held+' contracts' : ' ·'))}).waitFor();
    assert.equal(debit%(100*n),0);
    return debit/100/n;
  }
  const cost = await close(1,2);
  await books(1,cost,'one of three bought back');
  assert.equal(await close(2,0),cost,'the quote moved between the two closes');
  await books(3,cost,'all three bought back');
}
