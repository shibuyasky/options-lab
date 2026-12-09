import pg from 'pg';
import type {PoolClient} from 'pg';
const {Pool}=pg;
let pool: pg.Pool | undefined;
function appPool() {
  const connectionString = process.env.APP_DATABASE_URL;
  if (!connectionString) throw Error('Application database configuration unavailable');
  return pool ??= new Pool({connectionString, max:3, connectionTimeoutMillis:5000});
}
export async function tenant<T>(sessionHash:string,fn:(c:PoolClient)=>Promise<T>):Promise<T>{const c=await appPool().connect();try{await c.query('BEGIN');await c.query("SELECT set_config('app.session_hash',$1,true)",[sessionHash]);const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function audit(c:PoolClient,id:string,event:string,details:object){await c.query('INSERT INTO audit(user_id,event,details) VALUES($1,$2,$3)',[id,event,JSON.stringify(details)]);}
