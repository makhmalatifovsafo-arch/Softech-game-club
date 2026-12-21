import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';

const salt=process.env.SOFTECH_HWID_SALT||'SOFTECH_CRYPTO_SYSTEM_SALT_2026_SECURE_HWID_BINDING';
const master=process.env.SOFTECH_CLOUD_KEY||'SOFTECH_CLOUD_RSA_HMAC_MASTER_SIGNING_KEY_2026';
const ethernet='10:00:01:02:03:04',wifi='10:00:01:02:03:05';
const hardware={board:'ABCD1234-4567-8910-ABCD-000000000012',cpu:'AABBCCDD',host:'TILL',model:'PROCESSOR',addresses:[wifi,ethernet]};
const legacy=(board,cpu,mac)=>'HWID-'+crypto.createHmac('sha256',salt).update('MB='+board+'|CPU='+cpu+'|MAC='+mac).digest('hex').slice(0,16).toUpperCase().match(/.{4}/g).join('-');
const sign=payload=>({payload,signature:crypto.createHmac('sha256',master).update(JSON.stringify(payload)).digest('hex')});
const grant=hwid=>sign({clubId:35,hardwareFingerprint:hwid,clubName:'Test',status:'ACTIVE',verifiedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+10*86400000).toISOString()});
async function fixture(){
  fs.mkdirSync('.test-output',{recursive:true});
  const root=fs.mkdtempSync(path.resolve('.test-output/network-license-'));
  for(const f of ['src','package.json'])fs.cpSync('NetCafeServer/'+f,path.join(root,f),{recursive:true});
  fs.mkdirSync(path.join(root,'data'));
  const load=f=>import(pathToFileURL(path.join(root,'src/services/'+f+'.js')));
  const {HwidService:H}=await load('hwidService'),{LicenseManager:L}=await load('licenseManager');
  const {verifyEmergencyLicense}=await load('emergencyLicense');
  function boot(key='till-1',cards=hardware){
    H._identity=H._key=H._persisted=null;
    H.readMachineKey=()=>key;
    H.readLegacyHardware=()=>cards;
    H.readLegacyHardwareAsync=async()=>H.readLegacyHardware();
    L.state='PENDING_ACTIVATION';L.licenseData=null;L.lastVerifiedCloudTimestamp=0;
    L.cloudUrl='http://activation.test';L.cloudWsUrl=null;
  }
  boot();
  const file=name=>path.join(root,'data',name);
  const save=signed=>fs.writeFileSync(file('softech_license.sig'),JSON.stringify(signed));
  return {L,H,boot,file,save,root,emergency:()=>verifyEmergencyLicense(root)};
}

test('a verified binding appearing during a failed legacy upgrade is picked up without restart',async()=>{
  const {L,H,boot,save,root}=await fixture();
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  const signed=grant(original);
  L.installation={clubId:35,hwid:original};
  save(signed);boot('till-1',{...hardware,addresses:[wifi]});
  assert.equal(L.restoreIdentity(),false);
  assert.equal(L.state,'HWID_MISMATCH');
  const helper=(await import(pathToFileURL(path.join(root,'src/services/hwidService.js'))+'?helper')).HwidService;
  helper.readMachineKey=()=> 'till-1';
  assert.ok(helper.matchesLicense(signed.payload,root,hardware));
  helper.rememberVerified(signed.payload,root);
  await H.retryHardware();
  assert.equal(L.restoreIdentity(),true);
  assert.equal(H.getHardwareFingerprint(),original);
  boot('other');assert.equal(L.restoreIdentity(),false);
});

test('new identity survives Ethernet, Wi-Fi, MAC randomization and boot without a network',async()=>{
  const {L,H,boot,save,emergency}=await fixture();
  const hwid=H.getHardwareFingerprint();
  save(grant(hwid));
  for(const addresses of [[ethernet],[wifi],['A2:22:33:44:55:66'],[]]){
    boot('till-1',{...hardware,addresses});
    assert.equal(H.getHardwareFingerprint(),hwid);
    assert.equal(L.restoreIdentity(),true);
    assert.equal(emergency().ok,true);
  }
  boot('another-computer');
  assert.equal(L.restoreIdentity(),false);
  assert.equal(emergency().ok,false);
});

