export interface StrategyInput {
  side: 'sell_to_open' | 'buy_to_close' | 'roll';
  optionType: 'put' | 'call';
  strike: number;
  contracts: number;
  mode: 'paper' | 'live' | 'preview';
  availableCash?: number | null;
  heldUnlockedShares?: number | null;
  /** Total proceeds less cost in dollars for a close or a two-leg roll. */
  net?: number | null;
}
export function classifyStrategy(input: StrategyInput): {
  action: 'SELL TO OPEN' | 'BUY TO CLOSE' | 'ROLL';
  strategy: string;
  badge: string;
  tone: 'positive' | 'negative' | 'warning';
};
