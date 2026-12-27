// Public research universe. Never derived from a user's holdings.
export const universe: Record<string,string> = {
  NVDA:'NVIDIA', AMD:'Advanced Micro Devices', AVGO:'Broadcom', MRVL:'Marvell Technology',
  INTC:'Intel', MU:'Micron', ARM:'Arm Holdings', TSM:'Taiwan Semiconductor', QCOM:'Qualcomm',
  AAPL:'Apple', MSFT:'Microsoft', META:'Meta Platforms', AMZN:'Amazon', GOOGL:'Alphabet',
  ORCL:'Oracle', DELL:'Dell Technologies', SNOW:'Snowflake', CRM:'Salesforce', NFLX:'Netflix',
  UBER:'Uber Technologies', SHOP:'Shopify', PLTR:'Palantir', AI:'C3.ai', CRWV:'CoreWeave',
  RKLB:'Rocket Lab', ASTS:'AST SpaceMobile', LUNR:'Intuitive Machines', SMCI:'Super Micro Computer',
  FIGR:'Figure Technology Solutions', COIN:'Coinbase', HOOD:'Robinhood', SOFI:'SoFi Technologies',
  MSTR:'Strategy', MARA:'MARA Holdings', RIOT:'Riot Platforms', PYPL:'PayPal',
  BAC:'Bank of America', JPM:'JPMorgan Chase', WFC:'Wells Fargo', C:'Citigroup', V:'Visa',
  TSLA:'Tesla', F:'Ford Motor', GM:'General Motors', RIVN:'Rivian', DIS:'Walt Disney',
  NKE:'Nike', WMT:'Walmart', COST:'Costco', SBUX:'Starbucks', TGT:'Target',
  PFE:'Pfizer', XOM:'Exxon Mobil', OXY:'Occidental Petroleum',
  SPY:'SPDR S&P 500 ETF', QQQ:'Invesco QQQ Trust', IWM:'iShares Russell 2000 ETF',
  GLD:'SPDR Gold Shares', TLT:'iShares 20+ Year Treasury Bond ETF', XLF:'Financial Select Sector SPDR',
  SMH:'VanEck Semiconductor ETF', IBIT:'iShares Bitcoin Trust'
};
export const funds = new Set(['SPY','QQQ','IWM','GLD','TLT','XLF','SMH','IBIT']);
