import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import crypto from 'node:crypto';
import {bookingStats,visit,reportStaff} from '../src/services/bookingAudience.js';
import {handleMobileRoute} from '../src/services/mobileRelay.js';
import {telegramPlayer} from '../src/services/playerDirectory.js';

const token=process.env.SOFTECH_BOOKING_BOT_TOKEN=crypto.randomUUID();
const secret=process.env.SOFTECH_BOOKING_WEBHOOK_SECRET=crypto.randomUUID();
const admin=79428513,now=Math.floor(Date.now()/1000);
function signed(id,username,at=now){
 const data=new URLSearchParams({auth_date:String(at),user:JSON.stringify({id,username,first_name:'No real names'})});
 const key=crypto.createHmac('sha256','WebAppData').update(token).digest();
 data.set('hash',crypto.createHmac('sha256',key).update([...data].map(([a,b])=>a+'='+b).join('\n')).digest('hex'));
 return data.toString();
}
function setup(t){
 process.env.SOFTECH_BOOKING_STATS_ADMIN_ID=String(admin);
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 async function send(text='/stat',uid=admin,username,extra={},header=secret){
  const message={from:{id:uid,username},chat:{id:uid,type:'private'},date:now,text,...extra};
  const res={setHeader(){},end(s){this.data=JSON.parse(s);}};
  await handleMobileRoute({url:'/api/mobile/booking-start',method:'POST',headers:{'x-telegram-bot-api-secret-token':header},body:{message}},res,{db});
  return res.data;
 }
 return {db,send};
}
test('/stat is private, authenticated by numeric ID, and never registers callers',async t=>{
 const {db,send}=setup(t);
 const ignored={ok:true};
 await send('/start',10,'player_one');
 assert.deepEqual(await send('/stat',9,'owner'),ignored);
 for(const extra of [{chat:{id:admin,type:'group'}},{chat:{id:99,type:'private'}},{from:{id:admin,is_bot:true}},
   {forward_origin:{}},{via_bot:{}},{business_connection_id:'other'},{date:now-90000}]){
   assert.deepEqual(await send('/stat',admin,'owner',extra),ignored);
 }
 assert.deepEqual(await send('/stat@otherbot'),ignored);
 assert.ok((await send('/stat',admin,null,{},'bad')).error);
 const result=await send('/stat@softechplay_bot');
 assert.equal(result.chat_id,admin);assert.equal(result.protect_content,true);
 assert.match(result.text,/@player_one/);
 assert.equal((await bookingStats({db})).total,1);
 for(const id of ['', '-1','@owner','000','12,34']){
   process.env.SOFTECH_BOOKING_STATS_ADMIN_ID=id;
   assert.deepEqual(await send(),ignored);
 }
});
test('single account across roles, new handles replace old, no handles in public responses',async t=>{
 const {db,send}=setup(t);
 const uid=179323422;
 await send('/start',uid,'first_alias',{date:now-20});
 const init=signed(uid,'new_name',now-5);
 for(const club of [1,2]){
   await visit({db},init,club);
   const player=telegramPlayer(init,club);
   assert.deepEqual(Object.keys(player).sort(),['chat','player']);
   await reportStaff({db},club,{[player.player]:club===2?'club_owner':'administrator'});
 }
 await send('/start',uid,'old_alias',{date:now-10});
 const info=await send();
 assert.match(info.text,/Jami noyob hisoblar · 1/);
 assert.match(info.text,/@new_name · Klub egasi/);
 assert.doesNotMatch(info.text,/old_alias|first_alias|179323422|No real names/);
 assert.equal((info.text.match(/@new_name/g)||[]).length,1);
 assert.ok(!JSON.stringify(await bookingStats({db})).includes('new_name'));
 assert.ok(!JSON.stringify(await visit({db},init)).includes('new_name'));
 await assert.rejects(visit({db},init.replace('new_name','forged_name')),{statusCode:401});
 await visit({db},signed(uid,undefined,now-1));
 assert.match((await send()).text,/Username yo‘q · Klub egasi/);
 assert.doesNotMatch((await send()).text,/@new_name/);
});
test('existing anonymous database upgrades, pagination and empty stats',async t=>{
 const {db,send}=setup(t);
 db.exec('CREATE TABLE booking_audience(visitor TEXT PRIMARY KEY,first_seen INTEGER,last_seen INTEGER,opened INTEGER,started INTEGER)');
 assert.match((await send()).text,/Hali foydalanuvchi yo‘q/);
 db.exec("INSERT INTO booking_audience(visitor,first_seen,last_seen,opened,started) VALUES('prior',1,2,0,1)");
 for(let i=1;i<=25;i++)await send('/start',i,'handle_'+i,{date:now-100+i});
 const first=(await send()).text,second=(await send('/stat 2')).text;
 assert.match(first,/Username hali olinmagan/);assert.match(first,/Keyingi sahifa → \/stat 2/);
 assert.equal(first.match(/@handle_/g).length,24);assert.ok(first.length<4096);
 assert.match(second,/26. @handle_25/);assert.doesNotMatch(second,/@handle_24/);
 assert.match((await send('/stat 3')).text,/Jami 2 sahifa/);
 assert.doesNotMatch((await send('/stat 0')).text,/@handle/);
});
test('rolling windows count distinct accounts and clubs, and only live listings accept bookings',async t=>{
 const {db,send}=setup(t);
 const init=signed(1001,'linked_owner');
 await visit({db},init,1);
 const {player}=telegramPlayer(init,1);
 await reportStaff({db},1,{[player]:'club_owner'});
 db.exec('CREATE TABLE clubs(id INTEGER PRIMARY KEY,name TEXT,status TEXT,license_expires_at TEXT);CREATE TABLE mobile_agents(club_id INTEGER PRIMARY KEY,public_key TEXT,last_seen TEXT)');
 const at=now*1000,day=86400000,iso=ms=>new Date(ms).toISOString();
 for(let i=1;i<=8;i++){
   db.prepare('INSERT INTO clubs VALUES(?,?,?,?)').run(i,'Place '+i,i===7?'BLOCKED':i===6?'TRIAL':'ACTIVE',iso(at+(i===8?-day:day)));
   db.prepare('INSERT INTO mobile_agents VALUES(?,?,?)').run(i,JSON.stringify({onlineBooking:i!==2}),iso(i<=2?at:at-40000));
 }
 for(const [id,age] of [[2,day-60000],[3,day+60000],[4,30*day-60000],[5,30*day+60000]]){
   await visit({db},signed(1000+id,'guest_'+id),id);
   db.prepare('UPDATE booking_membership SET last_visit=? WHERE club_id=?').run(at-age,id);
   db.prepare('UPDATE booking_audience SET first_seen=?,last_seen=? WHERE username=?').run(at-age,at-age,'guest_'+id);
 }
 const text=(await send()).text;
 assert.match(text,/24 soat · 2 faol, 2 yangi/);
 assert.match(text,/30 kun · 4 faol, 4 yangi/);
 assert.match(text,/24 soat · 2 +\| +30 kun · 4 +\| +Jami · 5/);
 assert.match(text,/6 ta faol litsenziya/);assert.match(text,/Bron ochiq · 1 +\| +Xodim ulangan · 1/);
 assert.match(text,/🟢 №1 · Place 1\s+Egasi @linked_owner/);
 assert.doesNotMatch(text,/Place [678]/);
 const next=(await send('/stat clubs 2')).text;
 assert.match(next,/⚪ №6 · Place 6/);assert.doesNotMatch(next,/Place [1578]|@guest_/);
});
