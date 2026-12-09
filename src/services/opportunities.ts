import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {decimal,uuid,text,timestamp} from '../security.ts';
import {draft} from '../strategies.ts';
export async function opportunities(c:PoolClient,u:{id:string},method:string,path:string,b:Record<string,unknown>):Promise<unknown>{
if(method==='GET'&&path==='opportunities/list')return (await c.query('SELECT id,strategy_id,version,ticket,expires_at FROM opportunities WHERE user_id=$1 ORDER BY expires_at DESC LIMIT 100',[u.id])).rows;
return null;}
