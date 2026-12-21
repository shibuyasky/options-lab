const usd = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', minimumFractionDigits:0});
const dollars = value => usd.format(value);
const cents = value => Math.round(value * 100);

// Pure display logic shared with the server. Eligibility still belongs to the quote and ledger checks.
export function classifyStrategy({side, optionType, strike, contracts = 1, availableCash, heldUnlockedShares, mode, net}) {
  const call = optionType === 'call', shares = 100 * contracts, collateral = cents(strike) * contracts;
  if (side === 'buy_to_close' || side === 'roll') {
    const roll = side === 'roll';
    return {
      action: roll ? 'ROLL' : 'BUY TO CLOSE',
      strategy: roll ? 'BTC + STO ' + (call ? 'Covered Call' : 'CSP') : 'Close Short ' + (call ? 'Call' : 'Put'),
      badge: !Number.isFinite(net) ? 'Net unavailable' : (net < 0 ? 'Net debit · ' : 'Net credit · ') + dollars(Math.abs(net)),
      tone: !Number.isFinite(net) || net < 0 ? 'warning' : 'positive'
    };
  }
  const action = 'SELL TO OPEN';
  if (call) {
    const held = Number.isFinite(heldUnlockedShares) ? Math.max(0, Math.floor(heldUnlockedShares)) : null;
    return held >= shares
      ? {action, strategy:'Covered Call (CC)', badge:'Covered · ' + shares + ' shares held', tone:'positive'}
      : {action, strategy:'Uncovered / Naked Call (Shares Not Held)',
        badge:'Requires ' + shares + ' shares (have ' + (held ?? 'unknown') + ')', tone:'negative'};
  }
  if (!Number.isFinite(availableCash) && mode !== 'preview') {
    return {action, strategy:'Short Put (Cash Unverified)', badge:'Requires ' + dollars(collateral) + ' cash', tone:'warning'};
  }
  const gap = Number.isFinite(availableCash) ? cents(collateral) - Math.max(0, cents(availableCash)) : 0;
  return gap > 0
    ? {action, strategy:'Uncovered / Margin Put (Insufficient Cash)', badge:'Shortfall: needs ' + dollars(gap / 100) + ' cash', tone:'negative'}
    : {action, strategy:'Cash-Secured Put (CSP)', badge:'Cash-Secured · ' + dollars(collateral) + ' collateral', tone:'positive'};
}
