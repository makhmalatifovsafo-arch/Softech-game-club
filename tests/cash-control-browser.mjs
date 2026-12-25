import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=f=>fs.readFileSync('NetCafeServer/public/'+f,'utf8');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage({viewport:{width:1140,height:780}});
  page.setDefaultTimeout(5000);
  const errors=[],posts=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  let stale=true;
  const controls={ownerLinked:true,waiting:0,limits:{large:50000,fast:10000,minutes:10,percent:80,count:3,window:30},
    alerts:[{type:'MAINTENANCE_ON',at:'2026-12-16 16:05:00',details:{pcNumber:5,cashier:'PC-05'}},
    {type:'REFUND_ALERT',at:'2026-12-16 15:20:00',details:{pcNumber:3,cashier:'Kassir',amount:75000}}],history:[]};
  let shift={id:9,revision:7,openedAt:'2026-12-16 06:00:00',startCash:50000,systemCash:315000,systemCard:120000,expectedCash:365000};
  await page.route('**/*',async route=>{
    const req=route.request();
    if(req.url().includes('?outside=1'))return route.fulfill({json:{success:true,outside:{...controls.outside,n:0,rows:[],next:null}}});
    if(req.url()==='https://desk.test/')return route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0}body{background:#171927}${read('cash-control.css')}</style>
      <button id="shiftControl">Smena va kassa</button><script>let authToken='fixture';${read('cash-control.js')}</script>`});
    if(req.url()!=='https://desk.test/api/shifts/current')return route.abort();
    if(req.method()==='GET')return route.fulfill({json:{success:true,shift,controls}});
    const data=req.postDataJSON();posts.push(data);
    if(data.action==='withdraw'){
      shift.expectedCash-=data.amount;shift.expenses=data.amount;
      return route.fulfill({json:{success:true,withdrawalId:13}});
    }
    if(data.action==='policy'){
      controls.policy={revision:1,required:true};
      return route.fulfill({json:{success:true,policy:controls.policy}});
    }
    if(stale){stale=false;shift.revision++;return route.fulfill({status:409,json:{error:'Pulni qayta sanang.'}});}
    if(data.action==='close'){
      const x={...shift,endCash:data.endCash,cashDifference:data.endCash-shift.expectedCash};shift=null;
      return route.fulfill({json:{success:true,closedShift:x}});
    }
    return route.fulfill({json:{success:true,shift:{id:10,startCash:data.startCash}}});
  });
  await page.goto('https://desk.test/');
  await page.click('#shiftControl');
  const input=page.locator('#ccCash'),submit=page.locator('.ccPrimary');
  assert.ok(await submit.isDisabled());
  for(const [val,label] of [['-500','Butun'],['365 000','Hisob mos'],['380000','Ortiqcha'],['360000','Kamomad']]){
    await input.fill(val);assert.ok((await page.locator('output').innerText()).includes(label));
  }
  await page.locator('textarea').fill('Qaytimni qayta tekshirish kerak');
  await input.blur();fs.mkdirSync('.test-output',{recursive:true});
  await page.locator('dialog').screenshot({path:'.test-output/shift-cash.png'});
  await submit.click();await page.getByRole('alert').waitFor();assert.ok(await submit.isDisabled());
  await page.getByText('Qayta tekshirish',{exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#ccCash')?.value==='');
  await page.setViewportSize({width:390,height:700});
  assert.ok(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await input.fill('0');await submit.click();await page.getByText('Smena #9 yopildi').waitFor();
  assert.equal(posts[1].endCash,0);assert.equal(posts[1].revision,8);
  await page.getByText('Qayta tekshirish',{exact:true}).click();await input.fill('50000');await submit.click();
  await page.getByText('Smena #10 ochildi').waitFor();
  assert.deepEqual(posts[2],{action:'open',startCash:50000});assert.deepEqual(errors,[]);
  shift={id:10,revision:9,startCash:50000,systemCash:0,systemCard:0,expectedCash:50000,openedAt:Date.now()};
  Object.assign(controls,{canManage:true,policy:{required:false,revision:0},
    outside:{date:'2026-12-16',n:1,cash:2000,card:0,rows:[{id:1,operation:'TOPUP',cashier:'<img>',amount:2000,channel:'CASH',recorded:Date.now()}]},
    history:[9,8].map(id=>({...shift,id,actual:id===9?30000:50000,expected:50000,expenses:0,collected:0,difference:id===9?-20000:0,
      openedAt:Date.now()-(id===9?10:20)*3600000,closedAt:Date.now()-(id===9?0:10)*3600000,
      cashier:id===9?'Kassir 2':'Kassir 1',openedBy:'Klub egasi'}))});
  await page.getByText('Qayta tekshirish',{exact:true}).click();
  await page.click('#ccPolicy');await page.getByText('Smena tartibi saqlandi.').waitFor();
  assert.deepEqual(posts[3],{action:'policy',revision:0,required:true});
  await page.getByText('Inkassatsiya yoki xarajat',{exact:true}).click();
  await page.selectOption('#ccOut select','EXPENSE');
  await page.fill('#ccOut [name=amount]','60000');await page.fill('#ccOut [name=note]','Elektr');
  await page.click('#ccOut button');assert.equal(posts.length,4);
  await page.fill('#ccOut [name=amount]','15 000');await page.click('#ccOut button');
  await page.getByText('Chiqim №13 saqlandi.').waitFor();
  assert.equal(posts[4].revision,9);assert.equal(posts[4].amount,15000);
  await page.setViewportSize({width:1200,height:1200});
  await input.fill('35000');await input.blur();
  await page.locator('dialog').screenshot({path:'.test-output/shift-owner.png'});
  await page.setViewportSize({width:390,height:700});
  await page.getByText(/Smenasiz amallar · bugun/).click();
  assert.equal(await page.locator('#ccReport img').count(),0);
  await page.click('#ccFilter');await page.getByText('Kun bo‘yicha · 0 ta amal').waitFor();
  await page.getByText(/Oxirgi yopilgan smenalar/).click();
  assert.match(await page.innerText('#ccCompare'),/Kamomad/);
  assert.ok(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.setViewportSize({width:1200,height:1200});
  await page.locator('details.ccHistory').last().screenshot({path:'.test-output/shift-compare.png'});
  await page.locator('.ccPick select').last().selectOption('0');
  assert.match(await page.innerText('#ccCompare'),/ikki xil/);
  const src=read('app.js');
  const block=(from,to)=>src.slice(src.indexOf('function '+from+'('),src.indexOf('function '+to+'('));
  const index=read('index.html');
  const table=index.slice(index.indexOf('<div id="reportTabContent-shifts"'),index.indexOf('<!-- Tab 1: O\'yin Seanslari Jadvali -->'));
  await page.locator('dialog header button').click();
  await page.evaluate(html=>document.body.insertAdjacentHTML('beforeend',html),table);
  await page.addScriptTag({content:'let reportActiveTab,reportDataCache;'+
    block('formatUzs','renderReportsView')+block('renderReportShiftsTable','setAuditCategoryFilter')+
    block('escapeHtml','formatPcLabel')+block('exportReportsCSV','closeShiftPrompt')});
  const csv=await page.evaluate(async()=>{
    const row={id:9,cashierName:'Kassir',closedBy:'Owner',note:'=1+1 <img>',startCash:50000,systemCash:315000,
      systemCard:120000,expectedCash:365000,endCash:360000,difference:-5000,isClosed:true};
    reportDataCache={shifts:[row]};
    switchReportTab('shifts');renderReportShiftsTable([row]);
    let csv;URL.createObjectURL=blob=>{csv=blob;return 'blob:mock';};HTMLAnchorElement.prototype.click=()=>{};
    exportReportsCSV();return await csv.text();
  });
  assert.equal(await page.locator('#reportTabContent-shifts.hidden').count(),0);
  assert.equal(await page.locator('#reportShiftsTableBody img').count(),0);
  assert.match(await page.locator('#reportShiftsTableBody').innerText(),/Kamomad/);
  assert.match(csv,/365000,360000,-5000,"'=1\+1 <img>"/);
  assert.deepEqual(errors,[]);
  console.log('PASS shift modal on desktop and mobile, validation, stale refresh, zero cash, opening float');
}finally{await browser.close();}
