import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {bookingStart,bookingStats,handleBookingStats,reportStaff,visit} from '../src/services/bookingAudience.js';
import {telegramPlayer} from '../src/services/playerDirectory.js';
import {handleMobileRoute} from '../src/services/mobileRelay.js';
import {pairCashier,handleBookingBot,bookingStaff} from '../NetCafeServer/src/services/bookingBot.js';
import {fixture,initData,owner} from './online-fixture.mjs';

const token=process.env.SOFTECH_BOOKING_BOT_TOKEN=crypto.randomUUID();
const secret=process.env.SOFTECH_BOOKING_WEBHOOK_SECRET=crypto.randomUUID();
const now=Date.now(),start=(id,at=now)=>({message:{text:'/start test',date:Math.floor(at/1000),from:{id},chat:{id,type:'private'}}});
const raw=id=>initData(id,token);
const result=()=>({setHeader(){},end(data){this.data=JSON.parse(data);}});

test('poster starts accept only a public club number on the configured Mini App URL',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const [text,expected] of [['/start club_22','22'],['/start@softechplay_bot club_27','27'],['/start',null],['/start club_0',null],['/start club_22&review=12',null],['/start club_9007199254740992',null]]){
   const body=start(321);body.message.text=text;
   const result=await bookingStart({db},secret,body);
   const url=new URL(result.reply_markup.inline_keyboard[0][0].web_app.url);
   assert.equal(url.searchParams.get('club'),expected);
   assert.equal(result.reply_markup.inline_keyboard[0][0].text,expected?'№'+expected+' · Bron qilish':'Bron qilish');
   if(expected)assert.ok(result.text.includes('№'+expected));
   assert.equal(url.searchParams.has('review'),false);
 }
});

test('verified app visits, webhook duplicates, forged inputs and Tashkent day boundary',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const mark=Date.parse('2030-01-01T19:00:00Z'),store={db};
 await assert.rejects(bookingStart(store,'wrong',start(1)),{statusCode:403});
 await assert.rejects(visit(store,initData(22,'wrong')),{statusCode:401});
 const group=start(123);group.message.chat.type='group';
 await bookingStart(store,secret,group);
 for(const offset of [-2000,-2000,1000])await bookingStart(store,secret,start(321,mark+offset),mark+2000);
 await bookingStart(store,secret,start(322,mark-6000),mark);
 await bookingStart(store,secret,start(323,mark-8*86400000),mark-8*86400000);
 const m=await bookingStats(store,7,mark+2000);
 assert.deepEqual([m.total,m.today,m.active,m.fresh,m.start_only],[3,1,2,2,3]);
 assert.equal((await bookingStats(store,30,mark)).active,3);
});
test('one visitor across clubs, role precedence, unpair and last known roles never grant authorization',async t=>{
 const db=new DatabaseSync(':memory:'),local=fixture();t.after(()=>{db.close();local.close();});
 const store={db},a=raw(88888),b=raw(99999);
 const first=telegramPlayer(a,1),second=telegramPlayer(a,2);
 assert.notEqual(first.player,second.player);
 await bookingStart(store,secret,start(88888));
 for(const id of [1,2,1])await visit(store,a,id);
 await visit(store,b);
 assert.throws(()=>handleBookingBot(local,first,{action:'queue'}),{statusCode:403});
 const {code}=pairCashier(local,owner,'pair');
 handleBookingBot(local,first,{action:'pair',code});
 assert.throws(()=>handleBookingBot(local,telegramPlayer(b,1),{action:'pair',code}));
 await reportStaff(store,1,bookingStaff(local));
 await reportStaff(store,2,{[second.player]:'administrator'});
 const m=await bookingStats(store,30);
 assert.deepEqual([m.total,m.mini,m.starts,m.start_only,m.owners,m.admins,m.customers],[2,2,1,0,1,0,1]);
 assert.equal(JSON.stringify(m).includes('88888'),false);
 assert.deepEqual((await visit(store,b)).staff,[]);
 assert.deepEqual((await visit(store,a)).staff.map(s=>s.club),[1,2]);
 local.exec("UPDATE users SET role='administrator',permissions='[]' WHERE id=7");
 assert.throws(()=>handleBookingBot(local,first,{action:'queue'}),{statusCode:403});
 await reportStaff(store,1,bookingStaff(local));
 assert.equal((await bookingStats(store)).admins,1);
 await reportStaff(store,2,{});
 assert.equal((await bookingStats(store)).customers,2);
 assert.equal(await reportStaff(store,2,{[second.player]:'superadmin'}),false);
 assert.deepEqual((await visit(store,a)).staff,[]);
});
test('public traffic cannot set a role or read global totals, webhook checks dedicated secret',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const send=async(name,body,header)=>{
   const res=result();
   await handleMobileRoute({method:'POST',url:'/api/mobile/'+name,body,headers:{'x-telegram-bot-api-secret-token':header}},res,{db});
   return res;
 };
 assert.equal((await send('booking-start',start(8))).statusCode,403);
 assert.equal((await send('booking-start',start(8),secret)).statusCode,200);
 assert.deepEqual((await send('booking-visit',{initData:raw(8),staff_role:'club_owner'})).data,{staff:[]});
 const req={method:'GET',url:'/api/analytics/booking-bot?days=7'},res=result();
 await handleBookingStats(req,res,{db},()=>false);
 assert.equal(res.data,undefined);
 await handleBookingStats(req,res,{db},()=>true);
 assert.equal(res.data.days,7);assert.equal(res.data.customers,1);assert.equal(res.data.total,1);
});
