import {businessAccess} from './subscriptionPlans.js';
import {appUrl} from './bookingSetup.js';
import {playerKey} from './playerDirectory.js';
const decisions={
  APPROVED:'✅ Bron tasdiqlandi',REJECTED:'Klub pul tushganini tasdiqlamadi',
  RETURNED:'Klub pulni qaytarganini bildirdi',UPDATED:'Bron holati o‘zgardi'
};
const clean=(value,max)=>String(value||'').replace(/[\p{C}\s]+/gu,' ').trim().slice(0,max);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const time=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tashkent',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function ownerText(title,n){
  const d=n.data;
  if(!d||!positive(n.created)||!/^owner-[1-9]\d*$/.test(n.id))return;
  const sum=v=>Number(v).toLocaleString('ru-RU')+' so‘m';
  const pc=positive(d.pcNumber)?'PC-'+String(d.pcNumber).padStart(2,'0'):'';
  const who=clean(d.cashier,48);
  let lines;
  if(n.event==='MAINTENANCE_ON'&&pc)lines=['🛠 '+pc+' kompyuterida texnik xizmat rejimi yoqildi.'];
  if(n.event==='SHIFT_OPEN'&&positive(d.shiftId)&&Number.isFinite(d.startCash)&&d.startCash>=0)
    lines=['🟢 Smena №'+d.shiftId+' ochildi','Kassir · '+who,'Boshlang‘ich naqd · '+sum(d.startCash)];
  if(n.event==='SHIFT_CLOSE'&&positive(d.shiftId)&&[d.endCash,d.expectedCash,d.cashDifference].every(Number.isFinite)){
    const delta=d.cashDifference;
    lines=[(delta?'⚠️ ':'✅ ')+'Smena №'+d.shiftId+' yopildi','Kassir · '+who,
      'Hisob bo‘yicha · '+sum(d.expectedCash),'Sanab topshirildi · '+sum(d.endCash),
      delta===0?'Naqd pul mos':(delta<0?'Kamomad · ':'Ortiqcha · ')+sum(Math.abs(delta))];
  }
  if(n.event==='NO_SHIFT_ALERT'&&positive(d.movementId)&&Number.isFinite(d.amount)&&['CASH','CARD','CLICK','PAYME'].includes(d.channel))
    lines=['⚠️ Smenasiz pul amali №'+d.movementId,'Kassir · '+who,d.channel+' · '+sum(d.amount)];
  if(n.event==='SHIFT_POLICY'&&typeof d.required==='boolean')
    lines=['Majburiy smena '+(d.required?'yoqildi':'o‘chirildi'),'Mas’ul · '+who];
  if(['EXPENSE','COLLECTION'].includes(n.event)&&positive(d.shiftId)&&positive(d.withdrawalId)&&positive(d.amount)&&Number.isFinite(d.expectedCash))
    lines=[(n.event==='EXPENSE'?'Xarajat':'Inkassatsiya')+' №'+d.withdrawalId+' · '+sum(d.amount),
      'Smena №'+d.shiftId+' · '+who,'Kutilgan naqd · '+sum(d.expectedCash)];
  if(n.event==='REFUND_ALERT'&&Number.isFinite(d.amount)&&d.amount>0){
    lines=['⚠️ Qaytimni tekshiring',d.bookingId?'Bron №'+Number(d.bookingId):pc,'Kassir · '+who,
      'Jami qaytim · '+sum(d.amount),d.balanceRefund?'Balansga · '+sum(d.balanceRefund):'',
      d.fast?'Qisqa seansda katta ulush qaytarildi.':'Katta qaytim qayd etildi.'];
  }
  if(n.event==='STOP_ALERT'&&positive(d.count)&&positive(d.window))
    lines=['⚠️ Seanslarni tekshiring',d.window+' daqiqada '+d.count+' ta seans bekor qilindi yoki qaytim bilan erta yopildi.','Oxirgi amal · '+who];
  if(lines)return [title,...lines,time.format(new Date(n.created))+' (Toshkent) · '+n.id.slice(6)].filter(Boolean).join('\n');
}
// Delivery is independent from a reservation's transaction. Acknowledgements
// mean Telegram accepted the message, not that the recipient has read it.
export async function sendBookingNotice(club,n,fetcher=fetch){
  const token=process.env.SOFTECH_BOOKING_BOT_TOKEN,base=appUrl();
  if(!token||!n||!positive(Number(club.id))||!(/^[1-9]\d{0,16}$/).test(n.chat))return;
  try{
    if(n.kind==='owner'){
      // Acknowledge suppressed alerts so they don't clog the outbox.
      if(!businessAccess(club))return n.id;
      if(playerKey(Number(club.id),n.chat,token)!==n.player)return;
      const text=ownerText(clean(club.name,80)+' · №'+club.id,n);
      if(!text)return;
      const response=await fetcher('https://api.telegram.org/bot'+token+'/sendMessage',{
        method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(3500),redirect:'error',
        body:JSON.stringify({chat_id:n.chat,text,link_preview_options:{is_disabled:true}})});
      if(response.ok&&(await response.json()).ok)return n.id;
      return;
    }
    if(!base)return;
    const url=new URL(base);
    if(url.protocol!=='https:')return;
    let text,label;
    const title=clean(club.name,80)+' · №'+club.id;
    const extra=typeof n.id==='string'&&/^delivery-[1-9]\d*$/.test(n.id);
    if(extra&&n.kind==='test'){
      url.searchParams.set('review',String(club.id));
      label='To‘lovlar navbati';
      text=title+'\nSinov xabari. Telegram orqali bron to‘lovlari haqidagi xabarlarni shu yerda olasiz. Pul yuborish kerak emas.';
    }else{
      if(!positive(n.request)||!positive(n.deposit))return;
      const pcs=Array.isArray(n.pcs)&&n.pcs.length&&n.pcs.length<=100&&n.pcs.every(positive)?n.pcs:[n.pc];
      if(!pcs.every(positive))return;
      const desks=pcs.map(pc=>'PC-'+String(pc).padStart(2,'0')).join(', ');
      const when=time.format(new Date(n.starts))+(n.vip?' dan · VIP Postpaid':' – '+time.format(new Date(n.ends)))+' (Toshkent)';
      const amount=n.deposit.toLocaleString('ru-RU')+' so‘m';
      if(extra&&n.kind==='decision'){
        if(!Object.hasOwn(decisions,n.decision)||playerKey(Number(club.id),n.chat,token)!==n.player)return;
        label='Bronlarim';
        url.searchParams.set('history',String(club.id));
        const confirmed=n.decision==='APPROVED';
        text=[decisions[n.decision],title,'So‘rov №'+n.request+(confirmed&&positive(n.booking)?' · Bron №'+n.booking:''),
          desks,when,'Depozit · '+amount,
          clean(n.address,160),/^\+998\d{9}$/.test(n.contact)?n.contact:'',
          confirmed?'Tasdiqlangan paytdagi ma’lumot. O‘zgarishlarni «Bronlarim»da tekshiring.':
          'Pulni qayta yubormang. Tafsilotlarni klubdan aniqlang.'].filter(Boolean).join('\n');
      }else{
        if(!positive(n.id)||!positive(n.pc)||!/^\d{4}$/.test(n.sender))return;
        url.searchParams.set('review',String(club.id));
        url.searchParams.set('request',String(n.request));
        label='To‘lovni tekshirish';
        text=[title+' · So‘rov №'+n.request,desks,when,
          'Mijoz '+amount+' o‘tkazganini bildirdi. Karta •••• '+n.sender,
          'Pul tushganini bankdan tekshiring. Bron hali tasdiqlanmadi.'].join('\n');
      }
    }
    const response=await fetcher('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(3500),redirect:'error',
      body:JSON.stringify({chat_id:n.chat,text,link_preview_options:{is_disabled:true},
        reply_markup:{inline_keyboard:[[{text:label,web_app:{url:url.href}}]]}})});
    if(response.ok&&(await response.json()).ok)return n.id;
  }catch{} // Never log the URL containing the bot token.
}
