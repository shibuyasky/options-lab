// The six automated Ranked Paper accounts. `username` signs in; `pseudonym` is the public name. No password is ever stored here.
export type BotId = 'wheel_v2' | 'yield_max' | 'put_spread' | 'iron_condor' | 'debit_trend' | 'pmcc';
export type BotDefinition = {username: string; displayName: string; pseudonym: string; strategyId: BotId; strategyLabel: string};
export const strategyBots: readonly BotDefinition[] = [
  {username: 'bot_wheel_v2', displayName: 'AI Bot - Wheel Score v2', pseudonym: 'Wheel v2 Bot', strategyId: 'wheel_v2', strategyLabel: 'Wheel Score v2'},
  {username: 'bot_yield_max', displayName: 'AI Bot - High-Yield Wheel', pseudonym: 'High Yield Bot', strategyId: 'yield_max', strategyLabel: 'High-Yield Wheel'},
  {username: 'bot_put_spread', displayName: 'AI Bot - Bull Put Spreads', pseudonym: 'Put Spread Bot', strategyId: 'put_spread', strategyLabel: 'Bull Put Spreads'},
  {username: 'bot_iron_condor', displayName: 'AI Bot - Iron Condors', pseudonym: 'Condor Bot', strategyId: 'iron_condor', strategyLabel: 'Iron Condors'},
  {username: 'bot_debit_trend', displayName: 'AI Bot - Trend Debit Spreads', pseudonym: 'Trend Bot', strategyId: 'debit_trend', strategyLabel: 'Trend Debit Spreads'},
  {username: 'bot_pmcc', displayName: 'AI Bot - PMCC Diagonals', pseudonym: 'Diagonal Bot', strategyId: 'pmcc', strategyLabel: 'PMCC Diagonals'},
];
