import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {configureBookingBot,bookingWebhookKey,botName,appUrl} from '../src/services/bookingSetup.js';
import {bookingStart} from '../src/services/bookingAudience.js';
import {DatabaseSync} from 'node:sqlite';

test('production menu binds only to Softech Play, preserves pending updates and other webhooks',async()=>{
  const env=process.env;
  delete env.SOFTECH_BOOKING_WEBHOOK_SECRET;
  delete env.SOFTECH_BOOKING_APP_URL;
  env.SOFTECH_BOOKING_BOT_TOKEN=randomUUID();
  env.VERCEL_ENV='preview';
  let username='wrong',webhook='',menu={type:'default'};
  const writes=[];
  let delayed=1;
  const fake=async(url,options)=>{
    const name=url.split('/').at(-1),payload=JSON.parse(options.body);
    if(name.startsWith('set'))writes.push(name);
    if(name==='setChatMenuButton')menu=payload.menu_button;
    if(name==='setWebhook'){
      assert.equal(payload.drop_pending_updates,false);
      assert.equal(payload.secret_token,bookingWebhookKey());
      assert.notEqual(payload.secret_token,env.SOFTECH_BOOKING_BOT_TOKEN);
      webhook=payload.url;
    }
    if(name==='getChatMenuButton'&&menu.type==='web_app'&&delayed-->0)
      return {ok:true,json:async()=>({ok:true,result:{type:'default'}})};
    const result={getMe:{username,is_bot:true},getWebhookInfo:{url:webhook},getChatMenuButton:menu}[name]??true;
    return {ok:true,json:async()=>({ok:true,result})};
  };
  assert.equal(await configureBookingBot(fake),'disabled');
  env.VERCEL_ENV='production';
  await assert.rejects(configureBookingBot(fake),/username/);
  username=botName;webhook='https://other.invalid/hook';
  await assert.rejects(configureBookingBot(fake),/unchanged/);
  assert.deepEqual(writes,[]);
  webhook='';
  assert.equal(await configureBookingBot(fake),'verified');
  assert.deepEqual(writes,['setWebhook','setChatMenuButton']);
  assert.equal(menu.web_app.url,appUrl());
  assert.equal(delayed,-1);
  assert.equal(webhook,'https://softech-game-club.vercel.app/api/mobile/booking-start');
  await assert.rejects(configureBookingBot(async url=>{throw Error(url);}),error=>!error.message.includes(env.SOFTECH_BOOKING_BOT_TOKEN));
  writes.length=0;
  let throttled=true;
  assert.equal(await configureBookingBot(async(url,opts)=>{
    if(url.endsWith('/getChatMenuButton')&&throttled){
      throttled=false;
      return {status:429,ok:false,json:async()=>({error_code:429,parameters:{retry_after:1}})};
    }
    return fake(url,opts);
  }),'verified');
  assert.equal(throttled,false);
  assert.deepEqual(writes,['setWebhook']);
  let attempted=0;
  await assert.rejects(configureBookingBot(async(url,opts)=>{
    if(url.endsWith('/setWebhook')){attempted++;throw Error(url);}
    return fake(url,opts);
  }),/^Error: Booking bot failed at setWebhook \(network\)\.$/);
  assert.equal(attempted,1);
  let denied=0;
  await assert.rejects(configureBookingBot(async()=>{
    denied++;return {ok:false,status:401,json:async()=>({error_code:401})};
  }),/getMe \(401\)/);
  assert.equal(denied,1);
  const db=new DatabaseSync(':memory:');
  try{
    const answer=await bookingStart({db},bookingWebhookKey(),{message:{text:'/start',from:{id:17},date:Math.floor(Date.now()/1000),chat:{type:'private',id:17}}});
    assert.equal(answer.chat_id,17);assert.equal(answer.reply_markup.inline_keyboard[0][0].web_app.url,appUrl());
  }finally{db.close();}
});
