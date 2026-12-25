import { chromium } from '../.tools/browser-test/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const html = fs.readFileSync('NetCafeServer/public/index.html','utf8');
for (const [,script] of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new Function(script);
assert.ok(!html.includes('Standart Paketlar'));
const markup=html.slice(html.indexOf('<div id="tabContent-tariffs"'),html.indexOf('<!-- TAB 3: CLIENTS & PREPAID TOP-UP'));
assert.ok(markup.length>1000);
const source=html.slice(html.indexOf('    // --- TAB 2 CONTINUED:'),html.indexOf('    // --- TAB 3: CLIENTS & PREPAID TOP-UP'));
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  const page=await browser.newPage();
  assert.equal(html.includes('id="generalTariffSettings"'),false);
  await page.addScriptTag({content:"let authToken='test';"});
  const quote=html.slice(html.indexOf('    function quoteDurationLabel('),html.indexOf('    function setHoursPreset('));
  await page.setContent(['btnSubmitStart','startModalPrice','startModalPerPcPrice','hoursCalculatedMins','startModalDurationSummary','startModalTotalLabel'].map(id=>`<${id==='btnSubmitStart'?'button':'div'} id="${id}"></${id==='btnSubmitStart'?'button':'div'}>`).join(''));
  await page.addScriptTag({content:`let targetSelectedPcIds=['pc'],priceCalculationRevision=0,currentHourlyRate=7000,calcDebounceTimer;
    fetch=async()=>({ok:false,json:async()=>({error:'2026-11-12 17:00 uchun tarif belgilanmagan. Sozlamalarda tarif kiriting.'})});
    ${quote}`});
  await page.evaluate(()=>calcFromHours(2));
  await page.waitForFunction(()=>document.getElementById('startModalPrice').textContent.includes('17:00'));
  assert.equal(await page.locator('#btnSubmitStart').isDisabled(),true);
  assert.equal(await page.locator('#startModalPerPcPrice').innerText(),'—');
  await page.evaluate(()=>{const option=document.createElement('div');option.id='balancePaymentOption';document.body.append(option);});
  const memberQuote=html.slice(html.indexOf('    function calcClientHours('),html.indexOf('    // 5. Seansni Boshlash'));
  await page.addScriptTag({content:`let selectedCustomer={balance:30000};${memberQuote}`});
  await page.evaluate(()=>{
    targetSelectedPcIds=['pc1','pc2'];
    fetch=async(url,options)=>({ok:true,json:async()=>({price:JSON.parse(options.body).computerId==='pc1'?14000:28000})});
    calcClientHours(2);
  });
  await page.waitForFunction(()=>!document.getElementById('btnSubmitStart').disabled);
  assert.match(await page.locator('#startModalPrice').innerText(),/42[ ,\u00a0]?000/);
  assert.equal(await page.locator('#balancePaymentOption').evaluate(el=>el.classList.contains('hidden')),true);
  await page.evaluate(()=>{fetch=async()=>({ok:false,json:async()=>({error:'17:00 uchun tarif belgilanmagan'})});calcClientHours(2);});
  await page.waitForFunction(()=>document.getElementById('startModalPrice').textContent.includes('17:00'));
  assert.equal(await page.locator('#btnSubmitStart').isDisabled(),true);
  console.log('PASS member single/group quote uses each room interval price and blocks uncovered times');
  console.log('PASS room quotes block missing-time sessions');
  const sourceBetween=(start,end)=>{
    const from=html.indexOf(start),to=html.indexOf(end,from+start.length);
    assert.ok(from>=0 && to>from,start);
    return html.slice(from,to);
  };
  const cashier=await browser.newPage();
  const modules=new Set(['floor-geometry.js','desk-layout.js','club-setup-model.js','club-setup-geometry.js','setup-connection.js']);
  await cashier.route('http://cashier.test/**',route=>{
    const file=new URL(route.request().url()).pathname.slice(1);
    if(!file)return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'});
    if(!modules.has(file))return route.abort();
    return route.fulfill({contentType:'text/javascript',body:fs.readFileSync('NetCafeServer/public/'+file,'utf8')});
  });
  await cashier.goto('http://cashier.test/');
  await cashier.setContent('<style>.hidden{display:none}</style>'+
    sourceBetween('<div id="refundModal"', '<!-- 5.1B MODAL')+
    '<div id="floor-desk-pc1"></div><div id="floor-desk-pc2"></div>');
  await cashier.evaluate(async()=>{await import('/floor-geometry.js');});
  assert.equal(await cashier.evaluate(()=>typeof window.SoftechFloor?.landing),'function');
  await cashier.addScriptTag({content:[
    sourceBetween('    let refundPending =','    // ====='),
    sourceBetween('    function handleDeskMouseDown(', '    function handleZoneHeaderMouseDown('),
    sourceBetween('    function assignDeskRoom(', '    // =====')
  ].join('\n')});
  await cashier.evaluate(()=>{
    const pc={id:'pc1',name:'PC01',activeSession:{sessionId:'s1',totalAmount:0}};
    Object.assign(window,{
      authToken:'test',computersData:[pc],posts:[],warnings:[],checkout:[],
      fetchData(){},alert:msg=>warnings.push(msg),showToast:msg=>warnings.push(msg),
      closeModal:id=>document.getElementById(id).classList.add('hidden'),
      openVipCheckoutModal:(id,data)=>checkout.push(data.sessionId),
      preview:{sessionId:'s1',computerId:'pc1',sessionStatus:'ACTIVE',paidBefore:20000,
        playedMinutes:21,gameBill:7000,refundAmount:13000,barBill:0},
      postMoneyOperation:async(url,body)=>(await fetch(url,{body:JSON.stringify(body)})).json(),
      fetch:async(url,options)=>{
        if(url==='/api/sessions/checkout-preview?sessionId=s1')return {ok:true,json:async()=>preview};
        if(url!=='/api/sessions/stop-early')throw Error(url);
        posts.push(JSON.parse(options.body));
        return {ok:true,json:async()=>({...preview,gameBill:7012,refundAmount:12988})};
      }
    });
    return requestStopSession('pc1');
  });
  const money=async id=>Number((await cashier.locator('#'+id).innerText()).replace(/\D/g,''));
  assert.equal(await money('refundTotalPaid'),20000);
  assert.equal(await money('refundUsedAmount'),7000);
  assert.equal(await money('refundZdachaAmount'),13000);
  await cashier.locator('#btnConfirmRefund').click({timeout:4000});
  await cashier.evaluate(()=>confirmStopEarlyRefund());
  assert.deepEqual(await cashier.evaluate(()=>posts),[{sessionId:'s1',computerId:'pc1',prepaidOnly:true}]);
  assert.equal(await cashier.locator('#btnConfirmRefund').isVisible(),false);
  assert.equal(await money('refundZdachaAmount'),12988);
  assert.equal(await money('refundUsedAmount'),7012);
  await cashier.locator('#refundDismiss').click();
  await cashier.evaluate(async()=>{
    preview.barBill=8000;await requestStopSession('pc1');
    preview.barBill=0;preview.sessionId='s2';await requestStopSession('pc1');
    fetch=async()=>({ok:false,json:async()=>({error:'Preview unavailable'})});
    await requestStopSession('pc1');
  });
  assert.deepEqual(await cashier.evaluate(()=>checkout),['s1']);
  assert.equal(await cashier.evaluate(()=>warnings.at(-1)),'Preview unavailable');
  assert.equal(await cashier.locator('#refundModal').isVisible(),false);
  assert.equal(await cashier.evaluate(()=>posts.length),1);
  console.log('PASS prepaid preview and final receipt, no duplicate close, bar, stale and failed previews');

  await cashier.evaluate(()=>{
    Object.assign(window,{
      isMainLayoutEdit:true,selectedPcIds:new Set(['pc1','pc2']),canvasZoom:1,snapToGrid:false,
      computersData:[{id:'pc1',x:0,y:0},{id:'pc2',x:200,y:0}],
      zonesData:[{id:1,x:0,y:100,width:190,height:150},{id:2,x:200,y:100,width:190,height:150,zone_type:'VIP'}],
      renderInspector(){},clearSmartGuides(){},pushHistorySnapshot(){},renderFloorPlan(){}
    });
    const target=document.getElementById('floor-desk-pc1');
    target.onmousedown=e=>handleDeskMouseDown('pc1',e);
    target.dispatchEvent(new MouseEvent('mousedown',{button:0}));
    window.dispatchEvent(new MouseEvent('mousemove',{clientY:120}));
    window.dispatchEvent(new MouseEvent('mouseup'));
  });
  assert.deepEqual(await cashier.evaluate(()=>computersData.map(pc=>pc.zoneId)),[1,2]);
  const assignments=await cashier.evaluate(()=>{
    // The full 104x82 card must fit, and desks must have distinct, non-overlapping positions.
    const room={id:3,x:0,y:0,width:680,height:440,polygon_points:[{x:0,y:0},{x:680,y:0},{x:0,y:440}]};
    zonesData=[room];
    computersData=[{id:1,x:10,y:10,zoneId:1},{id:2,x:130,y:10,activeSession:{}},{id:3,x:250,y:10},{id:4,x:450,y:70}];
    confirm=()=>false;offerNewRoomAssignment(room);
    const before=computersData.map(pc=>pc.zoneId??null);
    confirm=()=>true;offerNewRoomAssignment(room);
    return [before,computersData.map(pc=>pc.zoneId??null)];
  });
  assert.deepEqual(assignments,[[1,null,null,null],[1,null,3,null]]);
  console.log('PASS group drag across rooms and confirmed assignment of idle desks in a new polygon');


  const ext=await browser.newPage();
  const form=html.match(/<form id="extendForm"[\s\S]*?<\/form>/)[0];
  const ui=html.slice(html.indexOf('    let extensionDesk'),html.indexOf('    let refundPending'));
  const helper=fs.readFileSync('NetCafeServer/public/money-requests.js','utf8');
  const charges=[],dialogs=[];
  ext.on('dialog',async d=>{dialogs.push(d.message());await d.accept();});
  await ext.route('http://desk.test/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<div id="extendModal">'+form+'</div>'});
    const body=route.request().postDataJSON();
    assert.equal(body.sessionId,'sale-1');
    assert.equal(body.computerId,'desk');
    assert.equal(body.expectedEndsAt,'2026-11-21T16:30:00Z');
    if(path.endsWith('/extend-preview')){
      const minutes=body.additionalMinutes??Math.floor(body.addAmount/250);
      if(minutes===12)await new Promise(r=>setTimeout(r,600));
      return route.fulfill({json:{sessionId:body.sessionId,computerId:body.computerId,
        addedMinutes:minutes,addedAmount:minutes*250,previousEndsAt:body.expectedEndsAt,paymentType:'CASH'}});
    }
    assert.equal(path,'/api/sessions/sale-1/extend');
    charges.push(body);
    if(charges.length===1)return route.abort();
    return route.fulfill({json:{requestId:body.requestId,addedMinutes:body.additionalMinutes,addedAmount:body.expectedAmount}});
  });
  await ext.goto('http://desk.test/');
  await ext.addScriptTag({content:`const currentUser={id:7,clubId:1},authToken='test',tariffsData=[{price_per_hour:99999}];
    const computersData=[{id:'desk',name:'PC-05',activeSession:{sessionId:'sale-1',endsAt:'2026-11-21T16:30:00Z'}}];
    const canExtendPcSession=()=>true,formatTime=()=>'00:30:00',fetchData=()=>{},showToast=()=>{};
    const closeModal=id=>document.getElementById(id).hidden=true;
    ${helper}
    ${ui}
    openExtendModal('desk');`});
  await ext.waitForFunction(()=>document.querySelector('#extAmountInput').value==='15000');
  const slow=ext.waitForRequest(r=>r.url().endsWith('/extend-preview')&&r.postDataJSON().additionalMinutes===12);
  const reply=ext.waitForResponse(r=>r.url().endsWith('/extend-preview')&&r.request().postDataJSON().additionalMinutes===12);
  await ext.fill('#extMinutesInput','12');await slow;
  await ext.fill('#extAmountInput','7890');
  await ext.waitForFunction(()=>document.querySelector('#extMinutesInput').value==='31');
  await reply;
  assert.equal(await ext.inputValue('#extMinutesInput'),'31');
  assert.match((await ext.textContent('#extQuoteStatus')).replace(/[\s,]/g,''),/7750/);
  await ext.click('#btnSubmitExtend');
  await ext.waitForFunction(()=>!document.querySelector('#btnSubmitExtend').disabled);
  assert.match(dialogs[0],/Javob olinmadi/);
  await ext.click('#btnSubmitExtend');
  await ext.waitForFunction(()=>document.querySelector('#extendModal').hidden);
  assert.equal(charges.length,2);
  assert.equal(charges[0].expectedAmount,7750);
  assert.equal(charges[0].additionalMinutes,31);
  assert.ok(charges[0].requestId);
  assert.deepEqual(charges[1],charges[0]);
  console.log('PASS extension uses the server quote, ignores late replies and retries a lost receipt with its original ID');

} finally {await browser.close();}
