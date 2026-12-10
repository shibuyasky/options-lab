import {occContract, positive, RiskBlock, tickerValid} from '../risk.ts';
import {array, brokerJson, CapabilityNotSupportedError, record, requiredString} from './http.ts';
import type {FetchTransport} from './http.ts';

export interface AlpacaOptionOrder {
  readonly symbol:string;
  readonly qty:number;
  readonly timeInForce:'day'|'gtc';
  readonly type?:'market'|'limit';
  readonly limitPrice?:string;
  readonly side?:'buy'|'sell';
  readonly notional?:never;
  readonly extendedHours?:boolean;
  readonly extended_hours?:boolean;
}
export interface AlpacaLeg {
  readonly symbol:string;
  readonly ratioQty:number;
  readonly side:'buy'|'sell';
  readonly positionIntent:'buy_to_open'|'buy_to_close'|'sell_to_open'|'sell_to_close';
}
type MultiLeg = Omit<AlpacaOptionOrder,'symbol'|'side'> & {readonly legs:readonly AlpacaLeg[]};

export function validateAlpacaSymbol(symbol:string) {
  const match = /^([A-Z][A-Z0-9]{0,5})(\d{6}[CP]\d{8})$/.exec(symbol);
  return occContract(match ? match[1].padEnd(6) + match[2] : symbol);
}

export class AlpacaPaperTransport {
  public readonly capabilities = Object.freeze({supportsRead:true,supportsLiveOptions:false,supportsMultiLeg:true,
    supportsPaperSandbox:true,supportsOptionChains:true,supportsOrderCancel:false,supportsTaxLots:false});
  readonly #headers:Record<string,string>;
  readonly #fetch:FetchTransport;
  constructor(key:string,secret:string,transport:FetchTransport = fetch) {
    if (!key || !secret) throw new Error('Alpaca credentials required');
    this.#headers = {'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':secret};
    this.#fetch = transport;
  }

  #read(path:string) { return brokerJson(this.#fetch,new URL(path,'https://paper-api.alpaca.markets'),this.#headers); }

  async lookupContract(symbol:string) {
    const contract = validateAlpacaSymbol(symbol);
    const result = record(await this.#read('/v2/options/contracts/'+encodeURIComponent(contract.symbol.replaceAll(' ',''))));
    const returned = validateAlpacaSymbol(requiredString(result.symbol));
    if (returned.symbol !== contract.symbol || result.underlying_symbol !== contract.ticker) throw new RiskBlock('alpaca-contract-mismatch');
    return Object.freeze({contract,id:requiredString(result.id),tradable:result.tradable === true,status:requiredString(result.status)});
  }

  async listContracts(ticker:string) {
    if (!tickerValid(ticker)) throw new RiskBlock('invalid-ticker');
    const result = record(await this.#read('/v2/options/contracts?underlying_symbols='+encodeURIComponent(ticker)));
    const contracts = array(result.option_contracts).map(item => validateAlpacaSymbol(requiredString(item.symbol)));
    if (contracts.some(contract => contract.ticker !== ticker)) throw new RiskBlock('alpaca-contract-mismatch');
    return {contracts,nextPageToken:typeof result.next_page_token === 'string' ? result.next_page_token : null};
  }

  async #base(order:Omit<AlpacaOptionOrder,'symbol'>, underlyings:readonly string[]) {
    const type = order.type ?? 'market';
    const extended = order.extended_hours ?? order.extendedHours ?? false;
    if (!positive(order.qty,10_000) || !['day','gtc'].includes(order.timeInForce)
      || !['market','limit'].includes(type) || 'notional' in order || typeof extended !== 'boolean'
      || (order.extended_hours !== undefined && order.extendedHours !== undefined && order.extended_hours !== order.extendedHours)
      || (type === 'limit' && (typeof order.limitPrice !== 'string'
        || !/^\d{1,6}(?:\.\d{1,2})?$/.test(order.limitPrice) || Number(order.limitPrice) <= 0))
      || (type === 'market' && order.limitPrice !== undefined)) throw new RiskBlock('unsupported-alpaca-option-order');
    if (extended) {
      if (type !== 'limit' || order.timeInForce !== 'day') throw new RiskBlock('alpaca-extended-hours-disabled');
      for (const ticker of new Set(underlyings)) {
        const asset = record(await this.#read('/v2/assets/'+encodeURIComponent(ticker)));
        if (asset.symbol !== ticker || asset.has_options_extended_hours !== true) {
          throw new RiskBlock('alpaca-extended-hours-disabled');
        }
      }
    }
    return {qty:String(order.qty),time_in_force:order.timeInForce,type,
      extended_hours:extended,...(type === 'limit' ? {limit_price:order.limitPrice} : {})};
  }

  async buildSingleOrder(order:AlpacaOptionOrder) {
    const contract = validateAlpacaSymbol(order.symbol);
    if (order.side !== 'buy' && order.side !== 'sell') throw new RiskBlock('invalid-order-side');
    return {...await this.#base(order,[contract.ticker]),symbol:contract.symbol.replaceAll(' ',''),side:order.side};
  }

  async buildMultiLegOrder(order:MultiLeg) {
    if (!Array.isArray(order.legs) || order.legs.length < 2 || order.legs.length > 4 || order.type !== 'limit') {
      throw new RiskBlock('invalid-alpaca-legs');
    }
    const contracts = order.legs.map(leg => validateAlpacaSymbol(leg.symbol));
    if (new Set(contracts.map(contract => contract.symbol)).size !== contracts.length
      || new Set(contracts.map(contract => contract.ticker)).size !== 1) throw new RiskBlock('invalid-alpaca-legs');
    const legs = order.legs.map((leg,index) => {
      if (!positive(leg.ratioQty,100) || (leg.side !== 'buy' && leg.side !== 'sell')
        || ![`${leg.side}_to_open`,`${leg.side}_to_close`].includes(leg.positionIntent)) throw new RiskBlock('invalid-alpaca-leg');
      return {symbol:contracts[index].symbol.replaceAll(' ',''),ratio_qty:String(leg.ratioQty),
        side:leg.side,position_intent:leg.positionIntent};
    });
    return {...await this.#base(order,contracts.map(contract => contract.ticker)),order_class:'mleg',legs};
  }

  submitOrder():never { throw new CapabilityNotSupportedError('Broker submission is disabled'); }
}
