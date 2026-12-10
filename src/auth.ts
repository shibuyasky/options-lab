import {createRemoteJWKSet,jwtVerify} from 'jose';
import pg from 'pg';
import {accountLimit,accountIdentifier,failureLimit} from './rate-limit.ts';
import {hash,token} from './security.ts';
import type {Identity} from './types.ts';
let pool: pg.Pool | undefined;
export function authPool() {
  const connectionString = process.env.AUTH_DATABASE_URL;
  if (!connectionString) throw Error('Authentication database configuration unavailable');
  return pool ??= new pg.Pool({connectionString, max:3, connectionTimeoutMillis:5000});
}
let jwks:ReturnType<typeof createRemoteJWKSet>|undefined;
export class InvalidExchange extends Error {}
export async function login(bearer:string){const issuer=process.env.OIDC_ISSUER,audience=process.env.OIDC_AUDIENCE,url=process.env.OIDC_JWKS_URL;if(!issuer||!audience||!url||new URL(url).protocol!=='https:')throw Error('Auth configuration unavailable');jwks??=createRemoteJWKSet(new URL(url));const {payload,protectedHeader}=await jwtVerify(bearer,jwks,{issuer,audience,algorithms:['RS256'],requiredClaims:['sub','exp','iat']}).catch((e:unknown)=>{const code=(e as {code?:string}).code;if(['ERR_JWT_EXPIRED','ERR_JWT_CLAIM_VALIDATION_FAILED','ERR_JWS_SIGNATURE_VERIFICATION_FAILED','ERR_JWS_INVALID','ERR_JWT_INVALID','ERR_JOSE_ALG_NOT_ALLOWED','ERR_JWKS_NO_MATCHING_KEY'].includes(code??''))throw new InvalidExchange('Invalid token');throw e;});if(!process.env.OIDC_TOKEN_TYP||protectedHeader.typ!==process.env.OIDC_TOKEN_TYP)throw new InvalidExchange('Unexpected token type');if(!payload.sub||typeof payload.iat!=='number'||Date.now()/1000-payload.iat>300||payload.iat>Date.now()/1000+5)throw new InvalidExchange('Fresh token required');await accountLimit(issuer,payload.sub);const c=await authPool().connect();try{await c.query('BEGIN');const {rows:[u]}=await c.query('SELECT * FROM auth_api.resolve_identity($1,$2)',[issuer,payload.sub]);if(u.disabled){await failureLimit('verified-account',accountIdentifier(issuer,payload.sub),true);throw new InvalidExchange('Disabled');}const secret=token();await c.query('SELECT auth_api.create_session($1,$2,$3,$4)',[hash(secret),u.id,typeof payload.acr==='string'?payload.acr:'unverified',new Date(payload.iat*1000)]);await c.query('COMMIT');return secret;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function identity(cookie:string):Promise<Identity|null>{if(!cookie)return null;const {rows:[u]}=await authPool().query('SELECT * FROM auth_api.read_session($1)',[hash(cookie)]);return u??null;}
export async function logout(cookie:string){await authPool().query('SELECT auth_api.revoke_session($1)',[hash(cookie)]);}
