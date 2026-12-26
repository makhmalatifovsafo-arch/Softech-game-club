import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'msedge',headless:true});
const baseline=process.argv.includes('--baseline');
const output='.test-output/mobile-check';
fs.mkdirSync(output,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(6000);
 const user={role:'club_owner',username:'owner',permissions:['*']};
 const date='2026-12-25',name='Sinov klubi';
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 let slow=false,requests=0,fail=false,large=false;
 await page.addInitScript(v=>localStorage.setItem('softech-mobile',JSON.stringify(v)),{user,name,clubId:22,token:'mbl_mock'});
 await page.route('**/*',async route=>{
  const {pathname:p,searchParams:q}=new URL(route.request().url());
  if(p==='/version-label.js')return route.fulfill({path:'public/version-label.js'});
  if(p==='/api/version')return route.fulfill({json:{version:'1.3.27'}});
  if(p.startsWith('/mobile/')){
    const file='public'+p+(p.endsWith('/')?'index.html':'');
    if(fs.existsSync(file))return route.fulfill({path:file});
  }
  if(!p.endsWith('/dashboard/data'))return route.fulfill({json:{enabled:false}});
  const resource=q.get('resource'),from=q.get('from')||date,to=q.get('to')||date;
  const meta={serverDate:date,capturedAt:new Date().toISOString(),serverOnline:true,snapshotFresh:true,missingDates:[]};
  if(resource==='computers')return route.fulfill({json:{user,name,meta,data:[
   {id:1,name:'PC-01',roomName:'Umumiy zal',status:'AVAILABLE',isOnline:true,currentRate:10000},
   {id:2,name:'PC-02',roomName:'VIP',isOnline:false,lastHeartbeat:date,currentRate:15000},
   {id:3,name:'PC-03',roomName:'VIP',isOnline:true,currentRate:15000,activeSession:{isPostpaid:true,totalWithBar:5000}}
  ]}});
  requests++;
  await delay(slow?1100:65);
  if(fail)return route.fulfill({status:409,json:{error:'Hisobot hali yuklanmagan'}});
  const different=from!==date;
  const breakdown={cash:different?30000:1285000,card:320000,total:different?350000:1605000,receipts:{GAME:{CASH:different?0:1025000,CARD:280000},TOPUP:{CASH:different?0:100000,CARD:0},BAR:{CASH:different?30000:160000,CARD:40000},OTHER:{CASH:0,CARD:0}},gameBalance:70000,barBalance:10000,
   rows:[{description:'Cola',category:'BAR',createdAt:date,quantity:1,amount:15000,unitPrice:15000,paymentMethod:'CASH',computerName:'PC-03'}]};
  const data={filter:{from,to},breakdown,summary:{barRevenue:210000,barProfit:75000},dailyTotals:[{date:from,cash:breakdown.cash,card:breakdown.card,total:breakdown.total}],products:[{name:'Cola',sales:15000,quantity:1}]};
  if(different)meta.missingDates=['2026-12-22'];
  if(large){
   if(q.get('view')==='summary'){breakdown.rows=[];data.detailCount=150;}
   else breakdown.rows=Array.from({length:150},(_,i)=>({...breakdown.rows[0],description:'Cola '+i}));
  }
  return route.fulfill({json:{user,name,meta,data}});
 });
 await page.goto('https://desk.test/mobile/');
 await page.waitForSelector('#reportCategory');
 await page.waitForFunction(()=>!document.querySelector('#refresh').disabled);
 await page.locator('[data-release-close]').first().click();
 await page.screenshot({path:output+(baseline?'/old.png':'/report.png'),animations:'disabled'});
 slow=true;
 const before=requests;
 await page.click('#refresh');
 const deadline=Date.now()+5000;
 while(requests===before&&Date.now()<deadline)await delay(5);
 assert.ok(requests>before);
 const start=Date.now();
 await page.click('[data-tab=computers]');
 await page.waitForSelector('.pc-number');
 const elapsed=Date.now()-start;
 console.log('PC tab after stalled 1100ms report:',elapsed,'ms');
 if(!baseline){
  assert.ok(elapsed<800);
  slow=false;
  await page.fill('#pcSearch','vip');
  assert.equal(await page.locator('#pcResults article:visible').count(),2);
  await page.selectOption('#pcFilter','offline');
  assert.equal(await page.locator('#pcResults article:visible .pc-number').innerText(),'PC-02');
  await page.click('#pcReset');
  assert.equal(await page.locator('#pcResults article:visible').count(),3);
  await page.screenshot({path:output+'/computers.png',animations:'disabled'});
  await page.setViewportSize({width:320,height:760});
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),'PC overflow');
  await page.setViewportSize({width:390,height:844});
  await page.click('[data-tab=reports]');
  await page.waitForSelector('#reportCategory');
  await page.click('[data-period="7"]');
  await page.waitForSelector('.sync-warning');
  await delay(1200);
  assert.match(await page.innerText('#content'),/Qisman/);
  assert.equal(await page.locator('[name=from]').inputValue(),'2026-12-19');
  await page.screenshot({path:output+'/partial.png'});
  for(const width of [320,390,768]){
    await page.setViewportSize({width,height:800});
    assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true,'overflow '+width);
  }
  fail=true;
  await page.click('[data-period="1"]');
  await page.waitForSelector('[data-retry]');
  assert.equal(await page.locator('#exportCsv').count(),0);
  fail=false;
  await page.click('[data-retry]');
  await page.waitForSelector('#reportCategory');
  assert.equal(await page.locator('[name=from]').inputValue(),date);
  large=true;
  await page.click('#refresh');
  await page.click('#loadDetail');
  await page.waitForSelector('#reportRows');
  await page.click('#reportNext');
  assert.equal(await page.locator('#reportRows tr').count(),50);
  const req=requests;
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await delay(160);
  assert.equal(requests,req);
  const download=page.waitForEvent('download');
  await page.click('#exportCsv');
  const csv=fs.readFileSync(await (await download).path(),'utf8');
  assert.equal(csv.split('\r\n').length,151);
  assert.match(csv,/Cola 149/);
  assert.deepEqual(errors,[]);
  console.log('PASS navigation, latest report, partial, mobile widths and recovery');
 }
}finally{await browser.close();}
