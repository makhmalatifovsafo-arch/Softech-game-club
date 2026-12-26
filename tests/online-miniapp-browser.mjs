import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import {fixture,publish,owner,initData} from './online-fixture.mjs';
import {handleMobileRoute} from '../src/services/mobileRelay.js';
import {MobileAgent} from '../NetCafeServer/src/services/mobileAgent.js';
import {onlineQueue,onlineSettings} from '../NetCafeServer/src/services/onlineBooking.js';
import {reviewOnlineBooking} from '../NetCafeServer/src/services/bookingFoundation.js';
import {bookingStats} from '../src/services/bookingAudience.js';
import {bookingStaff,pairCashier,handleBookingBot,nextBookingAlert,acknowledgeBookingAlert} from '../NetCafeServer/src/services/bookingBot.js';

process.env.SOFTECH_LIVE_NOTIFY_URL='';
process.env.SOFTECH_BOOKING_BOT_TOKEN=crypto.randomUUID();
process.env.SOFTECH_BOOKING_APP_URL='https://example.invalid/play/';
// Run the full cashier -> authenticated agent -> cloud -> acknowledgement
// pipeline. Intercept only the final HTTP call in this isolated test process.
const messages=[],realFetch=globalThis.fetch;
let allowTest=false;
globalThis.fetch=async(url,options)=>{
 const target=new URL(url);
 if(target.hostname==='127.0.0.1')return realFetch(url,options);
 if(target.hostname!=='api.telegram.org'||!target.pathname.endsWith('/sendMessage'))throw Error('External call blocked');
 messages.push(JSON.parse(options.body));return Response.json({ok:true});
};
process.env.SOFTECH_CLOUD_KEY=crypto.randomUUID();
const local=fixture(),db=new DatabaseSync(':memory:');
db.exec(`CREATE TABLE clubs(id INTEGER PRIMARY KEY,name TEXT,city TEXT,status TEXT,license_expires_at TEXT,hardware_fingerprint TEXT);
 INSERT INTO clubs VALUES(1,'Arena One','Toshkent','ACTIVE','2099-01-01','demo'),
 (2,'Pixel Club','Samarqand','ACTIVE','2099-01-01','two'),
 (3,'Nova Gaming','Toshkent','ACTIVE','2099-01-01','three'),
 (4,'Closed','Toshkent','BLOCKED','2099-01-01','four')`);
