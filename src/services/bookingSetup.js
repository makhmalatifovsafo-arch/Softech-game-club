import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';

const origin='https://softech-game-club.vercel.app';
export const botName='softechplay_bot';
export const appUrl=()=>process.env.SOFTECH_BOOKING_APP_URL||origin+'/play/';
export function bookingWebhookKey(){
 const token=process.env.SOFTECH_BOOKING_BOT_TOKEN;
 return process.env.SOFTECH_BOOKING_WEBHOOK_SECRET||
   (token?crypto.createHmac('sha256',token).update('softech-booking-webhook-v1').digest('hex'):'');
}

// This is a deployment task, never an HTTP endpoint. Never print the token,
// the webhook secret, Telegram user data, request URLs or raw provider errors.
export async function configureBookingBot(fetcher=fetch){
 if(process.env.VERCEL_ENV!=='production'||!process.env.SOFTECH_BOOKING_BOT_TOKEN)return 'disabled';
 const token=process.env.SOFTECH_BOOKING_BOT_TOKEN;
 if(token===process.env.TELEGRAM_BOT_TOKEN)throw Error('Use a separate booking bot.');
 const target=origin+'/api/mobile/booking-start';
 const secret=bookingWebhookKey();
 if(!/^[A-Za-z0-9_-]{32,256}$/.test(secret)||appUrl()!==origin+'/play/')throw Error('Check booking app URL and webhook configuration.');
 async function api(method,body={}){
   // Telegram can throttle reads even during initial discovery. Never replay
   // a write whose result is unknown. Only log a numeric status, never the URL.
   const reads=method.startsWith('get');
   let status=0;
   for(let attempt=0;attempt<(reads?4:1);attempt++){
     let delay=[1000,2500,5000][attempt];
     status=0;
     try{
       const r=await fetcher('https://api.telegram.org/bot'+token+'/'+method,{
         method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
         signal:AbortSignal.timeout(8000),redirect:'error'});
       status=Number(r.status)||0;
       const data=await r.json();
       if(r.ok&&data.ok)return data.result;
       status=Number(data.error_code)||status;
       const retry=Number(data.parameters?.retry_after);
       if(status===429&&retry>0){
         if(retry>30)break;
         delay=Math.max(delay,retry*1000);
       }
     }catch{}
     if(!reads||attempt===3||(status>=400&&status<500&&status!==429&&status!==408))break;
     await new Promise(resolve=>setTimeout(resolve,delay));
   }
   throw Error('Booking bot failed at '+method+' ('+(status||'network')+').');
 }
 const info=await api('getMe');
 if(!info?.is_bot||info.username?.toLowerCase()!==botName)throw Error('Booking bot username mismatch.');
 if(info.has_main_web_app!==true)
   console.warn('Direct QR links need Main Mini App enabled in @BotFather for @softechplay_bot. Verify its URL before printing posters.');
 const matches=(actual,expected)=>{
   try{
     const a=new URL(actual),b=new URL(expected);
     return a.origin===b.origin&&!a.username&&!a.password&&!a.search&&!a.hash&&
       a.pathname.replace(/\/$/,'')===b.pathname.replace(/\/$/,'');
   }catch{return false;}
 };
 const webhook=await api('getWebhookInfo');
 if(webhook.url&&!matches(webhook.url,target))throw Error('Existing booking webhook was left unchanged.');
 const menu=await api('getChatMenuButton');
 if(menu.type==='web_app'&&!matches(menu.web_app?.url,appUrl()))throw Error('Existing Mini App was left unchanged.');
 if(await api('setWebhook',{url:target,secret_token:secret,allowed_updates:['message'],drop_pending_updates:false})!==true)
   throw Error('Telegram did not accept the booking webhook.');
 if(menu.type!=='web_app'&&await api('setChatMenuButton',{menu_button:{type:'web_app',text:'Bron qilish',web_app:{url:appUrl()}}})!==true)
   throw Error('Telegram did not accept the booking menu.');
 // Telegram may acknowledge a write before the default menu is readable.
 // Retry reads only. Do not drop updates or write the menu in a loop.
 let hookReady=false,menuReady=false;
 for(const pause of [0,800,1800,3500,6000]){
   if(pause)await new Promise(resolve=>setTimeout(resolve,pause));
   const hook=await api('getWebhookInfo');
   const current=await api('getChatMenuButton');
   hookReady=matches(hook.url,target);
   menuReady=current.type==='web_app'&&matches(current.web_app?.url,appUrl());
   if(hookReady&&menuReady)break;
 }
 if(!hookReady)throw Error('Booking webhook verification failed after retries.');
 if(!menuReady)throw Error('Booking menu verification failed after retries.');
 return 'verified';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log('Softech Play menu and webhook:',await configureBookingBot());}
 catch(e){console.error(e.message);process.exitCode=1;}
}
