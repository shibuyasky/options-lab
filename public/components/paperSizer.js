// Capital-based paper sizing. Pure: every amount is integer cents, every result explains itself.
export const GUARDRAILS = Object.freeze({maxTickerPct:20, warnTickerPct:25, cashBufferPct:10, spreadMaxLossPct:2});

const usd = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
const fmt = c => usd.format(c / 100);
const pct = (c, net) => net > 0 ? (100 * c / net).toFixed(1) + '%' : '—';
const share = (net, p) => Math.floor(net * p / 100);
const count = (budget, per) => per > 0 ? Math.max(0, Math.floor(budget / per)) : 0;
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

// Room under the ticker cap and the cash left after the dry-powder buffer.
function budgets({net, cash, exposure = 0}, g) {
  return {ticker:share(net,g.maxTickerPct) - exposure, deployable:cash - share(net,g.cashBufferPct),
    warn:share(net,g.warnTickerPct) - exposure};
}

// Cash-secured put: each contract reserves strike × 100.
export function sizeCsp({strike, net, cash, exposure = 0}, g = GUARDRAILS) {
  const per = Math.round(strike * 100) * 100, b = budgets({net,cash,exposure},g);
  const recommended = count(Math.min(b.ticker,b.deployable),per);
  const maxBeforeWarning = Math.max(0,Math.min(count(b.warn - 1,per),count(cash,per)));
  const one = Math.max(recommended,1);
  const text = (recommended ? 'Recommended: ' + plural(recommended,'contract') : 'Recommended: 0 contracts') +
    ' (' + fmt(one * per) + ' reserve · ' + pct(exposure + one * per,net) + ' of ' + fmt(net) +
    '; ' + plural(one + 1,'contract') + ' = ' + pct(exposure + (one + 1) * per,net) + ')';
  return {recommended, maxBeforeWarning, perContract:per, text};
}

// Covered call: whole unlocked 100-share blocks. A strike under cost basis needs the explicit Repair Call flag.
export function sizeCoveredCall({unlockedShares, strike, basis, repair = false}) {
  const below = Number.isFinite(basis) && strike < basis;
  const recommended = below && !repair ? 0 : Math.floor(unlockedShares / 100);
  return {recommended, repair:below && repair,
    text:below && !repair ? 'Strike ' + strike + ' is under cost basis ' + basis + ': flag it as a Repair Call to sell it.' :
      'Recommended: ' + plural(recommended,'contract') + ' (' + unlockedShares + ' unlocked shares)' + (below ? ' · Repair Call' : '')};
}

// Direct stock purchase: whole 100-share Wheel lots when the cap allows, otherwise the affordable odd lot.
export function sizeStock({price, net, cash, exposure = 0, unlockedShares = 0}, g = GUARDRAILS) {
  const per = Math.round(price * 100), b = budgets({net,cash,exposure},g);
  const affordable = count(Math.min(b.ticker,b.deployable),per);
  const lots = Math.floor(affordable / 100) * 100;
  const recommendedShares = lots || affordable;
  const enablesCalls = Math.floor((unlockedShares + recommendedShares) / 100) - Math.floor(unlockedShares / 100);
  return {recommendedShares, affordable, maxShares:count(cash,per), enablesCalls,
    text:'Recommended: ' + recommendedShares + ' shares (' + fmt(recommendedShares * per) + ' · ' + pct(exposure + recommendedShares * per,net) +
      ' of ' + fmt(net) + ')' + (enablesCalls ? ' · enables ' + plural(enablesCalls,'covered call') : '') +
      (lots && affordable > lots ? ' · ' + (affordable - lots) + ' more odd-lot shares fit' : '')};
}

// Profit-funded verticals. A bull put also stays under the aggregate spread max-loss cap.
export function sizeSpread({strategy, perContract, sleeve, cash, net = 0, openSpreadMaxLoss = 0}, g = GUARDRAILS) {
  const limits = {sleeve, cash};
  if (strategy === 'bull-put-spread') limits.risk = share(net,g.spreadMaxLossPct) - openSpreadMaxLoss;
  const room = Math.min(...Object.values(limits));
  const recommended = count(room,perContract);
  const binding = Object.keys(limits).find(k => limits[k] === room);
  const shortfall = recommended ? 0 : Math.max(0,perContract - room);
  const reason = {sleeve:'realized profit', cash:'available cash', risk:'room under the ' + g.spreadMaxLossPct + '% spread risk cap'}[binding];
  return {recommended, shortfall, binding,
    text:recommended ? 'Recommended: ' + plural(recommended,'spread') + ' (' + fmt(recommended * perContract) + ' at risk)' :
      'Need ' + fmt(shortfall) + ' more ' + reason + ' for 1 spread'};
}