test('old signed identity migrates from a disconnected Ethernet NIC, preserves cloud ID and cannot move with a copied folder',async()=>{
  for(const [mb,cpu] of [[hardware.board,hardware.cpu],['FALLBACK-MB-TILL','CPU-PROCESSOR']]){
    const {L,H,boot,file,save,emergency}=await fixture();
    const original=legacy(mb,cpu,ethernet);
    save(grant(original));
    assert.equal(emergency().ok,true);
    assert.equal(L.restoreIdentity(),true);
    assert.equal(H.getHardwareFingerprint(),original);
    assert.ok(!fs.readFileSync(file('machine-binding.json'),'utf8').includes(ethernet));
    boot('till-1',{addresses:[]});
    H.readLegacyHardware=()=>assert.fail('steady state must not query adapters');
    assert.ok(L.restoreIdentity());assert.ok(emergency().ok);
    fs.unlinkSync(file('softech_license.sig'));
    boot();L.restoreIdentity();assert.equal(L.state,'LICENSE_RECOVERY');
    const old=globalThis.fetch;
    let calls=0;
    globalThis.fetch=async(url,options={})=>{
      calls++;
      assert.notEqual(options.method,'POST');
      assert.equal(new URL(url).searchParams.get('hwid'),original);
      return Response.json({status:'APPROVED',signedLicense:grant(original)});
    };
    try{await L.checkApprovalStatus();assert.equal(calls,1);assert.ok(L.isOperational());}
    finally{globalThis.fetch=old;}
    boot('other-till');
    assert.equal(L.restoreIdentity(),false);assert.equal(L.lockReason,'HWID_MISMATCH');
    assert.equal(emergency().ok,false);
    assert.equal((await L.requestActivation()).success,false);
  }
});

test('temporary local failures do not replace admin locks or create a new application',async()=>{
  const {L,H,boot,file,save,emergency}=await fixture();
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  save(grant(original));
  const lock=JSON.stringify({reason:'REMOTE_BLOCKED',message:'blocked'});
  fs.writeFileSync(file('license_lock.json'),lock);
  boot(null);
  assert.equal(L.restoreIdentity(),false);assert.equal(L.state,'DEVICE_CHECK');
  assert.equal((await L.requestActivation()).success,false);
  boot('till-1',{...hardware,addresses:[wifi]});
  assert.equal(L.restoreIdentity(),false);assert.equal(L.state,'HWID_MISMATCH');
  assert.equal(fs.readFileSync(file('license_lock.json'),'utf8'),lock);
  boot();assert.equal(L.restoreIdentity(),false);assert.equal(L.lockReason,'REMOTE_BLOCKED');
  assert.equal(H.getHardwareFingerprint(),original);assert.equal(emergency().ok,false);
  assert.equal(fs.existsSync(file('machine-binding.json')),false);
});

test('disconnected adapters and permanent addresses are recognized without an active LAN link',async()=>{
  const {legacyHardware,matchesLegacy}=await import('../NetCafeServer/src/services/hwidService.js');
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  for(const [native,cim] of [[[{name:'Ethernet',address:'100001020304'}],[]],[[],['10-00-01-02-03-04']]]){
    const info=legacyHardware({cards:native},{...hardware,cards:cim});
    assert.ok(info.addresses.includes(ethernet));
    assert.ok(matchesLegacy(original,info));
    assert.equal(matchesLegacy(original,{...info,board:'ABCD1234-4567-8910-ABCD-000000000013'}),false);
  }
});

test('adapter migration follows the old Windows alias even for a Hyper-V driver',async()=>{
  const {legacyHardware,matchesLegacy}=await import('../NetCafeServer/src/services/hwidService.js');
  const address='02:AB:C0:21:10:09';
  const id=legacy('FALLBACK-MB-TILL','CPU-PROCESSOR',address);
  for(const [name,expected] of [['vEthernet (Default Switch)',true],['vEthernet (WSL)',false],['VMware Network',false]]){
    const inventory=legacyHardware({cards:[{name,address,description:'Hyper-V Virtual Ethernet Adapter'}]},{});
    assert.equal(matchesLegacy(id,{...inventory,host:'TILL',model:'PROCESSOR'}),expected);
    assert.equal(matchesLegacy(id,{...inventory,host:'OTHER',model:'PROCESSOR'}),false);
  }
});

