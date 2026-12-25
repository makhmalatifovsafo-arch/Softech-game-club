// Isolated Windows end-to-end test. Only the public key is substituted in
// disposable copies. No production key, club, kiosk shell, or keyboard hook.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {WebSocketServer} from 'ws';
import {once} from 'node:events';
import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {kioskPublicKey,signKioskPolicy} from '../src/services/kioskSigning.js';
import {issueRebind,redeemRebind} from '../src/services/kioskRebind.js';
import {MobileDashboard} from '../src/services/mobileDashboard.js';
import {kioskAdmin,deliverKiosk} from '../src/services/kioskAccess.js';
import {deliverStaffAccounts} from '../src/services/staffAccountSync.js';

process.env.NODE_ENV='test';
process.env.SOFTECH_KIOSK_SECRET=crypto.randomBytes(40).toString('hex');
process.env.SOFTECH_CLOUD_KEY=crypto.randomBytes(40).toString('hex');
fs.mkdirSync('.test-output',{recursive:true});
const dir=fs.mkdtempSync(path.resolve('.test-output/kiosk-test-'));
for(const f of ['Shared','Directory.Build.props','NetCafeClient','NetCafeServer/src','NetCafeServer/schema.sql','NetCafeServer/package.json',
  'NetCafeServer/public/club-setup-geometry.js','NetCafeServer/public/desk-layout.js']){
  fs.cpSync(f,path.join(dir,f),{recursive:true,filter:s=>!['bin','obj','config.json','node_modules'].includes(path.basename(s))});
}
const pin=fs.readFileSync('NetCafeServer/src/services/kioskAccess.js','utf8').match(/const pinned='([^']+)'/)[1];
for(const f of ['NetCafeClient/KioskPolicy.cs','NetCafeServer/src/services/kioskAccess.js']){
  const target=path.join(dir,f),source=fs.readFileSync(target,'utf8');
  assert.ok(source.includes(pin));
  fs.writeFileSync(target,source.replace(pin,kioskPublicKey()));
}
fs.writeFileSync(path.join(dir,'NetCafeClient','TestAssembly.cs'),'[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("Test")]');
const project=path.join(dir,'Test');fs.mkdirSync(project);
fs.writeFileSync(path.join(project,'Test.csproj'),fs.readFileSync('tests/ClientProtocol/ClientProtocol.csproj','utf8').replace('../../NetCafeClient','../NetCafeClient'));
fs.copyFileSync('tests/KioskWindow.cs',path.join(project,'Program.cs'));
const dotnet=process.env.DOTNET_EXE||'dotnet';
execFileSync(dotnet,['build','-c','Release','--nologo'],{cwd:project,windowsHide:true,stdio:'inherit'});
const load=f=>import(pathToFileURL(path.join(dir,'NetCafeServer/src',f+'.js')));
const {db,initDatabase}=await load('db');initDatabase();
const {deskReceipt,discoveryReply}=await load('services/deskRecovery');
{
  const hello={deskChallenge:'A'.repeat(64),deviceId:'B'.repeat(64)};
  const receipt=deskReceipt({clubId:7,hardwareFingerprint:'test'},hello,5,'02:00:00:00:00:05');
  const find='SOFTECH1|'+crypto.createHash('sha256').update(receipt.key).digest('hex')+'|'+hello.deskChallenge+'|';
  const nic=[{address:'192.168.10.25',netmask:'255.255.255.0'}];
  const reply=discoveryReply(find,'192.168.10.15',nic);
  assert.ok(reply);
  assert.equal(discoveryReply(find,'192.168.20.15',nic),null);
  assert.equal(discoveryReply(find.replace(find.slice(9,73),'0'.repeat(64)),'192.168.10.15',nic),null);
  const where=path.join(project,'bin/Release/net8.0-windows');
  const run=await promisify(execFile)(dotnet,['Test.dll','recovery'],{cwd:where,env:{...process.env,TEST_DESK:JSON.stringify({receipt,reply})},timeout:25000,windowsHide:true});
  assert.match(run.stdout,/PASS desk recovery/);console.log(run.stdout.trim());
}
const {LicenseManager}=await load('services/licenseManager');
const {ClientManager}=await load('services/clientManager');
const {ProtocolDispatcher}=await load('handlers/protocolDispatcher');
const {createStaffAccountSync}=await load('services/staffAccountSync');
const {kioskReport,saveKioskPolicy}=await load('services/kioskAccess');
const cloud=new DatabaseSync(':memory:');
cloud.exec("CREATE TABLE clubs(id INTEGER PRIMARY KEY,hardware_fingerprint TEXT,status TEXT,license_expires_at TEXT);INSERT INTO clubs VALUES(7,'test-hardware','ACTIVE','2099-01-01'); CREATE TABLE remote_commands(id INTEGER PRIMARY KEY,club_id INTEGER,command_type TEXT,payload TEXT,status TEXT,executed_at TEXT)");
db.exec("UPDATE club_setup_drafts SET completed_at=CURRENT_TIMESTAMP;UPDATE clubs SET is_active=1 WHERE id=1");
for(const n of [1,2])db.prepare("INSERT INTO computers(id,club_id,pc_number,name,status) VALUES(?,1,?,?,'OFFLINE')").run('pc_1_'+n,n,'PC-0'+n);
const license={clubId:7,hardwareFingerprint:'test-hardware',status:'ACTIVE',expiresAt:'2099-01-01'};
const signedLicense={payload:license,signature:crypto.createHmac('sha256',process.env.SOFTECH_CLOUD_KEY).update(JSON.stringify(license)).digest('hex')};
Object.assign(LicenseManager,{licenseData:license,state:'ACTIVE',lastVerifiedCloudTimestamp:Date.now()});
const sync=createStaffAccountSync({db,getLicense:()=>license,getSignedLicense:()=>signedLicense,getCloudUrl:()=> 'http://fixture.invalid',
  fetcher:async(url,req)=>({ok:true,json:()=>deliverStaffAccounts({db:cloud},JSON.parse(req.body))})});