for(let n=3;n<=12;n++)local.prepare('INSERT INTO computers(id,club_id,pc_number,name) VALUES(?,1,?,?)').run('pc-'+n,n,'PC-'+n);
publish(local);
for(let i=3;i<=10;i++)local.prepare('INSERT INTO grid_layout(club_id,computer_id,grid_x,grid_y,is_visible) VALUES(1,?,?,2,1)').run(i,i);
const payload={clubId:1,status:'ACTIVE',expiresAt:'2099-01-01',hardwareFingerprint:'demo'};
const signedLicense={payload,signature:crypto.createHmac('sha256',process.env.SOFTECH_CLOUD_KEY).update(JSON.stringify(payload)).digest('hex')};
const server=http.createServer(async(req,res)=>{
 try{
   if(await handleMobileRoute(req,res,{db}))return;
   const path=req.url.split('?')[0];
   if(path==='/cash')return res.end('<div id="onlineBooking"></div><span id="onlineCount"></span><script>let authToken="test"</script><script src="/cash.js"></script>');
   if(path==='/api/bookings/online'){
     assert.equal(req.headers.authorization,'Bearer test');
     let raw='';for await(const chunk of req)raw+=chunk;
     const input=raw&&JSON.parse(raw);
     return res.end(JSON.stringify(!input?onlineQueue(local,1,Date.now(),owner):input.action==='pair'?pairCashier(local,owner,'pair'):reviewOnlineBooking(local,owner,input,Date.now(),()=>20000).body));
   }
   if(path==='/analytics')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
     <script src="/tailwind.js"></script><link rel="stylesheet" href="/layout.css">
     <body style="background:#080e19;padding:14px"><main id="dashboardContent"></main>
     <script type="module">import {initAnalyticsView} from '/analytics.js';initAnalyticsView();</script>`);
   if(path==='/api/analytics/platform')return res.end(JSON.stringify({success:true,summary:{}}));
   if(path==='/api/analytics/booking-bot')return res.end(JSON.stringify(await bookingStats({db},new URL(req.url,base).searchParams.get('days'))));
   const filename={'/analytics.js':'public/views/analytics.js','/tailwind.js':'public/vendor/tailwind-3.4.17.js','/layout.css':'public/layout.css','/cash.js':'NetCafeServer/public/online-booking.js','/play/':'public/play/index.html',
    '/play/app.js':'public/play/app.js','/play/seat-plan.js':'public/play/seat-plan.js','/play/app.css':'public/play/app.css','/play/pad.svg':'public/play/pad.svg',
    '/mobile/crypto.js':'public/mobile/crypto.js'}[path];
   if(!filename){res.writeHead(404);res.end();return;}
   res.setHeader('Content-Type',({html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'})[filename.split('.').pop()]+'; charset=utf-8');
   res.end(fs.readFileSync(filename));
 }catch(e){console.error(e.message);res.writeHead(500);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const agent=new MobileAgent({db:local,getLicense:()=>signedLicense,getCloudUrl:()=>base,isOperational:()=>true,
 nextBookingAlert:()=>allowTest?nextBookingAlert(local):undefined,
 acknowledgeBookingAlert:id=>acknowledgeBookingAlert(local,id),
 fetcher:fetch,bookingStaff:()=>bookingStaff(local),onlineBooking:()=>onlineSettings(local,1).accepting,
 playerBooking:(identity,body)=>handleBookingBot(local,identity,body,{price:()=>15000,vipRate:()=>20000})});
let timer,browser;
const errors=[];
async function page(id,url,startParam){
 const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 p.setDefaultTimeout(7000);
 p.on('dialog',d=>d.accept());
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
 await p.route('**/*',route=>{
   const u=route.request().url();
   if(u.startsWith(base+'/'))return route.continue();
   if(!u.startsWith('https://telegram.org/js/'))return route.abort();
   if(!id)return route.fulfill({contentType:'text/javascript',body:''});
   return route.fulfill({contentType:'text/javascript',body:`window.Telegram={WebApp:{initData:${JSON.stringify(initData(id,process.env.SOFTECH_BOOKING_BOT_TOKEN,Date.now(),startParam))},ready(){},expand(){}}}`});
 });
 await p.goto(base+url);return p;
}
async function shot(page,file){
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:'.test-output/'+file+'.png'});
}


try{
 await agent.tick();
 assert.equal((await (await fetch(base+'/api/mobile/clubs')).json()).clubs.length,1);
 for(const id of [2,3,4])db.prepare('INSERT INTO mobile_agents SELECT ?,public_key,last_seen FROM mobile_agents WHERE club_id=1').run(id);
 timer=setInterval(()=>agent.tick(),150);
 browser=await chromium.launch({channel:'msedge',headless:true});
 fs.mkdirSync('.test-output',{recursive:true});
 const guest=await page(0,'/play/');
 await guest.locator('a.open-bot').waitFor();
 assert.equal(await guest.locator('a.open-bot').getAttribute('href'),'https://t.me/softechplay_bot');
 await guest.goto(base+'/play/?club=22');
 assert.equal(await guest.locator('a.open-bot').getAttribute('href'),'https://t.me/softechplay_bot?startapp=club_22');
 await guest.close();
 const cash=await page(1,'/cash');
 await cash.click('summary');await cash.click('[data-act=pair]');
 await cash.getByText(/Bir martalik kod/).waitFor();
 const code=(await cash.innerText('[role=status]')).match(/[0-9A-F]{16}/)[0];
 const staff=await page(123,'/play/');
 await staff.click('[data-do=profile]');await staff.click('summary');
 await staff.fill('#linkStaff [name=club]','1');await staff.fill('[name=code]',code);
 await staff.click('#linkStaff button');await staff.getByText('Navbat bo‘sh').waitFor();
 assert.equal(onlineSettings(local,1).accepting,false);
 allowTest=true;
 for(let i=0;i<40&&!onlineSettings(local,1).accepting;i++)await new Promise(resolve=>setTimeout(resolve,100));
 assert.equal(onlineSettings(local,1).accepting,true);
 assert.equal(messages[0].chat_id,'123');
 assert.match(messages[0].text,/Sinov xabari/);
 await cash.click('[data-act=refresh]');
 await cash.getByText(/Sizning Telegram hisobingiz tasdiqlangan/).waitFor();
 await staff.reload();
 await staff.click('[data-do=profile]');
 await staff.getByText('№1 · Klub egasi · To‘lovlar').waitFor();
 await shot(staff,'staff-profile');
 await staff.click('[data-do=manage]');
 await staff.getByText('Navbat bo‘sh').waitFor();
 const qr=await page(555,'/play/?club=1');
 await qr.waitForSelector('[data-do=seat]');
 assert.match(await qr.innerText('#app'),/Arena One/);
 await qr.goto(base+'/play/?tgWebAppStartParam=club_1');
 await qr.waitForSelector('[data-do=seat]');
 await qr.click('[data-do=clubs]');
 await qr.waitForSelector('[data-do=club]');
 const launch=await page(555,'/play/?tgWebAppStartParam=club_4','club_1');
 await launch.waitForSelector('[data-do=seat]');
 assert.match(await launch.innerText('#app'),/Arena One/);
 await launch.close();
 for(const bad of ['tgWebAppStartParam=club_0','tgWebAppStartParam=club_1%26review%3D2','club=1&club=2','club=9007199254740992']){
   await qr.goto(base+'/play/?'+bad);
   await qr.getByText('Klub havolasi yaroqsiz').waitFor();
   assert.equal(await qr.locator('[data-do=seat]').count(),0);
 }
 await qr.goto(base+'/play/?club=4');
 await qr.getByText(/№4 klub hozir/).waitFor();
 assert.equal(await qr.locator('[data-do=seat]').count(),0);
 assert.equal(await qr.locator('[data-do=club][data-id="4"]').count(),0);
 assert.equal(await qr.locator('[data-do=club]').count(),0);
 await qr.click('[data-do=qr-retry]');
 await qr.getByText(/№4 klub hozir/).waitFor();
 await qr.click('[data-do=clubs]');
 await qr.waitForSelector('[data-do=club]');
 await qr.close();
 console.log('PASS QR opens only a listed club and never selects a substitute.');
 const p=await page(555,'/play/');
 await p.waitForSelector('[data-do=club]');
 assert.equal(await p.locator('[data-do=club]').count(),3);
 await shot(p,'clubs');
 // Hold one response in transit. Navigation must work without the cashier,
 // and a late reply must never replace the user's next screen.
 let release,firstRead,connectionLookups=0;
 const stalled=new Promise(done=>release=done),seen=new Promise(done=>firstRead=done);
 p.on('request',r=>{if(r.url().includes('/api/mobile/connection?'))connectionLookups++;});
 await p.route('**/api/mobile/result',async route=>{
   firstRead();await stalled;await route.continue().catch(()=>{});
 },{times:1});
 await p.click('[data-do=club][data-id="1"]');
 await p.locator('.waiting').waitFor();
 await seen;
 await p.click('nav [data-do=profile]',{timeout:2000});
 await p.locator('#linkStaff').waitFor({state:'attached'});
 release();
 await p.click('nav [data-do=clubs]');
 await p.click('[data-do=club][data-id="1"]');
 await p.waitForSelector('#duration');
 await p.selectOption('#duration','90');
 await p.selectOption('#duration','120');
 await p.waitForFunction(()=>!document.body.classList.contains('busy'));
 assert.equal(await p.inputValue('#duration'),'120');
 assert.equal(connectionLookups,0);
 await p.click('nav [data-do=clubs]');
 console.log('PASS delayed replies, immediate navigation, latest duration and shared connection key');
 async function order(pc){
   await p.click('[data-do=club][data-id="1"]');
   await p.waitForSelector('[data-do=seat]');
   if(pc==='pc-b'){
     await p.selectOption('#duration','0');
     await p.getByText(/Tugash vaqti ochiq/).waitFor();
     assert.ok(await p.isDisabled('[data-do=seat][data-id=pc-a]'));
     await shot(p,'vip-seats');
   }else await shot(p,'seats');
   await p.click('[data-do=seat][data-id="'+pc+'"]');
   await p.fill('#order [name=name]','Aziz');await p.fill('[name=phone]','+998900000000');
   await p.click('#order button.primary');await p.waitForSelector('#claim');await p.locator('#remaining').getByText(/Qoldi/).waitFor();await shot(p,pc==='pc-b'?'vip-deposit':'deposit');
   await p.fill('#claim input','1234');await p.click('#claim button');
   await p.getByText('Tekshiruvda',{exact:true}).waitFor();
 }
 // A cashier decision removes the pending request from the notification queue.
 // Observe the mock Telegram delivery and its local ACK before approving.
 async function waitForDelivery(check,label){
   const end=Date.now()+8000;
   while(!check()){
     assert.ok(Date.now()<end,'Timed out waiting for '+label);
     await new Promise(resolve=>setTimeout(resolve,40));
   }
 }
 async function reviewLink(id){
   const delivered=local.prepare('SELECT count(*) n FROM online_booking_alerts WHERE request_id=? AND delivered=1');
   await waitForDelivery(()=>delivered.get(id).n===1,'staff notification #'+id);
   const links=messages.filter(m=>m.chat_id==='123'&&m.text.includes('bankdan'))
     .map(m=>new URL(m.reply_markup.inline_keyboard[0][0].web_app.url))
     .filter(url=>url.searchParams.get('request')===String(id));
   assert.equal(links.length,1);
   const [url]=links;
   assert.equal(url.searchParams.get('review'),'1');
   assert.equal(url.pathname,'/play/');
   return base+url.pathname+url.search;
 }
 await order('pc-a');
 await staff.goto(await reviewLink(1));
 await staff.fill('[name=ref]','BANK-111');await shot(staff,'review');
 await staff.click('[value=approve]');await staff.getByText('Navbat bo‘sh').waitFor();
 await p.click('#refresh');await p.getByText('Tasdiqlandi',{exact:true}).waitFor();
 await shot(p,'confirmed');
 await p.click('#home');await order('pc-b');
 await reviewLink(2);
 await cash.click('[data-act=refresh]');
 await cash.getByRole('alert').waitFor();
 await cash.fill('[name=ref]','BANK-222');
 await cash.click('[value=approve]');await cash.getByText(/Bron №2 tasdiqlandi/).waitFor();
 assert.equal(local.prepare("SELECT sum(amount) n FROM booking_funds WHERE channel='CARD'").get().n,20000);
 assert.equal(local.prepare('SELECT is_vip FROM bookings WHERE id=2').get().is_vip,1);
 await p.click('#refresh');await p.getByText('Tasdiqlandi',{exact:true}).waitFor();
 assert.match(await p.innerText('body'),/VIP Postpaid/);
 await p.click('#home');await p.click('[data-do=club][data-id="1"]');
 await p.click('[data-do=seat][data-id="pc-3"]');
 await p.click('[data-do=seat][data-id="pc-4"]');
 assert.equal(await p.locator('#party,[data-do=near]').count(),0);
 await p.waitForSelector('#order');
 assert.equal(await p.locator('[aria-pressed=true]').count(),2);
 await p.click('[data-do=seat][data-id="pc-5"]');
 assert.equal(await p.locator('[aria-pressed=true]').count(),3);
 await p.click('[data-do=unpick][data-id="pc-5"]');
 assert.equal(await p.locator('[aria-pressed=true]').count(),2);
 await p.fill('#order [name=name]','Aziz');await p.fill('[name=phone]','+998900000000');
 await p.click('#order button.primary');await p.waitForSelector('#claim');
 await shot(p,'group-deposit');
 assert.match(await p.innerText('#claim'),/20.000/);
 await p.fill('#claim input','2222');await p.click('#claim button');
 await p.getByText('Tekshiruvda',{exact:true}).waitFor();
 await staff.goto(await reviewLink(3));
 await staff.fill('[name=ref]','BANK-333');
 assert.match(await staff.innerText('[data-review]'),/PC-03/);
 assert.match(await staff.innerText('[data-review]'),/PC-04/);
 let approvalRequests=0;
 staff.on('request',req=>{if(req.url().endsWith('/api/mobile/player'))approvalRequests++;});
 await staff.click('[value=approve]');await staff.getByText('Navbat bo‘sh').waitFor();
 assert.equal(approvalRequests,1,'staff decision and updated queue use one job');
 await p.click('#refresh');await p.getByText('Tasdiqlandi',{exact:true}).waitFor();
 assert.equal(local.prepare("SELECT COUNT(*) n FROM bookings WHERE group_id IS NOT NULL").get().n,2);
 assert.equal(local.prepare("SELECT SUM(amount) n FROM booking_funds WHERE channel='CARD'").get().n,40000);
 const pending=local.prepare('SELECT count(*) n FROM online_booking_delivery');
 await waitForDelivery(()=>pending.get().n===0&&messages.filter(m=>m.chat_id==='555').length>=3,'three customer decisions');
 const customer=messages.filter(m=>m.chat_id==='555'),reviews=messages.filter(m=>m.chat_id==='123'&&m.text.includes('bankdan'));
 assert.equal(reviews.length,3);
 assert.equal(customer.length,3);
 assert.match(customer[2].text,/PC-03, PC-04/);
 assert.equal(local.prepare('SELECT count(*) n FROM online_booking_delivery').get().n,0);
 // Another visited but currently disconnected club must not hide three real orders.
 const member=db.prepare('SELECT visitor FROM booking_membership WHERE club_id=1 AND staff_role IS NULL').get();
 db.prepare('INSERT INTO booking_membership(visitor,club_id,player,last_visit) VALUES(?,2,?,?)')
   .run(member.visitor,'f'.repeat(64),Date.now()+1000);
 db.prepare('UPDATE mobile_agents SET last_seen=? WHERE club_id=2').run(new Date(Date.now()-120000).toISOString());
 const fresh=await page(555,'/play/');
 await fresh.click('nav [data-do=mine]');
 await fresh.waitForSelector('[data-do=ticket]');
 assert.equal(await fresh.locator('[data-do=ticket]').count(),3);
 const audience=await bookingStats({db},30);
 assert.equal(audience.total,2);assert.equal(audience.owners,1);assert.equal(audience.customers,1);
 const analytics=await page(1,'/analytics');
 const card=analytics.locator('#bookingAudience');
 await card.getByText('30 kunda faol').waitFor();
 await analytics.getByText('7 kun',{exact:true}).click();
 await card.getByText('7 kunda faol').waitFor();
 assert.equal(await card.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
 assert.match(await card.innerText(),/Mijozlar\s*1/);
 await card.screenshot({path:'.test-output/telegram-audience.png'});
 clearInterval(timer);
 await new Promise(resolve=>setTimeout(resolve,350));
 db.prepare("UPDATE mobile_agents SET last_seen=? WHERE club_id=1").run(new Date(Date.now()-120000).toISOString());
 await fresh.click('#refresh');
 await fresh.getByText('Bronlar yuklanmadi').waitFor();
 assert.equal(await fresh.getByText(/Oxirgi ma’lumot/).count(),3);
 assert.match(await fresh.innerText('#app'),/Test manzil/);
 assert.equal(await fresh.locator('form').count(),0);
 const saved=await fresh.evaluate(()=>JSON.stringify(localStorage));
 assert.doesNotMatch(saved,/0000000000000000|BANK-333|998900000000|Aziz/);
 await fresh.unroute('**/*');
 await fresh.route('**/*',route=>{
   if(route.request().url().startsWith(base+'/'))return route.continue();
   if(!route.request().url().startsWith('https://telegram.org/js/'))return route.abort();
   return route.fulfill({contentType:'text/javascript',body:`window.Telegram={WebApp:{initData:${JSON.stringify(initData(999,process.env.SOFTECH_BOOKING_BOT_TOKEN))},ready(){},expand(){}}}`});
 });
 await fresh.goto(base+'/play/?history=1');
 await fresh.getByText('Hozircha bron yo‘q').waitFor();
 assert.doesNotMatch(await fresh.innerText('#app'),/Test manzil|PC-03|Oxirgi ma’lumot/);
 console.log('PASS private history on second device, three decision messages, read-only cached bookings during outage');
 // Reuse the isolated test cashier at the printed public ID. No production traffic.
 db.exec("INSERT INTO clubs VALUES(22,'Yangi Game Club','Toshkent','ACTIVE','2099-01-01','demo22')");
 const qrPayload={...payload,clubId:22,hardwareFingerprint:'demo22'};
 const qrLicense={payload:qrPayload,signature:crypto.createHmac('sha256',process.env.SOFTECH_CLOUD_KEY).update(JSON.stringify(qrPayload)).digest('hex')};
 const qrAgent=new MobileAgent({db:local,getLicense:()=>qrLicense,getCloudUrl:()=>base,isOperational:()=>true,
   fetcher:fetch,onlineBooking:()=>onlineSettings(local,1).accepting,
   playerBooking:(identity,body)=>handleBookingBot(local,identity,body,{price:()=>15000,vipRate:()=>20000})});
 const poster=await page(555,'/play/?tgWebAppStartParam=club_22','club_22');
 await poster.getByText(/№22 klub hozir/).waitFor();
 await qrAgent.tick();
 timer=setInterval(()=>qrAgent.tick(),150);
 await poster.click('[data-do=qr-retry]');
 await poster.waitForSelector('[data-do=seat]');
 await poster.reload();
 await poster.waitForSelector('[data-do=seat]');
 assert.equal(await poster.innerText('#app h1'),'Iskaloto');
 assert.match(await poster.innerText('#app'),/№22/);
 assert.equal(await poster.locator('[data-do=club]').count(),0);
 await shot(poster,'qr-iskaloto-local');
 local.exec(`ALTER TABLE grid_layout ADD COLUMN x INTEGER;
 ALTER TABLE grid_layout ADD COLUMN y INTEGER;
 ALTER TABLE zones ADD COLUMN polygon_points TEXT;
 INSERT INTO zones(id,name,x,y,width,height,polygon_points) VALUES(91,'VIP',0,0,360,240,
 '[{"x":0,"y":0},{"x":360,"y":0},{"x":360,"y":120},{"x":240,"y":120},{"x":240,"y":240},{"x":0,"y":240}]'),
 (92,'VIP',0,0,360,240,NULL);
 UPDATE grid_layout SET zone_id=91,x=(computer_id-3)*120,y=0 WHERE computer_id BETWEEN 3 AND 5;
 UPDATE grid_layout SET zone_id=92,x=(computer_id-6)*120,y=0 WHERE computer_id BETWEEN 6 AND 8;`);
 await poster.reload();
 await poster.getByText('VIP · №91',{exact:true}).click();
 assert.equal(await poster.locator('.seat-map button').count(),3);
 assert.equal(await poster.locator('.seat-map polygon').count(),1);
 await poster.click('[data-do=larger]');
 await poster.click('[data-do=list]');assert.equal(await poster.locator('.grid [data-do=seat]').count(),3);
 await poster.click('[data-do=map]');
 await poster.locator('.seat-map').evaluate(el=>el.scrollIntoView({block:'center'}));
 await shot(poster,'vip-floor');
 await poster.getByText('VIP · №92',{exact:true}).click();
 assert.equal(await poster.locator('[data-id=pc-3]').count(),0);
 assert.equal(await poster.locator('#party,[data-do=near]').count(),0);
 const clickSeat=n=>poster.click('[data-do=seat][data-id="pc-'+n+'"]');
 await clickSeat(6);await clickSeat(8);
 assert.equal(await poster.locator('.seat-map [aria-pressed=true]').count(),2);
 await poster.click('[data-do=list]');
 assert.equal(await poster.locator('.grid [aria-pressed=true]').count(),2);
 await clickSeat(8);
 assert.equal(await poster.locator('.grid [aria-pressed=true]').count(),1);
 await clickSeat(7);await poster.click('[data-do=map]');
 await clickSeat(6);await clickSeat(6);
 assert.equal(await poster.locator('.seat-map [aria-pressed=true]').count(),2);
 await poster.locator('.seat-map').evaluate(el=>el.scrollIntoView({block:'center'}));
 await shot(poster,'vip-selected');
 assert.ok(await poster.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 console.log('PASS club_22 poster, offline retry, direct launch and Iskaloto seats');
 assert.deepEqual(errors,[]);
 console.log('OK: directory, encrypted relay, pairing, deposit, cashier and Telegram approvals, manual multi-selection in map and list and one group transfer');
}catch(error){
 for(const ctx of browser?.contexts()||[])for(const p of ctx.pages()){
   if(p.url().includes('/analytics'))console.log((await p.innerText('body')).slice(0,490));
   if(p.url().includes('/play/'))console.log((await p.innerText('body')).slice(-280));
 }
 throw error;
}finally{
 clearInterval(timer);await browser?.close();globalThis.fetch=realFetch;server.close();local.close();db.close();
}
