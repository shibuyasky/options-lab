import {node, money} from './ui.js';
import {calendarDays} from './components/optionMath.js';
import {wheelScore, spreadPct} from './components/wheelScore.js';

const format = (n, digits = 3) => Number.isFinite(n) ? n.toFixed(digits) : '—';
const greeks = r => [['Delta',format(r.delta)], ['Theta',format(r.theta)],
  ['IV',Number.isFinite(r.iv) ? (100*r.iv).toFixed(1)+'%' : '—'], ['OI',r.openInterest ?? '—']];

function metrics(items) {
  const list = node('dl', undefined, 'review-metrics');
  for (const [name, value] of items) {
    const pair = node('div');
    pair.append(node('dt', name), node('dd', value));
    list.append(pair);
  }
  return list;
}

export function cardDetails(r) {
  const details = node('details', undefined, 'review-details');
  const {parts} = wheelScore({absDelta:Math.abs(r.delta), return30dPct:r.monthly,
    spreadPct:spreadPct(r.bid,r.ask), volume:r.volume, openInterest:r.openInterest});
  details.append(node('summary','Greeks & score · '+r.score+'/100'),
    metrics([...greeks(r), ['Gamma',format(r.gamma,4)], ['Vega',format(r.vega)], ['Rho',format(r.rho)],
      ['Volume',r.volume ?? '—'], ['Delta / 35',format(parts.delta,1)],
      ['Efficiency / 45',format(parts.efficiency,1)], ['Liquidity / 20',format(parts.liquidity,1)]]));
  return details;
}

export function reviewValues(r, account) {
  const put = r.kind === 'PUT';
  const basis = account.holdings.find(h => h.ticker === r.ticker)?.basis;
  const credit = Math.round(r.bid * 100);
  const reserve = put ? r.strike * 100 : 0;
  const allocation = (put ? reserve : r.spot * 100) / account.net * 100;
  const payoff = price => credit + 100 * (put ? Math.min(0,price-r.strike) : Math.min(price,r.strike)-(basis ?? r.spot));
  return {credit, allocation, reserve, remaining:account.power + credit - reserve, payoff, basis};
}

// A dismissed review retains the selection for other tabs, but cannot authorize a fill.
export function contractSelection() {
  let selectedContract = null, open = false;
  return {
    get selectedContract() { return selectedContract; },
    select(row) {
      open = true;
      selectedContract = Object.freeze({...row});
      return selectedContract;
    },
    close() { open = false; },
    clear() { open = false; selectedContract = null; },
    confirm(row, fill) {
      if (!open || row !== selectedContract || !fill(row)) return false;
      open = false;
      return true;
    },
  };
}

function payoffPlot(spot, payoff) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 300 72');
  svg.setAttribute('aria-hidden','true');
  const values = Array.from({length:61},(_,i) => payoff(spot*(70+i)/100));
  const high = Math.max(0,...values), low = Math.min(0,...values);
  const y = value => 6 + 60*(high-value)/(high-low || 1);
  function draw(tag, attributes) {
    const element = document.createElementNS(svg.namespaceURI,tag);
    for (const [name,value] of Object.entries(attributes)) element.setAttribute(name,value);
    svg.append(element);
    return element;
  }
  draw('path',{d:'M5 '+y(0)+'h290 M150 0v72',stroke:'var(--control)'});
  const x = i => 5+i*290/60;
  draw('polyline',{points:values.map((value,i)=>x(i)+','+y(value)).join(' '),stroke:'var(--mint)','stroke-width':2,fill:'none'});
  const point = draw('circle',{r:4,fill:'var(--ink)'});
  return {svg, move(i) {
    point.setAttribute('cx',x(i));
    point.setAttribute('cy',y(values[i]));
  }};
}

