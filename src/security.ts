import {createCipheriv,createDecipheriv,randomBytes,createHash} from 'node:crypto';
import type {CredentialEnvelope} from './types.ts';
export const token=()=>randomBytes(32).toString('base64url');
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export function seal(secret:string,owner:string,connection:string,version:string,key:Buffer):CredentialEnvelope {if(key.length!==32)throw Error('Invalid key');const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(JSON.stringify([owner,connection,version])));return {version,iv:iv.toString('base64'),ciphertext:Buffer.concat([c.update(secret,'utf8'),c.final()]).toString('base64'),tag:c.getAuthTag().toString('base64')};}
export function unseal(e:CredentialEnvelope,owner:string,connection:string,keys:Record<string,Buffer>){const key=keys[e.version];if(!key||key.length!==32)throw Error('Unknown key');const c=createDecipheriv('aes-256-gcm',key,Buffer.from(e.iv,'base64'));c.setAAD(Buffer.from(JSON.stringify([owner,connection,e.version])));c.setAuthTag(Buffer.from(e.tag,'base64'));return Buffer.concat([c.update(Buffer.from(e.ciphertext,'base64')),c.final()]).toString('utf8');}
export function decimal(v:unknown,nonnegative=false):string {if(typeof v!=='string'||! /^-?\d{1,16}(\.\d{1,8})?$/.test(v)||(nonnegative&&v.startsWith('-')))throw new ValidationError('Invalid decimal');return v;}
export function uuid(v:unknown):string {if(typeof v!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw new ValidationError('Invalid identifier');return v;}
export function text(v:unknown,max=200):string {if(typeof v!=='string'||!v.trim()||v.includes('\0')||v.length>max)throw new ValidationError('Invalid text');return v.trim();}
export function timestamp(v:unknown):string {if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v||Date.parse(v)>Date.now()+5000)throw new ValidationError('Invalid timestamp');return v;}

export class ValidationError extends Error {}

export function calendarDay(value: unknown, label: string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000-')) {
    const time = Date.parse(value);
    if (Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value) return value;
  }
  throw new ValidationError(`Enter a valid ${label} in YYYY-MM-DD format.`);
}

export function underlyingTicker(value: unknown): string {
  const ticker = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) throw new ValidationError('Enter a valid underlying ticker.');
  return ticker;
}
