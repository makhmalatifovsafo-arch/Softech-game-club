import fs from 'node:fs';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {PGlite} from '../.tools/postgres-test/node_modules/@electric-sql/pglite/dist/index.js';
process.env.VERCEL='1';process.env.SUPERADMIN_JWT_SECRET='audit-secret-with-at-least-thirty-two-bytes';process.env.SUPABASE_URL='';process.env.SUPABASE_SERVICE_ROLE_KEY='';
const db=await PGlite.create();
const ident=v=>{if(!/^[a-z_][a-z0-9_]*$/.test(v))throw Error('Invalid SQL identifier');return '"'+v+'"';};
const json=v=>JSON.parse(JSON.stringify(v));
// Supabase-shaped test adapter executes real PostgreSQL SQL, including RPC and constraints.
const client={from(table){let operation='SELECT',values,filters=[],sort=['mobile_agents','mobile_dashboard_data'].includes(table)?'club_id':'id',ascending=true,start=0,end=999,one=false,conflict,wantCount=false;
 const q={select(columns,options){wantCount=options?.count==='exact';return q;},eq(k,v){filters.push([k,'=',v]);return q;},is(k,v){filters.push([k,'IS',v]);return q;},gt(k,v){filters.push([k,'>',v]);return q;},lt(k,v){filters.push([k,'<',v]);return q;},neq(k,v){filters.push([k,'<>',v]);return q;},gte(k,v){filters.push([k,'>=',v]);return q;},lte(k,v){filters.push([k,'<=',v]);return q;},in(k,v){filters.push([k,'IN',v]);return q;},contains(k,v){filters.push([k,'@>',JSON.stringify(v)]);return q;},order(k,o={}){sort=k;ascending=o.ascending!==false;return q;},range(a,b){start=a;end=b;return q;},limit(n){start=0;end=n-1;return q;},maybeSingle(){one=true;return q;},single(){one=true;return q;},insert(v){operation='INSERT';values=v;return q;},upsert(v,o){operation='INSERT';values=v;conflict=o.onConflict;return q;},update(v){operation='UPDATE';values=v;return q;},delete(){operation='DELETE';return q;},then(resolve,reject){return (async()=>{try{
  const args=[],param=v=>{args.push(typeof v==='object'&&v!==null?JSON.stringify(v):v);return '$'+args.length;};
  let statement;
  if(operation==='INSERT'){
   const rows=Array.isArray(values)?values:[values];
   const keys=Object.keys(rows[0]);statement='INSERT INTO '+ident(table)+'('+keys.map(ident).join(',')+') VALUES '+rows.map(row=>'('+keys.map(k=>param(row[k])).join(',')+')').join(',');
   if(conflict)statement+=' ON CONFLICT('+conflict.split(',').map(ident).join(',')+') DO UPDATE SET '+keys.filter(k=>!conflict.split(',').includes(k)).map(k=>ident(k)+'=excluded.'+ident(k)).join(',');
  }else{
   statement=operation==='SELECT'?'SELECT * FROM '+ident(table):operation==='DELETE'?'DELETE FROM '+ident(table):'UPDATE '+ident(table)+' SET '+Object.keys(values).map(k=>ident(k)+'='+param(values[k])).join(',');
   if(filters.length)statement+=' WHERE '+filters.map(([k,op,v])=>ident(k)+(op==='IS'?' IS NULL':op==='IN'?' IN ('+v.map(param).join(',')+')':' '+op+' '+param(v))).join(' AND ');
  }
  statement+=operation==='SELECT'?' ORDER BY '+ident(sort)+(ascending?' ASC':' DESC')+' LIMIT '+(end-start+1)+' OFFSET '+start:' RETURNING *';
  const result=await db.query(statement,args);return {data:json(one?(result.rows[0]??null):result.rows),count:wantCount?result.rows.length:null,error:null};
 }catch(error){return {data:null,error:{message:error.message,code:error.code}};}})().then(resolve,reject);}};return q;},
 async rpc(name,args){try{const keys=Object.keys(args);const r=await db.query('SELECT '+ident(name)+'('+keys.map((k,i)=>ident(k)+'=> $'+(i+1)).join(',')+') AS result',Object.values(args));return {data:json(r.rows[0].result),error:null};}catch(error){return {data:null,error:{message:error.message,code:error.code}};}}
};
try{
 await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE PUBLICATION supabase_realtime;');
 await db.exec(fs.readFileSync('supabase_schema.sql','utf8'));
 for(let n=0;n<2;n++)await db.exec(fs.readFileSync('migrations/20261216_club_recovery.sql','utf8'));
 await db.exec(fs.readFileSync('migrations/20261031_cloud_audit.sql','utf8'));await db.exec(fs.readFileSync('migrations/20261031_mobile_relay.sql','utf8'));await db.exec(fs.readFileSync('migrations/20261031_mobile_relay.sql','utf8'));
 await db.exec("INSERT INTO clubs(id,name,slug,hardware_fingerprint,api_secret_token,total_workstations,tariff_type,tariff_fixed_price) VALUES(1,'API Club','api-club','HWID-API-TEST-123','private-test-token',24,'FIXED_MONTHLY',500000);");
 for(let i=0;i<2;i++)await db.exec(fs.readFileSync('migrations/20261230_subscription_plans.sql','utf8'));
 await db.exec(fs.readFileSync('migrations/20261110_mobile_dashboard.sql','utf8'));
 await db.exec(fs.readFileSync('migrations/20261114_client_fleet.sql','utf8'));await db.exec(fs.readFileSync('migrations/20261114_client_fleet.sql','utf8'));
 const {default:handler}=await import('../api/index.js');const {SupabaseCloudService}=await import('../src/services/supabaseClient.js');SupabaseCloudService.client=client;
 const {signAccessToken}=await import('../src/utils/jwt.js');const {signClubLicense}=await import('../src/services/cloudActivationService.js');
 const token=signAccessToken({id:1,sub:1,username:'admin',role:'superadmin'});
 async function api(url,method='GET',body={},auth=true){let result;await handler({url,method,body,headers:{host:'localhost',...(auth?{authorization:'Bearer '+token}:{})}},{setHeader(){},end(text){result={status:this.statusCode,body:JSON.parse(text)};}});return result;}
 await db.exec('SET ROLE service_role');
 for(const route of ['/api/billing/summary','/api/billing/clubs','/api/analytics/platform'])assert.equal((await api(route,'GET',{},false)).status,401);
 const summary=await api('/api/billing/summary');assert.equal(summary.status,200,JSON.stringify(summary));assert.equal(summary.body.summary.mrr,500000);assert.equal(summary.body.summary.totalClubs,1);
 assert.equal((await api('/api/billing/clubs')).body.clubs[0].tariff.type,'FIXED');
 assert.equal((await api('/api/billing/tariff/1','POST',{tariffType:'PER_PC',pricePerPc:25000,fixedPrice:500000})).status,200);assert.equal((await api('/api/billing/summary')).body.summary.mrr,600000);
 const payment={clubId:1,amount:600000,paymentMethod:'CASH',monthsAdded:1,requestId:crypto.randomUUID()};
 const paid=await api('/api/billing/payments','POST',payment);assert.equal(paid.status,200,JSON.stringify(paid));const twice=await api('/api/billing/payments','POST',payment);assert.equal(twice.body.paymentId,paid.body.paymentId);
 assert.equal((await api('/api/billing/summary')).body.summary.currentMonthCollected,600000);
 assert.equal((await api('/api/admin/clear-demo-data','POST')).status,409);assert.equal((await db.query('SELECT count(*)::int n FROM clubs')).rows[0].n,1);
 const command=await api('/api/telemetry/commands/1','POST',{action:'BROADCAST_ANNOUNCEMENT',payload:{title:'Test',message:'Hello'}});assert.equal(command.status,200,JSON.stringify(command));
 assert.equal((await db.query('SELECT payload FROM remote_commands WHERE id=$1',[command.body.commandId])).rows[0].payload.requireDismiss,true);
 assert.equal((await api('/api/telemetry/commands/1','POST',{action:'BROADCAST_ANNOUNCEMENT',payload:{message:'x'.repeat(4001)}})).status,400);
 assert.equal((await api('/api/clubs/1/manager','PUT',{username:'owner',password:'private-owner-pass'})).status,200);
 const club=(await db.query('SELECT * FROM clubs WHERE id=1')).rows[0];const license=signClubLicense(json(club),club.hardware_fingerprint);
 {
 const access='/api/clubs/1/kiosk-access',password=crypto.randomBytes(24).toString('hex');
 const update={clubId:1,password,confirmation:password};
 assert.equal((await api(access,'PUT',update,false)).status,401);
 assert.equal((await api(access,'PUT',{...update,clubId:2})).status,400);
 assert.equal((await api(access,'PUT',{...update,confirmation:'wrong'})).status,400);
 const reset=await api(access,'PUT',update);
 assert.equal(reset.status,200,JSON.stringify(reset));
 const {revision}=reset.body.kiosk;
 assert.ok(revision>0);
 const saved=(await db.query('SELECT payload FROM remote_commands WHERE id=$1',[revision])).rows[0].payload;
 assert.ok(saved.credential&&!JSON.stringify(saved).includes(password));
 const syncKiosk=kiosk=>api('/api/telemetry/staff-accounts','POST',{clubId:1,signedLicense:license,kiosk},false);
 const pending=(await syncKiosk({v:1,revision:0})).body.kiosk;
 assert.equal(JSON.parse(Buffer.from(pending.body,'base64')).revision,revision);
 const partial=[[1,'ok'],[2,'waiting']];
 await syncKiosk({v:1,revision,pcs:partial});
 assert.deepEqual((await api(access)).body.kiosk.pcs,partial);
 const full=[[1,'ok'],[2,'ok']];
 await syncKiosk({v:1,revision,pcs:full});
 assert.deepEqual((await api(access)).body.kiosk.pcs,full);
 assert.equal((await db.query('SELECT status FROM remote_commands WHERE id=$1',[revision])).rows[0].status,'EXECUTED');
 assert.ok(!JSON.stringify((await api('/api/telemetry/commands/history/1')).body).includes(saved.credential));
 console.log('PASS PostgreSQL kiosk reset: authorized club, private verifier, pending and confirmed workstations');
 }
 {
 const issue='/api/clubs/1/kiosk-rebind', redeem='/api/kiosk/rebind', target={clubId:1,pc:5,server:'192.168.10.10'};
 const pc={id:'test-five',pcNumber:5,isOnline:false,ipAddress:'192.168.10.15',macAddress:'02:00:00:00:00:05'};
 await db.query("INSERT INTO mobile_dashboard_data(club_id,data_key,payload,captured_at) VALUES(1,'computers',$1,now())",[JSON.stringify([pc])]);
 assert.equal((await api(issue,'POST',target,false)).status,401);
 assert.equal((await api(issue,'POST',{...target,clubId:2})).status,400);
 const conflict=await api(issue,'POST',{...target,server:'\u200e'+pc.ipAddress+':5000'});
 assert.equal(conflict.status,400);assert.match(conflict.body.error,/PC-05/);
 for(const server of ['192.168.10.10:','192.168.10.010','192.168.10.1 0','192.168.10.10:6000','8.8.8.8','http://192.168.10.10/other','localhost',null]){
   const result=await api(issue,'POST',{...target,server});
   assert.equal(result.status,400);assert.match(result.body.error,/formati/);
 }
 const issued=await api(issue,'POST',{...target,server:'\u200ehttp://192.168.10.10:5000/\u200b'});
 assert.equal(issued.status,200,JSON.stringify(issued));
 const nonce=crypto.randomBytes(32).toString('hex'),devices=[crypto.createHash('sha256').update(nonce+'|'+pc.ipAddress+'|020000000005').digest('hex')];
 const data={nonce,devices,code:issued.body.code};
 assert.equal((await api(redeem,'POST',{...data,devices:['0'.repeat(64)]},false)).status,409);
 const response=await api(redeem,'POST',data,false);
 assert.equal(response.status,200,JSON.stringify(response));
 const grant=JSON.parse(Buffer.from(response.body.body,'base64'));
 assert.ok(grant.issuedAt>0 && grant.expires===issued.body.expires && grant.expires-grant.issuedAt>0 && grant.expires-grant.issuedAt<=600000);
 assert.equal(grant.pc,5);assert.equal(grant.clubId,1);assert.equal(grant.device,devices[0]);assert.equal(grant.server,target.server);
 assert.equal((await api(redeem,'POST',data,false)).status,403);
 assert.ok(!JSON.stringify((await api('/api/telemetry/commands/history/1')).body).includes('KIOSK_REBIND_V1'));
 console.log('PASS signed one-time PostgreSQL desk relink, superadmin only, wrong device and replay denied');
 }
 const cashierSaved=await api('/api/clubs/1/administrator','PUT',{username:'cashier_sync',password:'cashier-sync-password'});
 assert.equal(cashierSaved.status,200,JSON.stringify(cashierSaved));
 assert.equal((await api('/api/telemetry/staff-accounts','POST',{clubId:1},false)).status,401);
 const staffSync=await api('/api/telemetry/staff-accounts','POST',{clubId:1,signedLicense:license},false);
 assert.equal(staffSync.status,200,JSON.stringify(staffSync));
 assert.equal(staffSync.body.administratorAccount.payload.username,'cashier_sync');
 assert.equal(staffSync.body.managerAccount.payload.username,'owner');
 const staffAck=await api('/api/telemetry/staff-accounts','POST',{clubId:1,signedLicense:license,administratorRevision:staffSync.body.administratorAccount.payload.revision},false);
 assert.equal(staffAck.status,200);
 assert.equal((await api('/api/clubs/1/administrator')).body.administrator.applied,true);
 const {MobileRelay}=await import('../src/services/mobileRelay.js');const {makeRequest}=await import('../public/mobile/crypto.js');
 const relay=new MobileRelay({client});const {publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});const jwk=publicKey.export({format:'jwk'});
 const registration=await api('/api/mobile/agent','POST',{signedLicense:license,publicKey:jwk},false);assert.equal(registration.status,200,JSON.stringify(registration));
 const connection=await api('/api/mobile/connection?club=1','GET',{},false);assert.equal(connection.status,200,JSON.stringify(connection));
 const packet=await makeRequest(connection.body.publicKey,1,{path:'/api/computers',method:'GET',token:'test'});
 assert.equal((await api('/api/mobile/request','POST',packet.job,false)).status,200);assert.equal((await api('/api/mobile/request','POST',packet.job,false)).status,200);
 const pending=await relay.poll({signedLicense:license,publicKey:jwk});assert.equal(pending.jobs.length,1);assert.equal((await relay.result(packet.job)).state,'PENDING');
 await relay.poll({signedLicense:license,publicKey:jwk,results:[{id:packet.job.id,result:{iv:'test',data:'encrypted-result'}}]});assert.equal((await relay.result(packet.job)).state,'DONE');
 assert.equal((await db.query('SELECT count(*)::int n FROM mobile_requests')).rows[0].n,1);
 await db.exec('RESET ROLE;SET ROLE anon');await assert.rejects(()=>db.query('SELECT * FROM mobile_requests'));await assert.rejects(()=>db.query('SELECT * FROM mobile_agents'));await db.exec('RESET ROLE;SET ROLE service_role');
 console.log('PASS PostgreSQL mobile relay migration, API, retry deduplication, result acknowledgement and public-role restrictions');
 const report={clubId:1,signedLicense:license,reportDate:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Tashkent'}),totalSessionsCount:3,todayRevenue:150000,barRevenue:30000,onlinePcsCount:1,occupiedPcsCount:1,workstations:[{pc:0,status:'OFFLINE'},{pc:1,status:'OCCUPIED',zone:'VIP',minutesLeft:15,clientVersion:'1.3.3',updateStatus:'INSTALLED',updateTargetVersion:'1.3.3',updateCommandId:8,updateReceiptId:'1234567890abcdef',updateObservedAt:new Date().toISOString()}]};
 let heartbeat=await api('/api/telemetry/heartbeat','POST',report,false);assert.equal(heartbeat.status,200,JSON.stringify(heartbeat));assert.ok(heartbeat.body.managerAccount);assert.equal(heartbeat.body.signedCommands.length,1);
 heartbeat=await api('/api/telemetry/heartbeat','POST',{...report,managerRevision:heartbeat.body.managerAccount.payload.revision,commandResults:[{id:command.body.queuedCommand.id,status:'EXECUTED'}]},false);assert.equal(heartbeat.body.signedCommands.length,0);
 assert.equal((await api('/api/clubs/1/manager')).body.manager.applied,true);
 assert.equal((await db.query('SELECT total_workstations FROM clubs WHERE id=1')).rows[0].total_workstations,24);
 const detail=await api('/api/telemetry/clubs/1');assert.equal(detail.status,200,JSON.stringify(detail));assert.equal(detail.body.workstations.length,1);assert.equal(detail.body.kassa.barRevenue,30000);assert.equal(detail.body.club.ping_ms,null);
 assert.equal(detail.body.workstations[0].clientVersion,'1.3.3');assert.equal(detail.body.workstations[0].updateStatus,'INSTALLED');assert.equal(detail.body.workstations[0].updateReceiptId,'1234567890abcdef');
 const overview=await api('/api/telemetry/summary');assert.equal(overview.body.summary.revenue.sessionsCount,3);assert.equal(overview.body.summary.revenue.barTotal,30000);
 assert.equal(overview.body.summary.workstations.totalNetwork,1,'Inventory count, not the licensed limit');
 await db.exec("INSERT INTO clubs(id,name,slug,total_workstations) VALUES(2,'Other Club','other-club',8); INSERT INTO club_workstations_cache(club_id,pc_number,status) VALUES(2,'1','OFFLINE');");
 for (const pcs of [[{pc:0,status:'OFFLINE'},{pc:1,status:'OFFLINE'},{pc:2,status:'AVAILABLE'},{pc:3,status:'OFFLINE'}],[{pc:0,status:'OFFLINE'},{pc:2,status:'OFFLINE'}],[{pc:0,status:'OFFLINE'}],[]]) {
  const pulse=await api('/api/telemetry/heartbeat','POST',{...report,onlinePcsCount:0,occupiedPcsCount:0,workstations:pcs},false);
  assert.equal(pulse.status,200,JSON.stringify(pulse));
  const clubs=await SupabaseCloudService.getAllClubs();
  const realPcCount=pcs.filter(pc=>Number(pc.pc)>0).length;
  assert.equal(clubs[0].actual_workstations,realPcCount,'Technical PC 0 must never enter the server inventory');
  assert.equal(clubs[0].total_workstations,24,'Telemetry must not change license capacity or billing');
  assert.equal((await api('/api/telemetry/clubs/1')).body.workstations.length,realPcCount,'Removed PCs and technical PC 0 must disappear from inspector');
  assert.equal((await db.query('SELECT count(*)::int n FROM club_workstations_cache WHERE club_id=2')).rows[0].n,1,'One club cannot remove another club inventory');
 }
 console.log('PASS cloud inventory grows, shrinks and reaches zero while license capacity stays unchanged');
 const analytics=await api('/api/analytics/platform?days=365');assert.equal(analytics.status,200,JSON.stringify(analytics));assert.equal(analytics.body.summary.totalRevenue,150000);
 const reportDay=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Tashkent'});
 const canonical={accountingVersion:2,summary:{salesRevenue:12000,gameRevenue:7000,barRevenue:5000,cashReceipts:29000,topupRevenue:20000}};
 await db.query('INSERT INTO mobile_dashboard_data(club_id,data_key,payload,captured_at) VALUES(1,$1,$2,now())',['report:'+reportDay,JSON.stringify(canonical)]);
 const canonicalDetail=await api('/api/telemetry/clubs/1');assert.equal(canonicalDetail.status,200,JSON.stringify(canonicalDetail));
 assert.equal(canonicalDetail.body.kassa.totalDailyRevenue,12000);assert.equal(canonicalDetail.body.kassa.cashReceipts,29000);assert.equal(canonicalDetail.body.kassa.topupRevenue,20000);
 assert.equal((await api('/api/telemetry/summary')).body.summary.revenue.todayTotal,12000);
 assert.equal((await SupabaseCloudService.getAllClubs()).find(c=>c.id===1).today_revenue,12000);
 const corrected=await api('/api/analytics/platform?days=365');assert.equal(corrected.status,200,JSON.stringify(corrected));
 assert.equal(corrected.body.dynamicRevenue.find(d=>d.date===reportDay).totalRevenue,12000);
 assert.equal(corrected.body.dynamicRevenue.find(d=>d.date===reportDay).sessionsRevenue,7000);
 console.log('PASS PostgreSQL Super Admin reads the same canonical daily report as Manager, without counting deposits as games');

 const remote=(action,params={},auth=true)=>api('/api/telemetry/commands/1','POST',{action,...params},auth);
 assert.equal((await remote('RECOVER_CLUB',{},false)).status,401);
 const job=await remote('RECOVER_CLUB',{requestId:'offline-recovery-01'});
 assert.equal(job.status,200);
 assert.equal((await remote('RECOVER_CLUB',{requestId:'offline-recovery-01'})).body.commandId,job.body.commandId);
 const expires=async()=>Date.parse((await db.query('SELECT license_expires_at FROM clubs WHERE id=1')).rows[0].license_expires_at);
 const until=await expires();
 assert.equal((await api('/api/telemetry/commands/1','POST',{action:'LOCK_CLUB_LICENSE',payload:{reason:'Test lock'}})).status,200);
 assert.equal((await db.query('SELECT status FROM clubs WHERE id=1')).rows[0].status,'BLOCKED');
 assert.equal((await db.query('SELECT status FROM remote_commands WHERE id=$1',[job.body.commandId])).rows[0].status,'CANCELLED');
 const extension={requestId:'extend-id-20261216',payload:{days:7}};
 assert.equal((await remote('EXTEND',extension)).status,200);
 assert.equal((await remote('EXTEND',extension)).status,200);
 assert.equal(await expires(),until+7*86400000);
 assert.equal((await db.query('SELECT status FROM clubs WHERE id=1')).rows[0].status,'BLOCKED');
 assert.equal((await remote('UNLOCK',{payload:{extensionDays:99}})).status,200);
 assert.equal(await expires(),until+7*86400000);
 assert.equal((await remote('LOCK')).status,200);
 console.log('PASS authenticated offline queue, later block cancellation, idempotent extension and unchanged unblock deadline');
 const {CloudActivationService}=await import('../src/services/cloudActivationService.js');
 const {TelegramBotService}=await import('../src/services/telegramBot.js');
 const originalSend=TelegramBotService.sendMessage,originalFetch=globalThis.fetch;
 const previousChat=TelegramBotService.adminChatId;const notifications=[];
 TelegramBotService.sendMessage=async(text,options)=>{notifications.push({text,options});return {success:true};};
 TelegramBotService.adminChatId='renewal-admin';
 globalThis.fetch=async()=>new Response('{"ok":true}');
 try {
  const before=(await db.query('SELECT * FROM clubs WHERE id=1')).rows[0];
  const body={hardwareFingerprint:before.hardware_fingerprint,clubName:'Do not rename',totalPcs:1};
  assert.equal((await CloudActivationService.createActivationRequest(body)).status,'REJECTED');
  assert.equal(notifications.length,0,'Automatic activation cannot requeue a ban');
  for(const state of ['BLOCKED','SUSPENDED_PAYMENT','ACTIVE']) {
   await db.query("UPDATE clubs SET status=$1,license_expires_at=now()-interval '1 day' WHERE id=1",[state]);
   const queued=await api('/api/telemetry/activation-request','POST',{...body,requestRenewal:true},false);
   assert.equal(queued.status,200,JSON.stringify(queued));assert.equal(queued.body.status,'PENDING');
   assert.match(notifications.at(-1).text,/QAYTA/);
   assert.equal((await CloudActivationService.getActivationStatus(body.hardwareFingerprint)).status,'PENDING');
   const pending=(await db.query('SELECT * FROM clubs WHERE id=1')).rows[0];
   for(const key of ['name','api_secret_token','total_workstations'])assert.equal(pending[key],before[key]);
   assert.throws(()=>signClubLicense(pending,pending.hardware_fingerprint),/faol emas/);
   const callback={callback_query:{id:'renew-test',data:'approve_1',message:{chat:{id:'renewal-admin'}}}};
   await TelegramBotService.handleWebhookUpdate({...callback,callback_query:{...callback.callback_query,message:{chat:{id:'outsider'}}}},CloudActivationService);
   assert.equal((await CloudActivationService.getActivationStatus(body.hardwareFingerprint)).status,'PENDING');
   await TelegramBotService.handleWebhookUpdate(callback,CloudActivationService);
   assert.equal((await CloudActivationService.getActivationStatus(body.hardwareFingerprint)).status,'APPROVED');
   assert.equal((await db.query('SELECT block_reason FROM clubs WHERE id=1')).rows[0].block_reason,null);
   await assert.rejects(()=>CloudActivationService.approveActivation(1),e=>e.statusCode===409);
  }
  await db.query("UPDATE clubs SET status='BLOCKED' WHERE id=1");
  await CloudActivationService.createActivationRequest({...body,requestRenewal:true});
  await CloudActivationService.rejectActivation(1);
  assert.equal((await CloudActivationService.getActivationStatus(body.hardwareFingerprint)).status,'REJECTED');
  console.log('PASS blocked/expired renewal stays locked until authorized Telegram approval, preserves club identity and supports rejection');
 }finally{TelegramBotService.sendMessage=originalSend;TelegramBotService.adminChatId=previousChat;globalThis.fetch=originalFetch;}
 assert.equal((await api('/api/telemetry/commands/1','POST',{action:'UNLOCK_CLUB_LICENSE',payload:{extensionDays:7}})).status,200);
 await db.exec("SELECT nextval('clubs_id_seq') FROM generate_series(1,2);");
 const trial=await api('/api/telemetry/clubs','POST',{name:'Plan test',totalWorkstations:20,licenseDays:999});
 assert.equal(trial.status,201,JSON.stringify(trial));
 const c=trial.body.club;
 assert.equal(c.subscription_plan,'TRIAL');
 const order={clubId:c.id,plan:'BUSINESS',seats:20,monthsAdded:12,amount:6120000,paymentMethod:'CASH',requestId:crypto.randomUUID(),expectedExpiry:c.license_expires_at};
 const seats=(previousSeats,seats)=>api('/api/billing/tariff/'+c.id,'POST',{action:'TRIAL_SEATS',previousSeats,seats});
 assert.equal((await seats(20,21)).status,200);
 assert.equal((await seats(20,19)).status,409);
 assert.equal((await seats(21,20)).status,200);
 const pay=body=>api('/api/billing/payments','POST',body);
 for(const change of [{plan:null,seats:null,expectedExpiry:null},{amount:1},{plan:'PREMIUM'},{seats:10,amount:3060000},{monthsAdded:2}])
   assert.equal((await pay({...order,...change})).status,400,'reject '+JSON.stringify(change));
 const saved=await pay(order);
 assert.equal(saved.status,200,JSON.stringify(saved));
 assert.equal(Date.parse(saved.body.newExpiryDate)-Date.parse(order.expectedExpiry),365*86400000);
 assert.equal((await pay(order)).body.paymentId,saved.body.paymentId);
 assert.equal((await seats(20,19)).status,409);
 assert.equal((await pay({...order,requestId:crypto.randomUUID()})).status,400);
 const info=(await api('/api/billing/clubs')).body.clubs.find(x=>x.id===c.id);
 assert.equal(info.totalPaid,6120000);assert.equal(info.history[0].discount,15);
 assert.equal(info.offers.length,1);assert.equal(info.offers[0].plan,'BUSINESS');
 assert.notEqual((await api('/api/billing/tariff/'+c.id,'POST',{tariffType:'PER_PC',pricePerPc:1,fixedPrice:1})).status,200);
 TelegramBotService.sendMessage=async()=>({success:true});
 try {
   const hardwareFingerprint='HWID-TEST-NEW-PLAN';
   const pending=await CloudActivationService.createActivationRequest({hardwareFingerprint,totalPcs:22});
   const approved=await CloudActivationService.approveActivation(pending.requestId,{days:365,maxPcs:23});
   assert.equal(approved.signedLicense.payload.maxPcs,23);
   assert.equal(approved.signedLicense.payload.subscriptionPlan,'TRIAL');
   assert.equal(Math.ceil((Date.parse(approved.club.license_expires_at)-Date.now())/86400000),14);
   await db.query("UPDATE clubs SET license_expires_at=now()-interval '1 hour' WHERE id=$1",[pending.requestId]);
   await CloudActivationService.createActivationRequest({hardwareFingerprint,requestRenewal:true});
   await assert.rejects(()=>CloudActivationService.approveActivation(pending.requestId),e=>e.statusCode===409);
   assert.equal((await CloudActivationService.getActivationStatus(hardwareFingerprint)).code,'LICENSE_EXPIRED');
   const signed=await pay({...order,requestId:crypto.randomUUID(),plan:'STANDARD',amount:400000,monthsAdded:1,clubId:pending.requestId,seats:20});
   assert.equal(signed.status,400);
   const due=(await db.query("SELECT license_expires_at::text expiry FROM clubs WHERE id=$1",[pending.requestId])).rows[0].expiry;
   const paidTrial=await pay({...order,requestId:crypto.randomUUID(),expectedExpiry:due,plan:'STANDARD',amount:460000,monthsAdded:1,clubId:pending.requestId,seats:23});
   assert.equal(paidTrial.status,200,JSON.stringify(paidTrial));
   assert.equal((await CloudActivationService.getActivationStatus(hardwareFingerprint)).signedLicense.payload.subscriptionPlan,'STANDARD');
   assert.equal((await api('/api/telemetry/commands/'+pending.requestId,'POST',{action:'EXTEND',options:{days:30}})).status,409);
 } finally { TelegramBotService.sendMessage=originalSend; }
 console.log('PASS plans: legacy migration, guarded prices, duplicate/stale payment, 365 days, history');
 console.log('PASS Vercel API + real PostgreSQL adapter: billing, tariff, duplicate payment, analytics, telemetry, staff delivery, remote aliases, ban/unban and safe bulk-delete rejection');
}catch(error){console.error(error.message);process.exitCode=1;}finally{await db.close();}
