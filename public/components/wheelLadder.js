// Wheel cycle breakeven ladder: from the price shares were assigned at down (or up) to the
// break-even after premiums, against today's price, with the call strikes that protect each.
// Pure helpers; the DOM lives in wheelTracker.js.

const finite = value => typeof value === 'number' && Number.isFinite(value);
const cents = value => Math.round(value * 100) / 100;

/**
 * Original basis = share cost ÷ shares (the assignment strike, blended). Adjusted break-even = (share cost − net premium) ÷ shares.
 * A call strike at or above the original basis protects the original share cost; one at or above the adjusted
 * break-even keeps the whole cycle from closing at a loss. Spot is used only when its quote is not simulated.
 */
export function breakevenLadder(cycle, quote) {
  const raw = cycle?.rawCostBasis, adjusted = cycle?.adjustedCostBasis;
  if (!finite(raw) || raw <= 0 || !finite(adjusted)) return null;
  const spot = quote && quote.dataSource !== 'simulated' && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const premiumPerShare = cents(raw - adjusted);
  // Net premium losses push break-even above the original basis; protect whichever is higher.
  const protect = cents(Math.max(raw, adjusted));
  const breakEven = cents(adjusted);
  const steps = [
    {key: 'original', label: 'Original basis (assigned)', value: cents(raw)},
    {key: 'premium', label: 'Net premium / share', value: premiumPerShare, delta: true},
    {key: 'adjusted', label: 'Adjusted break-even', value: breakEven},
    {key: 'spot', label: quote?.dataSource === 'close' ? 'Last close' : quote?.dataSource === 'delayed' ? 'Delayed price' : 'Last price', value: spot},
    {key: 'protect', label: 'Lowest protective call strike', value: protect},
  ];
  let position = null;
  if (spot !== null) {
    if (spot >= protect) position = {tone: 'positive', text: 'Price is ' + pct(spot, protect) + ' above your original basis: calls at ' +
      'or above the protective strike keep the full share cost.'};
    else if (spot >= Math.min(breakEven, protect)) position = {tone: 'warning', text: 'Price is between break-even and your original basis. A call at ' +
      'or above the protective strike is out of the money but pays less; one below it trades basis protection for income.'};
    else position = {tone: 'negative', text: 'Price is ' + pct(breakEven, spot) + ' below break-even. Selling a call below the ' +
      'protective strike would lock in a loss if assigned; keep collecting smaller premiums at or above it.'};
  }
  return {steps, spot, protect, breakEven, premiumPerShare, position};
}

function pct(high, low) {
  return (100 * (high - low) / low).toFixed(1) + '%';
}
