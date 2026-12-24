import {appUrl} from './bookingSetup.js';
import {playerKey} from './playerDirectory.js';
const decisions={
  APPROVED:'✅ Bron tasdiqlandi',REJECTED:'Klub pul tushganini tasdiqlamadi',
  RETURNED:'Klub pulni qaytarganini bildirdi',UPDATED:'Bron holati o‘zgardi'
};
const clean=(value,max)=>String(value||'').replace(/[\p{C}\s]+/gu,' ').trim().slice(0,max);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const time=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tashkent',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
// Delivery is independent from a reservation's transaction. Acknowledgements
// mean Telegram accepted the message, not that the recipient has read it.
export async function sendBookingNotice(club,n,fetcher=fetch){
  const token=process.env.SOFTECH_BOOKING_BOT_TOKEN,base=appUrl();
  if(!token||!n||!positive(Number(club.id))||!(/^[1-9]\d{0,16}$/).test(n.chat))return;
  try{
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
