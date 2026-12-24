import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,owner,publish,migrate,initData} from './online-fixture.mjs';
import {telegramPlayer} from '../src/services/playerDirectory.js';
import {sendBookingNotice} from '../src/services/bookingNotice.js';
import {onlineQueue,onlineSettings} from '../NetCafeServer/src/services/onlineBooking.js';
import {handleBookingBot,pairCashier,nextBookingAlert,acknowledgeBookingAlert} from '../NetCafeServer/src/services/bookingBot.js';
import {reviewOnlineBooking} from '../NetCafeServer/src/services/bookingFoundation.js';

const token=process.env.SOFTECH_BOOKING_BOT_TOKEN=crypto.randomUUID();
process.env.SOFTECH_BOOKING_APP_URL='https://example.invalid/play/';
const now=Date.parse('2030-01-01T05:00:00Z'),start=now+5*3600000,day=86400000;
const account=id=>telegramPlayer(initData(id,token,now),1,token,now);
const order=(at=start)=>({action:'submit',requestId:crypto.randomUUID(),pc:'pc-a',vip:true,
 start:new Date(at).toISOString(),deposit:10000,name:'Aziz',phone:'+998900000000'});
const play=(db,body,at=now,id=111)=>handleBookingBot(db,account(id),body,{now:at,price:()=>15000,vipRate:()=>15000});
function setup(t,enable=true){
 const db=fixture();t.after(()=>db.close());if(enable)publish(db,now);return db;
}
function claim(db){
 const {id}=play(db,order());
 const paid={action:'paid',id,deposit:10000,sender:'4567',chat:'222',verifiedChat:'222'};
 for(let i=0;i<2;i++)assert.equal(play(db,paid).state,'WAITING');
 return id;
}
const decision=(id,action='approve')=>({id,action,amount:10000,reference:'BANK-1234',checked:true,requestId:crypto.randomUUID()});
const review=(db,body,at=now)=>reviewOnlineBooking(db,owner,body,at,()=>15000);
const club={id:1,name:'Test Club'};

test('unresolved VIP releases at start while a cashier decision stays mandatory',t=>{
 const db=setup(t),id=claim(db);
 const free=at=>play(db,{...order(start+day*2),action:'slots'},at,222).pcs[0].free;
 assert.equal(free(start-1),false);assert.equal(free(start),true);
 for(const delta of [day,7*day]){
   const at=start+delta;
   assert.equal(play(db,{...order(at+3600000),action:'slots'},at,222).pcs[0].free,true);
   assert.equal(onlineQueue(db,1,at,owner).requests[0].expired,true);
   assert.throws(()=>review(db,decision(id),at),/Vaqt/);
   assert.equal(play(db,{action:'mine'},at).requests[0].state,'WAITING');
   assert.equal(db.prepare('SELECT count(*) n FROM booking_funds').get().n,0);
 }
 const later=start+7*day;
 assert.ok(play(db,order(later+3600000),later,222).id);
 review(db,decision(id,'returned'),later);
 assert.equal(nextBookingAlert(db,later).decision,'RETURNED');
 assert.equal(onlineQueue(db,1,later,owner).requests.length,0);
});

test('v1.3.25 published club keeps its payment queue and same pairing during upgrade, re-pair requires proof',t=>{
 const db=setup(t);
 const pending=claim(db);
 db.exec(`ALTER TABLE online_booking_staff DROP COLUMN verified_at;
   ALTER TABLE online_booking_staff DROP COLUMN legacy_link;
   ALTER TABLE online_booking_settings DROP COLUMN legacy_open;
   ALTER TABLE online_booking_settings DROP COLUMN contact;
   ALTER TABLE online_booking_settings DROP COLUMN address;
   DROP TABLE online_booking_delivery;`);
 migrate(db);
 assert.equal(onlineSettings(db,1).accepting,true);
 assert.equal(onlineSettings(db,1).recipients,0);
 assert.equal(onlineQueue(db,1,now,owner).requests.length,1);
 migrate(db);
 const probe=nextBookingAlert(db,Date.now());
 assert.equal(probe.kind,'test');assert.equal(probe.chat,'987654');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM online_booking_delivery').get().n,1);
 acknowledgeBookingAlert(db,probe.id,Date.now());
 migrate(db);
 assert.equal(onlineSettings(db,1).recipients,1);
 assert.equal(onlineSettings(db,1).accepting,true);
 const job=nextBookingAlert(db,now);
 assert.equal(job.request,pending);
 acknowledgeBookingAlert(db,job.id,now);
 assert.equal(nextBookingAlert(db,now),undefined);
 assert.ok(play(db,{...order(start+day),pc:'pc-b'},now,222).id);
 pairCashier(db,owner,'unlink',now);
 assert.equal(onlineSettings(db,1).accepting,false);
 play(db,{action:'pair',...pairCashier(db,owner,'pair',now)},now,333);
 migrate(db);
 assert.equal(onlineSettings(db,1).accepting,false);
 const test=nextBookingAlert(db,now);assert.equal(test.kind,'test');
 acknowledgeBookingAlert(db,test.id,now);
 assert.equal(onlineSettings(db,1).accepting,true);
});
test('publication requires successful test delivery, valid contact and a current recipient',async t=>{
 const db=setup(t,false);
 const enable=body=>review(db,{action:'publish',enabled:true,contact:'+998900000001',address:'Test manzil',
   recipient:'Test',card:'0000000000000000',deposit:10000,requestId:crypto.randomUUID(),...body});
 assert.throws(()=>enable(),/Telegram/);
 const pair=()=>play(db,{action:'pair',...pairCashier(db,owner,'pair',now)},now,222);
 pair();const probe=nextBookingAlert(db,now);
 assert.equal(probe.kind,'test');
 assert.equal(await sendBookingNotice(club,probe,async()=>Response.json({ok:false})),undefined);
 assert.throws(()=>enable(),/Telegram/);
 assert.equal(nextBookingAlert(db,now+1),undefined);
 const retry=nextBookingAlert(db,now+15000);
 const ack=await sendBookingNotice(club,retry,async()=>Response.json({ok:true}));
 assert.equal(ack,probe.id);
 acknowledgeBookingAlert(db,ack,now+15000);
 assert.throws(()=>enable({contact:'123'}),/telefon/);
 assert.throws(()=>enable({address:' '}),/manzil/);
 assert.equal(enable().body.accepting,true);
 pairCashier(db,owner,'unlink',now);
 pair();acknowledgeBookingAlert(db,ack,now);
 assert.equal(onlineSettings(db,1).accepting,false);
 assert.throws(()=>play(db,order()),/qabul/);
});

