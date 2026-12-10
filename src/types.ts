export type Mode = 'paper'|'analysis'|'approval'|'auto';
export type ExecutionMode = 'paper'|'analysis_only'|'approval_required'|'auto_scoped';
export type Role = 'member'|'support'|'admin';
export interface Identity { id:string; role:Role; assurance:string }
export interface CredentialEnvelope { version:string; iv:string; ciphertext:string; tag:string }
export interface Snapshot { accountId:string; observedAt:string; equity:string; cash:string; realizedPnl:string; marginDebit:string; currency:string }

export interface BrokerCapabilities {
  supportsRead: boolean;
  supportsLiveOptions: boolean;
  supportsMultiLeg: boolean;
  supportsPaperSandbox: boolean;
  supportsOptionChains: boolean;
  supportsOrderCancel: boolean;
  supportsTaxLots: boolean;
}

// All money is in USD cents. Quote prices are per share and contracts cover 100 shares.
export interface Contract {
  readonly symbol: string;
  readonly ticker: string;
  readonly kind: 'put' | 'call';
  readonly strike: number;
  readonly expiresAt: number;
}
export interface MarketQuote extends Contract {
  readonly bid: number;
  readonly ask: number;
  readonly openInterest: number;
  readonly volume: number;
  readonly observedAt: number;
  readonly delta?: number;
  readonly gamma?: number;
  readonly theta?: number;
  readonly vega?: number;
}
export interface Holding {
  readonly shares: number;
  readonly reservedShares: number;
  readonly originalCostBasis: number | null;
}
export interface AccountState {
  readonly accountId: string;
  readonly availableCash: number;
  readonly holdings: Readonly<Record<string, Holding>>;
  readonly openCapital: number;
  readonly openContracts: number;
  readonly byStrategy: Readonly<Record<string, {capital:number; contracts:number}>>;
  readonly realizedPnl: number;
  readonly dailyLoss: number;
}
export interface MarketEvent { readonly date: number; readonly kind: 'earnings' | 'ex-dividend' }
export interface MarketDataProvider {
  readonly capabilities: Readonly<BrokerCapabilities>;
  quote(symbol:string): MarketQuote | undefined;
  chain(ticker:string): readonly MarketQuote[];
  events(ticker:string): readonly MarketEvent[];
}
export interface OrderProposal {
  readonly key: string;
  readonly accountId: string;
  readonly strategyId: string;
  readonly strategyVersion: number;
  readonly mode: ExecutionMode;
  readonly contract: Contract;
  readonly quantity: number;
  readonly minCredit: number;
  readonly createdAt: number;
  readonly expiresAt: number;
}
export interface PaperFill {
  readonly proposal: OrderProposal;
  readonly credit: number;
  readonly capital: number;
  readonly filledAt: number;
}
export interface BrokerAdapter {
  readonly capabilities: Readonly<BrokerCapabilities>;
  snapshot(now:number): AccountState;
  fill(proposal:OrderProposal, quote:MarketQuote, now:number): PaperFill;
}