export function createReview({selectTicker, inspect, eligible, fill}) {
  const dialog = node('dialog', undefined, 'contract-review');
  dialog.setAttribute('aria-labelledby','review-title');
  document.body.append(dialog);
  const selection = contractSelection();
  dialog.oncancel = () => selection.close();
  function clear() {
    selection.clear();
    document.getElementById('selected-contract').hidden = true;
    dialog.close();
  }
  function open(row, account, origin) {
    selectTicker(row.ticker);
    const r = selection.select(row);
    const put = r.kind === 'PUT', dte = calendarDays(r.expiration, Date.now());
    const {credit, allocation, reserve, remaining, payoff, basis} = reviewValues(r,account);
    const title = node('h2',r.ticker+' · '+(put ? 'Sell Put' : 'Covered Call')+' '+money(r.strike));
    title.id = 'review-title';
    const close = node('button','×','review-close');
    close.setAttribute('aria-label','Close review');
    close.onclick = () => { selection.close(); dialog.close(); };
    const source = r.source === 'simulated' ? 'Practice model' : r.lastClose ? 'Last close' :
      r.source === 'live' && r.freshUntil > Date.now() ? 'Live quote' : 'Quote unavailable';
    const header = node('header');
    header.append(close,node('span',source,'review-source'),title,node('p',r.expiration+' · '+dte+' DTE · '+r.provider));
    const preview = node('section',undefined,'review-payoff');
    const slider = node('input');
    slider.type = 'range';
    slider.min = -30;
    slider.max = 30;
    slider.value = 0;
    slider.setAttribute('aria-label','Underlying change at expiration, percent');
    const output = node('output');
    const plot = payoffPlot(r.spot,payoff);
    slider.oninput = () => {
      plot.move(Number(slider.value)+30);
      const price = r.spot * (1 + Number(slider.value)/100);
      output.textContent = slider.value+'% · '+money(price)+' → '+money(payoff(price));
      slider.setAttribute('aria-valuetext',output.textContent);
    };
    slider.oninput();
    preview.append(node('strong','Expiration P/L'+(put ? '' : basis ? ' · including shares' : ' · shares at spot')),output,plot.svg,slider,
      metrics([['If underlying falls 10%',money(payoff(r.spot*.9))],['If assigned',put ? 'Buy 100 shares' : 'Sell 100 shares'],
        ['Remaining available cash',Number.isFinite(remaining) ? money(remaining) : 'Paper only'],['Spot',money(r.spot)]]));
    const message = node('p');
    message.setAttribute('role','status');
    const full = node('button','Full chain'), confirm = node('button','Confirm paper trade','button-primary');
    full.onclick = () => {
      if (selection.selectedContract !== r) return;
      selection.close();
      dialog.close();
      inspect(r,basis);
    };
    if (!eligible(r)) {
      confirm.disabled = true;
      message.textContent = 'Paper fill unavailable. Check Paper mode, quote age, coverage and Wheel limits.';
    }
    confirm.onclick = () => {
      if (!dialog.open) return;
      if (!selection.confirm(r, row => fill(row,origin))) {
        confirm.disabled = true;
        message.textContent = 'Quote, eligibility or coverage changed. Rescan before trading.';
        return;
      }
      dialog.close();
    };
    const actions = node('footer');
    actions.append(full,confirm);
    dialog.replaceChildren(header,metrics([['Bid / Ask',money(r.bid)+' / '+money(r.ask)],['Credit',money(credit)],
      ['Collateral',put ? money(reserve) : '100 shares'],['Portfolio allocation',account.net > 0 ? format(allocation,1)+'%' : 'Paper only'],
      [put ? 'Basis if assigned' : 'Sale price incl. credit',money(r.strike+(put ? -1 : 1)*r.bid)],
      ['Spread',money(r.ask-r.bid)], ...greeks(r)]),preview,node('small','Stock · '+(r.asOf ?? '—')+' / Option · '+(r.quoteAt ?? '—')),message,actions);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  return {open,clear,get selectedContract(){return selection.selectedContract;}};
}
