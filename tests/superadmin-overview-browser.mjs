import {offers} from '../src/services/subscriptionPlans.js';
import { chromium } from '../.tools/browser-test/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const browser=await chromium.launch({channel:'msedge',headless:true});
const out='.test-output/admin-ui';
fs.mkdirSync(out,{recursive:true});
const clubs=['Arena One','Pixel Zone','Cyber Hall','Level Five','Delta Club','Neo Gaming'].map((name,i)=>({
 id:20+i,name,city:['Toshkent','Samarqand','Buxoro'][i%3],owner_phone:i?'99890999999'+i:null,
 status:i===3?'BLOCKED':'ACTIVE',license_expires_at:new Date(Date.now()+(i===2?4:32+i)*86400000).toISOString(),
 recovery_health:{ready:true,latest:i===4?null:'1.3.27'},server_version:i===2?'1.3.9':'1.3.27',
 is_online_now:i!==1,offline_minutes:i===1?28:0,actual_workstations:20,online_pcs:20,occupied_pcs_now:i===1?0:7+i,
 today_revenue:i===4?null:[1250000,650000,546000,178000,0,800000][i]
}));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
try{
 for(const [source,width] of [['public',390],['SoftechCloudAdmin/public',1366]]){
  const p=await browser.newPage({viewport:{width,height:880},serviceWorkers:'block'});
  p.setDefaultTimeout(6000);
  const errors=[],payments=[],commands=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  p.on('dialog',d=>d.accept());
  const expires=new Date(Date.now()+14*86400000).toISOString();
  const trial={id:21,name:'Test 21',plan:'TRIAL',offers:offers({status:'ACTIVE',total_workstations:20,subscription_plan:'TRIAL'}),totalWorkstations:20,licenseExpiresAt:expires,tariff:{type:'PER_PC',monthlyFee:0},licenseStatus:{code:'GREEN',daysLeft:14}};
  let calls=0,broken=false,slow=false,billingCalls=0;
  await p.addInitScript(()=>localStorage.setItem('softech_access_token','fixture'));
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),key=u.pathname;
   if(u.origin!=='https://admin.test')return r.abort();
   const ok=json=>r.fulfill({json:{success:true,...json}});
   if(key==='/api/telemetry/summary'){
    calls++;
    if(broken)return r.fulfill({status:503,json:{success:false}});
    return ok({clubs,summary:{clubs:{total:6,onlineNow:5},workstations:{occupiedNow:49,totalNetwork:120},revenue:{todayTotal:3424000,barTotal:428000,sessionsCount:197,reportingClubs:5,netReceipts:3554000,receiptClubs:5}}});
   }
   if(key==='/api/telemetry/clubs'&&r.request().method()==='POST'){
     const f=r.request().postDataJSON();
     assert.equal(f.licenseDays,14);assert.equal(f.totalWorkstations,25);
     return ok({club:{name:f.name,id:88,licenseKey:'TEST-ONLY'}});
   }
   if(key==='/api/telemetry/clubs'){
    if(slow)await delay(850);
    return ok({clubs});
   }
   if(key==='/api/billing/summary'){
    billingCalls++;
    return ok({summary:{totalClubs:1,mrr:500000,statusCounts:{green:0,yellow:1,red:0},recentPayments:[]},clubs:[{id:20,name:'Arena One',ownerPhone:null,totalWorkstations:25,tariff:{type:'PER_PC',monthlyFee:500000,pricePerPc:20000},licenseStatus:{code:'YELLOW',daysLeft:2}},trial]});
   }
   if(key==='/api/billing/clubs')throw Error('Redundant request');
   if(key==='/api/billing/payments'){
    payments.push(r.request().postDataJSON());
    if(payments.length===1)return r.fulfill({status:503,json:{error:'Sinov'}});
    return ok({clubName:'Arena One',amount:500000,paymentMethod:'CASH',newExpiryDate:'2027-01-25'});
   }
   if(key==='/api/analytics/platform')return ok({summary:{totalRevenue:3400000,avgDailyRevenue:300000,topClub:'Arena One',peakHour:'16:00'},dynamicRevenue:[],topClubs:[],hourlyPeak:[]});
   if(key==='/api/telemetry/clubs/20')return ok({club:clubs[0],workstations:[
     {pcNumber:5,status:'AVAILABLE',clientVersion:'1.3.9',serverVersion:'1.3.27'},
     {pcNumber:'6',status:'OFFLINE'}
   ],kassa:{}});
   if(key==='/api/telemetry/commands/20'){
    commands.push(r.request().postDataJSON());
    if(commands.length===1)return r.fulfill({status:503,json:{success:false}});
    return ok({});
   }
   if(key.startsWith('/api/'))return ok({requests:[],history:[],version:'1.3.27'});
   const root=path.resolve(source),file=path.resolve(root,'.'+(key==='/'?'/index.html':key));
   if(file.startsWith(root+path.sep)&&fs.existsSync(file))return r.fulfill({path:file});
   return r.abort();
  });
  await p.goto('https://admin.test/');
  const visible=s=>p.waitForSelector(s);
  const shot=name=>p.screenshot({path:out+'/'+name+'-'+width+'.png',animations:'disabled'});
  const fits=async name=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflow at '+width);
  await visible('#saRows .sa-row');
  assert.match(await p.innerText('#saStats'),/3\s424\s000/);
  assert.match(await p.innerText('#saStats'),/3\s554\s000/);
  await shot('home');await fits('home');
  await p.evaluate(()=>window.openAddClubModal());
  await p.fill('#wizardClubName','Test Club');await p.fill('#wizardOwnerName','Test Manager');
  await p.fill('#wizardOwnerPhone','+998000000000');
  await p.click('[onclick="window.goToWizardStep(2)"]');
  await p.fill('#wizardPcsInput','');
  await p.locator('#wizardPcsInput').pressSequentially('25');
  assert.equal(await p.inputValue('#wizardPcsInput'),'25');
  assert.match((await p.textContent('#businessPreview')).replace(/\D/g,''),/^750000$/);
  await fits('new club');await shot('trial');
  await p.click('#btnSubmitClubWizard');
  await p.waitForFunction(()=>document.getElementById('addClubModalContainer').textContent.includes('TEST-ONLY'));
  await p.evaluate(()=>window.closeAddClubModal());
  await p.click('[title=Yangilash]');await p.waitForTimeout(200);
  assert.equal(calls,2);
  await p.click('#saStats [data-filter=OFFLINE]');
  assert.equal(await p.locator('.sa-row').count(),1);
  slow=true;
  await p.click('#navTabClubs');
  await p.click('#navTabDashboard');
  await delay(1000);
  assert.equal(await p.locator('.sa-row').count(),6);
  slow=false;
  await p.click('#navTabUpdates');await visible('.sa-row');
  await p.click('[data-filter=LATE]');
  assert.equal(await p.locator('.sa-row').count(),1);
  assert.match(await p.innerText('.sa-row'),/Cyber Hall/);
  await p.click('#navTabClubs');
  await p.fill('#clubSearchInput','№22');
  assert.match(await p.innerText('#clubsCardsContainer'),/Cyber Hall/);
  await p.fill('#clubSearchInput','998909999991');
  assert.match(await p.innerText('#clubsCardsContainer'),/Pixel Zone/);
  await p.fill('#clubSearchInput','');
  await fits('directory');await shot('clubs');
  await p.click('[onclick="openClubDetailInspector(20)"]');
  await visible('[data-server-diagnostics]');
  assert.doesNotMatch(await p.innerText('#dashboardContent'),/192\.168\.1\.100|998901112233/);
  await fits('detail');
  await p.click('[data-desk="6"]');
  assert.ok(await p.locator('#updateDesk').isDisabled());
  await p.click('#pcDetailModalContainer [onclick="closeInspectorWorkstationModal()"]');
  await p.click('[data-desk="5"]');
  await p.click('#updateDesk');
  await p.locator('#updateDesk').filter({hasText:'Qayta urinish'}).click();
  await p.locator('#updateDesk').filter({hasText:'Navbatda'}).waitFor();
  assert.equal(commands.length,2);
  assert.equal(commands[0].payload.pcNumber,'5');
  assert.equal(commands[0].action,'FORCE_CLIENT_UPDATE');
  assert.match(commands[0].requestId,/^[a-f0-9-]{36}$/);
  assert.deepEqual(commands[0],commands[1]);
  await p.click('#pcDetailModalContainer [onclick="closeInspectorWorkstationModal()"]');
  await p.click('#navTabFinance');
  await p.fill('#billingSearch','№21');assert.equal(await p.locator('[onclick="openPaymentModal(20)"]').count(),0);
  await p.fill('#billingSearch','№20');
  await p.click('[onclick="openPaymentModal(20)"]');
  const submit='#paymentModalContainer [type=submit]';
  await p.click(submit);await p.waitForTimeout(180);
  await p.click(submit);
  await p.waitForSelector('#paymentModalContainer',{state:'detached'});
  await p.click('[onclick="openPaymentModal(20)"]');await p.click(submit);
  await p.waitForSelector('#paymentModalContainer',{state:'detached'});
  assert.equal(payments.length,3);
  assert.equal(payments[0].requestId,payments[1].requestId);
  assert.notEqual(payments[1].requestId,payments[2].requestId);
  assert.equal(billingCalls,3);await fits('billing');
  await p.fill('#billingSearch','№21');
  await p.click('[onclick="openPaymentModal(21)"]');
  assert.equal(await p.inputValue('#inputPaymentAmount'),'400000');
  await p.selectOption('#inputPlan','BUSINESS');
  await p.selectOption('#inputPaymentMonths','12');
  assert.equal(await p.inputValue('#inputPaymentAmount'),'6120000');
  await p.click(submit);assert.equal(payments.length,3);
  await p.check('#paymentVerified');
  await fits('plan');
  await p.screenshot({path:out+'/plans-'+width+'.png'});
  await p.click(submit);await p.waitForSelector('#paymentModalContainer',{state:'detached'});
  assert.equal(payments[3].expectedExpiry,expires);assert.equal(payments[3].plan,'BUSINESS');
  assert.equal(payments[3].amount,6120000);assert.equal(payments[3].seats,20);
  await p.click('#navTabAnalytics');await visible('#bookingAudience');await fits('analytics');
  broken=true;
  await p.click('#navTabDashboard');await visible('[data-retry]');
  assert.equal(await p.locator('#saStats').count(),0);
  broken=false;await p.click('[data-retry]');await visible('#saRows');
  await p.setViewportSize({width:320,height:760});await fits('narrow');
  assert.deepEqual(errors,[]);
  console.log('PASS',source,width,'navigation, refresh, versions, search, payments, failure handling');
  await p.close();
 }
}finally{await browser.close();}
