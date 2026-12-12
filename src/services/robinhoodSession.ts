import {randomBytes,createHash} from 'node:crypto';
import {command} from '../redis.ts';
import {seal,unseal} from '../security.ts';

export const resource='https://agent.robinhood.com/mcp/trading';
const client='LtLiNmbs9owbYfWgBlC68Z2VujIPuvGoAiSYr8xW';
const origin='https://options-lab-phase2-kevinmontoya459-5762.vercel.app';
const redirect=origin+'/robinhood-callback.html';
export class QuoteConnectionError extends Error {}
function encryptionKey() {
  const hex=process.env.BROKER_ENCRYPTION_KEY??'';
  if (!/^[a-f0-9]{64}$/i.test(hex)) throw new QuoteConnectionError('Quote connection encryption is unavailable.');
  return Buffer.from(hex,'hex');
}
export async function begin(session:string) {
  if(process.env.APP_ORIGIN?.trim()!==origin) throw new QuoteConnectionError('Open the registered Options Lab Preview address to connect Robinhood.');
  encryptionKey();
  const state=randomBytes(32).toString('base64url'), verifier=randomBytes(32).toString('base64url');
  await command(['SET','rh:pkce:'+session+':'+state,verifier,'EX',300]);
  const params=new URLSearchParams({client_id:client,redirect_uri:redirect,resource,response_type:'code',scope:'internal',
    state,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  return {url:'https://robinhood.com/oauth?'+params};
}
export async function exchange(session:string,state:string,code:string) {
  const verifier=await command<string|null>(['GETDEL','rh:pkce:'+session+':'+state]);
  if(!verifier) throw new QuoteConnectionError('This authorization expired. Connect Robinhood quotes again.');
  const key=encryptionKey();
  const response=await fetch('https://api.robinhood.com/oauth2/token/',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({grant_type:'authorization_code',client_id:client,redirect_uri:redirect,resource,code,code_verifier:verifier})});
  if(!response.ok) throw new QuoteConnectionError('Robinhood declined authorization (HTTP '+response.status+').');
  const grant=await response.json();
  const ttl=Math.min(28800,Math.floor(Number(grant.expires_in??300)));
  if(typeof grant.access_token!=='string'||!grant.access_token||grant.token_type?.toLowerCase()!=='bearer'||!(ttl>=1))
    throw new QuoteConnectionError('Robinhood returned an unusable quote session.');
  await command(['SET','rh:access:'+session,JSON.stringify(seal(grant.access_token,session,'rh-quotes','1',key)),'EX',ttl]);
}
export async function disconnect(session:string) { await command(['DEL','rh:access:'+session]); }
export async function quoteStatus(session:string) {
  return {connected:await command<number>(['EXISTS','rh:access:'+session])===1};
}
export async function access(session:string) {
  const value=await command<string|null>(['GET','rh:access:'+session]);
  if(!value) throw new QuoteConnectionError('Reconnect Robinhood quotes for this Options Lab session.');
  return unseal(JSON.parse(value),session,'rh-quotes',{'1':encryptionKey()});
}
