import type {PoolClient} from 'pg';
export async function opportunities(c:PoolClient,u:{id:string},method:string,path:string):Promise<unknown>{
if(method==='GET'&&path==='opportunities/list')return (await c.query('SELECT id,strategy_id,version,ticket,expires_at FROM opportunities WHERE user_id=$1 ORDER BY expires_at DESC LIMIT 100',[u.id])).rows;
return null;}
