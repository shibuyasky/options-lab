import {createHash} from 'node:crypto';
import {token} from '../security.ts';

export const resource='https://agent.robinhood.com/mcp/trading';
export const localOrigin='http://localhost:49176';
export const previewOrigin='https://options-lab-phase2-kevinmontoya459-5762.vercel.app';
export const productionOrigin='https://options-lab-one.vercel.app';
// The only sites allowed to drive the local connector. Each must be served over HTTPS behind Options Lab sign-in.
export const appOrigins:readonly string[]=[previewOrigin,productionOrigin];
const redirect=localOrigin+'/callback';
export class QuoteConnectionError extends Error {}

// Register this desktop client with Robinhood. Registration alone is not consent.
export async function registerLocalClient(request=fetch) {
  const response=await request('https://agent.robinhood.com/oauth/trading/register',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({client_name:'Options Lab Local Quotes',redirect_uris:[redirect],
      token_endpoint_auth_method:'none',grant_types:['authorization_code'],response_types:['code'],scope:'internal'}),
  });
  if(!response.ok) throw new QuoteConnectionError('Robinhood registration failed (HTTP '+response.status+').');
  const client=await response.json();
  if(!client.client_id || typeof client.client_id!=='string' || client.token_endpoint_auth_method!=='none' ||
    !Array.isArray(client.redirect_uris) || !client.redirect_uris.includes(redirect))
    throw new QuoteConnectionError('Robinhood did not register the local callback.');
  return client.client_id as string;
}

export function authorization(client:string) {
  const state=token(),verifier=token();
  const params=new URLSearchParams({client_id:client,redirect_uri:redirect,resource,response_type:'code',scope:'internal',
    state,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  return {url:'https://robinhood.com/oauth?'+params,state,verifier};
}

export async function redeem(client:string,verifier:string,code:string,request=fetch) {
  const response=await request('https://api.robinhood.com/oauth2/token/',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({grant_type:'authorization_code',client_id:client,redirect_uri:redirect,resource,code,code_verifier:verifier})});
  if(!response.ok) throw new QuoteConnectionError('Robinhood declined authorization (HTTP '+response.status+').');
  const grant=await response.json();
  const ttl=Math.min(28800,Math.floor(Number(grant.expires_in??300)));
  if(typeof grant.access_token!=='string'||!grant.access_token||grant.token_type?.toLowerCase()!=='bearer'||!(ttl>=1))
    throw new QuoteConnectionError('Robinhood returned an unusable quote session.');
  return {access:grant.access_token as string, expires:Date.now()+ttl*1000};
}
