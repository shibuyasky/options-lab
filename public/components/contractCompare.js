import {money, node} from '../ui.js';
import {limitMetrics} from './spreadNegotiator.js';

export function payoffAt(row, price, basis) {
  const intrinsic = row.kind === 'PUT' ? Math.min(0,price-row.strike)
    : Math.min(price,row.strike)-(basis ?? row.spot);
  return Math.round((row.limit+intrinsic)*10000)/100;
}

// Each line is a separate expiration scenario. No combined-position P&L.
export function contractCompare(rows, basis, selection) {
  const panel = node('section',undefined,'payoff-compare');
  const title = node('h3','Compare expiration P&L · 1 contract each');
  const inputs = node('div'), values = node('div');
  const series = rows.slice(0,2).map((_,index)=>{
    const label = node('label',index ? 'B' : 'A'), select = node('select'), result = node('div');
    for (const row of rows) select.add(new Option(row.expiration+' · '+money(row.strike)+' '+row.kind,row.expiration+'/'+row.strike));
    select.value = selection[index] ?? '';
    if (select.selectedIndex < 0) select.selectedIndex = index;
    label.append(select);
    inputs.append(label);
    values.append(result);
    select.onchange = () => {selection[index] = select.value; draw();};
    return {select,result};
  });
  const canvas = node('canvas');
  canvas.width = 1080;
  canvas.height = 240;
  canvas.setAttribute('aria-label','Expiration profit and loss in dollars by stock price');
  const slider = node('input'), label = node('label'), readout = node('output');
  Object.assign(slider,{type:'range',min:-35,max:35,step:.5,value:0});
  label.append('Stock at expiration ',slider,readout);
  panel.append(title,inputs,canvas,label,values,node('small','Each line assumes the same stock price at its own expiration. Targets are estimates before fees.'));
  function draw() {
    const picked = series.map(({select})=>rows[select.selectedIndex]);
    const spot = rows[0].spot;
    const at = pct => spot*(1+pct/100);
    const pct = Number(slider.value);
    readout.textContent = money(at(pct))+' ('+pct+'%)';
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0,0,1080,240);
    const x = p => 110 + (p+35)*13;
    const top = Math.max(0,...picked.map(r=>payoffAt(r,at(35),basis)));
    const bottom = Math.min(0,...picked.map(r=>payoffAt(r,at(-35),basis)));
    const y = profit => 18 + (top-profit)*188/Math.max(1,top-bottom);
    ctx.font = '18px monospace';
    ctx.fillStyle = '#bfd0e5';
    for (const n of new Set([top,0,bottom])) {
      ctx.fillText(money(Math.round(n)).replace('.00',''),0,y(n)+5,101);
      ctx.fillRect(x(-35),y(n),910,1);
    }
    ctx.fillRect(x(pct),12,1,200);
    for (const p of [-35,0,35]) ctx.fillText(money(at(p)),x(p)-35,235);
    picked.forEach((row,i)=>{
      const metrics = limitMetrics(row.limit,{...row,avgCostBasis:basis,contracts:1});
      const pnl = payoffAt(row,at(pct),basis);
      const result = series[i].result;
      result.replaceChildren(node('strong',(i ? 'B' : 'A')+' · '+money(pnl)+' P&L'),
        node('span','Bid '+money(row.bid)+' · Limit '+money(row.limit)),
        node('span','Credit '+money(metrics.total)+' · BE '+money(metrics.breakeven)),
        node('span',row.dte+' DTE · '+metrics.monthlyPct.toFixed(2)+'% / 30d'));
      ctx.strokeStyle = ctx.fillStyle = i ? '#82bdff' : '#46e3bb';
      ctx.lineWidth = 4;
      ctx.setLineDash(i ? [10,5] : []);
      ctx.beginPath();
      for (let p=-35;p<=35;p+=.25) ctx.lineTo(x(p),y(payoffAt(row,at(p),basis)));
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x(pct),y(pnl),7,0,2*Math.PI);
      ctx.fill();
    });
  }
  slider.oninput = draw;
  draw();
  return panel;
}
