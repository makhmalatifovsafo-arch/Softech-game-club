import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// Load the actual page and complete ES module graph. Testing the modal alone
// misses dashboard.js replacing its global handlers after imports finish.
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  for(const [source,width] of [['public',390],['SoftechCloudAdmin/public',1280]]){
    const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
    await context.addInitScript(()=>localStorage.setItem('softech_access_token','fixture'));
    const page=await context.newPage();page.setDefaultTimeout(10000);
    const errors=[],sent=[];page.on('pageerror',error=>errors.push(error.message));
    let updated=false;
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='http://controls.test')return route.abort();
      if(url.pathname==='/api/clubs/7/kiosk-rebind'){
        assert.deepEqual(route.request().postDataJSON(),{clubId:7,pc:5,server:'192.168.10.10'});
        return route.fulfill({json:{code:'0000111122223333',ip:'192.168.10.15'}});
      }
      if(url.pathname==='/api/clubs/7/kiosk-access'){
        const write=route.request().method()==='PUT';
        if(write){
          assert.deepEqual(route.request().postDataJSON(),{clubId:7,password:'fixture‑only',confirmation:'fixture‑only'});
          updated=true;
        }
        return route.fulfill({json:{success:true,kiosk:{revision:updated?3:0,pcs:updated&&!write?[[1,'ok'],[2,'waiting']]:[]}}});
      }
      if(url.pathname.startsWith('/api/')){
        if(route.request().method()==='POST'){
          sent.push({url:url.pathname,...route.request().postDataJSON()});
          return route.fulfill({json:{success:true,message:'Queued',commandId:123}});
        }
        if(url.pathname==='/api/telemetry/clubs')return route.fulfill({json:{success:true,clubs:[7,8].map(id=>({id,name:'Club '+id,status:'ACTIVE',is_online:true,computers_count:3,today_revenue:0}))}});
        return route.fulfill({json:{success:true,version:'1.1.0',requests:[],history:[]}});
      }
      const root=path.resolve(source),file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
      const type={'.js':'application/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.json':'application/json'}[path.extname(file)]||'application/octet-stream';
      return route.fulfill({contentType:type,body:fs.readFileSync(file)});
    });
    await page.goto('http://controls.test/');
    await page.locator('#navTabClubs').click();
    const open=id=>page.locator(`button[onclick^="openRemoteCommandModal(${id},"]`).click();
    const modal=page.locator('#remoteCommandModal');
    await open(7);
    const kiosk=modal.locator('#kioskPasswordForm');
    await kiosk.locator('input[name=password]').fill('fixture‑only');
    await kiosk.locator('input[name=confirmation]').fill('fixture‑only');
    page.once('dialog',dialog=>dialog.accept());
    await kiosk.getByText('Klient parolini yangilash').click();
    await kiosk.getByText(/Bulutda saqlandi/).waitFor();
    assert.equal(await kiosk.locator('input[name=password]').inputValue(),'');
    await kiosk.getByText('Yetkazilishini tekshirish').click();
    await kiosk.getByText(/1 \/ 2 ta PC/).waitFor();
    assert.match(await kiosk.innerText(),/PC-02/);
    console.log('PASS Super Admin kiosk form at '+width+'px, confirmation and partial progress');
    const rebind=modal.locator('#rebindForm');
    await rebind.locator('[name=pc]').fill('5');
    await rebind.locator('[name=server]').fill('192.168.10.1 0');
    await rebind.getByText('Bir martalik kod olish').click();
    await rebind.getByText(/formati noto/).waitFor();
    await rebind.locator('[name=server]').fill('\u200e192.168.10.10:5000\u200b');
    page.once('dialog',dialog=>{assert.ok(dialog.message().includes('192.168.10.10 kassasiga'));return dialog.accept();});
    await rebind.getByText('Bir martalik kod olish').click();
    await rebind.getByText(/0000 1111 2222 3333/).waitFor();
    console.log('PASS single desk relink form at '+width+'px');
    await modal.getByRole('button',{name:/Xabar$/}).click();
    assert.equal(await modal.locator('#inputBroadcastTarget').inputValue(),'SINGLE');
    await modal.locator('#inputBroadcastMessage').fill('Club 7 uchun sinov xabari');
    await modal.getByRole('button',{name:'Xabarni Yuborish'}).click();
    await modal.waitFor({state:'hidden'});
    assert.equal(sent[0].url,'/api/telemetry/commands/7');
    assert.equal(sent[0].action,'BROADCAST_ANNOUNCEMENT');
    assert.equal(sent[0].payload.message,'Club 7 uchun sinov xabari');
    assert.equal(sent[0].payload.requireDismiss,true);
    await open(8);
    await modal.getByRole('button',{name:/Litsenziya$/}).click();
    await modal.getByText('Faollashtirish',{exact:true}).waitFor();
    await modal.getByRole('button',{name:/Server$/}).click();
    await modal.getByRole('button',{name:'Serverni eng yangi versiyaga majburiy yangilash'}).click();
    await modal.waitFor({state:'hidden'});
    assert.equal(sent[1].url,'/api/telemetry/commands/8');assert.equal(sent[1].action,'FORCE_UPDATE');
    await open(7);await modal.getByRole('button',{name:/Server$/}).click();
    await page.locator('#remoteCommandProgress').evaluateAll(elements=>elements.forEach(element=>element.remove()));
    await modal.getByRole('button',{name:'Barcha client kompyuterlarni yangilash'}).click();
    await modal.waitFor({state:'hidden'});
    assert.equal(sent[2].action,'FORCE_CLIENT_UPDATE');
    await open(7);await modal.getByRole('button',{name:/Server$/}).click();
    await page.locator('#remoteCommandProgress').evaluateAll(elements=>elements.forEach(element=>element.remove()));
    await modal.getByRole('button',{name:'Darhol',exact:true}).click();
    await modal.getByRole('button',{name:'Serverni Qayta Ishga Tushirish',exact:false}).click();
    await modal.waitFor({state:'hidden'});
    assert.equal(sent[3].action,'RESTART_SERVER');assert.equal(sent[3].payload.delaySeconds,0);
    await page.locator('#remoteCommandProgress').evaluateAll(elements=>elements.forEach(element=>element.remove()));
    page.on('dialog',d=>d.accept());
    const recover=page.getByRole('button',{name:'Klubni tiklash',exact:true}).first();
    await Promise.all([page.waitForResponse(r=>r.url().includes('/commands/7')&&r.request().method()==='POST'),recover.click()]);
    assert.equal(sent[4].action,'RECOVER_CLUB');assert.equal(sent[4].url,'/api/telemetry/commands/7');
    assert.match(sent[4].requestId,/^[a-f0-9-]{36}$/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    for(const [action,name] of [['EXTEND','Muddatni uzaytirish'],['LOCK','Klubni bloklash'],
      ['UNLOCK','Blokdan chiqarish'],['ACTIVATE','Faollashtirish'],['SYNC_LICENSE','Litsenziyani sinxronlash'],
      ['DIAGNOSE_SERVER','Diagnostika']]){
      await page.locator('#remoteCommandProgress').evaluateAll(elements=>elements.forEach(element=>element.remove()));
      await open(8);
      await modal.getByRole('button',{name:/Litsenziya$/}).click();
      await modal.locator('#inputExtensionDays').fill('13');
      if(action==='LOCK')await modal.locator('#lockReason').fill('Testing');
      const before=sent.length;
      await modal.getByRole('button',{name,exact:true}).click();
      await modal.waitFor({state:'hidden'});
      assert.equal(sent.length,before+1);
      const job=sent.at(-1);
      assert.equal(job.url,'/api/telemetry/commands/8');
      assert.equal(job.action,action);
      assert.deepEqual(job.payload,action==='EXTEND'?{days:13}:action==='LOCK'?{reason:'Testing'}:{});
      assert.match(job.requestId,/^[a-f0-9]{36}$/);
    }
    assert.equal(new Set(sent.slice(4).map(job=>job.requestId)).size,7);
    assert.deepEqual(errors,[]);
    console.log(`PASS ${source}: actual club controls show Xabar, dispatch to selected club, reopen correctly and retain license/restart/force-update actions`);
    await context.close();
  }
} finally {await browser.close();}
