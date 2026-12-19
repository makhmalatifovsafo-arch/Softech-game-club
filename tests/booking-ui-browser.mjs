import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const html=fs.readFileSync('NetCafeServer/public/index.html','utf8');
function fn(name){let a=html.indexOf('    function '+name+'(');if(a<0)a=html.indexOf('    async function '+name+'(');assert.ok(a>=0,name);return html.slice(a,html.indexOf('\n    }',a)+6);}
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://booking.test/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));await page.goto('http://booking.test/');
 await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,''));
 await page.evaluate(()=>{const booking=document.getElementById('view-bookings'),modal=document.getElementById('startSessionModal');document.body.replaceChildren(booking,modal);booking.classList.remove('hidden');});
 await page.addStyleTag({content:'.hidden{display:none!important}dialog{max-height:95vh;overflow:auto}button{min-height:22px}'});await page.addStyleTag({path:'NetCafeServer/public/booking-ui.css'});
 await page.evaluate(()=>{
  const now=Date.now();window.row={id:1,revision:1,computerRef:'a',customerName:'Booking <test>',startTime:new Date(now-60000).toISOString(),endTime:new Date(now+3600000).toISOString(),noShowAt:new Date(now+540000).toISOString(),status:'CONFIRMED',paymentKind:'CASH',funds:{source:{amount:3000},cashRefundPending:0},computerName:'PC-01'};
  Object.assign(window,{authToken:'test',currentUser:{id:1,clubId:1,role:'administrator',permissions:['session:manage']},computersData:[{id:'a',pcNumber:1,name:'PC-01',currentRate:10000},{id:'b',pcNumber:2,name:'PC-02',currentRate:10000}],currentStartMode:'hours',currentDurationInputUnit:'hours',selectedCustomer:null,targetSelectedPcIds:[],priceCalculationRevision:0,calcDebounceTimer:null,clubSettingsData:{vip_enabled:true},calls:[],showToast:(...x)=>calls.push({toast:x}),fetchData(){},clearMultiSelect(){},updateVipUiState(){},setDurationInputUnit(v){currentDurationInputUnit=v;},setStartQuotePending(){}});
  window.fetch=async(path,options={})=>{const body=options.body?JSON.parse(options.body):null;calls.push({path,body});let data;
   if(path.startsWith('/api/bookings?'))data={bookings:[row],serverNow:Date.now(),page:{date:row.startTime.slice(0,10),offset:0,limit:100,total:1,hasMore:false},timeZone:'Asia/Tashkent'};
   else if(path.endsWith('check-in-preview'))data={price:10000,durationMinutes:60,depositApplied:3000,additionalPayment:7000,quoteRevision:'quote-'+body.mode,isPostpaid:body.mode==='postpaid'};
   else if(path.endsWith('/check-in')){row.status='ACTIVE';data={success:true,requestId:body.requestId};}
   else if(path==='/api/booking-settings'){if(options.method==='PUT'&&window.loseSettingsReply){window.loseSettingsReply=false;throw Error('network');}data={settings:{graceMinutes:10,revision:1,creationEnabled:false}};}
   else if(path==='/api/admin/users')data=[{id:4,username:'Member',role:'client',balance:20000}];
   else if(path==='/api/bookings'&&options.method==='POST'){if(window.loseReply){window.loseReply=false;throw Error('network');}data={success:true,requestId:body.requestId};}
   else throw Error('Unexpected '+path);
   return {ok:true,status:200,json:async()=>data};};
 });
 for(const name of ['openStartModal','setStartMode','calcFromHours','calcFromPrice','calcFromEndTime','calcClientHours','closeModal','handleStartSession'])await page.addScriptTag({content:fn(name)});
 await page.addScriptTag({path:'NetCafeServer/public/booking-moves.js'});await page.addScriptTag({path:'NetCafeServer/public/money-requests.js'});await page.addScriptTag({path:'NetCafeServer/public/booking-ui.js'});
 await page.evaluate(()=>BookingUI.load());
 // Main PC action must not depend on a historical day/filter/page in Booking UI.
 await page.evaluate(async()=>{computersData[0].upcomingBooking={id:1,isCurrent:true};const d=document.getElementById('bookingDate');d.value='2020-01-01';d.dispatchEvent(new Event('change'));await startSessionFromBookingDirect('a');});
 await page.waitForFunction(()=>!document.getElementById('btnSubmitStart').disabled&&document.getElementById('bookingQuote')?.textContent.includes('7'));
 assert.equal(await page.evaluate(()=>currentStartMode),'endtime');assert.match(await page.locator('#bookingQuote').innerText(),/3.*000/);
 await page.locator('#bookingWorkspace').screenshot({path:'.test-output/booking-desktop.png'});
 for(const mode of ['hours','price','postpaid','client','endtime']){await page.evaluate(mode=>{if(mode==='client')selectedCustomer={id:4};setStartMode(mode);},mode);await page.waitForFunction(mode=>calls.some(c=>c.path?.endsWith('check-in-preview')&&c.body.mode===mode),mode);}
 await page.waitForFunction(()=>!document.getElementById('btnSubmitStart').disabled);await page.evaluate(()=>handleStartSession({preventDefault(){}}));
 assert.equal(await page.evaluate(()=>BookingUI.active),false);assert.equal(await page.evaluate(()=>calls.filter(c=>c.path?.endsWith('/check-in')).length),1);
 const started=await page.evaluate(()=>calls.find(c=>c.path?.endsWith('/check-in')).body);assert.equal(started.expectedRevision,1);assert.equal(started.quoteRevision,'quote-endtime');assert.ok(started.requestId);
 // Advance the server clock across reminders without changing the computer clock.
 await page.addScriptTag({path:'NetCafeServer/public/booking-reminders.js'});
 await page.addScriptTag({content:fn('setDurationInputUnit')});
 await page.evaluate(()=>{
   window.originalRow={...row};
   const anchor=new Date();anchor.setHours(16,0,0,0);
   window.remindAt=(offset,extra=[])=>{
     const r={id:1,revision:1,computerName:'PC-05',name:'Azizbek',phone:'+998 90 000 00 00',deposit:15000,
        start:anchor.toISOString(),end:new Date(+anchor+7200000).toISOString(),deadline:new Date(+anchor+600000).toISOString()};
     BookingReminders.sync({now:+anchor+offset*60000,rows:[r,...extra.map(id=>({...r,id,computerName:'PC-0'+id}))]});
   };
   remindAt(-15);
 });
 const reminder=page.locator('#bookingReminders');
 assert.match(await reminder.innerText(),/15 daqiqa/);
 assert.equal(await reminder.locator('[data-action=start]').count(),1);
 await reminder.locator('[data-action=dismiss]').click();
 await page.evaluate(()=>remindAt(-14));assert.ok(await reminder.isHidden());
 await page.evaluate(()=>remindAt(-5));assert.match(await reminder.innerText(),/Erta ochish/);
 await reminder.locator('[data-action=later]').click();assert.ok(await reminder.isHidden());
 await page.evaluate(()=>remindAt(0,[6]));assert.match(await reminder.innerText(),/Bron vaqti keldi/);
 await reminder.locator('[data-action=next]').click();assert.match(await reminder.innerText(),/PC-06/);
 await page.evaluate(()=>remindAt(0));
 await reminder.screenshot({path:'.test-output/cashier-reminder.png'});
 await reminder.locator('[data-action=later]').click();
 await page.evaluate(()=>remindAt(4));assert.ok(await reminder.isHidden());
 await page.evaluate(()=>remindAt(5.1));assert.ok(await reminder.isVisible());
 await reminder.locator('[data-action=cancel]').click();
 await page.locator('#bookingDialog [data-close]').click();
 await page.evaluate(()=>remindAt(10));assert.ok(await reminder.isHidden());
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path?.endsWith('/check-in')).length),1);
 await page.evaluate(()=>{
   const at=Date.now()+23*60000;
   Object.assign(row,{status:'CONFIRMED',startTime:new Date(at).toISOString(),endTime:new Date(at+7200000).toISOString(),
     noShowAt:new Date(at+600000).toISOString(),canCheckInFrom:new Date(at-300000).toISOString()});
   remindAt(-4);
 });
 await reminder.locator('[data-action=start]').click();
 await page.locator('[data-length]').click();
 await page.waitForFunction(()=>currentStartMode==='hours'&&document.getElementById('inputMinutes').value==='120');
 await page.locator('[data-until]').click();
 assert.equal(await page.evaluate(()=>currentStartMode),'endtime');
 await page.evaluate(async()=>{
   closeModal('startSessionModal');BookingReminders.clear();
   Object.assign(row,{vip:true,endTime:null});await startSessionFromBooking(row.id);
 });
 await page.waitForFunction(()=>currentStartMode==='postpaid'&&!document.getElementById('btnSubmitStart').disabled);
 assert.ok(await page.locator('#startTab-hours').isDisabled());
 await page.evaluate(()=>{closeModal('startSessionModal');row=originalRow;});
 assert.ok(await page.locator('#startTab-hours').isEnabled());
 console.log('PASS reminders at 15/5/due, snooze, multiple PCs, cancellation prompt, early choices and VIP mode');
 // Reopening the ordinary modal must not inherit the booking ID or deposit.
 await page.evaluate(()=>{window.calcFromHours=()=>{};openStartModal('b','PC-02');});assert.equal(await page.evaluate(()=>BookingUI.active),false);await page.evaluate(()=>closeModal('startSessionModal'));
 await page.locator('#bookingCreate').click();await page.locator('#bookingDialog [name=customerName]').fill('Test');await page.locator('#bookingDialog [name=kind]').selectOption('CASH');await page.locator('#bookingDialog [name=amount]').fill('4000');
 await page.locator('#bookingDialog [name=computerIds][value=a]').check();await page.evaluate(()=>window.loseReply=true);await page.locator('#bookingDialog [type=submit]').click();await page.waitForFunction(()=>document.querySelector('#bookingDialog [role=alert]').textContent.length>0);await page.locator('#bookingDialog [type=submit]').click();await page.waitForFunction(()=>!document.getElementById('bookingDialog').open);
 const creates=await page.evaluate(()=>calls.filter(c=>c.path==='/api/bookings'&&c.body));assert.equal(creates.length,2);assert.equal(creates[0].body.requestId,creates[1].body.requestId);assert.equal(creates[0].body.payment.amount,4000);
 await page.locator('#bookingSettings').click();assert.equal(await page.locator('#bookingDialog [name=enabled]').inputValue(),'0');
 await page.evaluate(()=>window.loseSettingsReply=true);await page.locator('#bookingDialog [type=submit]').click();await page.waitForFunction(()=>document.querySelector('#bookingDialog [role=alert]').textContent.length>0);
 await page.locator('#bookingDialog [type=submit]').click();await page.waitForFunction(()=>!document.getElementById('bookingDialog').open);
 const settingsWrites=await page.evaluate(()=>calls.filter(c=>c.path==='/api/booking-settings'&&c.body));assert.equal(settingsWrites.length,2);assert.equal(settingsWrites[0].body.creationEnabled,false);assert.equal(settingsWrites[0].body.requestId,settingsWrites[1].body.requestId);
 assert.deepEqual(errors,[]);console.log('PASS desktop booking UI: five modes, deposit/check-in, clean context, pause setting and lost-response retry IDs');


 // Group creation from desktop selection and server-valued allocation.
 await page.evaluate(async()=>{window.groupId='00000000-0000-4000-8000-000000000001';window.groupRows=[{...row,id:11,groupId,status:'CONFIRMED',computerRef:'a',computerName:'PC-01'},{...row,id:12,groupId,status:'CONFIRMED',computerRef:'b',computerName:'PC-02'}];const original=fetch;window.fetch=async(path,options={})=>{const body=options.body?JSON.parse(options.body):null;let data;
  if(path==='/api/bookings/move-preview')data={quoteRevision:'verified-price',deposit:6000,additionalPayment:14000,items:body.entries.map((x,i)=>({from:i+1,to:i+3,oldPrice:8000,price:10000,deposit:3000,room:'VIP',additionalPayment:7000}))};
  else if(path==='/api/bookings/move'){window.approvedMove=body;data={success:true,requestId:body.requestId};}
  else if(path==='/api/bookings/allocation-preview')data={count:2,totalDeposit:6000,allocations:[{computerId:'a',computerName:'PC-01',deposit:3000},{computerId:'b',computerName:'PC-02',deposit:3000}]};
  else if(path.startsWith('/api/bookings?'))data={bookings:groupRows,serverNow:Date.now(),page:{date:row.startTime.slice(0,10),offset:0,limit:100,total:2},timeZone:'Asia/Tashkent'};
  else if(path.includes('/booking-groups/')&&path.endsWith('check-in-preview'))data={count:2,price:20000,depositApplied:6000,additionalPayment:14000,quoteRevision:'group-q',items:groupRows.map(b=>({bookingId:b.id,computerName:b.computerName,price:10000,depositApplied:3000,additionalPayment:7000}))};
  else if(path.includes('/booking-groups/')&&path.endsWith('/check-in')){groupRows.forEach(b=>b.status='ACTIVE');data={success:true,requestId:body.requestId};}
  else if(path.includes('/booking-groups/')&&path.includes('checkout'))data={requestId:body?.requestId,count:2,paymentOptions:{CASH:{amountToCollect:14000,refundAmount:0,separatePayments:false},CARD:{amountToCollect:16000,refundAmount:2000,separatePayments:true}},sessionIds:['s11','s12'],gameBill:20000,barBill:0,paidBefore:6000,depositApplied:6000,amountToCollect:14000,refundAmount:0,items:groupRows.map(b=>({computerId:b.computerRef,computerName:b.computerName,depositApplied:3000,amountToCollect:7000}))};
  else return original(path,options);calls.push({path,body});return {ok:true,status:200,json:async()=>data};};await BookingUI.createSelected(['a','b']);});
 assert.equal(await page.locator('#bookingDialog [name=computerIds]:checked').count(),2);
 await page.locator('#bookingDialog [name=kind]').selectOption('CASH');await page.locator('#bookingDialog [name=amount]').fill('6000');await page.locator('#bookingDialog [name=customerName]').fill('Group guest');
 await page.waitForFunction(()=>document.getElementById('bookingAllocation').textContent.includes('3'));await page.locator('#bookingDialog').screenshot({path:'.test-output/booking-group-desktop-create.png'});await page.locator('#bookingDialog [type=submit]').click();await page.waitForFunction(()=>!document.getElementById('bookingDialog').open);
 assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.path==='/api/bookings'&&c.body).at(-1).body.computerIds),['a','b']);
 await page.evaluate(()=>computersData.push({id:'c',pcNumber:3,name:'PC-03',roomName:'VIP'},{id:'d',pcNumber:4,name:'PC-04',roomName:'VIP'}));
 await page.locator('[data-move-group]').click();
 const move=page.locator('#seatChange');
 await move.locator('[data-target="0"]').selectOption('c');
 await move.locator('[data-target="1"]').selectOption('c');
 await move.locator('[data-next]').click();assert.match(await move.locator('[role=alert]').innerText(),/alohida/);
 await move.locator('[data-target="1"]').selectOption('d');
 await move.locator('[name=action]').selectOption('start');await move.locator('[name=timing]').selectOption('duration');
 await move.locator('[data-next]').click();await move.locator('.bill').waitFor();
 assert.match(await move.locator('.bill').innerText(),/14.000/);
 await move.screenshot({path:'.test-output/booking-move.png'});
 await move.locator('[data-pick="1"]').uncheck();assert.equal(await move.locator('.bill').count(),0);
 await move.locator('[data-pick="1"]').check();
 await move.locator('[data-next]').click();await move.locator('.bill').waitFor();await move.locator('[data-next]').click();
 await move.waitFor({state:'hidden'});
 const moved=await page.evaluate(()=>window.approvedMove);
 assert.equal(moved.quoteRevision,'verified-price');assert.ok(moved.requestId);
 assert.deepEqual(moved.entries.map(x=>x.to),['c','d']);
 await page.locator('[data-group-start]').click();await page.waitForFunction(()=>document.getElementById('bookingQuote').textContent.includes('PC-02')&&!document.getElementById('btnSubmitStart').disabled);await page.locator('#bookingCheckinInfo').screenshot({path:'.test-output/booking-group-desktop-quote.png'});
 await page.evaluate(()=>handleStartSession({preventDefault(){}}));assert.deepEqual(await page.evaluate(()=>calls.find(c=>c.path?.includes('/booking-groups/')&&c.path.endsWith('/check-in')).body.expectedRevisions),{'11':1,'12':1});
 await page.locator('[data-group-checkout]').click();await page.locator('#bookingDialog [name=paymentMethod]').selectOption('CARD');assert.equal(await page.locator('#groupBillPreview .booking-total').count(),2);assert.match(await page.locator('#groupBillPreview .booking-total').first().innerText(),/16.*000/);await page.locator('#bookingDialog [name=paymentMethod]').selectOption('CASH');await page.locator('#bookingDialog [type=submit]').click();await page.waitForFunction(()=>document.querySelector('#bookingDialog h2')?.textContent==='Yakuniy hisob');assert.match(await page.locator('#bookingDialog .booking-total').innerText(),/14.*000/);await page.locator('#bookingDialog').screenshot({path:'.test-output/booking-group-desktop-checkout.png'});
 console.log('PASS desktop group selection, allocation, shared check-in quote and final group checkout');

 const mobile=await browser.newPage({viewport:{width:390,height:844}});mobile.on('pageerror',e=>errors.push(e.message));
 await mobile.route('https://mobile.test/**',async route=>{const pathname=new URL(route.request().url()).pathname;if(pathname.endsWith('.js'))return route.fulfill({contentType:'text/javascript',body:fs.readFileSync('public/mobile/'+pathname.split('/').at(-1),'utf8')});return route.fulfill({contentType:'text/html',body:'<div id="content"></div><dialog id="dialog"><form id="actionForm"></form></dialog>'});});await mobile.goto('https://mobile.test/');
 await mobile.evaluate(async()=>{
  const {createOperatorTools}=await import('/operator-tools.js');window.calls=[];window.state={pcs:[{id:'a',pcNumber:1,name:'PC-01',isOnline:true}],meta:{serverOnline:true}};
  window.booking={id:1,revision:2,computerRef:'a',customerName:'Test',startTime:'2030-01-01T17:00:00Z',endTime:'2030-01-01T19:30:00Z',noShowAt:'2030-01-01T18:10:00Z',status:'CONFIRMED',timeZone:'Asia/Tashkent',paymentKind:'BALANCE',userId:4,funds:{source:{amount:3000}}};
  window.modal=(title,markup,action)=>{const f=document.getElementById('actionForm');f.innerHTML=markup+'<p id="dialogError"></p><button id="actionSubmit" type="submit">OK</button>';f.onsubmit=async e=>{e.preventDefault();try{await action(Object.fromEntries(new FormData(f)));document.getElementById('dialog').close();}catch(error){document.getElementById('dialogError').textContent=error.message;}};document.getElementById('dialog').showModal();};
  window.remote=async(path,method='GET',body)=>{calls.push({path,body});if(path.startsWith('/api/bookings?'))return {bookings:[booking],serverNow:Date.parse('2030-01-01T18:00Z'),timeZone:'Asia/Tashkent',page:{date:'2030-01-01',offset:0,limit:100,total:1}};if(path.endsWith('check-in-preview'))return {price:10000,depositApplied:3000,additionalPayment:7000,durationMinutes:60,currentRate:10000,quoteRevision:'q'};if(path.endsWith('/check-in'))return {success:true};throw Error(path);};
  window.tools=createOperatorTools({state,remote,modal,esc:s=>String(s??'').replace(/</g,'&lt;'),money:n=>n+' UZS',notice:e=>{throw Error(e);},can:()=>true,refresh:()=>{}});
  await tools.startSession(state.pcs[0],booking);
 });
 await mobile.waitForFunction(()=>!document.getElementById('actionSubmit').disabled);
 await mobile.addStyleTag({path:'public/mobile/style.css'});await mobile.locator('#dialog').screenshot({path:'.test-output/booking-mobile.png'});
 assert.equal(await mobile.locator('[name=endTime]').inputValue(),'00:30');assert.equal(await mobile.locator('[name=endDate]').inputValue(),'2030-01-02');
 await mobile.locator('[name=paymentType]').selectOption('BALANCE');await mobile.waitForFunction(()=>!document.getElementById('actionSubmit').disabled);
 assert.equal(await mobile.locator('[name=customerId]').isDisabled(),true);await mobile.locator('#actionSubmit').click();
 const startedMobile=await mobile.evaluate(()=>calls.find(c=>c.path.endsWith('/check-in')).body);assert.equal(startedMobile.targetEndTime,'2030-01-01T19:30:00.000Z');assert.equal(startedMobile.customerId,4);assert.equal(startedMobile.paymentType,'BALANCE');assert.equal(startedMobile.expectedRevision,2);assert.equal(startedMobile.quoteRevision,'q');assert.ok(startedMobile.requestId);
 await mobile.evaluate(()=>tools.renderMenu());await mobile.locator('[data-operation=bookings]').click();await mobile.locator('[data-arrive="1"]').waitFor();assert.equal(await mobile.locator('[data-arrive="1"]').isEnabled(),true);await mobile.locator('[data-arrive="1"]').click();await mobile.locator('[name=mode]').selectOption('price');await mobile.locator('[name=amount]').fill('18000');await mobile.waitForFunction(()=>calls.some(c=>c.body?.amount===18000));
 assert.equal(await mobile.locator('[name=amount]').getAttribute('inputmode'),'numeric');assert.deepEqual(errors,[]);console.log('PASS mobile booking UI: server timezone at midnight, bound wallet owner, existing session modal, amount input and preview/check-in route');

 await mobile.evaluate(()=>{document.getElementById('dialog').close();state.pcs.push({id:'b',pcNumber:2,name:'PC-02',isOnline:true});window.groupId='00000000-0000-4000-8000-000000000001';window.groupRows=[{...booking,id:11,groupId,computerRef:'a',computerName:'PC-01',paymentKind:'CASH'},{...booking,id:12,groupId,computerRef:'b',computerName:'PC-02',paymentKind:'CASH'}];const oldRemote=remote;window.remote=async(path,method='GET',body)=>{calls.push({path,body});if(path==='/api/admin/users')return [];if(path==='/api/bookings/allocation-preview')return {count:2,totalDeposit:6000,allocations:state.pcs.map(p=>({computerName:p.name,deposit:3000}))};if(path==='/api/bookings')return {success:true,requestId:body.requestId};if(path.startsWith('/api/bookings?'))return {bookings:groupRows,serverNow:Date.parse('2030-01-01T18:00Z'),timeZone:'Asia/Tashkent',page:{date:'2030-01-01',offset:0,limit:100,total:2}};if(path.includes('/booking-groups/')&&path.endsWith('check-in-preview'))return {count:2,price:20000,depositApplied:6000,additionalPayment:14000,quoteRevision:'group-q',items:groupRows.map(b=>({computerName:b.computerName,price:10000,depositApplied:3000,additionalPayment:7000}))};if(path.includes('/booking-groups/')&&path.endsWith('/check-in'))return {success:true,requestId:body.requestId};if(path.includes('/booking-groups/')&&path.includes('checkout'))return {requestId:body?.requestId,count:2,paymentOptions:{CASH:{amountToCollect:14000,refundAmount:0,separatePayments:false},CARD:{amountToCollect:16000,refundAmount:2000,separatePayments:true}},sessionIds:['s11','s12'],gameBill:20000,barBill:0,paidBefore:6000,depositApplied:6000,amountToCollect:14000,items:state.pcs.map(p=>({computerId:p.id,depositApplied:3000,amountToCollect:7000}))};return oldRemote(path,method,body);};});
 await mobile.evaluate(async()=>{const {createOperatorTools}=await import('/operator-tools.js');tools=createOperatorTools({state,remote,modal,esc:s=>String(s??'').replace(/</g,'&lt;'),money:n=>n+' UZS',notice:e=>{throw Error(e);},can:()=>true,refresh:()=>{}});tools.renderMenu();});
 await mobile.locator('[data-operation=bookings]').click();await mobile.locator('#newBooking').click();await mobile.locator('[name=computerIds][value=a]').check();await mobile.locator('[name=computerIds][value=b]').check();await mobile.locator('[name=kind]').selectOption('CASH');await mobile.locator('[name=amount]').fill('6000');await mobile.locator('[name=customerName]').fill('Group guest');await mobile.waitForFunction(()=>document.getElementById('bookingAllocation').textContent.includes('3000'));await mobile.locator('#dialog').screenshot({path:'.test-output/booking-group-mobile-create.png'});await mobile.locator('#actionSubmit').click();
 assert.deepEqual(await mobile.evaluate(()=>calls.filter(c=>c.path==='/api/bookings').at(-1).body.computerIds),['a','b']);
 await mobile.locator('[data-move-group]').click();
 const moveDialog=mobile.locator('#seatChange[open]');
 await moveDialog.waitFor({timeout:5000});
 assert.equal(await moveDialog.locator('[data-pick]:checked').count(),2);
 await moveDialog.locator('[data-pick="0"]').uncheck();
 assert.equal(await moveDialog.locator('[data-target="0"]').isDisabled(),true);
 assert.equal(await moveDialog.locator('[data-target="1"]').isEnabled(),true);
 await moveDialog.locator('[data-close]').click();
 await mobile.locator('[data-group-start]').click();await mobile.waitForFunction(()=>document.getElementById('sessionQuote').textContent.includes('PC-02')&&!document.getElementById('actionSubmit').disabled);await mobile.locator('#dialog').screenshot({path:'.test-output/booking-group-mobile-quote.png'});await mobile.locator('#actionSubmit').click();
 assert.deepEqual(await mobile.evaluate(()=>calls.find(c=>c.path.includes('/booking-groups/')&&c.path.endsWith('/check-in')).body.expectedRevisions),{'11':2,'12':2});
 await mobile.locator('[data-group-close]').click();await mobile.locator('[name=paymentMethod]').selectOption('CARD');assert.equal(await mobile.locator('#groupBillPreview .booking-total').count(),2);assert.equal(await mobile.locator('#groupBillPreview .booking-total').first().innerText(),'16000 UZS');await mobile.locator('[name=paymentMethod]').selectOption('CASH');await mobile.locator('#actionSubmit').click();await mobile.waitForFunction(()=>document.querySelector('#dialog .booking-total')?.textContent==='14000 UZS'&&document.getElementById('dialog').open);await mobile.locator('#dialog').screenshot({path:'.test-output/booking-group-mobile-checkout.png'});assert.deepEqual(errors,[]);
 console.log('PASS mobile group booking selection, server allocation, shared check-in and group checkout');

}finally{await browser.close();}
