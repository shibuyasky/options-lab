import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {decimal,uuid,text,timestamp} from '../security.ts';
import {draft} from '../strategies.ts';
export async function strategies(c:PoolClient,u:{id:string},method:string,path:string,b:Record<string,unknown>):Promise<unknown>{
if(method==='GET'&&path==='strategies/list')return (await c.query('SELECT s.id,s.name,s.account_id,s.paused,v.version,v.rules FROM strategies s JOIN LATERAL (SELECT version,rules FROM strategy_versions WHERE user_id=s.user_id AND strategy_id=s.id ORDER BY version DESC LIMIT 1) v ON true WHERE s.user_id=$1 LIMIT 100',[u.id])).rows;
if(method==='POST'&&path==='strategies/create'){const account=uuid(b.accountId),name=text(b.name),rules=draft(b.rules);const {rows:[s]}=await c.query('INSERT INTO strategies(user_id,account_id,name) VALUES($1,$2,$3) RETURNING id',[u.id,account,name]);await c.query('INSERT INTO strategy_versions(user_id,strategy_id,version,rules) VALUES($1,$2,1,$3)',[u.id,s.id,JSON.stringify(rules)]);await audit(c,u.id,'strategy_draft_created',{id:s.id});return s;}
if(method==='POST'&&path==='strategies/version'){const id=uuid(b.strategyId),rules=draft(b.rules);const locked=await c.query('SELECT id FROM strategies WHERE user_id=$1 AND id=$2 FOR UPDATE',[u.id,id]);if(!locked.rowCount)return null;const {rows:[v]}=await c.query('INSERT INTO strategy_versions(user_id,strategy_id,version,rules) SELECT $1,$2,coalesce(max(version),0)+1,$3 FROM strategy_versions WHERE user_id=$1 AND strategy_id=$2 RETURNING version',[u.id,id,JSON.stringify(rules)]);await audit(c,u.id,'strategy_version_created',{id,version:v.version});return v;}
return null;}
