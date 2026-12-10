export class CapabilityNotSupportedError extends Error {
  constructor(message:string) { super(message); this.name = 'CapabilityNotSupportedError'; }
}

export class BrokerHttpError extends Error {
  readonly status:number;
  readonly retryAfter:number|null;
  constructor(status:number, retryAfter:number|null = null) {
    super(status === 429 ? 'Broker rate limited' : status === 0 ? 'Broker transport failed' : 'Broker request failed');
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export type FetchTransport = typeof fetch;
export async function brokerJson(transport:FetchTransport,url:URL,headers:Record<string,string>):Promise<unknown> {
  let response:Response;
  try { response = await transport(url,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(5000)}); }
  catch { throw new BrokerHttpError(0); }
  if (!response.ok) {
    const raw = response.headers.get('Retry-After');
    const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : NaN;
    const date = raw ? Date.parse(raw) : NaN;
    throw new BrokerHttpError(response.status,Number.isSafeInteger(seconds) ? seconds
      : Number.isFinite(date) ? Math.max(0,Math.ceil((date - Date.now()) / 1000)) : null);
  }
  try { return await response.json(); } catch { throw new BrokerHttpError(502); }
}

export function record(value:unknown):Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BrokerHttpError(502);
  return value as Record<string,unknown>;
}
export function array(value:unknown) {
  if (!Array.isArray(value)) throw new BrokerHttpError(502);
  return value.map(record);
}
export function requiredString(value:unknown):string {
  if (typeof value !== 'string' || !value) throw new BrokerHttpError(502);
  return value;
}
export function decimalString(value:unknown):string {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^-?\d+(?:\.\d+)?$/.test(String(value))) {
    throw new BrokerHttpError(502);
  }
  return String(value);
}
