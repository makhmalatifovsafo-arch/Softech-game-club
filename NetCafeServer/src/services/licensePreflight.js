import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {verifyEmergencyLicense} from './emergencyLicense.js';
import {HwidService as H} from './hwidService.js';
import {readServerConfig} from './serverConfig.js';

const requireCheck=(ok,code)=>{if(!ok)throw Object.assign(Error('LICENSE_PREFLIGHT_'+code),{reason:code});};
function installation(db){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='installation_binding'").get())return;
  return db.prepare('SELECT cloud_id,hwid FROM installation_binding WHERE local_id=1').get();
}

// The candidate package checks the current installation. Never open a new DB,
// contact the cloud, rewrite a signed grant or accept a different tenant.
export async function checkUpgradeLicense(root,{db,prepare=false}={}){
  const data=path.join(root,'data');
  const signed=path.join(data,'softech_license.sig');
  const has=H.hasBinding(root);
  const database=path.join(root,'netcafe.db');
  if(!db&&!fs.existsSync(database)&&!fs.existsSync(signed)&&!has)return 'UNPROVISIONED';
  const cfg=readServerConfig(path.join(root,'config.json'));
  let owned;
  try{
    if(!db)db=owned=new DatabaseSync(database,{readOnly:true});
    const row=installation(db);
    const existing=has&&H.savedIdentity(root);
    requireCheck(!has||existing,'BINDING');
    if(!fs.existsSync(signed)){
      requireCheck(!has&&!row,'MISSING');
      return 'UNPROVISIONED';
    }
    const hardware=has?undefined:await H.readLegacyHardwareAsync();
    const result=verifyEmergencyLicense(root,Date.now(),hardware);
    requireCheck(result.ok,'GRANT_OR_DEVICE');
    const p=result.payload,id=Number(p.clubId);
    requireCheck(Number.isSafeInteger(id)&&id>0&&(!row||(row.cloud_id===id&&row.hwid===p.hardwareFingerprint))&&
      (!cfg.clubId||Number(cfg.clubId)===1||Number(cfg.clubId)===id),'CLUB');
    if(prepare&&!has&&row){
      requireCheck(!H.hasBinding(root),'CHANGED');
      H.rememberVerified(p,root);
      const saved=H.savedIdentity(root);
      requireCheck(saved?.clubId===id&&saved.hwid===p.hardwareFingerprint,'WRITE');
    }
    return 'VERIFIED';
  }finally{owned?.close();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    requireCheck(process.argv.length===3&&path.isAbsolute(process.argv[2]),'ROOT');
    await checkUpgradeLicense(process.argv[2],{prepare:true});
  }catch(error){console.error('LICENSE_PREFLIGHT_'+(error.reason||'READ'));process.exitCode=1;}
}
