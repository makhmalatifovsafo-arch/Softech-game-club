import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync } from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import crypto from 'node:crypto';
test('72h offline lease, restart, persistent ban and signed recovery',async()=>{
  mkdirSync('.test-output',{recursive:true});
  const dir=mkdtempSync(path.resolve('.test-output/offline-'));
  cpSync('NetCafeServer/src',path.join(dir,'src'),{recursive:true});
  const {LicenseManager:L}=await import(pathToFileURL(path.join(dir,'src/services/licenseManager.js')));
  const {HwidService}=await import(pathToFileURL(path.join(dir,'src/services/hwidService.js')));
  HwidService.getHardwareFingerprint=()=> 'TEST-OFFLINE-HWID';
  const realNow=Date.now, origin=realNow();
  let now=origin;
  Date.now=()=>now;
  const signed=()=>{
    const payload={clubId:1,clubName:'Offline test',status:'ACTIVE',hardwareFingerprint:'TEST-OFFLINE-HWID',
      verifiedAt:new Date(now).toISOString(),expiresAt:new Date(origin+90*86400000).toISOString()};
    return {payload,signature:crypto.createHmac('sha256',process.env.SOFTECH_CLOUD_KEY || 'SOFTECH_CLOUD_RSA_HMAC_MASTER_SIGNING_KEY_2026').update(JSON.stringify(payload)).digest('hex')};
  };
  try {
    L.saveSignedLicense(signed());
    assert.equal(L.isOperational(),true);
    now=origin+72*3600000;
    assert.equal(L.loadAndVerifyLocalLicense(),true,'Exact 72h boundary remains valid');
    now++;
    assert.equal(L.loadAndVerifyLocalLicense(),false,'Restart after 72h cannot renew offline grace');
    assert.equal(L.lockReason,'OFFLINE_LEASE_EXPIRED');
    L.saveSignedLicense(signed());
    assert.equal(L.isOperational(),true);
    L.enforceLockdown('REMOTE_BLOCKED','Test ban');
    assert.equal(L.loadAndVerifyLocalLicense(),false);
    assert.equal(L.lockReason,'REMOTE_BLOCKED');
    L.saveSignedLicense(signed());
    assert.equal(L.isOperational(),true,'Fresh signed cloud approval restores access');
    now-=600001;
    assert.equal(L.loadAndVerifyLocalLicense(),false,'Restart cannot erase clock rollback evidence');
  } finally {Date.now=realNow;}
});

async function offlineFixture({legacy=false,clubId=22}={}) {
  mkdirSync('.test-output',{recursive:true});
  const dir=mkdtempSync(path.resolve('.test-output/lease-'));
  cpSync('NetCafeServer/src',path.join(dir,'src'),{recursive:true});
  const hwid='TEST-CLUB-OFFLINE-DEVICE';
  const normalExpiry='2027-01-14T14:16:42.846Z';
  if(legacy){
    // Only the disposable fixture gets the test device's grant fingerprint.
    const hash=crypto.createHash('sha256').update(JSON.stringify([22,hwid,normalExpiry])).digest('hex');
    const file=path.join(dir,'src/services/offlinePolicy.js');
    writeFileSync(file,readFileSync(file,'utf8').replace(/const previousGrant = '[a-f0-9]{64}'/,"const previousGrant = '"+hash+"'"));
  }
  const load=name=>import(pathToFileURL(path.join(dir,'src/services',name+'.js')));
  const {LicenseManager:L}=await load('licenseManager');
  const {HwidService}=await load('hwidService');
  const {verifyEmergencyLicense}=await load('emergencyLicense');
  HwidService.getHardwareFingerprint=()=>hwid;
  const make=(changes={})=>{
    const payload={clubId,status:'ACTIVE',hardwareFingerprint:hwid,verifiedAt:new Date(Date.now()).toISOString(),
      maxPcs:16,expiresAt:legacy?normalExpiry:'9999-12-31T00:00:00.000Z',...changes};
    const signature=crypto.createHmac('sha256',process.env.SOFTECH_CLOUD_KEY || 'SOFTECH_CLOUD_RSA_HMAC_MASTER_SIGNING_KEY_2026').update(JSON.stringify(payload)).digest('hex');
    return {payload,signature};
  };
  const saveRaw=signed=>writeFileSync(path.join(dir,'data/softech_license.sig'),JSON.stringify(signed));
  return {L,make,saveRaw,emergency:()=>verifyEmergencyLicense(dir),HwidService};
}

