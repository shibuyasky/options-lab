import {strategyChip} from './strategyHeader.js';
import {dateLabel, money, node} from '../ui.js';
import {limitMetrics} from './spreadNegotiator.js';

export function payoffAt(row, price, basis) {
  const intrinsic = row.kind === 'PUT' ? Math.min(0,price-row.strike)
    : Math.min(price,row.strike)-(basis ?? row.spot);
  return Math.round((row.limit+intrinsic)*10000)/100;
}

const svgNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => {
  const el = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
};
const whole = n => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US');
const signed = n => (n > 0 ? '+' : '') + money(n);
const day = new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', month: 'short', day: 'numeric'});
const contractName = row => day.format(new Date(row.expiration + 'T00:00:00Z')) + ' ' + money(row.strike) + ' ' + (row.kind === 'PUT' ? 'Put' : 'Call');
// Rounds a tick to 1, 2, 2.5 or 5 times a power of ten so the axis reads cleanly.
const nice = n => {
  if (!n) return 0;
  const step = 10 ** Math.floor(Math.log10(Math.abs(n)));
  const unit = [1, 2, 2.5, 5, 10].find(m => Math.abs(n) <= m * step * 1.0001) * step / 2;
  return Math.round(n / unit) * unit;
};

/**
 * Y-axis ticks with no two closer than `gap` pixels. $0 always wins, then the extreme loss or profit, then the rounded steps.
 * `y` maps dollars to pixels. Pure, so the collision rule is tested on its own.
 */
export function yTicks(top, bottom, y, gap = 18) {
  const far = bottom < 0 ? bottom : top;
  const candidates = [0, far, nice(far / 3), nice(2 * far / 3)];
  const kept = [];
  for (const value of candidates)
    if (!kept.some(k => k === value || Math.abs(y(k) - y(value)) < gap)) kept.push(value);
  return kept.sort((a, b) => b - a);
}

/** Chart scale: 18% headroom above the best profit, 6% room below the worst loss, never a zero span. */
export function chartRange(values) {
  const top = Math.max(0, ...values), bottom = Math.min(0, ...values);
  const span = Math.max(1, top - bottom);
  return {top, bottom, max: top + .18 * span, min: bottom - .06 * span};
}

