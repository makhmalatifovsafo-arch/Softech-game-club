import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=name=>fs.readFileSync('NetCafeServer/public/'+name,'utf8');
const source=read('app.js');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage({viewport:{width:1024,height:768}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4500);
  const order={id:37,sessionStatus:'ACTIVE',pcNumber:5,method:'CASH',total:25000,fulfillment:'NEW',
    payment:'PENDING_AT_CHECKOUT',createdAt:'2026-12-16 11:12:00',note:'Sovuq bo‘lsin',
    lines:[{quantity:2,name:'Cola',total:16000},{quantity:1,name:'Chips',total:9000}]};
  let rows=[order],calls=[];
  await page.route('http://fixture/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<body style="background:#101421;color:white"><button id="openOrderQueue">Buyurtmalar <span id="orderQueueCount"></span></button></body>'});
    if(req.headers().authorization!=='Bearer local')return route.fulfill({status:401,json:{}});
    if(req.method()==='GET')return route.fulfill({json:{orders:rows}});
    const action=url.pathname.split('/').at(-1),body=req.postDataJSON();
    calls.push(action);
    if(action==='reject'){assert.ok(body.reason);rows=[];}
    else if(action==='pay'){assert.equal(body.paymentMethod,'CASH');rows=[];}
    else order.fulfillment={confirm:'ACCEPTED',dispatch:'ON_WAY',deliver:'DELIVERED'}[action];
    return route.fulfill({json:{success:true}});
  });
  await page.goto('http://fixture/');
  await page.addStyleTag({content:read('order-queue.css')});
  await page.addScriptTag({content:"let authToken='local',chimes=0;function playBarOrderChime(){chimes++;}"});
  await page.addScriptTag({content:read('order-queue.js')});
  const first=page.locator('.orderAlerts .orderCard');
  await first.waitFor();assert.match(await first.innerText(),/PC-05/);
  assert.match(await first.innerText(),/Sovuq bo‘lsin/);
  await page.evaluate(()=>refreshOrderQueue());assert.equal(await page.evaluate(()=>chimes),1);
  await page.click('.dismiss');await page.evaluate(()=>refreshOrderQueue());
  assert.equal(await first.count(),0);
  await page.click('#openOrderQueue');
  fs.mkdirSync('.test-output',{recursive:true});
  await page.locator('.orderPanel').screenshot({path:'.test-output/bar-queue.png'});
  const click=async text=>page.getByRole('button',{name:text,exact:true}).click();
  await click('Qabul qilish');await click('Yetkazishga berish');await click('Yetkazildi');
  await page.getByText('To‘lanmagan',{exact:false}).waitFor();
  page.once('dialog',dialog=>dialog.dismiss());await click('Pul olindi');
  assert.deepEqual(calls,['confirm','dispatch','deliver']);
  page.once('dialog',dialog=>dialog.accept());await click('Pul olindi');
  await page.getByText('Hozir navbatda buyurtma yo‘q.').waitFor();
  assert.deepEqual(calls,['confirm','dispatch','deliver','pay']);
  await click('Yopish');
  rows=[{...order,id:38,fulfillment:'NEW',note:'<b>oddiy matn</b>',sessionStatus:'COMPLETED'}];
  await page.evaluate(()=>refreshOrderQueue());await first.waitFor();
  assert.equal(await page.locator('.orderNote b').count(),0);
  assert.equal(await page.getByText('Qabul qilish').count(),0);
  page.once('dialog',d=>d.accept('Tugagan'));await click('Rad etish');
  await first.waitFor({state:'hidden'});assert.equal(calls.at(-1),'reject');
  await page.addScriptTag({content:source.slice(source.indexOf('function escapeHtml('),source.indexOf('async function loadAuditHistory('))+
    source.slice(source.indexOf('function historyMatchesCategory('),source.indexOf('function selectHistoryCard('))});
  const history=await page.evaluate(()=>{
    const details={pcNumber:'PC-05',orderId:37,items:['Cola × 2','Chips × 1'],reason:'<i>Tugagan</i>',totalAmount:25000};
    const row={eventType:'BAR_ORDER_REJECTED',details,actorUsername:'Kassir'};
    const event=formatAuditLogEvent(row);
    const booking={eventType:'BOOKING_FUNDS_APPLY',details:{bookingId:20,amount:10000,channel:'CARD'}};
    return [event.narrative,event.badgeText,historyMatchesCategory(row,'CANCELLED'),historyMatchesCategory(row,'BAR'),
      historyMatchesCategory(booking,'BOOKINGS'),formatAuditLogEvent(booking).narrative];
  });
  assert.match(history[0],/Cola × 2.*&lt;i&gt;Tugagan.*Kassir/);
  assert.deepEqual(history.slice(1,5),['Rad etildi',true,true,true]);
  assert.match(history[5],/Bron #20.*Karta/);
  assert.deepEqual(errors,[]);
  console.log('PASS queue popup, reopen, payment, delivery, rejection, expired session, safe history and booking filters');
}finally{await browser.close();}
