import {createHmac} from 'node:crypto';
import {RiskBlock} from '../risk.ts';
import {array, brokerJson, CapabilityNotSupportedError, decimalString, record, requiredString} from './http.ts';
import type {FetchTransport} from './http.ts';

function accountSegment(id:string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new RiskBlock('invalid-snaptrade-account');
  return id;
}

export class SnapTradeTransport {
  public readonly capabilities = Object.freeze({supportsRead:true,supportsLiveOptions:false,supportsMultiLeg:false,
    supportsPaperSandbox:false,supportsOptionChains:false,supportsOrderCancel:false,supportsTaxLots:false});
  readonly #credentials:Readonly<{clientId:string;consumerKey:string;userId:string;userSecret:string}>;
  readonly #fetch:FetchTransport;
  readonly #clock:()=>number;

  constructor(credentials:{clientId:string;consumerKey:string;userId:string;userSecret:string},
    transport:FetchTransport = fetch,clock = Date.now) {
    if (Object.values(credentials).some(value => !value)) throw new Error('SnapTrade credentials required');
    this.#credentials = {...credentials};
    this.#fetch = transport;
    this.#clock = clock;
  }

  #get(resource:string) {
    const {clientId,consumerKey,userId,userSecret} = this.#credentials;
    const path = '/api/v1/'+resource;
    const params = new URLSearchParams({clientId,timestamp:String(Math.floor(this.#clock()/1000)),userId,userSecret});
    params.sort();
    const query = params.toString();
    const signature = createHmac('sha256',consumerKey).update(JSON.stringify({content:null,path,query})).digest('base64');
    return brokerJson(this.#fetch,new URL(path+'?'+query,'https://api.snaptrade.com'),{Signature:signature});
  }

  async accounts() {
    const authorizations = array(await this.#get('authorizations'));
    const byId = new Map(authorizations.map(auth => [requiredString(auth.id),record(auth.brokerage)]));
    return array(await this.#get('accounts')).map(account => {
      const authorizationId = requiredString(account.brokerage_authorization);
      const brokerage = byId.get(authorizationId);
      return Object.freeze({id:requiredString(account.id),name:requiredString(account.name),authorizationId,
        broker:typeof brokerage?.slug === 'string' ? brokerage.slug.toUpperCase() : 'UNKNOWN',readOnly:true as const});
    });
  }

  async balances(accountId:string) {
    return array(await this.#get('accounts/'+accountSegment(accountId)+'/balances')).map(row => ({
      currency:requiredString(record(row.currency).code),cash:decimalString(row.cash),
      buyingPower:row.buying_power === null || row.buying_power === undefined ? null : decimalString(row.buying_power),
    }));
  }

  async positions(accountId:string) {
    return array(await this.#get('accounts/'+accountSegment(accountId)+'/positions')).map(row => ({
      symbol:requiredString(record(record(row.symbol).symbol).symbol),quantity:decimalString(row.units),
      price:row.price === null || row.price === undefined ? null : decimalString(row.price),
      averagePurchasePrice:row.average_purchase_price === null || row.average_purchase_price === undefined
        ? null : decimalString(row.average_purchase_price),
    }));
  }

  async syncRobinhood() {
    const accounts = (await this.accounts()).filter(account => account.broker === 'ROBINHOOD');
    return Promise.all(accounts.map(async account => {
      const [balances,positions] = await Promise.all([this.balances(account.id),this.positions(account.id)]);
      return {account,balances,positions};
    }));
  }

  submitOrder(_connection?:{readOnly:boolean}):never {
    throw new CapabilityNotSupportedError('SnapTrade order submission is disabled for this read-only integration');
  }
  previewOrder(connection?:{readOnly:boolean}):never { return this.submitOrder(connection); }
  cancelOrder(connection?:{readOnly:boolean}):never { return this.submitOrder(connection); }
}
