import {chainIv, expectedMove, quotedPrice} from './chainData.js';
import {contractSize} from './optionMath.js';

export const presets = [
  ['cash-secured-put', 'Cash-Secured Put'], ['covered-call', 'Covered Call'],
  ['bull-call-spread', 'Bull Call Spread'], ['bull-put-spread', 'Bull Put Spread'], ['bear-call-spread', 'Bear Call Spread'],
  ['iron-condor', 'Iron Condor'], ['collar', 'Collar'], ['long-strangle', 'Long Strangle'],
];

function closest(contracts, score) {
  return contracts.reduce((best, contract) => {
    if (!best) return contract;
    const gap = score(contract) - score(best);
    return gap < 0 || (gap === 0 && (contract.openInterest ?? 0) > (best.openInterest ?? 0)) ? contract : best;
  }, null);
}

export function selectPreset(id, chain) {
  const {spot} = chain;
  const move = expectedMove(spot, chainIv(chain), chain.days) ?? spot * .04;
  const above = chain.calls.filter(contract => contract.strike > spot);
  const below = chain.puts.filter(contract => contract.strike < spot);
  const target = (contracts, side, delta, strike) => closest(contracts.filter(contract => quotedPrice(contract, side) !== null),
    contract => Number.isFinite(contract.delta) ? Math.abs(Math.abs(contract.delta) - delta) :
      Math.abs(contract.strike - strike) / move + 1);
  const wing = (contracts, short, direction) => short && closest(contracts.filter(contract =>
    (contract.strike - short.strike) * direction > 0 &&
    quotedPrice(contract, 'buy') !== null && contract.ask < short.bid),
  contract => Math.abs(contract.strike - (short.strike + direction * move * .35)));

  // Consider every quoted short that can be paired into a credit spread before ranking by delta.
  const put = target(below, 'sell', .25, spot - move);
  const call = target(above, 'sell', .25, spot + move);
  const spreadPut = target(below.filter(contract => wing(below, contract, -1)), 'sell', .25, spot - move);
  const spreadCall = target(above.filter(contract => wing(above, contract, 1)), 'sell', .25, spot + move);
  const longPut = target(below, 'buy', .16, spot - move);
  const longCall = target(above, 'buy', .16, spot + move);
  const stock = {shares: ['covered-call', 'collar'].includes(id) ? contractSize : 0, basis: spot};
  const buy = contract => ({contract, side: 'buy'});
  const sell = contract => ({contract, side: 'sell'});
  const debitLong = target(chain.calls.filter(c=>above.some(s=>s.strike>c.strike && s.bid>0 &&
    c.ask>s.bid && c.ask-s.bid<s.strike-c.strike)), 'buy', .55, spot);
  const debitShort = debitLong && target(above.filter(s=>s.strike>debitLong.strike && debitLong.ask>s.bid &&
    debitLong.ask-s.bid<s.strike-debitLong.strike),'sell',.25,spot+move);
  const structures = {
    'bull-call-spread': [buy(debitLong),sell(debitShort)],
    'cash-secured-put': [sell(put)],
    'covered-call': [sell(call)],
    'bull-put-spread': [buy(wing(below, spreadPut, -1)), sell(spreadPut)],
    'bear-call-spread': [sell(spreadCall), buy(wing(above, spreadCall, 1))],
    'iron-condor': [buy(wing(below, spreadPut, -1)), sell(spreadPut), sell(spreadCall), buy(wing(above, spreadCall, 1))],
    collar: [buy(target(below, 'buy', .25, spot - move)), sell(call)],
    'long-strangle': [buy(longPut), buy(longCall)],
  };
  const legs = structures[id];
  return legs?.every(leg => leg.contract) ? {legs, stock} : null;
}
