// Exercise the production editor handlers and wizard in two isolated tabs.
import {chromium} from '../.tools/browser-test/node_modules/playwright/index.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {emptySetupDraft,normalizeSetupDraft,evaluateSetupDraft} from '../NetCafeServer/src/services/clubSetup.js';
const root='NetCafeServer/public/',html=readFileSync(root+'index.html','utf8');
const origin='http://127.0.0.1:5000',errors=[];
let floor={layoutVersion:'a'.repeat(64),zones:[{id:1,name:'Eski zal',zone_type:'STANDARD',x:0,y:0,width:560,height:360,color:'#38bdf8',polygon_points:null}],
  computers:[{id:'pc_22_1',pcNumber:1,name:'PC-01',zone:'STANDARD',zoneId:1,x:60,y:80,status:'OFFLINE',rotation:0}]};
function live(){
  const r=floor.zones[0],pc=floor.computers[0];
  return {...emptySetupDraft(),expectedComputers:1,rooms:[{id:'room_1',type:r.zone_type,name:r.name,x:r.x,y:r.y,width:r.width,height:r.height,...(r.polygon_points?{polygonPoints:JSON.parse(r.polygon_points)}:{})}],
    computers:[{id:'pc_1',number:1,name:pc.name,roomId:'room_1',x:pc.x,y:pc.y,ip:'',mac:''}]};
}
let state={revision:2,appliedDraft:true,draft:live(),baseFingerprint:floor.layoutVersion};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const context=await browser.newContext();
  await context.addInitScript(()=>localStorage.setItem('softech_token','fixture'));
  await context.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname;
    if(url.origin!==origin)return route.abort();
    const send=json=>route.fulfill({json});
    if(path==='/api/layout')return send(floor);
    if(path==='/api/layout/save'){
      const data=request.postDataJSON();
      assert.equal(data.layoutVersion,floor.layoutVersion);
      floor={...data,layoutVersion:'b'.repeat(64)};
      return send({success:true});
    }
    if(path==='/api/setup/context')return send({initialDraft:live(),fingerprint:floor.layoutVersion,clubName:'Fixture',notices:[],otherTariffs:[],liveClients:[],activeSessions:0});
    if(path==='/api/setup/draft'){
      if(request.method()==='PUT'){
        const body=request.postDataJSON();
        assert.equal(body.revision,state.revision);
        state={...body,draft:normalizeSetupDraft(body.draft),appliedDraft:false,revision:state.revision+1};
      }
      return send({...state,readiness:evaluateSetupDraft(state.draft,{maxComputers:60})});
    }
    if(path==='/cashier')return route.fulfill({contentType:'text/html; charset=utf-8',body:html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'')});
    if(/^\/[\w.-]+\.(js|html|css)$/.test(path))return route.fulfill({path:root+path.slice(1)});
    return route.abort();
  });
  const wizard=await context.newPage(),cash=await context.newPage();
  for(const tab of [cash,wizard]){tab.setDefaultTimeout(6000);tab.on('pageerror',e=>errors.push(e.message));}
  await wizard.goto(origin+'/club-setup.html');
  await wizard.locator('#workspace').waitFor({state:'visible'});
  const name=wizard.locator('#roomEditor [name=name]');
  assert.equal(await name.inputValue(),'Eski zal');
  await cash.goto(origin+'/cashier');
  await cash.evaluate(()=>import('/floor-geometry.js').then(()=>true));
  await cash.addScriptTag({path:root+'computer-state.js'});
  const editor=html.slice(html.indexOf('    let editorTool ='),html.indexOf('    function openAddPcModal('));
  await cash.addScriptTag({content:`
    let authToken='fixture',computersData=[],zonesData=[],selectedPcIds=new Set(),selectedDeskId=null,
        isMainLayoutEdit=false,currentZoneFilter='ALL',pcSearchQuery='',dashboardViewMode='map',canvasZoom=1,snapToGrid=true;
    const escapeHtml=String,fetchData=()=>{},showToast=message=>window.notice=message;
    window.confirm=()=>true;
    ${editor}
  `});
  assert.deepEqual(errors,[]);
  await cash.evaluate(async()=>{
    await toggleMainLayoutEdit(true);
    const updated=await (await fetch('/api/layout')).json();
    updated.layoutVersion='fresh';updated.zones[0].name='Updated';
    followSavedFloor(updated,computersData,floorVersion);
    if(zonesData[0].name!=='Updated')throw Error('untouched cashier must refresh');
    followSavedFloor(await (await fetch('/api/layout')).json(),computersData,floorVersion);
    handleZoneSelect(1);editRoomCorners();
    document.querySelector('[title="Burchak qo‘shish"]').click();
    updateZoneProperty(1,'name','Yangi zal');
    followSavedFloor(updated,computersData,floorVersion);
    if(zonesData[0].name!=='Yangi zal')throw Error('edited cashier must retain work');
    arrangeSelectedRoom();
    await saveFloorPlanLayout();
    if(isMainLayoutEdit)throw Error(window.notice);
  });
  assert.equal(JSON.parse(floor.zones[0].polygon_points).length,5);
  assert.equal(floor.computers[0].id,'pc_22_1');
  await wizard.bringToFront();
  await wizard.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await wizard.waitForFunction(()=>document.querySelector('#roomEditor [name=name]').value==='Yangi zal');
  assert.equal(state.revision,2,'passive refresh must not write a draft');
  await name.fill('Mening qoralamam');
  await wizard.locator('#saveDraft').click();
  await wizard.waitForFunction(()=>document.querySelector('#saveStatus').textContent.includes('✓'));
  floor.zones[0].name='Kassa 3';floor.layoutVersion='c'.repeat(64);
  await wizard.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await wizard.locator('#floorChanged').waitFor({state:'visible'});
  assert.equal(await name.inputValue(),'Mening qoralamam');
  await wizard.locator('#useLiveFloor').click();await wizard.locator('#acceptConfirm').click();
  await wizard.waitForFunction(()=>document.querySelector('#roomEditor [name=name]').value==='Kassa 3'&&document.querySelector('#saveStatus').textContent.includes('✓'));
  assert.equal(state.draft.rooms[0].name,'Kassa 3');
  assert.equal(state.draft.rooms[0].polygonPoints.length,5);
  assert.equal(state.draft.computers[0].x,floor.computers[0].x);
  assert.deepEqual(errors,[]);
  console.log('PASS cashier → wizard: existing room, corner insertion, auto-arrange, live refresh, draft protection and confirmed reload');
}finally{await browser.close();}
