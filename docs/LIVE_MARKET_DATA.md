# Real-time market data for personal Options Lab use

Provider recommendation checked December 11, 2026: Alpaca Algo Trader Plus,
advertised at $99/month for an individual account. It includes consolidated SIP
US stock data and the official OPRA options feed. Basic is insufficient: its
options feed is indicative and its stock coverage is IEX only.

References:
- https://docs.alpaca.markets/us/docs/about-market-data-api
- https://docs.alpaca.markets/us/reference/optionchain
- https://docs.alpaca.markets/us/reference/get-options-contracts
- https://docs.alpaca.markets/us/reference/optionbars

Tradier includes real-time stock/options data for brokerage account holders, but
its supplied ORATS Greeks update hourly. Massive lists Stocks Advanced and
Options Advanced separately at $199/month each ($398/month combined).
Eligibility, taxes and agreements must be confirmed with the provider.
These individual plans are not a license to redistribute quotes to other users.

## Activation

The account owner must activate Algo Trader Plus and accept the required market
data agreements, including OPRA. Use the key/secret pair from the Alpaca PAPER
account associated with the subscription: metadata is read from paper-api, and
quotes are read from data.alpaca.markets. No positions need to move from Robinhood.

Configure Vercel Preview server-side secrets:

```
OPTION_CHAIN_PROVIDER=alpaca
ALPACA_MARKET_DATA_KEY=<paper account API key>
ALPACA_MARKET_DATA_SECRET=<paper account API secret>
MARKET_DATA_ALLOWED_TENANT_IDS=<your Options Lab user UUID>
```

Never paste credentials into chat, browser JavaScript, or Git. The user UUID is
the `user.id` returned by the authenticated `/api/auth/session` response. Only
the entitled personal user should be allowed. Additional users require suitable
provider permissions. Redeploy after changing Preview variables.

## Behavior

- Stock quotes explicitly request `feed=sip`; options explicitly request `feed=opra`.
- Paid market endpoints require the app session and tenant allowlist.
- Both option scanner paths use the same provider, contract metadata, pagination,
  bid/ask quotes and supplied Greeks. Today's daily option bars provide volume;
  missing volume/open interest remain unknown and fail the existing liquidity gate.
- Stock prices and holdings marks refresh every five seconds while the page is
  visible. Responses cache for two seconds; metadata for one minute. This is
  polling real-time exchange data, not a tick-by-tick WebSocket stream.
- Charts accumulate observed trade prices during the browser session; they do
  not invent historical bars. Option valuation uses bid/ask midpoint, an estimate
  distinct from the real quoted bid used by the selling-premium scanner.
- Live candidate quotes older than two minutes are ineligible. Missing prices,
  crossed quotes and unknown multipliers cannot become recommended contracts.
- Provider failures return an explicit unavailable state. Selecting Alpaca never
  falls back to indicative, delayed, or simulated quotes.
- Broker quantities, cash, trades and fills still come from SnapTrade. Market
  data access cannot accelerate the broker's own account synchronization.

## Acceptance still required

With the subscribed credentials enabled, sign in as the allowed user during
market hours. Check SIP quotes and timestamps for Robinhood holding tickers,
OPRA option bids/asks, both scanner sides, and an existing option holding's mark.
Confirm restricted users get 403 and signed-out users get 401. Confirm the provider
accepts the key for both market data and read-only contract metadata. No live
entitlement or Robinhood-session verification is claimed by the offline fixtures.
