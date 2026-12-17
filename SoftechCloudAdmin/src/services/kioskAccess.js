import {randomBytes,createCipheriv,createDecipheriv,pbkdf2} from 'node:crypto';
import {promisify} from 'node:util';
import {kioskKey,signKioskPolicy} from './kioskSigning.js';

// This type already has private delivery and history filtering in both stores.
// Its action is separate from manager/administrator password provisioning.
const type='RESET_ADMIN_PASSWORD', action='KIOSK_EXIT_V1';
const fail=(message,statusCode=503)=>Object.assign(Error(message),{statusCode});
const parse=v=>typeof v==='string'?JSON.parse(v):v;
const aad=(club,id)=>Buffer.from(JSON.stringify([action,Number(club.id),club.hardware_fingerprint,Number(id)]));
function protect(club,id,value){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',kioskKey('storage'),iv);
  cipher.setAAD(aad(club,id));
  const encrypted=Buffer.concat([cipher.update(value),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64');
}
function open(club,id,credential){
  const b=Buffer.from(credential,'base64');
  const cipher=createDecipheriv('aes-256-gcm',kioskKey('storage'),b.subarray(0,12));
  cipher.setAAD(aad(club,id));
  cipher.setAuthTag(b.subarray(12,28));
  return Buffer.concat([cipher.update(b.subarray(28)),cipher.final()]);
}

async function latest({db,client},id){
  let row;
  if(db)row=db.prepare("SELECT id,payload FROM remote_commands WHERE club_id=? AND command_type=? AND json_extract(payload,'$.action')=? ORDER BY id DESC LIMIT 1").get(id,type,action);
  else{
    const r=await client.from('remote_commands').select('id,payload').eq('club_id',id).eq('command_type',type).contains('payload',{action}).order('id',{ascending:false}).limit(1);
    if(r.error)throw fail('Holatni o‘qib bo‘lmadi.');
    row=r.data?.[0];
  }
  return row&&{id:Number(row.id),payload:parse(row.payload)};
}
async function update({db,client},clubId,id,payload,status){
  const done=status==='EXECUTED'?new Date().toISOString():null;
  if(db){
    if(!db.prepare('UPDATE remote_commands SET payload=?,status=?,executed_at=? WHERE id=? AND club_id=? AND command_type=?')
      .run(JSON.stringify(payload),status,done,id,clubId,type).changes)throw fail('Saqlanmadi.');
  }else{
    const r=await client.from('remote_commands').update({payload,status,executed_at:done}).eq('id',id).eq('club_id',clubId).eq('command_type',type).select('id').single();
    if(r.error||!r.data)throw fail('Tasdiq saqlanmadi.');
  }
}
function cleanPcs(value){
  if(!Array.isArray(value)||value.length>500)return [];
  const unique=new Map();
  for(const pair of value){
    if(!Array.isArray(pair))continue;
    const [n,state]=pair;
    if(Number.isSafeInteger(n)&&n>0&&['ok','waiting','upgrade','error'].includes(state))unique.set(n,state);
  }
  return [...unique].sort((a,b)=>a[0]-b[0]);
}
export async function kioskAdmin(storage,clubId,input=null){
  if(!Number.isSafeInteger(clubId)||clubId<=0)throw fail('Klub ID noto‘g‘ri.',400);
  if(!input){
    const row=await latest(storage,clubId);
    return {revision:row?.id||0,reportedAt:row?.payload.reportedAt||null,pcs:cleanPcs(row?.payload.pcs)};
  }
  const {password,confirmation}=input;
  if(typeof password!=='string'||password.trim().length<8||password.length>256||password!==confirmation||input.clubId!==clubId)
    throw fail('Klubni va 8–256 belgili ikkita bir xil parolni tekshiring.',400);
  const {db,client}=storage;
  const club=db?db.prepare('SELECT id,hardware_fingerprint FROM clubs WHERE id=?').get(clubId):
    (await client.from('clubs').select('id,hardware_fingerprint').eq('id',clubId).maybeSingle()).data;
  if(!club?.hardware_fingerprint)throw fail('Klub serveri biriktirilmagan.',409);
  const salt=randomBytes(32);
  const hash=await promisify(pbkdf2)(password,salt,600000,32,'sha256');
  const draft={action:action+'_DRAFT'};
  let id;
  if(db)id=Number(db.prepare("INSERT INTO remote_commands(club_id,command_type,payload,status) VALUES(?,?,?,'PENDING')").run(clubId,type,JSON.stringify(draft)).lastInsertRowid);
  else{
    const r=await client.from('remote_commands').insert({club_id:clubId,command_type:type,command:type,payload:draft,status:'PENDING'}).select('id').single();
    if(r.error||!r.data)throw fail('Klient paroli saqlanmadi.');
    id=Number(r.data.id);
  }
  const credential=protect(club,id,Buffer.concat([salt,hash]));
  await update(storage,clubId,id,{action,credential},'PENDING');
  return {revision:id,reportedAt:null,pcs:[]};
}
export async function deliverKiosk(storage,club,report){
  if(!report||report.v!==1||!club.hardware_fingerprint)return null;
  const row=await latest(storage,Number(club.id));
  if(!row)return null;
  const {id,payload}=row;
  const material=open(club,id,payload.credential);
  if(report.revision===id){
    const pcs=cleanPcs(report.pcs);
    if(pcs.length&&JSON.stringify(pcs)!==JSON.stringify(payload.pcs)){
      const done=pcs.every(([,s])=>s==='ok');
      await update(storage,Number(club.id),id,{...payload,pcs,reportedAt:new Date().toISOString()},done?'EXECUTED':'PENDING');
    }
    return null;
  }
  if(report.revision>id)return null;
  return signKioskPolicy({kind:action,clubId:Number(club.id),hardwareFingerprint:club.hardware_fingerprint,revision:id,
    salt:material.subarray(0,32).toString('base64'),hash:material.subarray(32).toString('base64')});
}

export async function handleKioskAdmin(req,res,storage,authorize){
  const m=new URL(req.url,'http://localhost').pathname.match(/^\/api\/clubs\/(\d+)\/kiosk-access$/);
  if(!m||!['GET','PUT'].includes(req.method))return false;
  if(!authorize(req,res))return true;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  try{
    let body=null;
    if(req.method==='PUT'){
      body=req.body;
      if(body===undefined){body='';for await(const part of req){body+=part;if(body.length>4096)throw fail('So‘rov juda katta.',413);}}
      if(typeof body==='string')body=JSON.parse(body);
      if(!body||typeof body!=='object')throw fail('So‘rov xato.',400);
    }
    const kiosk=await kioskAdmin(storage,Number(m[1]),body);
    res.statusCode=200;res.end(JSON.stringify({success:true,kiosk}));
  }catch(e){
    res.statusCode=e.statusCode||503;
    res.end(JSON.stringify({success:false,error:e.statusCode?e.message:'Parol holatini tekshirib bo‘lmadi.'}));
  }
  return true;
}
