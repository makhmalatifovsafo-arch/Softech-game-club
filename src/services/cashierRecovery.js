import {createHmac,randomInt} from 'node:crypto';
import {MobileDashboard} from './mobileDashboard.js';
import {kioskKey,signKioskPolicy} from './kioskSigning.js';

// Same private, never-delivered command category as kiosk pairing.
// The ticket binds this approval to one cashier's short-lived challenge.
const type='RESET_ADMIN_PASSWORD', action='CASHIER_RECOVERY_V1';
const fail=(message='Kod yaroqsiz yoki muddati tugagan.',statusCode=403)=>Object.assign(Error(message),{statusCode});
const tagOf=code=>createHmac('sha256',kioskKey('cashier-recovery')).update(code).digest('hex');
const ticketOk=t=>typeof t==='string'&&/^[0-9A-F]{16}$/.test(t);
async function eligible(service,id){
  const c=await service.club(id);
  if(!/^HWID(?:-[0-9A-F]{4}){4}$/.test(c.hardware_fingerprint))throw fail('Klub qurilmasi aniqlanmadi.',409);
  if(Date.parse(c.last_heartbeat_at)>Date.now()-90000)throw fail('Klub yaqinda onlayn edi. Ishlayotgan kassani tekshiring va 90 soniya kuting.',409);
  return c.hardware_fingerprint;
}

export async function issueCashierRecovery(storage,id,{clubId,ticket}){
  if(id!==clubId||!ticketOk(ticket))throw fail('Klub yoki kassa so‘rov raqami mos emas.',400);
  const service=new MobileDashboard(storage);
  const hwid=await eligible(service,id);
  const code=Array.from({length:4},()=>String(randomInt(10000)).padStart(4,'0')).join('');
  const payload={action,ticket,hwid,tag:tagOf(code),expires:Date.now()+600000};
  if(storage.db)storage.db.prepare("INSERT INTO remote_commands(club_id,command_type,payload,status) VALUES(?,?,?,'PENDING')").run(id,type,JSON.stringify(payload));
  else await service.query(storage.client.from('remote_commands').insert({club_id:id,command_type:type,command:type,status:'PENDING',payload}).select('id').single());
  return {code,expires:payload.expires};
}

export async function redeemCashierRecovery(storage,{clubId,ticket,code,nonce},source){
  if(!Number.isSafeInteger(clubId)||clubId<1||!ticketOk(ticket)||typeof code!=='string'||!/^\d{16}$/.test(code)||
    typeof nonce!=='string'||!/^[a-f0-9]{64}$/.test(nonce))throw fail();
  const service=new MobileDashboard(storage),{db,client}=storage;
  await service.limit('cashier-recovery:'+source,20);
  const row=db?db.prepare("SELECT id,status,payload FROM remote_commands WHERE club_id=? AND command_type=? AND json_extract(payload,'$.action')=? ORDER BY id DESC LIMIT 1").get(clubId,type,action)
    :await service.query(client.from('remote_commands').select('id,status,payload').eq('club_id',clubId).eq('command_type',type).contains('payload',{action}).order('id',{ascending:false}).limit(1).maybeSingle());
  if(row?.status!=='PENDING')throw fail();
  const p=db?JSON.parse(row.payload):row.payload;
  if(p.ticket!==ticket||p.tag!==tagOf(code)||!Number.isSafeInteger(p.expires)||p.expires<=Date.now())throw fail();
  const hwid=await eligible(service,clubId);
  if(hwid!==p.hwid)throw fail();
  const issuedAt=Date.now();
  if(issuedAt>=p.expires||p.expires-issuedAt>600000)throw fail();
  const grant=signKioskPolicy({kind:action,clubId,hwid,ticket,nonce,issuedAt,expires:p.expires});
  const used=db?db.prepare("UPDATE remote_commands SET status='EXECUTED',executed_at=CURRENT_TIMESTAMP WHERE id=? AND club_id=? AND command_type=? AND status='PENDING'").run(row.id,clubId,type).changes:
    (await service.query(client.from('remote_commands').update({status:'EXECUTED',executed_at:new Date().toISOString()}).eq('club_id',clubId).eq('id',row.id).eq('command_type',type).eq('status','PENDING').contains('payload',{action,tag:p.tag}).select('id')))?.length;
  if(used!==1||Date.now()>=p.expires)throw fail();
  return grant;
}
