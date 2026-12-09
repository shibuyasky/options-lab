export type Mode = 'paper'|'analysis'|'approval'|'auto';
export type Role = 'member'|'support'|'admin';
export interface Identity { id:string; role:Role; assurance:string }
export interface CredentialEnvelope { version:string; iv:string; ciphertext:string; tag:string }
export interface Snapshot { accountId:string; observedAt:string; equity:string; cash:string; realizedPnl:string; marginDebit:string; currency:string }
export interface BrokerCapabilities { supportsRead:boolean; supportsLiveOptions:boolean; supportsMultiLeg:boolean; supportsPaperSandbox:boolean; supportsOptionChains:boolean; supportsOrderCancel:boolean; supportsTaxLots:boolean }
export interface MarketQuote { instrumentId:string; bid:string; ask:string; observedAt:string; source:string }
export interface MarketDataProvider { quote(instrumentId:string):Promise<MarketQuote> }
export interface BrokerAdapter { capabilities:BrokerCapabilities; snapshots(accountId:string):Promise<Snapshot[]> }
