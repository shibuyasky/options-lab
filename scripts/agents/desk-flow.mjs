import assert from 'node:assert/strict';
import {amount,holdings,paperCash,assertPaper} from './paper-wheel.mjs';
import {inspect} from './full-site-qa.mjs';

export async function exerciseDesk(page,spots){
  await assertPaper(page);
  const click=id=>page.click('#paper-'+id);
  const tab=name=>page.click('[data-paper="'+name+'"]');
  const metric=async label=>amount(await page.locator('#paper-summary').getByText(label,{exact:true}).locator('..').locator('dd').textContent());
  const cents=n=>Math.round(n*100);
  const check=async label=>{
    await assertPaper(page);
    const errors=await page.evaluate(inspect);
    assert.deepEqual(errors,[],label+' '+errors.slice(0,3).join(', '));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  };
  for(const name of ['positions','scanner','reinvest','journal','trade']){
    await tab(name);
    await page.locator('[data-desk="'+name+'"]').waitFor();
    await check(name);
  }
  await click('stocks');
  await page.fill('#paper-symbol','NVDA');
  await page.click('#paper-lookup button');
  await page.locator('#paper-quote').filter({hasText:/delayed/i}).waitFor();
  await page.getByRole('button',{name:/^100 sh · 1 CC lot/}).click();
  await click('buy');
  let cash=10000000-1587500;
  const reconcile=async()=>assert.equal(cents(await paperCash(page)),cash);
  await reconcile();
  await tab('positions');
  assert.equal((await holdings(page))[0].available,1);
  await check('shares');
  let reserve=0,liability=0;
  for(const index of [1,0]){
    await tab('trade');
    await click('options');
    // The old chain must go at once: an expiry picked from it is lost when the new chain arrives.
    await page.locator('#paper-expiry option').first().waitFor({state:'attached'});
    assert.equal(await page.locator('#paper-chips button:text-is("NVDA")').evaluate(b=>{b.click();return document.querySelector('#paper-expiry').options.length;}),0,'a ticker button clears the old chain');
    await page.selectOption('#paper-strategy',{index});
    await page.locator('#paper-expiry option').first().waitFor({state:'attached'});
    await page.selectOption('#paper-expiry',{index:0});
    const eligible=page.locator('#paper-contracts [data-eligible=true]').first();
    await eligible.waitFor();
    const row=eligible.locator('xpath=ancestor::tr');
    const premium=cents(Number(await eligible.getAttribute('data-bid')))*100;
    const strike=Number(await eligible.getAttribute('data-strike'));
    liability+=cents(amount(await row.locator('td').nth(2).innerText()))*100;
    await eligible.click();
    await page.fill('#paper-payoff input','1');
    await check('ticket');
    await page.locator('#paper-payoff').getByText('Execute Paper Trade').click();
    await page.locator('[data-desk=positions]').waitFor();
    cash+=premium;
    if(!index)reserve=cents(strike)*100;
    await reconcile();
    assert.equal(cents(await metric('Reserved cash')),reserve);
    assert.equal(cents(await metric('Net liquidity')),cash+1587500-liability);
    assert.equal((await holdings(page))[0].available,0);
  }
  await tab('scanner');
  await click('scan');
  await page.locator('#paper-notice').filter({hasText:/in-target/}).waitFor();
  await page.selectOption('#paper-source','reported');
  await page.locator('#paper-fallback').filter({hasText:/Reported chains unavailable/}).waitFor();
  await check('reported fallback');
  await click('practice');
  await page.locator('#paper-notice').filter({hasText:/in-target/}).waitFor();
  await tab('positions');
  spots.NVDA=154.75;
  const sellShares=async()=>{
    await tab('positions');
    await page.getByRole('button',{name:'Sell Shares',exact:true}).click();
    await page.locator('#paper-quote').filter({hasText:/delayed/i}).waitFor();
    await click('buy');
    cash+=cents(spots.NVDA)*100;
    await reconcile();
    await tab('positions');
    assert.equal((await holdings(page)).length,0);
  };
  try{
    await page.clock.fastForward(125000);
    const box=page.locator('[data-trade="P-1"]');
    await box.locator('summary').click();
    await box.getByRole('button',{name:'Close',exact:true}).click();
    const drawer=page.locator('dialog.contract-review[open]');
    const confirm=drawer.getByText('Confirm paper close');
    await confirm.waitFor();
    const debit=cents(amount((await drawer.innerText()).match(/Est\. debit (\$[\d,.]+)/)[1]));
    if(await confirm.isDisabled())await drawer.getByRole('button',{name:/updated quote/i}).click();
    await confirm.click();
    cash-=debit;
    await reconcile();
    assert.ok(await metric('Realized Wheel P&L')>0,'Profitable CC close');
    assert.equal(await metric('Sweep-eligible profit'),0,'Call profit stays in the open cycle while its shares are held');
    spots.NVDA=165;
    await sellShares();
    const profit=await metric('Sweep-eligible profit');
    assert.ok(profit>0,'Closed cycle funds the sweep pool');
    await tab('reinvest');
    await click('sample');
    await page.click('#paper-presets button:has-text("Bull Call")');
    assert.match(await page.locator('#paper-buckets').innerText(),/750\.00/);
    await click('sample');
    const sleeve=page.locator('#paper-buckets section').nth(2);
    await sleeve.locator('button').click();
    const ticket=page.locator('#paper-payoff');
    await ticket.waitFor();
    const loss=cents(amount(await ticket.getByText('Max loss',{exact:true}).locator('..').locator('dd').textContent()));
    assert.ok(loss>0 && loss<=cents(profit*.3));
    await ticket.getByText('Execute Paper Trade').click();
    cash-=loss;
    await reconcile();
    await tab('journal');
    const rows=page.locator('#paper-journal tbody tr');
    assert.equal(await rows.count(),5);
    await page.selectOption('#paper-journal select.journal-sort','pnl_desc');
    // The share sale earned more than the call buyback.
    assert.deepEqual([await rows.nth(0).locator('td').first().innerText(),await rows.nth(1).locator('td').first().innerText()],['Sell stock','P-1']);
    await page.selectOption('#paper-journal select.journal-sort','date_desc');
    assert.match(await rows.first().innerText(),/Bull CALL spread/);
    await check('journal');
    // Every cell is quoted, so a date such as "12/22/2026, 3:00 PM" stays one field.
    const exportRows=async()=>{
      const download=page.waitForEvent('download');
      await page.getByText('Export CSV',{exact:true}).click();
      const file=await download;
      assert.equal(file.suggestedFilename(),'paper-journal.csv');
      assert.equal(await file.failure(),null);
      let csv='';
      for await(const chunk of await file.createReadStream())csv+=chunk.toString();
      return csv.split('\r\n').map(line=>[...line.matchAll(/"((?:[^"]|"")*)"/g)].map(cell=>cell[1].replaceAll('""','"')));
    };
    const all=await exportRows();
    assert.equal(all.length,6);
    assert.deepEqual(all[0],['Trade','Opened','Contract','Cash flow','Reserved','Alerts','Source','Settlement','Ticker','Strategy']);
    assert.ok(all.every(row=>row.length===10),'one field per column');
    assert.equal(all[1].at(-1),'Bull CALL spread');
    assert.ok(all.slice(1).every(row=>row[8] && row[2].includes(row[8])),'every fill names its ticker');
    const strategy=page.locator('#paper-journal select[aria-label="Journal strategy"]');
    await strategy.selectOption('Sell stock');
    const sold=await exportRows();
    assert.deepEqual([sold.length,sold[1].at(-1)],[2,'Sell stock'],'a filtered journal exports only what it shows');
    await strategy.selectOption('');
    assert.deepEqual(await exportRows(),all);
    console.log('PASS desk',page.viewportSize().width,'stock, CC, CSP, both sources, winning close, spread, journal, CSV · reconciled cents');
  }finally{spots.NVDA=158.75}
}
