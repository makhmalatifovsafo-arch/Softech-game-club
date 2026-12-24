import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {bookingStart,visit} from '../src/services/bookingAudience.js';
import {audience,loadJob,recipient,saveJob} from '../src/services/bookingSubscribers.js';
import {initData} from './online-fixture.mjs';

const token=process.env.SOFTECH_BOOKING_BOT_TOKEN=crypto.randomUUID();
const secret=process.env.SOFTECH_BOOKING_WEBHOOK_SECRET=crypto.randomUUID();
const admin=71001;
process.env.SOFTECH_BOOKING_STATS_ADMIN_ID=String(admin);
delete process.env.VERCEL_ENV;
function fixture(t){
 const db=new DatabaseSync(':memory:'),store={db},calls=[],now=Date.now();
 t.after(()=>db.close());
 let seq=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
   assert.ok(url.startsWith('https://api.telegram.org/bot'+token+'/'));
   const data={method:url.split('/').at(-1),...JSON.parse(options.body)};
   calls.push(data);
   if(data.chat_id===12)throw Error('timeout');
   if(data.chat_id===13)return {json:async()=>({ok:false,error_code:403})};
   if(data.chat_id===14&&calls.filter(c=>c.chat_id===14).length===1)
     return {json:async()=>({ok:false,error_code:429,parameters:{retry_after:1}})};
   return {json:async()=>({ok:true,result:{message_id:980+calls.length}})};
 });
 const send=(id,text,more={},clock=now)=>bookingStart(store,secret,{message:{
   chat:{id,type:'private'},from:{id},date:Math.floor(clock/1000),message_id:++seq,text,...more}},clock);
 return {store,db,send,calls,now};
}
test('encrypted recipients only for verified starters, explicit stop survives Mini App and stale starts',async t=>{
 const {store,db,send,now}=fixture(t);
 await visit(store,initData(90001,token));
 assert.equal(await audience(store,Date.now()),0);
 await send(90001,'/start');
 await send(90001,'/start');
 await send(90002,'/start');
 const list=await audience(store,Date.now(),'',10);
 assert.equal(list.length,2);
 assert.deepEqual(list.map(recipient).sort(),[90001,90002]);
 assert.throws(()=>recipient({...list[0],box:list[1].box}));
 db.exec('DELETE FROM booking_subscribers');
 await visit(store,initData(90001,token));
 assert.equal(await audience(store,Date.now()),1);
 await send(90001,'/stop');
 await send(90001,'/start',{message_id:1});
 await visit(store,initData(90001,token));
 assert.equal(await audience(store,Date.now()),0);
 assert.equal(db.prepare('SELECT box FROM booking_subscribers').get().box,null);
 await send(90001,'/start',{},now+1000);
 assert.equal(await audience(store,now+1000),1);
});
test('private owner only, no forwarded commands, album, cancellation or expired approval',async t=>{
 const {store,send,now,calls}=fixture(t);
 await assert.rejects(bookingStart(store,'bad',{broadcastResume:'abcdefabcdef'}),{statusCode:403});
 await send(11,'/start');
 await send(11,'/xabar');
 await send(admin,'/xabar',{chat:{id:admin,type:'group'}});
 await send(admin,'/xabar',{forward_origin:{}});
 await send(admin,'/xabar',{via_bot:{}});
 assert.deepEqual(await loadJob(store),{});
 await send(admin,'/xabar');
 await send(admin,undefined,{photo:[{}],media_group_id:'album'});
 await send(11,'hello');
 assert.equal(calls.length,0);
 const ready=await send(admin,'Salom!');
 const command=ready.text.match(/\/yubor_\w+/)[0];
 await send(11,command);
 await send(admin,'/yubor_wrong');
 await send(admin,command,{},now+901000);
 await send(admin,'/bekor');
 await send(admin,command);
 assert.deepEqual(calls.map(c=>c.chat_id),[admin]);
});
for(const [kind,input] of [['photo',{photo:[{}],caption:'A'}],['video',{video:{},caption:'B'}],['text',{text:'Hello'}]]){
 test(kind+' uses the bot preview, concurrent approvals deliver once, opt-outs and later starters skipped',async t=>{
   const {store,send,now,calls}=fixture(t);
   await send(11,'/start');
   await send(22,'/start');
   await send(admin,'/broadcast');
   const ready=await send(admin,undefined,input);
   assert.match(ready.text,/2 kishiga/);
   assert.deepEqual(calls,[{method:'copyMessage',chat_id:admin,from_chat_id:admin,message_id:4}]);
   await send(22,'/stop');
   await send(23,'/start',{},now+1000);
   const command=ready.text.match(/\/yubor_\w+/)[0];
   await Promise.all([send(admin,command),send(admin,command)]);
   await send(admin,command);
   assert.deepEqual(calls.filter(c=>c.chat_id!==admin),[{method:'copyMessage',chat_id:11,from_chat_id:admin,message_id:981}]);
   assert.equal((await loadJob(store)).state,'done');
   assert.match((await send(admin,'/natija')).text,/qabul qildi · 1/);
 });
}
test('keyset pages, explicit throttle retry, ambiguous timeouts never replay, resume survives a lost lease',async t=>{
 const {store,send,calls}=fixture(t);
 for(let id=1;id<=14;id++)await send(id,'/start');
 await send(admin,'/xabar');
 const ready=await send(admin,'Test');
 await send(admin,ready.text.match(/\/yubor_\w+/)[0]);
 const job=await loadJob(store);
 assert.deepEqual([job.sent,job.failed,job.unknown],[12,1,1]);
 assert.equal(calls.filter(c=>c.chat_id===14).length,2);
 assert.equal(calls.filter(c=>c.chat_id===12).length,1);
 await saveJob(store,{...job,state:'running',until:Date.now()-1000});
 await send(admin,'/natija');
 assert.equal(calls.filter(c=>c.chat_id===12).length,1);
 assert.equal((await loadJob(store)).state,'done');
});
