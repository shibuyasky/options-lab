import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {decimal,uuid,text,timestamp} from '../security.ts';
import {draft} from '../strategies.ts';
export async function brokers(c:PoolClient,u:{id:string},method:string,path:string,b:Record<string,unknown>):Promise<unknown>{
if(method==='GET'&&path==='brokers/accounts')return (await c.query('SELECT id,label,mode,paused FROM accounts WHERE user_id=$1 ORDER BY id LIMIT 100',[u.id])).rows;
if(method==='GET'&&path==='brokers/connections')return (await c.query('SELECT id,provider,state,created_at FROM connections WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[u.id])).rows;
if(method==='POST'&&path==='brokers/accounts'){const label=text(b.label);const {rows:[a]}=await c.query("INSERT INTO accounts(user_id,label,mode) VALUES($1,$2,'analysis') RETURNING id,label,mode,paused",[u.id,label]);await audit(c,u.id,'manual_account_created',{id:a.id});return a;}
return null;}
