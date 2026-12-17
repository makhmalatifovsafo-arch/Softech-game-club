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
import {kioskPublicKey} from '../src/services/kioskSigning.js';
import {kioskAdmin,deliverKiosk} from '../src/services/kioskAccess.js';
import {deliverStaffAccounts} from '../src/services/staffAccountSync.js';

process.env.NODE_ENV='test';
process.env.SOFTECH_KIOSK_SECRET=crypto.randomBytes(40).toString('hex');
process.env.SOFTECH_CLOUD_KEY=crypto.randomBytes(40).toString('hex');
fs.mkdirSync('.test-output',{recursive:true});
const dir=fs.mkdtempSync(path.resolve('.test-output/kiosk-test-'));
for(const f of ['Shared','Directory.Build.props','NetCafeClient','NetCafeServer/src','NetCafeServer/schema.sql','NetCafeServer/package.json']){
  fs.cpSync(f,path.join(dir,f),{recursive:true,filter:s=>!['bin','obj','config.json','node_modules'].includes(path.basename(s))});
}
const pin=fs.readFileSync('NetCafeServer/src/services/kioskAccess.js','utf8').match(/const pinned='([^']+)'/)[1];
for(const f of ['NetCafeClient/KioskPolicy.cs','NetCafeServer/src/services/kioskAccess.js']){
  const target=path.join(dir,f),source=fs.readFileSync(target,'utf8');
  assert.ok(source.includes(pin));
  fs.writeFileSync(target,source.replace(pin,kioskPublicKey()));
}
const project=path.join(dir,'Test');fs.mkdirSync(project);
fs.writeFileSync(path.join(project,'Test.csproj'),fs.readFileSync('tests/ClientProtocol/ClientProtocol.csproj','utf8').replace('../../NetCafeClient','../NetCafeClient'));
fs.copyFileSync('tests/KioskWindow.cs',path.join(project,'Program.cs'));
const dotnet=process.env.DOTNET_EXE||'dotnet';
execFileSync(dotnet,['build','-c','Release','--nologo'],{cwd:project,windowsHide:true,stdio:'inherit'});
const load=f=>import(pathToFileURL(path.join(dir,'NetCafeServer/src',f+'.js')));
const {db,initDatabase}=await load('db');initDatabase();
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
  await client(1,second,first);
  await client(2,second,first);
  await sync();
  assert.deepEqual((await admin()).pcs,[[1,'ok'],[2,'ok']]);
  assert.ok(!JSON.stringify(cloud.prepare('SELECT * FROM remote_commands').all()).includes(second));
  console.log('PASS two real Windows clients, rotation, offline catch-up, wrong-club, forgery and rollback rejection, cloud 2/2');
}finally{
  for(const socket of wss.clients)socket.terminate();
  wss.close();cloud.close();
}