const wss=new WebSocketServer({host:'127.0.0.1',port:0});await once(wss,'listening');
wss.on('connection',s=>{
  s.on('message',data=>ProtocolDispatcher.handleMessage(s,data.toString()));
  s.on('close',()=>ClientManager.unregisterClient(s));
});
const admin=(password)=>kioskAdmin({db:cloud},7,password?{clubId:7,password,confirmation:password}:null);
const url='ws://127.0.0.1:'+wss.address().port+'/ws';
async function client(n,next,old){
  const where=path.join(dir,'PC'+n);
  if(!fs.existsSync(where))fs.cpSync(path.join(project,'bin/Release/net8.0-windows'),where,{recursive:true});
  const result=await promisify(execFile)(dotnet,['Test.dll',url,String(n)],{cwd:where,env:{...process.env,TEST_NEXT:next,TEST_OLD:old},timeout:35000,windowsHide:true});
  assert.match(result.stdout,/PASS kiosk window/);
  console.log('PASS kiosk window PC-'+n+' rejected previous and accepted new password offline');
  await wait(150);
}
try{
  const storage={db:cloud};
  new MobileDashboard(storage);
  const desk={id:'pc_1_5',pcNumber:5,macAddress:'02:00:00:00:00:05',ipAddress:'192.168.10.15',isOnline:false};
  const setSnapshot=pcs=>cloud.prepare("INSERT OR REPLACE INTO mobile_dashboard_data VALUES(7,'computers',?,?)").run(JSON.stringify(pcs),new Date().toISOString());
  const issue=()=>issueRebind(storage,7,{clubId:7,pc:5,server:'192.168.10.10'});
  setSnapshot([desk,{...desk,pcNumber:1}]);await assert.rejects(issue);
  setSnapshot([{...desk,isOnline:true}]);await assert.rejects(issue);
  setSnapshot([desk]);
  const nonce=crypto.randomBytes(32).toString('hex'),devices=[crypto.createHash('sha256').update(nonce+'|192.168.10.15|020000000005').digest('hex')];
  const redeem=code=>redeemRebind(storage,{code,nonce,devices},'test');
  const expired=await issue();
  cloud.exec("UPDATE remote_commands SET payload=json_set(payload,'$.expires',1)");
  await assert.rejects(()=>redeem(expired.code));
  const stale=await issue(), ticket=await issue();
  await assert.rejects(()=>redeem(stale.code));
  setSnapshot([{...desk,ipAddress:'192.168.10.16'}]);await assert.rejects(()=>redeem(ticket.code));setSnapshot([desk]);
  const attempts=await Promise.allSettled([redeem(ticket.code),redeem(ticket.code)]);
  assert.equal(attempts.filter(t=>t.status==='fulfilled').length,1);
  const signed=attempts.find(t=>t.status==='fulfilled').value;
  const fields=JSON.parse(Buffer.from(signed.body,'base64'));
  assert.ok(fields.issuedAt>0 && fields.expires-fields.issuedAt>0 && fields.expires-fields.issuedAt<=600000);
  const times=[-7200000,-60000,60000,7200000].map(delta=>signKioskPolicy({...fields,issuedAt:fields.issuedAt+delta,expires:fields.expires+delta}));
  times.push(signKioskPolicy({...fields,expires:fields.issuedAt}),signKioskPolicy({...fields,expires:fields.issuedAt+600001}),
    signKioskPolicy({...fields,expires:fields.issuedAt+1}),{...signed,signature:Buffer.alloc(64).toString('base64')});
  const where=path.join(project,'bin/Release/net8.0-windows');
  const check=await promisify(execFile)(dotnet,['Test.dll','rebind'],{cwd:where,env:{...process.env,TEST_GRANT:JSON.stringify(signed),TEST_NONCE:nonce,TEST_GRANT_TIMES:JSON.stringify(times)},timeout:20000,windowsHide:true});
  assert.match(check.stdout,/PASS signed rebind/);
  assert.match(check.stdout,/PASS signed server time/);
  console.log('PASS signed server time, +/- 1 minute and 2 hours, expired, delayed, overlong and forged grants');
  console.log('PASS Windows signed PC-05 relink, password and backup retained, malformed setup, replay, wrong host and device rejected');
  const first=crypto.randomUUID(),second=crypto.randomUUID();
  await admin(first);
  const initial=await deliverKiosk({db:cloud},{id:7,hardware_fingerprint:'test-hardware'},{v:1,revision:0});
  assert.throws(()=>saveKioskPolicy(db,{...license,clubId:8},initial));
  assert.throws(()=>saveKioskPolicy(db,license,{...initial,signature:Buffer.alloc(64).toString('base64')}));
  await sync();
  await client(1,first,'original fixture password');
  await sync();
  assert.deepEqual((await admin()).pcs,[[1,'ok'],[2,'waiting']]);
  const latest=await admin(second);await sync();
  saveKioskPolicy(db,license,initial);
  assert.equal(kioskReport(db,license).revision,latest.revision);
  const configPath=path.join(dir,'PC1','config.json');
  assert.ok(fs.existsSync(configPath+'.desk'),'Windows did not save a verified route');
  const clash=JSON.parse(fs.readFileSync(configPath));
  clash.workstationName='PC-05';
  fs.writeFileSync(configPath,JSON.stringify(clash));
  await client(1,second,first);
  assert.equal(JSON.parse(fs.readFileSync(configPath)).workstationName,'PC-01','Alias not repaired on restart');
  assert.equal(ClientManager.deskIssue('pc_1_1'),'RESTORED');
  await client(2,second,first);
  await sync();
  assert.deepEqual((await admin()).pcs,[[1,'ok'],[2,'ok']]);
  assert.ok(!JSON.stringify(cloud.prepare('SELECT * FROM remote_commands').all()).includes(second));
  const moved=await promisify(execFile)(dotnet,['Test.dll','move',url],{cwd:path.join(dir,'PC1'),timeout:30000,windowsHide:true});
  assert.match(moved.stdout,/PASS signed cashier move/);
  console.log('PASS unreachable endpoint, signed WebSocket reconnect, restart and retained desk settings');
  // Simulate the real LAN where a client has a new IP but claims a different PC.
  const mac='02:00:00:00:00:05';
  db.prepare("UPDATE computers SET mac_address=?,ip_address='192.168.10.15' WHERE pc_number=2").run(mac);
  const pcBefore=db.prepare("SELECT * FROM computers WHERE pc_number=1").get();
  let reason;
  ProtocolDispatcher.handleClientHello({close:(code,text)=>{reason=text;}},
    {pcNumber:'PC-01',ip:'192.168.10.17',payload:{macAddress:mac,deskChallenge:'C'.repeat(64)}});
  assert.equal(reason,'Desk identity conflict');
  assert.equal(ClientManager.deskIssue('pc_1_2'),'CONFLICT');
  assert.deepEqual(db.prepare("SELECT * FROM computers WHERE pc_number=1").get(),pcBefore);
  console.log('PASS wrong PC number and changed IP never replace the other desk');
  console.log('PASS two real Windows clients, rotation, offline catch-up, wrong-club, forgery and rollback rejection, cloud 2/2');
}finally{
  for(const socket of wss.clients)socket.terminate();
  wss.close();cloud.close();
}
