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
   try{
     const r=await fetcher('https://api.telegram.org/bot'+token+'/'+method,{
       method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
       signal:AbortSignal.timeout(8000),redirect:'error'});
     const data=await r.json();
     if(r.ok&&data.ok)return data.result;
   }catch{}
   throw Error('Booking bot failed at '+method+'.');
 }
 const info=await api('getMe');
 if(!info?.is_bot||info.username?.toLowerCase()!==botName)throw Error('Booking bot username mismatch.');
 const webhook=await api('getWebhookInfo');
 if(webhook.url&&webhook.url!==target)throw Error('Existing booking webhook was left unchanged.');
 const menu=await api('getChatMenuButton');
 if(menu.type==='web_app'&&menu.web_app?.url!==appUrl())throw Error('Existing Mini App was left unchanged.');
 await api('setWebhook',{url:target,secret_token:secret,allowed_updates:['message'],drop_pending_updates:false});
 if(menu.type!=='web_app')await api('setChatMenuButton',{menu_button:{type:'web_app',text:'Bron qilish',web_app:{url:appUrl()}}});
 if((await api('getWebhookInfo')).url!==target||(await api('getChatMenuButton')).web_app?.url!==appUrl())
   throw Error('Booking bot configuration was not confirmed.');
 return 'verified';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log('Softech Play menu and webhook:',await configureBookingBot());}
 catch(e){console.error(e.message);process.exitCode=1;}
}
