import {createHash,createPublicKey,randomBytes,verify} from 'node:crypto';
import {pinned} from './kioskAccess.js';
import {requestCloudJson} from './cloudConnection.js';

function requireValid(ok){
  if(!ok)throw Error('Kassa so‘rovi yoki tasdiq mos emas. Yangi so‘rov oling.');
}
export function localRecoveryRequest(req){
  const ip=req.socket?.remoteAddress?.replace(/^::ffff:/,'');
  const host=req.headers.host||'';
  return ['127.0.0.1','::1'].includes(ip)&&/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)&&
    req.headers.origin==='http://'+host&&req.headers['content-type']?.split(';')[0]==='application/json';
}

export function verifyReceipt(envelope,binding,now=Date.now()){
  const bytes=Buffer.from(envelope.body,'base64');
  const key=createPublicKey({key:Buffer.from(pinned,'base64'),type:'spki',format:'der'});
  requireValid(verify('sha256',bytes,{key,dsaEncoding:'ieee-p1363'},Buffer.from(envelope.signature,'base64')));
  const p=JSON.parse(bytes);
  requireValid(p.kind==='CASHIER_RECOVERY_V1'&&p.clubId===binding.clubId&&p.hwid===binding.hwid&&
    p.nonce===binding.nonce&&p.ticket===binding.ticket&&Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expires)&&
    p.issuedAt<=now+30000&&now-p.issuedAt<90000&&p.expires>now&&p.expires>p.issuedAt&&p.expires-p.issuedAt<=600000);
}

export class CashierRecovery {
  begin({clubId,hwid},machine){
    requireValid(machine&&Number.isSafeInteger(clubId)&&clubId>0);
    const nonce=randomBytes(32).toString('hex');
    const ticket=createHash('sha256').update(JSON.stringify(['cashier-v1',clubId,hwid,machine,nonce])).digest('hex').slice(0,16).toUpperCase();
    const expires=Date.now()+600000;
    this.current={ticket,nonce,clubId,hwid,machine,expires};
    return {clubId,ticket,expires};
  }
  async redeem(base,body,identity,machine){
    const b=this.current;
    requireValid(b&&b.ticket===body.ticket&&b.expires>Date.now()&&b.machine===machine&&
      b.clubId===identity.clubId&&b.hwid===identity.hwid&&typeof body.code==='string'&&/^\d{16}$/.test(body.code));
    requireValid(new URL(base).protocol==='https:');
    const {clubId,hwid,nonce,ticket}=b;
    const {response,data}=await requestCloudJson(base+'/api/cashier/recovery',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clubId,nonce,ticket,code:body.code})
    },{timeoutMs:15000});
    if(!response.ok)throw Error('Kod qabul qilinmadi. Klub, kod va amal vaqtini tekshiring.');
    verifyReceipt(data,b);
    const fresh=await requestCloudJson(base+'/api/telemetry/activation-status?hwid='+encodeURIComponent(hwid),{},{timeoutMs:15000});
    requireValid(this.current===b&&b.expires>Date.now()&&fresh.response.ok&&fresh.data.status==='APPROVED');
    const signed=fresh.data.signedLicense;
    requireValid(Number(signed?.payload?.clubId)===clubId&&signed.payload.hardwareFingerprint===hwid);
    verifyReceipt(data,b);
    this.current=null;
    return signed;
  }
}
