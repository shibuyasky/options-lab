import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {decimal,uuid,text,timestamp} from '../security.ts';
import {draft} from '../strategies.ts';
export async function journal(c:PoolClient,u:{id:string},method:string,path:string,b:Record<string,unknown>):Promise<unknown>{
if(method==='GET'&&path==='journal/list')return (await c.query('SELECT id,account_id,note,created_at FROM journal WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[u.id])).rows;
if(method==='POST'&&path==='journal/create'){const account=uuid(b.accountId),note=text(b.note,4000);const {rows:[j]}=await c.query('INSERT INTO journal(user_id,account_id,note) VALUES($1,$2,$3) RETURNING id',[u.id,account,note]);await audit(c,u.id,'journal_created',{id:j.id});return j;}
return null;}
