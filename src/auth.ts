import {createRemoteJWKSet,jwtVerify} from 'jose';
import type pg from 'pg';
import {createDatabasePool,databaseConnectionString,DatabaseUnavailable} from './db.ts';
import {accountLimit,accountIdentifier,exchangeLimiterConfigured,failureLimit} from './rate-limit.ts';
import {hash,token} from './security.ts';
import type {Identity} from './types.ts';
let pool: pg.Pool | undefined;
export function authPool() {
  const connectionString = databaseConnectionString('AUTH_DATABASE_URL');
  if (!connectionString) throw new DatabaseUnavailable('AUTH_DATABASE_URL');
  return pool ??= createDatabasePool('AUTH_DATABASE_URL', connectionString);
}

export function oidcConfigurationError() {
  const issuer = process.env.OIDC_ISSUER?.trim();
  if (!issuer && !process.env.OIDC_AUDIENCE?.trim()) return null;
  const url = URL.parse(issuer ?? '');
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      ![url.origin, url.origin + '/'].includes(issuer!)) {
    return 'Set OIDC_ISSUER to the Auth0 HTTPS tenant origin (with its configured trailing slash), without a path, query, or credentials.';
  }
  const audience = process.env.OIDC_AUDIENCE?.trim();
  if (!audience || /\s/.test(audience) || audience === process.env.OIDC_CLIENT_ID?.trim() ||
      [url.origin, url.origin + '/'].includes(audience)) {
    return 'Set OIDC_AUDIENCE to the exact API Identifier in Auth0 > APIs, not the tenant URL or SPA client ID. Do not add or remove a trailing slash.';
  }
  return null;
}

export function authConfig() {
  const issuer = process.env.OIDC_ISSUER?.trim();
  const audience = process.env.OIDC_AUDIENCE?.trim();
  const clientId = process.env.OIDC_CLIENT_ID?.trim();
  const tokenType = process.env.OIDC_TOKEN_TYP?.trim();
  const jwksUrl = URL.parse(process.env.OIDC_JWKS_URL?.trim() ?? '');
  const appOrigin = process.env.APP_ORIGIN?.trim();
  const origin = URL.parse(appOrigin ?? '');
  if (oidcConfigurationError() || !issuer || !audience || !clientId || !tokenType ||
      jwksUrl?.protocol !== 'https:' || origin?.protocol !== 'https:' || origin.origin !== appOrigin ||
      !databaseConnectionString('AUTH_DATABASE_URL') || !exchangeLimiterConfigured()) return null;
  return {issuer, audience, clientId, tokenType, jwksUrl, appOrigin};
}

let jwks: {url: string; keys: ReturnType<typeof createRemoteJWKSet>} | undefined;
export class InvalidExchange extends Error {}
export async function login(bearer: string, {issuer, audience, tokenType, jwksUrl}: NonNullable<ReturnType<typeof authConfig>>) {
  if (jwks?.url !== jwksUrl.href) jwks = {url: jwksUrl.href, keys: createRemoteJWKSet(jwksUrl)};
  const {payload, protectedHeader} = await jwtVerify(bearer, jwks.keys, {
    issuer, audience, algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'iat'],
  }).catch((error: unknown) => {
    const code = (error as {code?: string} | null)?.code;
    if (['ERR_JWT_EXPIRED','ERR_JWT_CLAIM_VALIDATION_FAILED','ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
      'ERR_JWS_INVALID','ERR_JWT_INVALID','ERR_JOSE_ALG_NOT_ALLOWED','ERR_JWKS_NO_MATCHING_KEY'].includes(code ?? '')) {
      throw new InvalidExchange('Invalid token');
    }
    throw error;
  });
  if (protectedHeader.typ !== tokenType) throw new InvalidExchange('Unexpected token type');
  const now = Date.now() / 1000;
  if (!payload.sub || typeof payload.iat !== 'number' || now - payload.iat > 300 || payload.iat > now + 5) {
    throw new InvalidExchange('Fresh token required');
  }
  await accountLimit(issuer, payload.sub);
  const client = await authPool().connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const {rows: [user]} = await client.query('SELECT * FROM auth_api.resolve_identity($1,$2)', [issuer, payload.sub]);
    if (user.disabled) {
      await failureLimit('verified-account', accountIdentifier(issuer, payload.sub), true);
      throw new InvalidExchange('Disabled');
    }
    const secret = token();
    await client.query('SELECT auth_api.create_session($1,$2,$3,$4)', [hash(secret), user.id,
      typeof payload.acr === 'string' ? payload.acr : 'unverified', new Date(payload.iat * 1000)]);
    await client.query('COMMIT');
    return secret;
  } catch (error) {
    try { await client.query('ROLLBACK'); }
    catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}
export async function identity(cookie:string):Promise<Identity|null>{if(!cookie)return null;const {rows:[u]}=await authPool().query('SELECT * FROM auth_api.read_session($1)',[hash(cookie)]);return u??null;}
export async function logout(cookie:string){await authPool().query('SELECT auth_api.revoke_session($1)',[hash(cookie)]);}
