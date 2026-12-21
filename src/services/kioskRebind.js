import {createHash,createHmac,randomInt} from 'node:crypto';
import {issueCashierRecovery,redeemCashierRecovery} from './cashierRecovery.js';
import {isIPv4} from 'node:net';
import {MobileDashboard} from './mobileDashboard.js';
import {kioskKey,signKioskPolicy} from './kioskSigning.js';

// Private records never enter the cashier command queue or public history.
const type='RESET_ADMIN_PASSWORD', action='KIOSK_REBIND_V1';
const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const invalid=()=>fail('Kod yaroqsiz yoki muddati tugagan.',403);
const macOf=pc=>String(pc.macAddress||'').replace(/[:-]/g,'').toUpperCase();
const local=ip=>typeof ip==='string'&&isIPv4(ip)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
const digest=code=>createHmac('sha256',kioskKey('rebind-code')).update(code).digest('hex');
const hash=value=>createHash('sha256').update(value).digest('hex');

function cashierAddress(value){
  if(typeof value!=='string'||value.length>80)return '';
  // Ignore clipboard formatting, never join digits separated by whitespace or accept an arbitrary URL.
  const text=value.replace(/[\u061c\u200b-\u200f\u2060\ufeff]/gu,'').trim()
    .replace(/[．。]/gu,'.').replace(/\s*\.\s*/gu,'.');
  return /^(?:http:\/\/)?([0-9]{1,3}(?:\.[0-9]{1,3}){3})(?::5000)?\/?$/i.exec(text)?.[1]||'';
}

async function target(service,clubId,pc,server){
  const club=await service.club(clubId);
  const row=await service.row(clubId,'computers');
  if(!club.hardware_fingerprint||!Array.isArray(row?.payload)||!(Math.abs(Date.now()-Date.parse(row.captured_at))<180000))
    throw fail('Kassadan yangi hisobot kerak. Server internetini tekshiring.',409);
  const pcs=row.payload, found=pcs.filter(p=>p.pcNumber===pc), machine=found[0];
  if(found.length!==1||!(machine.isOnline===false||machine.isOnline===0))
    throw fail('Stol topilmadi yoki hozir ulangan.',409);
  const ip=machine.ipAddress, mac=macOf(machine);
  if(!local(ip)||!/^[A-F0-9]{12}$/.test(mac)||mac==='000000000000'||(parseInt(mac.slice(0,2),16)&1)||
     pcs.some(p=>p!==machine&&(macOf(p)===mac||p.ipAddress===ip)))
    throw fail('Stol IP yoki MAC manzili aniq emas. Kassada tekshiring.',409);
  if(!local(server))throw fail('Kassa IP formati noto‘g‘ri. Kassaning lokal IPv4 manzilini tekshiring.');
  const conflict=pcs.find(p=>p.ipAddress===server);
  if(conflict)throw fail(server+' manzili PC-'+String(Number(conflict.pcNumber)).padStart(2,'0')+' ga tegishli. Kassa kompyuterining IPv4 manzilini kiriting.');
  const hwid=club.hardware_fingerprint;
  return {ip,mac,hwid,binding:hash(JSON.stringify([clubId,pc,server,hwid,mac,ip,machine.id]))};
}

export async function issueRebind(storage,clubId,input){
  const {pc}=input;
  const server=cashierAddress(input.server);
  if(input.clubId!==clubId||!Number.isSafeInteger(pc)||pc<1||pc>9999)throw fail('Klub va stol raqamini tekshiring.');
  const service=new MobileDashboard(storage);
  const {ip,binding}=await target(service,clubId,pc,server);
  const code=Array.from({length:4},()=>String(randomInt(10000)).padStart(4,'0')).join('');
  const payload={action,pc,server,binding,tag:digest(code),expires:Date.now()+600000};
  if(storage.db)storage.db.prepare("INSERT INTO remote_commands(club_id,command_type,payload,status) VALUES(?,?,?,'PENDING')").run(clubId,type,JSON.stringify(payload));
  else await service.query(storage.client.from('remote_commands').insert({club_id:clubId,command_type:type,command:type,payload,status:'PENDING'}).select('id').single());
  return {code,ip,pc,expires:payload.expires};
}

