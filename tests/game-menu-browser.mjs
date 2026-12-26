import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const html=fs.readFileSync('NetCafeServer/public/index.html','utf8');
const settings=html.slice(html.indexOf('<div id="settingsModal"'),html.indexOf('<!-- TAB 1: COMPUTERS MANAGEMENT -->'));
const handlers=html.slice(html.indexOf('    function openSettingsModal()'),html.indexOf('    function renderAdminComputersTable()'));
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1024,height:720}});
 page.setDefaultTimeout(6000);
 let menu={enabled:false,folders:[],revision:0},requests=0,approve=false;
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>approve?d.accept():d.dismiss());
 await page.route('**/*',r=>{
  if(r.request().url()==='https://desk.test/')return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{background:#13141d;color:white;font:14px Segoe UI}.hidden,[hidden]{display:none}button{cursor:pointer}</style>'+settings});
  if(!r.request().url().endsWith('/api/admin/game-menu'))return r.abort();
  requests++;
  if(r.request().method()==='PUT'){
    const incoming=r.request().postDataJSON();
    assert.equal(incoming.revision,menu.revision);
    menu={...incoming,revision:menu.revision+1};
  }
  return r.fulfill({json:{menu,players:[{pc:1,state:'ready'},{pc:2,state:'setup'},{pc:5,state:'service'},{pc:6,state:'desktop'},{pc:7,state:'offline'}]}});
 });
 await page.goto('https://desk.test/');
 await page.addScriptTag({content:`
 let currentUser={role:'administrator',permissions:['*']},authToken='test',vipSettingsDirty;
 function renderAdminComputersTable(){} function renderVipSettings(){} function loadDynamicSchedules(){}
 function loadClientsManagement(){} function loadStaffList(){}
 ${handlers}`});
 await page.evaluate(()=>{openSettingsModal();switchSettingsTab('clientPCs');saveGameMenu();});
 assert.equal(await page.locator('#tabBtn-clientPCs').isVisible(),false);
 assert.equal(requests,0);
 await page.evaluate(()=>{currentUser.role='club_owner';openSettingsModal()});
 await page.click('#tabBtn-clientPCs');
 await page.waitForFunction(()=>!document.querySelector('#gameMenuForm').disabled);
 assert.equal(await page.isChecked('#gameMenuOn'),false);
 await page.check('#gameMenuOn');
 await page.fill('#gameMenuFolders','D:\\ClubGames');
 await page.click('#gameMenuSave');
 assert.equal(requests,1);
 approve=true;
 await page.click('#gameMenuSave');
 await page.waitForFunction(()=>document.querySelector('#gameMenuStatus').textContent.includes('Saqlandi'));
 assert.deepEqual(menu,{enabled:true,folders:['D:\\ClubGames'],revision:1});
 await page.locator('#tabContent-clientPCs').screenshot({path:'.test-output/game-menu/manager.png'});
 assert.equal(await page.locator('input[name=playerMode]').count(),2);
 assert.match(await page.innerText('#pcShellList'),/PC-01 · Tayyor/);
 assert.match(await page.innerText('#pcShellList'),/PC-05 · Texnik xizmat/);
 await page.check('#gameMenuOff');
 await page.click('#gameMenuSave');
 await page.waitForFunction(()=>document.querySelector('#gameMenuStatus').textContent.includes('Saqlandi'));
 assert.equal(menu.enabled,false);
 assert.deepEqual(errors,[]);
 console.log('PASS cashier denied, manager only, default off, cancel, save extra folder, disable');
}finally{await browser.close();}
