import {money} from './ui.js';

/** Broker fills in the Trade Journal and the Wheel ledger that move the ticker's chart markers. `at` is a time only the ledger knows. Voided fills and holdings-change notes are not fills. */
const sides = {'Sold to open': ['sell', t => 'Sell ' + t.side], 'Bought to close': ['buy', () => 'Close'], Expired: ['buy', () => 'Expired'],
  Assigned: ['buy', () => 'Assigned'], 'Called away': ['sell', () => 'Called away'], 'Bought shares': ['buy', () => 'Buy shares'],
  'Sold shares': ['sell', () => 'Sell shares']};

export function fillMarkers(entries, ticker) {
  return entries.flatMap(({source, tradedOn, at, trade}) => {
    const known = source === 'broker' && trade?.ticker === ticker && Object.hasOwn(sides, trade.action) && sides[trade.action];
    if (!known || !tradedOn) return [];
    const [side, label] = known, shares = trade.side === 'SHARES', opened = trade.action === 'Sold to open';
    return [{tradedOn, ...(at ? {confirmedAt: at} : {}), side, label: label(trade), action: trade.action, price: trade.price, contracts: trade.contracts,
      contract: shares ? trade.shares + ' shares' : trade.side + ' ' + trade.expiration + ' ' + money(trade.strike),
      pnl: trade.realizedPnl, breakeven: opened && trade.side === 'PUT' && Number.isFinite(trade.price) ? trade.strike - trade.price : null}];
  });
}

/** Live account fills for the price chart, read again after each sync. `changed` redraws the chart. */
export function liveFills(api, changed) {
  let entries = [], pending = null;
  return {
    markers: ticker => fillMarkers(entries, ticker),
    async load() {
      pending?.abort();
      const {signal} = pending = new AbortController();
      try {
        // shortcut: the newest 100 automatic entries; page through the journal if older markers are missed.
        const [{data}, ledger] = await Promise.all([api('journal?source=auto&limit=100', 'GET', signal), api('wheel', 'GET', signal).catch(() => null)]);
        if (signal.aborted) return;
        // The ledger lists only fills the journal does not have, so none is drawn twice.
        entries = [...data.entries, ...(ledger?.data.fills ?? [])];
        changed();
      } catch { /* The chart keeps the markers it has; the Trade Journal reports its own errors. */ }
    },
    clear() { pending?.abort(); entries = []; changed(); },
  };
}
