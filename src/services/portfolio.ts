import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {decimal,uuid,timestamp,ValidationError} from '../security.ts';
export async function portfolio(c:PoolClient,u:{id:string},method:string,path:string,b:Record<string,unknown>):Promise<unknown>{
if(method==='GET'&&path==='portfolio/snapshots')return (await c.query('SELECT id,account_id,source,observed_at,received_at,equity,cash,realized_pnl,margin_debit,currency FROM snapshots WHERE user_id=$1 ORDER BY observed_at DESC LIMIT 100',[u.id])).rows;
if(method==='POST'&&path==='portfolio/snapshots'){const account=uuid(b.accountId),observed=timestamp(b.observedAt);if(b.currency!=='USD')throw new ValidationError('Only USD supported');const {rows:[s]}=await c.query("INSERT INTO snapshots(user_id,account_id,source,observed_at,equity,cash,realized_pnl,margin_debit,currency) VALUES($1,$2,'manual',$3,$4,$5,$6,$7,'USD') RETURNING id",[u.id,account,observed,decimal(b.equity),decimal(b.cash),decimal(b.realizedPnl),decimal(b.marginDebit,true)]);await audit(c,u.id,'manual_snapshot_created',{id:s.id});return s;}
return null;}
