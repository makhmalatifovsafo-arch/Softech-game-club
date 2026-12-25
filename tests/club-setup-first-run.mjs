import assert from 'node:assert/strict';
export async function setupFirstRun({url}){
  const login=await fetch(url+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'manager',password:'Softech006'})});
  const token=(await login.json()).token;
  async function call(route,method='GET',body){const r=await fetch(url+route,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};}
  assert.equal((await call('/api/setup/status')).body.required,true);
  assert.equal((await call('/api/sessions/start','POST',{})).body.code,'SETUP_REQUIRED');
  const context=await call('/api/setup/context'),state=await call('/api/setup/draft');
  const draft=context.body.initialDraft;draft.rooms=[{id:'hall',name:'Setup hall',type:'STANDARD',x:0,y:0,width:400,height:300}];
  assert.equal(draft.computers.length,1);Object.assign(draft.computers[0],{roomId:'hall',x:80,y:80});
  draft.tariffs=[{id:'rate',roomId:'hall',name:'Setup hourly',start_time:'00:00',end_time:'00:00',days_of_week:[1,2,3,4,5,6,7],price_per_hour:7000,vipAllowed:true}];
  const saved=await call('/api/setup/draft','PUT',{revision:state.body.revision,draft,baseFingerprint:context.body.fingerprint});assert.equal(saved.status,200);
  const request={requestId:'first-run-integration-0001',revision:saved.body.revision};
  const [applied,duplicate]=await Promise.all([call('/api/setup/complete','POST',request),call('/api/setup/complete','POST',request)]);
  assert.equal(applied.status,200,JSON.stringify(applied.body));assert.deepEqual(duplicate,applied);
  assert.deepEqual((await call('/api/setup/complete','POST',request)).body,applied.body);
  assert.equal((await call('/api/setup/status')).body.required,false);
  const floor=(await call('/api/layout')).body;
  assert.ok(floor.layoutVersion);
  assert.equal(floor.zones[0].x,0);
  const original=(await call('/api/setup/context')).body;
  const imported=await call('/api/setup/draft','PUT',{revision:(await call('/api/setup/draft')).body.revision,
    draft:original.initialDraft,baseFingerprint:original.fingerprint});
  assert.equal(imported.body.liveCopy,true,'the wizard recognizes a saved unmodified live copy');
  const points=[[0,0],[480,0],[480,160],[220,160],[220,360],[0,360]].map(([x,y])=>({x,y}));
  floor.zones[0].polygon_points=JSON.stringify(points);
  floor.zones[0].zone_type='BOOTCAMP_5V5';
  Object.assign(floor.computers[0],{x:0,y:0});
  const changed=await call('/api/layout/save','POST',floor);
  assert.equal(changed.status,200,JSON.stringify(changed.body));
  const updated=(await call('/api/setup/context')).body;
  assert.notEqual(updated.fingerprint,original.fingerprint);
  assert.deepEqual(updated.initialDraft.rooms[0].polygonPoints,points);
  assert.equal(updated.initialDraft.rooms[0].width,480);
  assert.equal(updated.initialDraft.rooms[0].type,'BOOTCAMP_5V5');
  assert.equal(updated.initialDraft.computers[0].x,0);
  assert.deepEqual(updated.initialDraft.tariffs,original.initialDraft.tariffs);
  assert.equal((await call('/api/layout/save','POST',floor)).status,409);
  floor.layoutVersion=changed.body.layoutVersion;
  floor.zones[0].name='Invalid edit';
  Object.assign(floor.computers[0],{x:200,y:140});
  assert.equal((await call('/api/layout/save','POST',floor)).status,400);
  assert.equal((await call('/api/setup/context')).body.fingerprint,updated.fingerprint);
  const pcs=(await call('/api/computers')).body;
  assert.equal(pcs[0].x,0);
  assert.equal(pcs[0].zoneId,floor.zones[0].id);
  const add=async version=>fetch(url+'/api/zones',{method:'POST',headers:{Authorization:'Bearer '+token,
    'Content-Type':'application/json','X-Softech-Layout':version},body:JSON.stringify({name:'Second',x:600,y:0})});
  assert.equal((await add('stale')).status,409);
  const response=await add(changed.body.layoutVersion);
  assert.equal(response.status,201);
  assert.equal((await response.json()).zone.y,0);
  assert.equal(response.headers.get('X-Softech-Layout'),(await call('/api/layout')).body.layoutVersion);
  const quote=await call('/api/tariffs/calculate','POST',{computerId:pcs[0].id,durationHours:1});
  assert.equal(quote.status,200,JSON.stringify(quote.body));assert.equal(quote.body.price,7000,'existing billing engine uses the applied room rate');
  console.log('PASS real first-run API: new club business gate, live client, atomic completion, receipt retry and readiness');
}
