import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {decimal,uuid,text,timestamp} from '../security.ts';
import {draft} from '../strategies.ts';
export async function orders(c:PoolClient,u:{id:string},method:string,path:string,b:Record<string,unknown>):Promise<unknown>{
if(method==='GET'&&path==='orders/list')return (await c.query('SELECT id,account_id,state,ticket FROM orders WHERE user_id=$1 LIMIT 100',[u.id])).rows;
return null;}
