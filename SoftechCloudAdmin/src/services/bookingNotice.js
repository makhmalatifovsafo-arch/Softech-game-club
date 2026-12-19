import {appUrl} from './bookingSetup.js';
// Telegram delivery is best-effort. The cashier keeps undelivered requests.
export async function sendBookingNotice(club,n,fetcher=fetch){
  const token=process.env.SOFTECH_BOOKING_BOT_TOKEN;
  const base=appUrl();
  if(!token||!base||!n||!Number.isSafeInteger(n.id)||!Number.isSafeInteger(n.request)||!Number.isSafeInteger(n.deposit)||
    !Number.isSafeInteger(n.pc)||!/^\d{4}$/.test(n.sender)||!/^\d{1,17}$/.test(n.chat))return;
  try{
    const url=new URL(base);
    if(url.protocol!=='https:')return;
    url.searchParams.set('review',String(club.id));
    url.searchParams.set('request',String(n.request));
    const time=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tashkent',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const pcs=Array.isArray(n.pcs)&&n.pcs.length&&n.pcs.length<=100&&n.pcs.every(Number.isSafeInteger)?n.pcs:[n.pc];
    const text=[club.name+' · Bron №'+n.request+' · '+pcs.map(pc=>'PC-'+pc).join(', '),
      time.format(new Date(n.starts))+(n.vip?' dan · VIP Postpaid':' – '+time.format(new Date(n.ends)))+' (Toshkent)',
      'Mijoz '+n.deposit.toLocaleString('ru-RU')+' so‘m o‘tkazganini bildirdi. Karta •••• '+n.sender,
      'Pul tushganini bankdan tekshiring. Bron hali tasdiqlanmadi.'].join('\n');
    const response=await fetcher('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(3500),
      body:JSON.stringify({chat_id:n.chat,text,reply_markup:{inline_keyboard:[[{text:'To‘lovni tekshirish',web_app:{url:url.href}}]]}})});
    if(response.ok&&(await response.json()).ok)return n.id;
  }catch{} // Never log the URL containing the bot token.
}
