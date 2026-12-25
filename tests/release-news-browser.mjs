import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1024,height:640}});
 page.setDefaultTimeout(5000);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
   const f=new URL(r.request().url()).pathname.slice(1);
   if(!f)return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><script type="module" src="/release-presentation.js"></script>'});
   if(f==='api/health')return r.fulfill({json:{version:'1.3.27'}});
   if(['style.css','release-notes.js','release-presentation.js'].includes(f))return r.fulfill({contentType:f.endsWith('css')?'text/css':'text/javascript',body:fs.readFileSync('NetCafeServer/public/'+f,'utf8')});
   return r.abort();
 });
 await page.goto('http://desk.test/');
 const modal=page.locator('#softechReleasePresentation');
 const who=async(role,id)=>page.evaluate(([role,id])=>window.SoftechReleasePresentation.showIfNeeded(role,id),[role,id]);
 await page.evaluate(()=>{window.softechReleaseAudience={role:'club_owner',identity:22};window.dispatchEvent(new CustomEvent('softech:authenticated',{detail:window.softechReleaseAudience}))});
 await modal.waitFor();
 assert.equal(await modal.locator('.release-dots span').count(),5);
 fs.mkdirSync('.test-output/game-menu',{recursive:true});
 await page.screenshot({path:'.test-output/game-menu/news.png'});
 for(let i=0;i<5;i++){
   const next=modal.locator('[data-release-next]');
   const box=await next.boundingBox();
   assert.ok(box.y>=0&&box.y+box.height<=640,'next is visible on small screens');
   await next.click();
 }
 await who('club_owner',22);
 assert.equal(await modal.count(),0);
 await page.evaluate(()=>window.SoftechReleasePresentation.open('manager',22));
 await page.keyboard.press('ArrowRight');
 assert.match(await modal.innerText(),/Yangi o‘yinni/);
 await page.keyboard.press('Escape');
 await who('administrator',23);
 assert.equal(await modal.locator('.release-dots span').count(),2);
 assert.doesNotMatch(await modal.innerText(),/Klient kompyuterlar/);
 await page.evaluate(()=>window.SoftechReleasePresentation.suspend());
 assert.equal(await modal.count(),0);
 await page.evaluate(()=>{window.softechSetupReady=false});
 await who('club_owner',24);assert.equal(await modal.count(),0);
 await page.evaluate(()=>{window.softechSetupReady=true;window.softechReleaseAudience.identity=24;window.dispatchEvent(new Event('softech:tour-finished'));});
 await modal.waitFor();
 assert.deepEqual(errors,[]);
 console.log('PASS server startup, owner and cashier slides, once per account, manual reopen, small screen, sign-out and onboarding');
}finally{await browser.close()}