export async function redeemRebind(storage,{code,nonce,devices},source){
  if(typeof code!=='string'||!/^\d{16}$/.test(code)||typeof nonce!=='string'||!/^[a-f0-9]{64}$/.test(nonce)||
     !Array.isArray(devices)||devices.length<1||devices.length>32||devices.some(d=>typeof d!=='string'||!/^[a-f0-9]{64}$/.test(d)))throw invalid();
  const service=new MobileDashboard(storage),{db,client}=storage;
  await service.limit('rebind:'+source,50);
  const tag=digest(code);
  const row=db?db.prepare("SELECT * FROM remote_commands WHERE command_type=? AND status='PENDING' AND json_extract(payload,'$.action')=? AND json_extract(payload,'$.tag')=?").get(type,action,tag):
    await service.query(client.from('remote_commands').select('id,club_id,payload').eq('command_type',type).eq('status','PENDING').contains('payload',{action,tag}).maybeSingle());
  if(!row)throw invalid();
  const p=db?JSON.parse(row.payload):row.payload,clubId=Number(row.club_id);
  if(!(p.expires>Date.now()))throw invalid();
  const latest=db?db.prepare("SELECT id FROM remote_commands WHERE club_id=? AND command_type=? AND json_extract(payload,'$.action')=? AND json_extract(payload,'$.pc')=? ORDER BY id DESC LIMIT 1").get(clubId,type,action,p.pc):
    await service.query(client.from('remote_commands').select('id').eq('club_id',clubId).eq('command_type',type).contains('payload',{action,pc:p.pc}).order('id',{ascending:false}).limit(1).maybeSingle());
  if(latest?.id!==row.id)throw invalid();
  const {mac,ip,hwid,binding}=await target(service,clubId,p.pc,p.server);
  const device=hash(nonce+'|'+ip+'|'+mac);
  if(p.binding!==binding||!devices.includes(device))throw fail('Stol IP yoki MAC manzili mos emas.',409);
  // Bind authoritative UTC to the client's random challenge. A workstation's
  // time zone or wall clock must not determine the validity of this code.
  const issuedAt=Date.now();
  if(!Number.isSafeInteger(p.expires)||p.expires<=issuedAt||p.expires-issuedAt>600000)throw invalid();
  const grant=signKioskPolicy({kind:action,nonce,device,clubId,hwid,pc:p.pc,server:p.server,issuedAt,expires:p.expires});
  const used=db?db.prepare("UPDATE remote_commands SET status='EXECUTED',executed_at=CURRENT_TIMESTAMP WHERE id=? AND club_id=? AND command_type=? AND status='PENDING'").run(row.id,clubId,type).changes:
    (await service.query(client.from('remote_commands').update({status:'EXECUTED',executed_at:new Date().toISOString()}).eq('id',row.id).eq('club_id',clubId).eq('command_type',type).eq('status','PENDING').contains('payload',{action,tag}).select('id')))?.length;
  if(used!==1||Date.now()>=p.expires)throw invalid();
  return grant;
}

export async function handleRebind(req,res,storage,authorize){
  const path=new URL(req.url,'http://localhost').pathname;
  const issue=path.match(/^\/api\/clubs\/(\d+)\/(kiosk-rebind|cashier-recovery)$/);
  const cashier=issue?.[2]==='cashier-recovery'||path==='/api/cashier/recovery';
  if(req.method!=='POST'||(!issue&&!cashier&&path!=='/api/kiosk/rebind'))return false;
  if(issue&&!authorize(req,res))return true;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  try{
    let body=req.body;
    if(body===undefined){body='';for await(const part of req){body+=part;if(body.length>4096)throw fail('So‘rov juda katta.',413);}}
    if(typeof body==='string')body=JSON.parse(body);
    if(!body||typeof body!=='object'||JSON.stringify(body).length>4096)throw fail('So‘rov noto‘g‘ri.');
    const result=issue?await (cashier?issueCashierRecovery:issueRebind)(storage,Number(issue[1]),body):
      await (cashier?redeemCashierRecovery:redeemRebind)(storage,body,String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0]);
    res.statusCode=200;res.end(JSON.stringify(result));
  }catch(e){
    res.statusCode=e.statusCode||503;
    res.end(JSON.stringify({error:e.statusCode?e.message:'Qayta ulash xizmati javob bermadi.'}));
  }
  return true;
}
