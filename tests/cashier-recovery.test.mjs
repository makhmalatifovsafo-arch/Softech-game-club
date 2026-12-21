import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {issueCashierRecovery,redeemCashierRecovery} from '../src/services/cashierRecovery.js';
import {handleRebind} from '../src/services/kioskRebind.js';
import {kioskPublicKey} from '../src/services/kioskSigning.js';
import {localRecoveryRequest} from '../NetCafeServer/src/services/cashierRecovery.js';

const hwid='HWID-AABB-CCDD-EEFF-1122',ticket='AABBCCDD11223344';
const master=process.env.SOFTECH_CLOUD_KEY=crypto.randomBytes(32).toString('hex');
process.env.SOFTECH_KIOSK_SECRET=crypto.randomBytes(32).toString('hex');
function grant(hardwareFingerprint=hwid){
 const payload={clubId:35,status:'ACTIVE',hardwareFingerprint,verifiedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString()};
 return {payload,signature:crypto.createHmac('sha256',master).update(JSON.stringify(payload)).digest('hex')};
}
function cloud(){
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE clubs(id INTEGER PRIMARY KEY,status TEXT,license_expires_at TEXT,hardware_fingerprint TEXT,last_heartbeat_at TEXT);CREATE TABLE remote_commands(id INTEGER PRIMARY KEY,club_id INTEGER,command_type TEXT,status TEXT,payload TEXT,executed_at TEXT)");
 db.prepare("INSERT INTO clubs VALUES(35,'ACTIVE',?,?,NULL)").run(grant().payload.expiresAt,hwid);
 return {db};
}
async function server(){
 fs.mkdirSync('.test-output',{recursive:true});
 const root=fs.mkdtempSync(path.resolve('.test-output/cashier-recovery-'));
 fs.cpSync('NetCafeServer/src',path.join(root,'src'),{recursive:true});
 fs.mkdirSync(path.join(root,'data'));
 fs.writeFileSync(path.join(root,'package.json'),'{"type":"module"}');
 const file=name=>path.join(root,'data',name);
 const keyFile=path.join(root,'src/services/kioskAccess.js');
 fs.writeFileSync(keyFile,fs.readFileSync(keyFile,'utf8').replace(/const pinned='[^']+'/, "const pinned='"+kioskPublicKey()+"'"));
 const load=name=>import(pathToFileURL(path.join(root,'src/services/'+name+'.js')));
 const {HwidService:H}=await load('hwidService'),{LicenseManager:L}=await load('licenseManager');
 H.readMachineKey=()=>'test-only-machine';
 H.readLegacyHardware=()=>({addresses:[],model:'TEST',host:'CASHIER'});
 H.readLegacyHardwareAsync=async()=>H.readLegacyHardware();
 L.installation={clubId:35,hwid};L.cloudUrl='https://test.invalid';L.cloudWsUrl=null;
 const save=s=>fs.writeFileSync(file('softech_license.sig'),JSON.stringify(s));
 save(grant());
 return {L,H,root,load,file,save};
}
test('cashier recovery requires a loopback cashier origin and authenticated super admin',async()=>{
 const req={headers:{host:'127.0.0.1:5000',origin:'http://127.0.0.1:5000','content-type':'application/json'},socket:{remoteAddress:'::ffff:127.0.0.1'}};
 assert.ok(localRecoveryRequest(req));req.headers.origin='https://invalid.example';assert.ok(!localRecoveryRequest(req));
 req.headers.origin='http://127.0.0.1:5000';req.socket.remoteAddress='192.168.0.5';assert.ok(!localRecoveryRequest(req));
 const storage=cloud();let denied=false;
 assert.ok(await handleRebind({url:'/api/clubs/35/cashier-recovery',method:'POST'}, {},storage,()=>{denied=true;return false;}));
 assert.ok(denied);assert.equal(storage.db.prepare('SELECT count(*) n FROM remote_commands').get().n,0);
});
test('replaced, expired, suspended, online and wrong-ticket approvals are refused; only one consumer wins',async()=>{
 const storage=cloud(),{db}=storage;
 const input={clubId:35,ticket,nonce:'9'.repeat(64)};
 const issue=()=>issueCashierRecovery(storage,35,input);
 const redeem=(data)=>redeemCashierRecovery(storage,{...input,...data},'test');
 const old=await issue(),current=await issue();
 await assert.rejects(redeem(old));await assert.rejects(redeem({...current,ticket:'F'.repeat(16)}));
 assert.ok(!db.prepare('SELECT payload FROM remote_commands ORDER BY id DESC').get().payload.includes(current.code));
 db.exec("UPDATE clubs SET status='SUSPENDED_PAYMENT'");await assert.rejects(redeem(current));
 db.exec("UPDATE clubs SET status='ACTIVE'");db.prepare('UPDATE clubs SET last_heartbeat_at=?').run(new Date().toISOString());await assert.rejects(issue());
 db.exec("UPDATE clubs SET last_heartbeat_at=NULL");
 const uses=await Promise.allSettled([redeem(current),redeem(current)]);
 assert.equal(uses.filter(r=>r.status==='fulfilled').length,1);
 await assert.rejects(redeem(current));
 const expired=await issue();db.exec("UPDATE remote_commands SET payload=json_set(payload,'$.expires',0)");await assert.rejects(redeem(expired));
});
test('verified cloud receipt and fresh signed grant restore only the original tenant without restart',async t=>{
 const {L,H,file}=await server(),storage=cloud();
 assert.equal(L.restoreIdentity(),false);
 assert.equal(L.state,'HWID_MISMATCH');
 const orig=globalThis.fetch;t.after(()=>globalThis.fetch=orig);
 let mode='badReceipt',activations=0;
 L.onLicenseActivated=()=>activations++;
 globalThis.fetch=async(url,options)=>{
   if(url.endsWith('/api/cashier/recovery')){
     const receipt=await redeemCashierRecovery(storage,JSON.parse(options.body),'test');
     if(mode==='badReceipt')receipt.signature='AAAA';
     return Response.json(receipt);
   }
   assert.ok(url.endsWith('activation-status?hwid='+hwid));
   const signedLicense=grant();
   if(mode==='badLicense')signedLicense.signature='x';
   return Response.json({status:'APPROVED',signedLicense});
 };
 async function recover(){
   const b=await L.recoverCashier({action:'begin'});
   const {code}=await issueCashierRecovery(storage,35,b);
   return L.recoverCashier({action:'confirm',code,ticket:b.ticket});
 }
 await assert.rejects(recover());mode='badLicense';await assert.rejects(recover());
 assert.ok(!H.hasBinding());assert.equal(activations,0);
 mode='ok';await recover();assert.equal(activations,1);assert.ok(L.isOperational());
 assert.equal(H.savedIdentity().hwid,hwid);assert.ok(fs.existsSync(file('machine-binding.json.last-good')));
 assert.ok(!L.canRecoverCashier());
 H._identity=H._key=null;H.readMachineKey=()=>'another';
 assert.equal(L.restoreIdentity(),false);assert.ok(!L.canRecoverCashier());
});
test('preflight refuses a mismatch before writing, preserves the old grant and accepts a valid device offline',async()=>{
 const {H,root,file,save,load}=await server();
 const {checkUpgradeLicense}=await load('licensePreflight');
 const db=new DatabaseSync(path.join(root,'netcafe.db'));
 db.exec("CREATE TABLE installation_binding(local_id INTEGER,cloud_id INTEGER,hwid TEXT)");
 db.prepare('INSERT INTO installation_binding VALUES(1,35,?)').run(hwid);
 const before=fs.readFileSync(file('softech_license.sig'));
 await assert.rejects(checkUpgradeLicense(root,{prepare:true}),/PREFLIGHT/);
 assert.deepEqual(fs.readFileSync(file('softech_license.sig')),before);
 assert.equal(H.hasBinding(),false);
 const current=H.getHardwareFingerprint();save(grant(current));
 await assert.rejects(checkUpgradeLicense(root,{prepare:true}),/CLUB/);
 db.prepare('UPDATE installation_binding SET hwid=?').run(current);
 assert.equal(await checkUpgradeLicense(root,{prepare:true}),'VERIFIED');
 assert.ok(H.hasBinding());assert.equal(await checkUpgradeLicense(root,{db}),'VERIFIED');
 H._identity=H._key=null;H.readMachineKey=()=>'foreign';
 await assert.rejects(checkUpgradeLicense(root,{db}),/BINDING/);
 fs.unlinkSync(file('softech_license.sig'));
 H._identity=H._key=null;H.readMachineKey=()=>'test-only-machine';
 await assert.rejects(checkUpgradeLicense(root,{db}),/PREFLIGHT_MISSING/);
 fs.unlinkSync(file('machine-binding.json'));fs.unlinkSync(file('machine-binding.json.last-good'));
 await assert.rejects(checkUpgradeLicense(root,{db}),/PREFLIGHT_MISSING/);
 db.exec('DELETE FROM installation_binding');
 assert.equal(await checkUpgradeLicense(root,{db}),'UNPROVISIONED');
 db.close();
});