test('perpetual signed cloud club 22 remains operational after restart, offline and emergency mode; admin bans survive',async()=>{
  const realNow=Date.now;
  let now=realNow();Date.now=()=>now;
  try{
    const {L,make,emergency,HwidService}=await offlineFixture();
    const signed=make();
    L.saveSignedLicense(signed);
    now+=3650*86400000;
    L.checkApprovalStatus=async()=>false;
    L.periodicLicenseCheck();
    assert.equal(L.isOperational(),true);
    assert.equal(L.loadAndVerifyLocalLicense(),true);
    assert.equal(L.getStatusReport().unlimitedOffline,true);
    assert.equal(emergency().ok,true);assert.equal(emergency().maxPcs,16);
    assert.throws(()=>L.saveSignedLicense(signed),'stale online replay must still be rejected');
    L.enforceLockdown('REMOTE_BLOCKED','Blocked');
    assert.equal(L.loadAndVerifyLocalLicense(),false);assert.equal(emergency().ok,false);
    assert.equal(L.lockReason,'REMOTE_BLOCKED');
    L.saveSignedLicense(make());
    assert.equal(L.isOperational(),true);
    HwidService.getHardwareFingerprint=()=> 'UNRELATED-HARDWARE';
    assert.equal(L.loadAndVerifyLocalLicense(),false);assert.equal(L.lockReason,'HWID_MISMATCH');
    assert.equal(emergency().ok,false);
  }finally{Date.now=realNow;}
});

test('legacy offline upgrade selects only the previously approved signed hardware grant, preserving the original proof',async()=>{
  const realNow=Date.now;
  let now=Date.parse('2026-12-17T08:00:00Z');Date.now=()=>now;
  try{
    const {L,make,emergency,saveRaw}=await offlineFixture({legacy:true});
    const original=make();L.saveSignedLicense(original);
    L.enforceLockdown('OFFLINE_LEASE_EXPIRED','Old version');
    now+=3650*86400000;
    assert.equal(L.loadAndVerifyLocalLicense(),true);
    assert.equal(L.isOperational(),true);assert.equal(emergency().ok,true);
    assert.equal(L.licenseData.expiresAt,'9999-12-31T00:00:00.000Z');
    assert.deepEqual(L.getSignedLicense(),original);
    now-=600001;assert.equal(L.loadAndVerifyLocalLicense(),false);
    assert.equal(L.lockReason,'CLOCK_ROLLBACK');assert.equal(emergency().ok,false);
    saveRaw({...original,payload:{...original.payload,expiresAt:'9999-12-31T00:00:00.000Z'}});
    assert.equal(L.loadAndVerifyLocalLicense(),false);assert.equal(L.lockReason,'INVALID_SIGNATURE');
  }finally{Date.now=realNow;}
});

test('other tenants and ordinary terms do not acquire indefinite offline rights',async()=>{
  const realNow=Date.now;
  let now=realNow();Date.now=()=>now;
  try{
    for(const clubId of [23,22]){
      const {L,make,emergency}=await offlineFixture({clubId});
      L.saveSignedLicense(make(clubId===22?{expiresAt:new Date(now+90*86400000).toISOString()}:{}));
      now+=73*3600000;
      assert.equal(emergency().ok,false);
      assert.equal(L.isOperational(),false);
      assert.equal(L.loadAndVerifyLocalLicense(),false);
      assert.equal(L.lockReason,'OFFLINE_LEASE_EXPIRED');
    }
  }finally{Date.now=realNow;}
});