test('late Windows inventory restores the original signed club and starts sync exactly once',async()=>{
  const {H,L,boot,save,file}=await fixture();
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  save(grant(original));L.installation={clubId:35,hwid:original};
  boot('till-1',{...hardware,addresses:[wifi]});
  assert.equal(L.restoreIdentity(),false);
  assert.equal(L.getStatusReport().hwid,original);
  assert.equal(L.state,'HWID_MISMATCH');
  assert.equal(fs.existsSync(file('license_lock.json')),false);
  const old=globalThis.fetch,calls=[],activated=[];
  globalThis.fetch=async(url,init)=>{
    calls.push([new URL(url).searchParams.get('hwid'),init?.method||'GET']);
    return Response.json({status:'APPROVED',signedLicense:grant(original)});
  };
  try{
    assert.equal((await L.requestActivation()).success,false);
    assert.equal((await L.activateWithKey('test')).success,false);
    await L.checkApprovalStatus();assert.deepEqual(calls,[]);
    H.readLegacyHardware=()=>hardware;
    L.onLicenseActivated=data=>activated.push(data.clubId);
    const retry=L.checkApprovalStatus(true);
    assert.equal(L.checkApprovalStatus(true),retry);
    await retry;
    assert.deepEqual(calls,[[original,'GET']]);
    assert.deepEqual(activated,[35]);
    assert.ok(L.isOperational());
    assert.equal(H.getHardwareFingerprint(),original);
  }finally{globalThis.fetch=old;}
});

test('damaged binding recovers offline from last good copy, conflicting machines and tenants fail closed',async()=>{
  const {H,L,boot,save,file,emergency}=await fixture();
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  save(grant(original));assert.ok(L.restoreIdentity());
  const primary=file('machine-binding.json'),backup=primary+'.last-good';
  fs.writeFileSync(primary,'{');
  boot('till-1',{addresses:[]});
  assert.ok(emergency().ok);assert.ok(L.restoreIdentity());
  assert.deepEqual(JSON.parse(fs.readFileSync(primary)),JSON.parse(fs.readFileSync(backup)));
  assert.equal(H.matchesLicense({clubId:36,hardwareFingerprint:original}),false);
  boot('other-till');assert.equal(L.restoreIdentity(),false);assert.equal(emergency().ok,false);
  fs.writeFileSync(primary,'{');fs.writeFileSync(backup,'{');fs.unlinkSync(file('softech_license.sig'));
  boot();assert.equal(L.restoreIdentity(),false);
  assert.equal(H.getHardwareFingerprint(),'HWID-UNAVAILABLE');
  assert.equal((await L.requestActivation()).success,false);
});

test('previous version mismatch lock waits for cloud confirmation after local recovery',async()=>{
  const {L,save,file,emergency}=await fixture();
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  save(grant(original));
  fs.writeFileSync(file('license_lock.json'),JSON.stringify({reason:'HWID_MISMATCH',message:'nusxalangan'}));
  assert.equal(L.restoreIdentity(),false);assert.equal(L.state,'LICENSE_RECOVERY');
  assert.doesNotMatch(L.lockMessage,/nusxalangan/);assert.equal(emergency().ok,false);
  assert.equal((await L.requestActivation()).success,false);
  assert.throws(()=>L.saveSignedLicense(grant('HWID-0000-0000-0000-1111')));
  assert.ok(fs.existsSync(file('license_lock.json')));
  L.saveSignedLicense(grant(original));
  assert.ok(L.isOperational());assert.ok(emergency().ok);
});

