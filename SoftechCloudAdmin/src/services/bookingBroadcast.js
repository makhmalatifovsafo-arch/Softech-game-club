import crypto from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {waitUntil} from '@vercel/functions';
import {audience,recipient,loadJob,saveJob,subscribe} from './bookingSubscribers.js';
import {bookingWebhookKey} from './bookingSetup.js';

const owner=()=>process.env.SOFTECH_BOOKING_STATS_ADMIN_ID?.trim();
const ownerScope=()=>crypto.createHmac('sha256',process.env.SOFTECH_BOOKING_BOT_TOKEN)
 .update('booking-sender:'+owner()).digest('hex');
const reply=(id,text)=>({method:'sendMessage',chat_id:id,text});
const ok={ok:true};
const ttl=15*60*1000, batchSize=10;
const summary=j=>[
 j.state==='done'?'✅ Tarqatish yakunlandi':'⏳ Tarqatilmoqda',
 'Ro‘yxatda · '+j.total,
 'Telegram qabul qildi · '+j.sent,
 'Rad etildi · '+j.failed,
 'Natijasi noma’lum · '+j.unknown,
 'Qolgan yoki obunadan chiqqan · '+Math.max(0,j.total-j.sent-j.failed-j.unknown)
].join('\n');
async function telegram(method,body){
 try{
   const response=await fetch('https://api.telegram.org/bot'+process.env.SOFTECH_BOOKING_BOT_TOKEN+'/'+method,{
     method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
     signal:AbortSignal.timeout(5000),redirect:'error'});
   return await response.json();
 }catch{return {};} // A network timeout cannot prove that Telegram did not deliver.
}
const copy=(admin,chat,message)=>telegram('copyMessage',{from_chat_id:admin,chat_id:chat,message_id:message});
async function deliver(admin,message,row){
 let id;
 try{id=recipient(row);}catch{return {error_code:400};}
 return copy(admin,id,message);
}

// Claim a page durably BEFORE sending. After a crash an uncertain delivery
// remains unknown rather than being sent twice. Only explicit throttles retry.
async function drain(store,code){
 const deadline=Date.now()+35000,admin=Number(owner());
 if(!Number.isSafeInteger(admin)||admin<=0)return;
 while(Date.now()<deadline){
   const job=await loadJob(store);
   if(job.state!=='running'||job.scope!==ownerScope()||job.code!==code||job.until>Date.now())return;
   const page=await audience(store,job.cutoff,job.cursor,batchSize);
   if(!page.length){
     const done=await saveJob(store,{...job,state:'done'});
     if(done)await telegram('sendMessage',{chat_id:admin,text:summary(done)});
     return;
   }
   const claim=await saveJob(store,{...job,cursor:page.at(-1).visitor,until:Date.now()+60000,unknown:job.unknown+page.length});
   if(!claim)return;
   const results=await Promise.all(page.map(row=>deliver(admin,claim.preview,row)));
   const retry=results.flatMap((r,i)=>r.error_code===429?[i]:[]);
   if(retry.length){
     const seconds=Math.max(1,...retry.map(i=>Number(results[i].parameters?.retry_after)||1));
     if(seconds<=20){
       await sleep(seconds*1000);
       const active=await audience(store,job.cutoff,job.cursor,batchSize);
       await Promise.all(retry.map(async i=>{
         const row=active.find(r=>r.visitor===page[i].visitor);
         if(row)results[i]=await deliver(admin,claim.preview,row);
       }));
     }
   }
   for(const result of results){
     if(result.ok){claim.sent++;claim.unknown--;}
     else if(result.error_code){claim.failed++;claim.unknown--;}
   }
   if(!await saveJob(store,{...claim,until:0}))return;
   if(page.length===batchSize)await sleep(1050);
 }
 // Hand over only an already confirmed job, never user-supplied URLs or IDs.
 if(process.env.VERCEL_ENV==='production'){
   await fetch('https://softech-game-club.vercel.app/api/mobile/booking-start',{
     method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':bookingWebhookKey()},
     body:JSON.stringify({broadcastResume:code}),redirect:'error',signal:AbortSignal.timeout(5000)});
 }
}
export async function resumeBroadcast(store,code){
 if(!/^[a-f0-9]{12}$/.test(code))return ok;
 const work=drain(store,code).catch(()=>console.warn('Softech Play broadcast paused. Check /natija.'));
 if(process.env.VERCEL_ENV==='production')waitUntil(work);
 else await work;
 return ok;
}