// Each line is a separate expiration scenario. No combined-position P&L.
export function contractCompare(rows, basis, selection) {
  const panel = node('section',undefined,'payoff-compare');
  const title = node('h3','Compare expiration P&L · 1 contract each');
  const inputs = node('div',undefined,'compare-pickers'), cards = node('div',undefined,'compare-cards');
  const series = rows.slice(0,2).map((_,index)=>{
    const label = node('label',index ? 'B' : 'A'), select = node('select');
    // Short enough to read in a half-width picker on a 360 px phone.
    for (const row of rows) select.add(new Option(dateLabel(row.expiration).replace(/, \d{4}$/,'')+' · '+money(row.strike).replace(/\.00$/,'')+' '+(row.kind==='PUT'?'Put':'Call'),row.expiration+'/'+row.strike));
    select.value = selection[index] ?? '';
    if (select.selectedIndex < 0) select.selectedIndex = index;
    label.append(select);
    inputs.append(label);
    const card = node('article',undefined,'compare-card');
    card.dataset.series = index ? 'b' : 'a';
    cards.append(card);
    select.onchange = () => {selection[index] = select.value; draw();};
    return {select,card};
  });
  // Geometry is drawn in an SVG sized 1:1 to its box; every label is HTML text, so nothing is ever stretched.
  const plot = node('div',undefined,'compare-plot');
  plot.setAttribute('role','img');
  plot.setAttribute('aria-label','Expiration profit and loss in dollars by stock price');
  const slider = node('input'), label = node('label',undefined,'compare-slider'), readout = node('output');
  Object.assign(slider,{type:'range',min:-35,max:35,step:.5,value:0});
  label.append('Stock at expiration ',slider,readout);
  panel.append(title,inputs,plot,label,cards,node('small','Each line assumes the same stock price at its own expiration. Targets are estimates before fees.'));
  let width = 0;
  function draw() {
    const picked = series.map(({select})=>rows[select.selectedIndex]);
    const spot = rows[0].spot;
    const at = pct => spot*(1+pct/100);
    const pct = Number(slider.value);
    readout.textContent = money(at(pct))+' ('+(pct > 0 ? '+' : '')+pct.toFixed(1)+'%)';
    const pnls = picked.map(row => payoffAt(row,at(pct),basis));

    picked.forEach((row,i)=>{
      const metrics = limitMetrics(row.limit,{...row,avgCostBasis:basis,contracts:1});
      const head = node('header'), value = node('strong',signed(pnls[i]));
      value.dataset.tone = pnls[i] > 0 ? 'positive' : pnls[i] < 0 ? 'negative' : '';
      value.dataset.stat = 'pnl';
      head.append(node('span',(i ? 'B' : 'A')+' · '+contractName(row)),value);
      const list = node('dl');
      for (const [term, text] of [['Bid / Limit',money(row.bid)+' / '+money(row.limit)],['Credit',money(metrics.total)],
        ['Breakeven',money(metrics.breakeven)],['DTE · 30d pace',row.dte+' · '+metrics.monthlyPct.toFixed(2)+'%']]) {
        const pair = node('div');
        pair.append(node('dt',term),node('dd',text));
        list.append(pair);
      }
      series[i].card.replaceChildren(strategyChip(picked[i].kind),head,list);
    });

    width = plot.clientWidth || width || 720;
    const height = plot.clientHeight || 240;
    const pad = {left: 64, right: 14, top: 30, bottom: 26};
    const range = chartRange(picked.flatMap(row => [-35, 35, 0].map(p => payoffAt(row,at(p),basis))).concat(
      picked.map(row => payoffAt(row,row.strike,basis))));
    const x = p => pad.left + (p+35)/70*(width-pad.left-pad.right);
    const y = v => pad.top + (range.max-v)/(range.max-range.min)*(height-pad.top-pad.bottom);
    const root = svg('svg',{width,height,viewBox:`0 0 ${width} ${height}`,'aria-hidden':'true'});
    const labels = [];
    const text = (content, cls, style) => {
      const el = node('span',content,cls);
      Object.assign(el.style,style);
      labels.push(el);
      return el;
    };
    for (const value of yTicks(range.top,range.bottom,y)) {
      root.append(svg('line',{x1:pad.left,x2:width-pad.right,y1:y(value),y2:y(value),class:value === 0 ? 'zero' : 'grid'}));
      text(whole(value),'compare-y',{top:y(value)+'px',width:(pad.left-8)+'px'});
    }
    [-35,-17.5,0,17.5,35].forEach((p,i,all)=>text(whole(at(p)),'compare-x',
      {left:x(p)+'px',top:(height-pad.bottom+6)+'px',transform:i === 0 ? 'none' : i === all.length-1 ? 'translateX(-100%)' : 'translateX(-50%)'}));
    picked.forEach((row,i)=>{
      const points = [];
      for (let p=-35;p<=35;p+=.5) points.push(x(p).toFixed(1)+','+y(payoffAt(row,at(p),basis)).toFixed(1));
      root.append(svg('polyline',{points:points.join(' '),class:'curve curve-'+(i ? 'b' : 'a')}));
    });
    // The best profit gets its own tag beside the plateau, so it never sits on the $0 axis label.
    if (range.top > 0) {
      root.append(svg('line',{x1:pad.left,x2:width-pad.right,y1:y(range.top),y2:y(range.top),class:'max'}));
      const tag = text('Max '+signed(range.top).replace('.00',''),'compare-max',{top:y(range.top)+'px',right:pad.right+'px'});
      tag.dataset.stat = 'max-profit';
    }
    root.append(svg('line',{x1:x(pct),x2:x(pct),y1:pad.top-4,y2:height-pad.bottom,class:'cursor'}));
    pnls.forEach((pnl,i)=>root.append(svg('circle',{cx:x(pct),cy:y(pnl),r:5,class:'dot dot-'+(i ? 'b' : 'a')})));
    const pill = text(money(at(pct))+' · '+(pct > 0 ? '+' : '')+pct.toFixed(1)+'% · A '+signed(pnls[0])+(pnls.length > 1 ? ' · B '+signed(pnls[1]) : ''),'compare-pill',{top:'2px'});
    plot.replaceChildren(root,...labels);
    // Centered on the crosshair, kept inside the plot.
    pill.style.left = Math.max(0,Math.min(width-pill.offsetWidth,x(pct)-pill.offsetWidth/2))+'px';
  }
  slider.oninput = draw;
  // Redraw at the real size whenever the box changes (first attach, window resize, phone rotation).
  new ResizeObserver(() => { if (plot.clientWidth && plot.clientWidth !== width) draw(); }).observe(plot);
  draw();
  return panel;
}
