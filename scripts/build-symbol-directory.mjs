// Rebuilds public/symbols.json: the instant, offline symbol directory behind every ticker autocomplete.
// Run occasionally (new listings): `node scripts/build-symbol-directory.mjs`. The server search still covers anything newer.
import {writeFile} from 'node:fs/promises';

// Widely traded ETFs; the ETF screener lists ~5,500 funds, far more than an instant directory needs.
const ETFS = ['SPY','QQQ','IWM','DIA','VOO','IVV','VTI','TQQQ','SQQQ','SOXL','SOXS','SPXL','SPXS','UPRO','TLT','IEF','SHY','HYG','LQD',
  'GLD','SLV','GDX','GDXJ','USO','UNG','XLF','XLE','XLK','XLV','XLI','XLP','XLU','XLY','XLB','XLRE','XLC','SMH','SOXX','KRE','KWEB',
  'XBI','IBB','ARKK','EEM','EFA','FXI','EWZ','EWJ','VXX','UVXY','IBIT','FBTC','ETHA','BITO','SCHD','JEPI','JEPQ','VNQ','VUG','VTV','MSTY'];
const headers = {Accept: 'application/json', 'User-Agent': 'Mozilla/5.0'};
const get = async url => {
  const response = await fetch(url, {headers});
  if (!response.ok) throw Error(url + ' returned HTTP ' + response.status);
  return response.json();
};
// "Oscar Health Inc. Class A Common Stock" → "Oscar Health Inc."
const clean = name => String(name ?? '').replace(/\s+/g, ' ')
  .replace(/\s+(American Depositary Shares?|Class [A-Z]\b|Common Stock|Common Shares|Ordinary Shares|Subordinate Voting Shares|Capital Stock).*$/i, '')
  .trim().slice(0, 70);

const stocks = (await get('https://api.nasdaq.com/api/screener/stocks?tableonly=false&download=true&marketcap=mega|large|mid|small|micro')).data.rows;
const etfData = await get('https://api.nasdaq.com/api/screener/etf?tableonly=false&download=true');
const etfs = new Map((etfData?.data?.data?.rows ?? []).map(row => [row.symbol, row.companyName]));

const entries = stocks
  // Preferreds, notes, warrants, rights and SPAC units carry no listed options; slash share classes become BRK.B.
  .filter(row => !/preferred|\bnotes\b|debentures|\bwarrants?\b|\brights\b|each consisting/i.test(row.name ?? ''))
  .map(row => ({symbol: String(row.symbol).trim().replace('/', '.'), name: clean(row.name), cap: Number(row.marketCap) || 0}))
  .filter(row => /^[A-Z]{1,5}(?:\.[A-Z])?$/.test(row.symbol) && row.name)
  // Largest companies first, so equally good matches list the most notable name on top.
  .sort((a, b) => b.cap - a.cap || a.symbol.localeCompare(b.symbol))
  .map(row => [row.symbol, row.name]);
const missing = ETFS.filter(symbol => !etfs.has(symbol));
if (missing.length) console.warn('ETFs not in the screener (skipped):', missing.join(', '));
const funds = ETFS.filter(symbol => etfs.has(symbol)).map(symbol => [symbol, String(etfs.get(symbol)).trim().replace(/\s+Units?$/i, ''), 'etf']);
if (entries.length < 3000) throw Error('Only ' + entries.length + ' stocks returned; refusing to write a partial directory.');
// Order breaks ranking ties: the 50 largest companies, then the major ETFs, then every other stock by size.
await writeFile(new URL('../public/symbols.json', import.meta.url), JSON.stringify([...entries.slice(0, 50), ...funds, ...entries.slice(50)]) + '\n');
console.log('public/symbols.json:', funds.length, 'ETFs,', entries.length, 'stocks');