test('unreachable staff pauses new deposits and preserves both existing claims through recovery',t=>{
 const db=setup(t);
 claim(db);
 const pending=play(db,{...order(),pc:'pc-b'},now,222);
 for(const ms of [0,15000,45000])assert.equal(nextBookingAlert(db,now+ms).request,1);
 const later=now+105000;
 const probe=nextBookingAlert(db,later);
 assert.equal(probe.kind,'test');
 assert.equal(onlineSettings(db,1).accepting,false);
 const paused=play(db,{action:'mine'},later,222).requests[0];
 assert.equal(paused.paymentPaused,true);assert.equal(paused.card,undefined);
 play(db,{action:'paid',id:pending.id,sender:'4321',deposit:10000},later,222);
 assert.equal(onlineQueue(db,1,later,owner).requests.length,2);
 acknowledgeBookingAlert(db,probe.id,later);
 assert.equal(onlineSettings(db,1).accepting,true);
 for(const id of [1,2]){
   const notice=nextBookingAlert(db,later);assert.equal(notice.request,id);
   acknowledgeBookingAlert(db,notice.id,later);
 }
 assert.equal(nextBookingAlert(db,later),undefined);
});

test('one approved VIP deposit survives delivery retries and the confirmed seat stays protected',async t=>{
 const db=setup(t),id=claim(db),body=decision(id);
 review(db,body);review(db,body);
 assert.equal(play(db,{...order(start+day),action:'slots'},start,222).pcs[0].free,false);
 assert.equal(db.prepare('SELECT customer_chat FROM online_booking_requests WHERE id=?').get(id).customer_chat,null);
 const notice=nextBookingAlert(db,now);
 assert.equal(notice.chat,'111');assert.equal(notice.decision,'APPROVED');
 const messages=[],fake=async(url,o)=>{messages.push(JSON.parse(o.body));return Response.json({ok:true});};
 assert.equal(await sendBookingNotice(club,{...notice,chat:'222'},fake),undefined);
 assert.equal(await sendBookingNotice({...club,id:2},notice,fake),undefined);
 assert.equal(messages.length,0);
 assert.equal(await sendBookingNotice(club,notice,async()=>{throw Error('offline');}),undefined);
 migrate(db);
 assert.equal(nextBookingAlert(db,now+10),undefined);
 const ack=await sendBookingNotice(club,nextBookingAlert(db,now+16000),fake);
 assert.equal(ack,notice.id);
 for(const part of ['Test Club','PC-01','15:00','VIP Postpaid','+998900000001','Test manzil','Bron №'])
   assert.ok(messages[0].text.includes(part),part);
 assert.match(messages[0].text,/10.000/);
 assert.doesNotMatch(messages[0].text,/Aziz|998900000000|4567|BANK-1234|0000000000000000/);
 assert.match(messages[0].reply_markup.inline_keyboard[0][0].web_app.url,/history=1/);
 acknowledgeBookingAlert(db,ack);acknowledgeBookingAlert(db,ack);
 assert.equal(nextBookingAlert(db,now+600000),undefined);
 assert.equal(db.prepare("SELECT sum(amount) n FROM booking_funds WHERE channel='CARD'").get().n,10000);
});