export async function broadcastCommand(store,message,visitor,now){
 const id=message.from.id,text=message.text?.trim()||'',mid=message.message_id,at=message.date*1000;
 if(message.forward_origin||message.sender_chat||message.via_bot||message.business_connection_id)return ok;
 if(!Number.isSafeInteger(mid)||mid<=0)return ok;
 if(/^\/stop(?:@softechplay_bot)?$/i.test(text)){
   await subscribe(store,visitor,null,at,mid,now);
   return reply(id,'Umumiy xabarlar o‘chirildi. Bron xabarlari saqlanadi. Qayta ulash uchun /start bosing.');
 }
 if(String(id)!==owner()||now-at>ttl)return ok;
 const scope=ownerScope(),previous=await loadJob(store);
 const job=previous.scope===scope?previous:{rev:previous.rev};
 const send=typeof job.code==='string'&&text==='/yubor_'+job.code;
 if(text==='/natija'){
   if(job.state==='running')await resumeBroadcast(store,job.code);
   const current=job.state==='running'?await loadJob(store):job;
   return reply(id,['running','done'].includes(current.state)?summary(current):'Faol tarqatish yo‘q. Yangi xabar uchun /xabar yuboring.');
 }
 if(mid<=(job.last||0))return ok;
 const begin=/^\/(?:xabar|broadcast)(?:@softechplay_bot)?$/i.test(text);
 if(job.state==='running')return begin||text==='/bekor'?reply(id,'Tarqatish boshlandi. Holatini /natija orqali kuzating.'):ok;
 if(begin){
   const count=await audience(store,now);
   const saved=await saveJob(store,{rev:job.rev,scope,last:mid,state:'draft',expires:now+ttl});
   return saved?reply(id,'📣 Yangi xabar · '+count+' ta oluvchi\nMatn, bitta rasm yoki video yuboring. Izoh ham saqlanadi. Avval nusxasini faqat siz ko‘rasiz.\nBekor qilish uchun /bekor'):ok;
 }
 if(!['draft','ready'].includes(job.state))return ok;
 if(text==='/bekor'){
   return await saveJob(store,{rev:job.rev,scope,last:mid,state:'cancelled'})?reply(id,'Bekor qilindi. Hech kimga yuborilmadi.'):ok;
 }
 if(now>=job.expires)return reply(id,'Tasdiqlash muddati tugadi. /xabar bilan qayta boshlang.');
 if(job.state==='ready'){
   if(!send)return reply(id,'Yuborilmadi. Nusxa ostidagi tasdiqlash buyrug‘ini bosing yoki /bekor yuboring.');
   const current=await saveJob(store,{...job,state:'running',last:mid,until:0,cursor:'',sent:0,failed:0,unknown:0});
   if(!current)return ok;
   await resumeBroadcast(store,job.code);
   return reply(id,'Tarqatish boshlandi. Natijani /natija orqali tekshiring.');
 }
 if(text.startsWith('/')||message.media_group_id||message.has_protected_content||
    !(text||message.photo?.length||message.video))return reply(id,'Matn, alohida rasm yoki bitta video yuboring. Albom uchun har birini alohida yuboring.');
 const total=await audience(store,now);
 if(!total)return reply(id,'Hozircha xabar oluvchilar yo‘q. Foydalanuvchilar /start bosgach qayta urinib ko‘ring.');
 const preview=await copy(id,id,mid);
 if(!preview.ok||!Number.isSafeInteger(preview.result?.message_id))return reply(id,'Nusxa olinmadi. Xabarni qayta yuboring yoki /bekor bosing.');
 const code=crypto.randomBytes(6).toString('hex');
 const ready=await saveJob(store,{...job,state:'ready',last:mid,preview:preview.result.message_id,total,cutoff:now,code,expires:now+ttl});
 return ready?reply(id,'Yuqoridagi xabarni '+total+' kishiga yuborasizmi?\n15 daqiqa ichida tasdiqlang. Nusxani o‘chirmang.\n\n✅ /yubor_'+code+'\n❌ /bekor'):ok;
}
