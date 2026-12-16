import dgram from 'node:dgram';import {once} from 'node:events';
import assert from 'node:assert/strict';import {makeRequest,open} from '../public/mobile/crypto.js';
export async function checkMobileFlow({cloudUrl,localUrl,clubId,ownerToken,reconnect,ageSession,activateBooking}){
 async function cloud(route,body){const r=await fetch(cloudUrl+'/api/mobile/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};}
 let c;for(let i=0;i<100;i++){c=await cloud('connection?club='+clubId);if(c.status===200)break;await new Promise(r=>setTimeout(r,100));}assert.equal(c.status,200,JSON.stringify(c));
 async function mobile(path,method='GET',body,token){const p=await makeRequest(c.body.publicKey,clubId,{path,method,body,...(typeof token==='object'?{cloudGrant:token}:{token})});assert.equal((await cloud('request',p.job)).status,200);assert.equal((await cloud('request',p.job)).status,200,'same request retry must be accepted');assert.equal((await cloud('result',{id:p.job.id,receipt:'wrong'})).status,404);for(let i=0;i<250;i++){const r=await cloud('result',p.job);if(r.body.state==='DONE')return open(p.key,r.body.result,p.aad+':reply');await new Promise(r=>setTimeout(r,40));}throw Error('Mobile timeout '+path);}
 const login=await mobile('/api/auth/login','POST',{username:'manager',password:'central-owner-password'});assert.equal(login.status,200,JSON.stringify(login));const token=login.body.token;
 const pcs=await mobile('/api/computers','GET',undefined,token);assert.equal(pcs.status,200);const pc=pcs.body[0];assert.ok(pc);
 const cloudLogin=await cloud('dashboard/login',{clubId,username:'manager',password:'central-owner-password'});assert.equal(cloudLogin.status,200,JSON.stringify(cloudLogin));
 const granted=await mobile('/api/computers/'+pc.id+'/power','POST',{action:'lock'},cloudLogin.body.grant);assert.equal(granted.status,403,JSON.stringify(granted));
 const cloudCashier=await cloud('dashboard/login',{clubId,username:'shift_admin',password:'cashier-operating-password'});assert.equal(cloudCashier.status,200);
 assert.equal((await mobile('/api/computers/'+pc.id+'/power','POST',{action:'lock'},cloudCashier.body.grant)).status,403,'Cloud grants must preserve local cashier permissions');

 const cashier=await mobile('/api/auth/login','POST',{username:'shift_admin',password:'cashier-operating-password'});assert.equal(cashier.status,200);const cashierToken=cashier.body.token;
 assert.equal((await mobile('/api/reports/financial','GET',undefined,cashierToken)).status,403);
 assert.equal((await mobile('/api/computers/'+pc.id+'/power','POST',{action:'shutdown'},cashierToken)).status,403);
 const changed=await fetch(localUrl+'/api/admin/users/'+cashier.body.user.id+'/permissions',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+ownerToken},body:JSON.stringify({permissions:[...cashier.body.user.permissions,'computers:manage']})});assert.equal(changed.status,200);
 assert.equal((await mobile('/api/computers/'+pc.id+'/power','POST',{action:'lock'},cashierToken)).status,200,'Freshly granted power permission must work without relogin');
 await fetch(localUrl+'/api/admin/users/'+cashier.body.user.id+'/permissions',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+ownerToken},body:JSON.stringify({permissions:cashier.body.user.permissions})});
 assert.equal((await mobile('/api/computers/'+pc.id+'/power','POST',{action:'lock'},cashierToken)).status,403,'Revoked permission must apply immediately');
 await fetch(localUrl+'/api/admin/users/'+cashier.body.user.id+'/permissions',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+ownerToken},body:JSON.stringify({permissions:[...cashier.body.user.permissions,'computers:manage']})});

 const started=await mobile('/api/sessions/start','POST',{computerId:pc.id,mode:'hours',durationMinutes:20,paymentType:'CASH',customerName:'Mobile test'},cashierToken);assert.equal(started.status,201,JSON.stringify(started));
 const warning=await mobile('/api/computers/'+pc.id+'/power','POST',{action:'shutdown'},cashierToken);assert.equal(warning.status,409);assert.equal(warning.body.code,'ACTIVE_SESSION_CONFIRMATION_REQUIRED');assert.equal(warning.body.session.sessionId,started.body.sessionId);
 assert.equal((await mobile('/api/computers/'+pc.id+'/power','POST',{action:'shutdown',sessionDecision:'close',sessionId:'stale-id'},cashierToken)).status,409);
 const kept=await mobile('/api/computers/'+pc.id+'/power','POST',{action:'shutdown',sessionDecision:'keep',sessionId:started.body.sessionId},cashierToken);assert.equal(kept.status,200,JSON.stringify(kept));assert.equal(kept.body.settlement,null);
 const stillActive=await mobile('/api/computers','GET',undefined,token);assert.equal(stillActive.body.find(x=>x.id===pc.id).activeSession.sessionId,started.body.sessionId);
 if(reconnect){const restored=await reconnect();assert.equal(restored.sessionId,started.body.sessionId,'Reconnect must restore the preserved session');}

 const extra=await mobile('/api/sessions/'+started.body.sessionId+'/extend','POST',{additionalMinutes:10,paymentType:'CARD'},cashierToken);assert.equal(extra.status,200,JSON.stringify(extra));
 const ended=await mobile('/api/sessions/'+started.body.sessionId+'/stop-early','POST',{paymentType:'CASH'},cashierToken);assert.equal(ended.status,200,JSON.stringify(ended));
 const again=await mobile('/api/sessions/start','POST',{computerId:pc.id,mode:'hours',durationMinutes:20,paymentType:'CASH'},cashierToken);assert.equal(again.status,201);
 const closed=await mobile('/api/computers/'+pc.id+'/power','POST',{action:'reboot',sessionDecision:'close',sessionId:again.body.sessionId,paymentMethod:'CARD'},cashierToken);assert.equal(closed.status,200,JSON.stringify(closed));assert.equal(closed.body.settlement.sessionId,again.body.sessionId);
 const afterClose=await mobile('/api/computers','GET',undefined,token);assert.equal(afterClose.body.find(x=>x.id===pc.id).activeSession,null);
 assert.equal((await mobile('/api/computers/'+pc.id+'/power','POST',{action:'reboot',sessionDecision:'close',sessionId:again.body.sessionId},cashierToken)).status,409);
 const items=await mobile('/api/bar/items','GET',undefined,cashierToken);const item=(items.body.items||items.body).find(i=>i.stockQuantity>0);assert.ok(item);
 const sold=await mobile('/api/bar/orders','POST',{items:[{barItemId:item.id,quantity:1}],paymentMethod:'CARD'},cashierToken);assert.equal(sold.status,201,JSON.stringify(sold));
 assert.equal((await mobile('/api/bar/orders','POST',{items:[{barItemId:item.id,quantity:1}],paymentMethod:'CASH'},token)).status,403,'Manager must not sell via mobile');
 assert.equal((await mobile('/api/sessions/start','POST',{computerId:pc.id,mode:'hours',durationMinutes:20},token)).status,403,'Manager must not start mobile sessions');
 const desktopSale=await fetch(localUrl+'/api/bar/orders',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+cashierToken},body:JSON.stringify({items:[{barItemId:item.id,quantity:1}],paymentMethod:'CASH'})});assert.equal(desktopSale.status,201);
 const invalidBalance=await fetch(localUrl+'/api/bar/orders',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+cashierToken},body:JSON.stringify({items:[{barItemId:item.id,quantity:1}],paymentMethod:'CLIENT_BALANCE'})});assert.notEqual(invalidBalance.status,201);
 const cloudReportResponse=await fetch(cloudUrl+'/api/mobile/dashboard/data?resource=reports',{headers:{Authorization:'Bearer '+cloudLogin.body.token}});
 assert.equal(cloudReportResponse.status,200);const cloudReport=await cloudReportResponse.json();
 const localReport=await(await fetch(localUrl+'/api/reports/financial',{headers:{Authorization:'Bearer '+ownerToken}})).json();
 // Desktop writes schedule a sync; wait until both channels' sales have arrived.
 let mirrored=cloudReport;for(let i=0;i<60&&JSON.stringify(mirrored.data.breakdown)!==JSON.stringify(localReport.breakdown);i++){await new Promise(r=>setTimeout(r,100));mirrored=await(await fetch(cloudUrl+'/api/mobile/dashboard/data?resource=reports',{headers:{Authorization:'Bearer '+cloudLogin.body.token}})).json();}
 assert.deepEqual(mirrored.data.breakdown,localReport.breakdown,'Mobile and desktop sales must reach one cloud report, without duplicate retries');
 assert.equal((await mobile('/api/shifts/current','GET',undefined,cashierToken)).body.shift?.systemCash,undefined,'Cashier cannot see aggregate receipts');
 const newBooking=await mobile('/api/bookings','POST',{requestId:'mobile-booking-create-test',computerId:pc.id,customerName:'Mobile booking',startTime:new Date(Date.now()+172800000).toISOString(),endTime:new Date(Date.now()+176400000).toISOString()},cashierToken);assert.equal(newBooking.status,201,JSON.stringify(newBooking));
 assert.equal((await mobile('/api/bookings/'+newBooking.body.booking.id+'/status','PUT',{requestId:'mobile-booking-cancel-test',expectedRevision:newBooking.body.booking.revision,reason:'Test complete',status:'CANCELLED'},cashierToken)).status,200);
 const held=await mobile('/api/bookings','POST',{requestId:'mobile-booking-cash-test',computerId:pc.id,customerName:'Deposit mobile',startTime:new Date(Date.now()+172800000).toISOString(),endTime:new Date(Date.now()+176400000).toISOString(),payment:{kind:'CASH',amount:3000}},cashierToken);
 assert.equal(held.status,201,JSON.stringify(held));await activateBooking(held.body.booking.id);
 const list=await mobile('/api/bookings?bookingId='+held.body.booking.id,'GET',undefined,cashierToken);assert.equal(list.status,200,JSON.stringify(list));assert.equal(list.body.bookings.length,1);assert.ok(list.body.timeZone);
 const checkInput={computerId:pc.id,mode:'price',amount:10000,paymentType:'CASH',expectedRevision:held.body.booking.revision};
 const checkQuote=await mobile('/api/bookings/'+held.body.booking.id+'/check-in-preview','POST',checkInput,cashierToken);assert.equal(checkQuote.status,200,JSON.stringify(checkQuote));assert.equal(checkQuote.body.depositApplied,3000);assert.equal(checkQuote.body.additionalPayment,7000);
 assert.equal((await mobile('/api/bookings/'+held.body.booking.id+'/check-in-preview','POST',checkInput,token)).status,403);
 const checkBody={...checkInput,quoteRevision:checkQuote.body.quoteRevision,requestId:'mobile-booking-arrival'};
 const arrived=await mobile('/api/bookings/'+held.body.booking.id+'/check-in','POST',checkBody,cashierToken);assert.equal(arrived.status,201,JSON.stringify(arrived));assert.equal((await mobile('/api/bookings/'+held.body.booking.id+'/check-in','POST',checkBody,cashierToken)).body.sessionId,arrived.body.sessionId);
 assert.equal((await mobile('/api/sessions/'+arrived.body.sessionId+'/checkout','POST',{paymentMethod:'CASH'},cashierToken)).status,200);
 console.log('PASS real mobile booking relay: bounded list, server quote, cash deposit, manager denial, atomic check-in and replay');
 // This check-in exercises a fixed quote and split deposits. An unassigned PC
 // inherits the demo schedule, whose 09:00/18:00 transitions change the
 // purchased duration between preview and confirmation on UTC runners.
 const firstRoom=(await desktop('/api/computers')).body.find(row=>row.id===pc.id).zoneId;
 assert.ok(firstRoom,'First-run fixture must have a room with all-day coverage');
 const groupPc=await desktop('/api/admin/computers','POST',{name:'Mobile group test',pcNumber:947,zoneId:firstRoom});assert.equal(groupPc.status,201,JSON.stringify(groupPc));
 assert.equal(groupPc.body.computer.zoneId,firstRoom);
 const groupInput={requestId:'mobile-group-create',computerIds:[pc.id,groupPc.body.computer.id],customerName:'Mobile group',startTime:new Date(Date.now()+172800000).toISOString(),endTime:new Date(Date.now()+176400000).toISOString(),payment:{kind:'CASH',amount:1001}};
 const allocation=await mobile('/api/bookings/allocation-preview','POST',groupInput,cashierToken);assert.equal(allocation.status,200,JSON.stringify(allocation));assert.deepEqual(allocation.body.allocations.map(p=>p.deposit),[501,500]);
 const group=await mobile('/api/bookings','POST',groupInput,cashierToken);assert.equal(group.status,201,JSON.stringify(group));for(const b of group.body.bookings)await activateBooking(b.id);
 const groupPath='/api/booking-groups/'+group.body.groupId;
 assert.equal((await mobile('/api/bookings?groupId='+group.body.groupId,'GET',undefined,cashierToken)).body.bookings.length,2);
 const groupStartBody={requestId:'mobile-group-start',mode:'price',amount:10000,paymentType:'CASH',expectedRevisions:Object.fromEntries(group.body.bookings.map(b=>[b.id,b.revision]))};
 const groupQuote=await mobile(groupPath+'/check-in-preview','POST',groupStartBody,cashierToken);assert.equal(groupQuote.status,200,JSON.stringify(groupQuote));assert.equal(groupQuote.body.additionalPayment,18999);groupStartBody.quoteRevision=groupQuote.body.quoteRevision;
 assert.equal((await mobile(groupPath+'/check-in','POST',groupStartBody,token)).status,403);
 const groupStarted=await mobile(groupPath+'/check-in','POST',groupStartBody,cashierToken);assert.equal(groupStarted.status,201,JSON.stringify(groupStarted));assert.equal(groupStarted.body.items.length,2);assert.equal(groupStarted.body.notificationPending,undefined);
 const groupBill=await mobile(groupPath+'/checkout-preview','POST',{},cashierToken);assert.equal(groupBill.status,200,JSON.stringify(groupBill));assert.equal(groupBill.body.depositApplied,1001);
 const groupCloseBody={requestId:'mobile-group-close',sessionIds:groupBill.body.sessionIds,paymentMethod:'CASH'};
 const groupClosed=await mobile(groupPath+'/checkout','POST',groupCloseBody,cashierToken);assert.equal(groupClosed.status,200,JSON.stringify(groupClosed));assert.equal(groupClosed.body.paidBefore,20000);
 assert.equal((await mobile(groupPath+'/checkout','POST',groupCloseBody,cashierToken)).body.refundAmount,groupClosed.body.refundAmount);
 console.log('PASS real mobile group relay: equal deposit with remainder, PC list, server quote, role denial, check-in and checkout replay');

 const after=await mobile('/api/bar/items','GET',undefined,cashierToken);assert.equal((after.body.items||after.body).find(i=>i.id===item.id).stockQuantity,item.stockQuantity-2,'Retries must not sell twice');
 const report=await mobile('/api/reports/financial','GET',undefined,token);assert.equal(report.status,200,JSON.stringify(report));const direct=await(await fetch(localUrl+'/api/reports/financial',{headers:{Authorization:'Bearer '+ownerToken}})).json();assert.deepEqual(report.body.breakdown,direct.breakdown,'Mobile and server financial ledger must match exactly');assert.deepEqual(report.body.summary,direct.summary);assert.deepEqual(report.body.shifts,direct.shifts);
 const staff=await mobile('/api/admin/users','GET',undefined,cloudLogin.body.grant);assert.equal(staff.status,200);
 const added=await mobile('/api/admin/users','POST',{username:'mobile_staff_test',password:'1234',role:'administrator',permissions:['session:manage']},cloudLogin.body.grant);assert.equal(added.status,201,JSON.stringify(added));
 assert.equal((await mobile('/api/admin/users/'+added.body.user.id+'/permissions','PUT',{permissions:['message:send']},cashierToken)).status,403);
 assert.equal((await mobile('/api/admin/users/'+added.body.user.id+'/permissions','PUT',{permissions:['message:send']},cloudLogin.body.grant)).status,200);
 const localStaff=await(await fetch(localUrl+'/api/admin/users',{headers:{Authorization:'Bearer '+ownerToken}})).json();assert.deepEqual(localStaff.find(u=>u.id===added.body.user.id).permissions,['message:send']);
 assert.equal((await mobile('/api/admin/users/'+added.body.user.id,'DELETE',undefined,cloudLogin.body.grant)).status,200);
 const rates=await mobile('/api/tariffs','GET',undefined,cloudLogin.body.grant);assert.equal(rates.status,200);const tariff=rates.body[0];assert.ok(tariff);
 assert.equal((await mobile('/api/admin/tariffs','PUT',{tariffs:[{id:tariff.id,name:tariff.name,price_per_hour:12345}]},cashierToken)).status,403);
 const updated=await mobile('/api/admin/tariffs','PUT',{tariffs:[{id:tariff.id,name:tariff.name,price_per_hour:12345,start_time:'09:00',end_time:'19:00',days_of_week:[1,2,3,4,5]}]},cloudLogin.body.grant);assert.equal(updated.status,200,JSON.stringify(updated));
 const directRates=await(await fetch(localUrl+'/api/tariffs',{headers:{Authorization:'Bearer '+ownerToken}})).json();const changedRate=directRates.find(t=>t.id===tariff.id);assert.equal(changedRate.price_per_hour,12345);assert.equal(changedRate.start_time,'09:00');
 const badRates=await mobile('/api/admin/tariffs','PUT',{tariffs:[{id:tariff.id,name:'Should not save',price_per_hour:777},{id:'unknown',name:'Invalid',price_per_hour:100}]},cloudLogin.body.grant);assert.equal(badRates.status,400);
 const afterBad=await mobile('/api/tariffs','GET',undefined,token);assert.equal(afterBad.body.find(t=>t.id===tariff.id).price_per_hour,12345,'Invalid batch must not partially update tariffs');
 const schedule=await mobile('/api/admin/tariff-schedules','POST',{name:'Mobile schedule',start_time:'10:00',end_time:'12:00',price_per_hour:15000,days_of_week:[1,2],priority:2},cloudLogin.body.grant);assert.equal(schedule.status,201,JSON.stringify(schedule));
 const changedSchedule={name:'Edited mobile schedule',start_time:'00:00',end_time:'00:00',price_per_hour:17000,days_of_week:[1,2,3,4,5,6,7],priority:3};
 assert.equal((await mobile('/api/admin/tariff-schedules/'+schedule.body.id,'PUT',changedSchedule,cashierToken)).status,403);
 assert.equal((await mobile('/api/admin/tariff-schedules/'+schedule.body.id,'PUT',changedSchedule,cloudLogin.body.grant)).status,200);
 const desktopSchedules=await(await fetch(localUrl+'/api/tariff-schedules',{headers:{Authorization:'Bearer '+ownerToken}})).json();
 assert.equal(desktopSchedules.find(s=>s.id===schedule.body.id).price_per_hour,17000);
 assert.equal((await mobile('/api/admin/tariff-schedules/'+schedule.body.id,'DELETE',undefined,cloudLogin.body.grant)).status,200);
 assert.equal((await mobile('/api/admin/settings','PUT',{vip_enabled:true,vip_pricing_mode:'CUSTOM',vip_custom_price:19000},cloudLogin.body.grant)).status,200);
 assert.equal((await mobile('/api/settings','GET',undefined,token)).body.settings.vip_custom_price,19000);
 // User scenario: change the PC room's rate from mobile, then start on desktop.
 async function desktop(path,method='GET',body){const response=await fetch(localUrl+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+ownerToken},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:await response.json()};}
 const room=await desktop('/api/zones','POST',{name:'Mobile tariff parity',tariffs:[{name:'Room hourly',is_vip_postpaid_allowed:true,price_per_hour:23000,start_time:'00:00',end_time:'00:00',days_of_week:[1,2,3,4,5,6,7]}]});assert.equal(room.status,201,JSON.stringify(room));
 assert.equal((await desktop('/api/admin/computers/'+pc.id,'PUT',{zoneId:room.body.zone.id,zone:'STANDARD'})).status,200);
 const roomRate=room.body.tariffs[0];
 assert.equal((await mobile('/api/admin/tariffs','PUT',{tariffs:[{id:roomRate.id,name:roomRate.name,price_per_hour:10000}]},cloudLogin.body.grant)).status,200);
 const desktopRoom=await desktop('/api/zones/'+room.body.zone.id+'/tariffs');assert.equal(desktopRoom.body.tariffs[0].price_per_hour,10000,'Desktop manager must see the mobile price');
 const quote=await desktop('/api/tariffs/calculate','POST',{computerId:pc.id,durationHours:1});assert.equal(quote.body.price,10000,JSON.stringify(quote));assert.equal(quote.body.currentRate,10000);
 const hour=await desktop('/api/sessions/start','POST',{computerId:pc.id,mode:'hours',durationMinutes:60,amount:23000,paymentType:'CASH'});assert.equal(hour.status,201,JSON.stringify(hour));assert.equal(hour.body.amount,10000,'Desktop one-hour session must charge the new mobile rate, even with a stale UI quote');
 await ageSession(hour.body.sessionId,24);
 const closedHour=await mobile('/api/sessions/'+hour.body.sessionId+'/stop-early','POST',{paymentType:'CASH'},cashierToken);assert.equal(closedHour.status,200,JSON.stringify(closedHour));
 assert.ok(closedHour.body.refundAmount>=5999&&closedHour.body.refundAmount<=6000,'Network delay may retain at most one extra so‘m');
 assert.equal(closedHour.body.usedAmount,10000-closedHour.body.refundAmount);
 const netReport=await desktop('/api/reports/financial');const retained=netReport.body.breakdown.rows.filter(r=>r.sessionId===hour.body.sessionId);assert.equal(retained.length,1);assert.equal(retained[0].amount,closedHour.body.usedAmount);assert.equal(netReport.body.sessions.find(s=>s.id===hour.body.sessionId).totalAmount,closedHour.body.usedAmount);
 assert.equal(netReport.body.summary.gameCash,netReport.body.breakdown.receipts.GAME.CASH);
 const header=await desktop('/api/stats');assert.equal(header.body.totalRevenue,netReport.body.breakdown.total,'Header must show retained receipts');
 const analytics=await desktop('/api/reports/analytics?fresh=1');assert.equal(analytics.status,200,JSON.stringify(analytics));
 assert.equal(analytics.body.dailyRevenue.find(day=>day.date===netReport.body.filter.from).revenue,netReport.body.breakdown.total,'Daily chart must exclude refunded money');
 const syncedNet=await(await fetch(cloudUrl+'/api/mobile/dashboard/data?resource=reports',{headers:{Authorization:'Bearer '+cloudLogin.body.token}})).json();assert.deepEqual(syncedNet.data.breakdown,netReport.body.breakdown);
 console.log('PASS 10000 prepaid - 6000 refund = 4000 in desktop rows, summaries and cloud mobile reports');
 console.log('PASS mobile tariff 10000 -> desktop manager rate 10000 -> desktop quote 10000 -> one-hour session charged 10000');
 // Mobile and desktop must use the same server clock, room and exact amount conversion.
 await desktop('/api/admin/tariffs','PUT',{tariffs:[{id:roomRate.id,name:roomRate.name,price_per_hour:7000,is_vip_postpaid_allowed:true}]});
 const amountRequest={computerId:pc.id,mode:'price',amount:10000,paymentType:'CASH'};
 const mobileQuote=await mobile('/api/sessions/start-preview','POST',amountRequest,cashierToken);
 const desktopQuote=await desktop('/api/sessions/start-preview','POST',amountRequest);
 assert.equal(mobileQuote.status,200,JSON.stringify(mobileQuote));
 assert.equal(mobileQuote.body.price,10000);assert.equal(mobileQuote.body.durationMinutes,desktopQuote.body.durationMinutes);
 assert.ok(Math.abs(mobileQuote.body.durationMinutes-10000/7000*60)<0.001);
 assert.equal((await mobile('/api/sessions/start-preview','POST',amountRequest,token)).status,403,'Manager cannot open sessions');
 const amountStart=await mobile('/api/sessions/start','POST',amountRequest,cashierToken);
 assert.equal(amountStart.status,201,JSON.stringify(amountStart));assert.equal(amountStart.body.amount,10000);
 await mobile('/api/sessions/'+amountStart.body.sessionId+'/stop-early','POST',{paymentType:'CASH'},cashierToken);
 const vipRequest={computerId:pc.id,mode:'postpaid',paymentType:'POSTPAID'};
 const vipQuote=await mobile('/api/sessions/start-preview','POST',vipRequest,cashierToken);
 assert.equal(vipQuote.status,200,JSON.stringify(vipQuote));assert.equal(vipQuote.body.currentRate,19000);assert.equal(vipQuote.body.isPostpaid,true);
 const vip=await mobile('/api/sessions/start','POST',vipRequest,cashierToken);assert.equal(vip.status,201,JSON.stringify(vip));
 const vipExtend=await mobile('/api/sessions/'+vip.body.sessionId+'/extend','POST',{additionalMinutes:30},cashierToken);
 assert.equal(vipExtend.status,409,JSON.stringify(vipExtend));assert.equal(vipExtend.body.code,'POSTPAID_EXTENSION_NOT_ALLOWED');
 await ageSession(vip.body.sessionId,30);
 const product=await desktop('/api/bar/items','POST',{name:'Mobile VIP test drink',category:'DRINKS',buyPrice:1000,sellPrice:6000,stockQuantity:2});assert.equal(product.status,201);
 const bar=await mobile('/api/bar/orders','POST',{items:[{barItemId:product.body.item?.id||product.body.id,quantity:1}],computerId:pc.id,sessionId:vip.body.sessionId,paymentMethod:'ON_PC_SESSION',paymentStatus:'PENDING_AT_CHECKOUT'},cashierToken);assert.equal(bar.status,201,JSON.stringify(bar));
 const vipBill=await mobile('/api/sessions/'+vip.body.sessionId+'/checkout-preview','GET',undefined,cashierToken);
 assert.equal(vipBill.status,200);assert.ok(vipBill.body.gameBill>=9500&&vipBill.body.gameBill<9600);assert.equal(vipBill.body.barBill,6000);
 const vipClose=await mobile('/api/sessions/'+vip.body.sessionId+'/checkout','POST',{paymentMethod:'CASH'},cashierToken);
 assert.equal(vipClose.status,200);assert.equal(vipClose.body.amountCollected,vipClose.body.gameBill+6000);
 assert.equal((await desktop('/api/settings','PUT',{vip_enabled:false})).status,200);
 assert.equal((await mobile('/api/computers','GET',undefined,cashierToken)).body.find(p=>p.id===pc.id).isVipPostpaidAllowed,false);
 assert.equal((await mobile('/api/sessions/start-preview','POST',vipRequest,cashierToken)).status,403);
 assert.equal((await mobile('/api/sessions/start','POST',vipRequest,cashierToken)).status,403);
 assert.equal((await desktop('/api/settings','PUT',{vip_enabled:true})).status,200);
 console.log('PASS mobile exact amount quote/start and VIP custom rate with bar: same server billing and checkout');
 const receiver=dgram.createSocket('udp4');receiver.bind(0,'127.0.0.1');await once(receiver,'listening');
 try {
  const packet=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Mobile Wake-on-LAN packet missing')),5000);receiver.once('message',bytes=>{clearTimeout(timer);resolve(bytes);});});
  const wake=await mobile('/api/computers/'+pc.id+'/power','POST',{action:'wake',broadcastIp:'127.0.0.1',port:receiver.address().port},cashierToken);
  assert.equal(wake.status,200,JSON.stringify(wake));const bytes=await packet;assert.equal(bytes.length,102);assert.equal(bytes.subarray(0,6).toString('hex'),'ffffffffffff');
  for(let i=0;i<16;i++)assert.equal(bytes.subarray(6+i*6,12+i*6).toString('hex'),'020000000001');
  console.log('PASS mobile wake command delivers the correct Magic Packet to a loopback UDP receiver');
 } finally {receiver.close();}

 assert.equal((await mobile('/api/auth/logout','POST',{},token)).status,200);assert.equal((await mobile('/api/computers','GET',undefined,token)).status,401);
 console.log('PASS real mobile relay: login, RBAC, session start/extend/refund, bar sale, duplicate retry, power safety, exact server report parity and logout');
}