test('a second grant made on Wi-Fi never replaces the original Ethernet club or creates another request',async()=>{
  const {L,H,save,boot}=await fixture();
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  const alternate=legacy(hardware.board,hardware.cpu,wifi);
  L.installation={clubId:35,hwid:original};
  const duplicate=sign({...grant(alternate).payload,clubId:36});
  save(duplicate);
  boot('till-1',{...hardware,addresses:[wifi]});
  assert.equal(L.restoreIdentity(),false);assert.equal(L.state,'HWID_MISMATCH');
  boot();assert.equal(L.restoreIdentity(),false);assert.equal(L.state,'LICENSE_RECOVERY');
  assert.equal(H.getHardwareFingerprint(),original);
  assert.equal((await L.requestActivation()).success,false);
  assert.throws(()=>L.saveSignedLicense(duplicate));
  assert.throws(()=>L.saveSignedLicense(sign({...duplicate.payload,hardwareFingerprint:original})));
  assert.equal(L.isOperational(),false);
  L.saveSignedLicense(grant(original));
  assert.equal(L.getStatusReport().clubId,35);assert.ok(L.isOperational());
  boot('till-1',{addresses:[]});assert.ok(L.restoreIdentity());
});

test('offline recovery continues after a late MachineGuid without registering or querying adapters again',async()=>{
  const {L,H,save,boot}=await fixture();
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  save(grant(original));assert.ok(L.restoreIdentity());
  boot(null);assert.equal(L.restoreIdentity(),false);assert.equal(L.state,'DEVICE_CHECK');
  H.readMachineKey=()=>'till-1';
  H.readLegacyHardwareAsync=async()=>assert.fail('already bound');
  const old=globalThis.fetch,calls=[];
  globalThis.fetch=async(url,init)=>{calls.push(init?.method||'GET');throw Error('offline');};
  let starts=0;L.onLicenseActivated=()=>{starts++;};
  try{
    await L.checkApprovalStatus(true);
    assert.ok(L.isOperational());assert.equal(H.getHardwareFingerprint(),original);
    assert.equal(starts,1);assert.deepEqual(calls,['GET']);
  }finally{globalThis.fetch=old;}
});

test('a truncated grant can only recover through the previously bound device and club',async()=>{
  const {L,H,boot,file,save}=await fixture();
  const original=legacy(hardware.board,hardware.cpu,ethernet);
  save(grant(original));assert.ok(L.restoreIdentity());
  fs.writeFileSync(file('softech_license.sig'),'{');
  boot('till-1',{addresses:[]});
  assert.equal(L.restoreIdentity(),false);assert.equal(L.state,'LICENSE_RECOVERY');
  assert.equal(H.getHardwareFingerprint(),original);
  assert.equal((await L.requestActivation()).success,false);
  assert.throws(()=>L.saveSignedLicense(sign({...grant(original).payload,clubId:36})));
  assert.equal(fs.readFileSync(file('softech_license.sig'),'utf8'),'{');
  L.saveSignedLicense(grant(original));assert.ok(L.isOperational());
});

test('remote suspension during asynchronous Windows retry takes precedence',async()=>{
  const {L,H,boot,save,file}=await fixture();
  save(grant(legacy(hardware.board,hardware.cpu,ethernet)));
  boot('till-1',{...hardware,addresses:[wifi]});assert.equal(L.restoreIdentity(),false);
  let release;
  H.readLegacyHardwareAsync=()=>new Promise(resolve=>{release=resolve;});
  const retry=L.checkApprovalStatus(true);
  L.enforceLockdown('REMOTE_BLOCKED','blocked');
  release(hardware);await retry;
  assert.equal(L.lockReason,'REMOTE_BLOCKED');assert.equal(L.isOperational(),false);
  assert.equal(JSON.parse(fs.readFileSync(file('license_lock.json'))).reason,'REMOTE_BLOCKED');
});

test('both cloud entry points reject missing hardware placeholders before registration',async()=>{
  for(const dir of ['..','../SoftechCloudAdmin']){
    const {validateHwid}=await import(dir+'/src/services/cloudActivationService.js');
    for(const id of ['HWID-UNAVAILABLE','HWID-UNKNOWN','hwid-unavailable'])assert.throws(()=>validateHwid(id),{statusCode:400});
    const original=legacy(hardware.board,hardware.cpu,ethernet);
    assert.equal(validateHwid(original),original);
  }
});
