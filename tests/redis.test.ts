import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rate,acquire,release} from '../src/redis.ts';
test('Redis commands and fail closed behavior',async()=>{
 const original=globalThis.fetch; const url=process.env.UPSTASH_REDIS_REST_URL;const secret=process.env.UPSTASH_REDIS_REST_TOKEN;
 process.env.UPSTASH_REDIS_REST_URL='https://redis.example';process.env.UPSTASH_REDIS_REST_TOKEN='test';
 const calls:unknown[][]=[];const results:unknown[]=[1,121,'OK',1];
 try {globalThis.fetch=async(_input,init)=>{calls.push(JSON.parse(String(init?.body)));return Response.json({result:results.shift()});};
 assert.equal(await rate('login:global',120),true);assert.equal(await rate('login:global',120),false);
 const owner=await acquire('a');assert.ok(owner);assert.equal(await release('a',owner),1);assert.equal(calls[2][3],'NX');assert.equal(calls[3][4],owner);
 globalThis.fetch=async()=>new Response('',{status:503});await assert.rejects(rate('a'));
 }finally{globalThis.fetch=original;if(url===undefined)delete process.env.UPSTASH_REDIS_REST_URL;else process.env.UPSTASH_REDIS_REST_URL=url;if(secret===undefined)delete process.env.UPSTASH_REDIS_REST_TOKEN;else process.env.UPSTASH_REDIS_REST_TOKEN=secret;}
});
