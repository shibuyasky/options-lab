// Owner-only check of the Tradier token in .env.local. It never prints the token, and the site never runs it.
//   node --experimental-strip-types scripts/check-tradier.mjs
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {parseEnv} from 'node:util';
import {marketDate} from '../src/market-date.ts';
import {epochMs, tradierGreeksAt} from '../src/services/marketDataFeeds.ts';

const list = value => [value ?? []].flat();
const seconds = (now, time) => Number.isFinite(time) ? Math.round((now - time) / 1000) : null;

export async function checkTradier({token, fetcher = fetch, now = Date.now, log = console.log}) {
  if (!token) { log('TRADIER_API_TOKEN is not set in .env.local. Add it there, then run this again. No request was sent.'); return null; }
  async function get(host, path, params) {
    const response = await fetcher(`https://${host}/v1/markets/${path}?${new URLSearchParams(params)}`,
      {headers: {Accept: 'application/json', Authorization: 'Bearer ' + token}, redirect: 'error', signal: AbortSignal.timeout(10_000)});
    const limit = name => response.headers.get('x-ratelimit-' + name) ?? '?';
    log(`${path}: HTTP ${response.status} · rate limit ${limit('used')} used, ${limit('available')} left of ${limit('allowed')}`);
    return {status: response.status, data: response.ok ? await response.json() : null};
  }
  // A sandbox token is refused by the production host, and the other way round.
  let environment = 'Production', host = 'api.tradier.com', quotes = await get(host, 'quotes', {symbols: 'SPY'});
  if (quotes.status === 401) {
    [environment, host] = ['Sandbox', 'sandbox.tradier.com'];
    quotes = await get(host, 'quotes', {symbols: 'SPY'});
  }
  const [quote] = list(quotes.data?.quotes?.quote);
  if (!quote) { log(quotes.status === 401 ? 'Tradier refused this token in Production and in Sandbox.' : 'No SPY quote was returned.'); return {environment: null, status: quotes.status}; }
  log('Environment: ' + environment + (environment === 'Sandbox' ? ' · quotes are 15 minutes late and carry no Greeks. Use the production token.' : ''));
  const age = q => ({bid: seconds(now(), epochMs(q.bid_date)), ask: seconds(now(), epochMs(q.ask_date))});
  const stock = age(quote);
  log(`SPY ${quote.last} · bid age ${stock.bid} s · ask age ${stock.ask} s`);

  const today = Date.parse(marketDate(now())), days = date => (Date.parse(date) - today) / 86_400_000;
  const dates = list((await get(host, 'options/expirations', {symbol: 'SPY'})).data?.expirations?.date);
  const expiration = dates.filter(date => days(date) >= 14 && days(date) <= 35).sort()[0];
  if (!expiration) { log('No SPY expiration 14 to 35 days out was returned.'); return {environment, stock}; }
  const chain = list((await get(host, 'options/chains', {symbol: 'SPY', expiration, greeks: 'true'})).data?.options?.option);
  const withGreeks = chain.filter(o => o.greeks), away = o => o.greeks ? Math.abs(Math.abs(o.greeks.delta) - .3) : Math.abs(o.strike / quote.last - 1);
  const [sample] = chain.filter(o => o.option_type === 'put' && o.bid > 0 && o.ask >= o.bid && (o.greeks || !withGreeks.length)).sort((a, b) => away(a) - away(b));
  log(`SPY ${expiration} (${days(expiration)} DTE): ${chain.length} contracts, ${withGreeks.length} with Greeks`);
  if (!sample) { log('No put with a two-sided quote was returned.'); return {environment, stock, expiration}; }
  const option = age(sample), greeksAt = tradierGreeksAt(sample.greeks?.updated_at), greeksMinutes = greeksAt && Math.round((now() - Date.parse(greeksAt)) / 60_000);
  const spreadPct = (sample.ask - sample.bid) / ((sample.ask + sample.bid) / 2) * 100;
  log(`${sample.strike} put: ${sample.bid} / ${sample.ask} · spread ${spreadPct.toFixed(1)}% · bid age ${option.bid} s · ask age ${option.ask} s`);
  log(greeksAt === null ? 'Greeks: none.' : `Greeks: delta ${sample.greeks.delta} · updated ${greeksMinutes} min ago. ORATS updates them about hourly, so they do not show the age of the quote.`);
  const fresh = [option.bid, option.ask].every(s => s !== null && s <= 60 && s >= -5);
  log(fresh ? 'Ranked Paper would accept this quote (60 seconds or less).' : 'Ranked Paper would refuse this quote (over 60 seconds). That is normal while the market is closed.');
  return {environment, stock, expiration, option, greeksMinutes, spreadPct, fresh};
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let file = '';
  try { file = readFileSync('.env.local', 'utf8'); } catch {}
  // The error's name only: a message could carry request details.
  try { await checkTradier({token: parseEnv(file).TRADIER_API_TOKEN?.trim()}); } catch (error) { console.log('Tradier did not answer: ' + error.name); process.exitCode = 1; }
}
