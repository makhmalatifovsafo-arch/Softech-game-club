import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const guard=fs.readFileSync('NetCafeServer/public/licenseGuard.js','utf8');
const admin=fs.readFileSync('public/views/remoteControlModal.js','utf8');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage({viewport:{width:1024,height:600}});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  let active=false,confirmed=0;
  const ticket='B3F49765ABCDEF01',code='4567987600018453';
  await page.route('**/*',r=>{
    const req=r.request(),url=new URL(req.url());
    if(url.pathname==='/api/license/status')return r.fulfill({json:active?{state:'ACTIVE',isOperational:true}:
      {state:'HWID_MISMATCH',canRecoverCashier:true,deviceCheck:{reason:'INCOMPLETE_WMI',cpu:true,board:false,adapters:1},hwid:'TEST'}});
    if(url.pathname==='/api/license/recover-cashier'){
      const data=req.postDataJSON();
      if(data.action==='begin')return r.fulfill({json:{ticket,clubId:35}});
      assert.deepEqual(data,{action:'confirm',code,ticket});confirmed++;active=true;
      return r.fulfill({json:{success:true}});
    }
    if(url.pathname==='/api/clubs/35/cashier-recovery'){
      assert.equal(req.headers().authorization,'Bearer demo');
      assert.deepEqual(req.postDataJSON(),{clubId:35,ticket});
      return r.fulfill({json:{code}});
    }
    if(url.pathname==='/admin')return r.fulfill({contentType:'text/html',body:'<meta charset="utf-8"><div id="remoteCommandModal"></div><script type="module">'+admin+
      '\nlocalStorage.setItem("softech_access_token","demo");remoteControlState.activeClubId=35;remoteControlState.activeTab="LICENSE";renderRemoteControlModalContent();</script>'});
    return r.fulfill({contentType:'text/html',body:'<meta charset="utf-8"><body><script>'+guard+'</script></body>'});
  });
  await page.goto('http://127.0.0.1:5000/');
  await page.getByText(/Adapterlar 1/).waitFor();
  await page.getByRole('button',{name:/Super Admin uchun/}).click();
  await page.getByText('№35 · B3F4 9765 ABCD EF01').waitFor();
  const field=page.getByLabel('Super Admin kodi');
  await field.fill('4567');await page.evaluate(()=>window.checkLicenseNow());
  assert.equal(await field.inputValue(),'4567');
  await field.fill('4567 9876 0001 8453');await page.getByRole('button',{name:'Tasdiqlash'}).click();
  await page.locator('#softechLicenseLockOverlay').waitFor({state:'hidden'});
  assert.equal(confirmed,1);
  active=false;await page.goto('http://remote.test/');
  await page.getByText(/Adapterlar 1/).waitFor();
  assert.equal(await page.locator('#cashierRecovery').isVisible(),false);
  await page.setViewportSize({width:375,height:640});
  await page.goto('http://super.test/admin');
  await page.locator('summary').click();
  page.on('dialog',d=>d.accept());
  await page.locator('[name=ticket]').fill('b3f4 9765 abcd ef01');
  await page.getByRole('button',{name:/Kassa uchun bir/}).click();
  await page.getByText(/4567 9876 0001 8453/).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS cashier diagnostics, local-only recovery, polling preserves input, mobile admin code');
}finally{await browser.close();}
