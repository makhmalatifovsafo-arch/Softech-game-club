import crypto from 'node:crypto';

const actions=['RESTART_SERVER','FORCE_UPDATE','FORCE_CLIENT_UPDATE','BROADCAST_ANNOUNCEMENT',
  'DIAGNOSE_SERVER','SYNC_LICENSE','RECOVER_CLUB','LOCK_CLUB_LICENSE','UNLOCK_CLUB_LICENSE'];
const phases=['QUEUED','SENT','RECEIVED','CHECKING','RECOVERING','WAITING','MANUAL'];
const day=86400000;
const utc=value=>Date.parse(typeof value==='string' && /^\d{4}-\d\d-\d\d /.test(value)?value.replace(' ','T')+'Z':value);

export function commandDeadline(row,options){
  const created=utc(row.created_at);
  return Math.min(Date.parse(options.validUntil)||Infinity,(Number.isFinite(created)?created:Date.now())+day);
}

// Read pending rows once. A receipt cannot create a command or modify a terminal
// record. Guard writes against a concurrent block/cancellation.
export async function deliverCommands({db,client},club,results=[]){
  let rows;
  if(db) rows=db.prepare("SELECT * FROM remote_commands WHERE club_id=? AND status='PENDING' AND command_type<>'RESET_ADMIN_PASSWORD' ORDER BY id LIMIT 50").all(club.id);
  else {
    const result=await client.from('remote_commands').select('*').eq('club_id',club.id)
      .eq('status','PENDING').in('command_type',actions).order('id',{ascending:true}).limit(50);
    if(result.error)throw Error('Buyruqlar o‘qilmadi.');
    rows=result.data||[];
  }
  const receipts=new Map((Array.isArray(results)?results:[]).slice(0,100).filter(r=>Number.isSafeInteger(r?.id)).map(r=>[r.id,r]));
  const envelopes=[];
  for(const row of rows){
    const action=row.command_type;
    if(!actions.includes(action))continue;
    const meta=typeof row.payload==='string'?JSON.parse(row.payload):row.payload||{};
    const id=Number(row.id),validUntil=commandDeadline(row,meta);
    const receipt=receipts.get(id);
    let status='PENDING',dirty=false;
    if(validUntil<=Date.now()){
      meta.result={message:'Buyruq muddati tugadi. Natija tasdiqlanmadi.'};status='FAILED';dirty=true;
    }else if(receipt && meta.sentAt && (!meta.nonce || receipt.nonce===meta.nonce) &&
        ['PENDING','EXECUTED','FAILED'].includes(receipt.status)){
      status=receipt.status;
      meta.result={message:String(receipt.message||'').slice(0,500),version:String(receipt.version||'').slice(0,32),
        startedAt:Number(receipt.startedAt)||null,at:new Date().toISOString()};
      meta.phase=phases.includes(receipt.phase)?receipt.phase:'RECEIVED';
      dirty=true;
    }else if(!meta.sentAt){
      meta.sentAt=new Date().toISOString();meta.phase='SENT';dirty=true;
      if(['RECOVER_CLUB','DIAGNOSE_SERVER','SYNC_LICENSE','LOCK_CLUB_LICENSE','UNLOCK_CLUB_LICENSE'].includes(action))
        meta.nonce=crypto.randomUUID();
    }
    const executed_at=status==='PENDING'?null:new Date().toISOString();
    if(dirty){
      if(db){
        if(!db.prepare("UPDATE remote_commands SET status=?,payload=?,executed_at=? WHERE id=? AND club_id=? AND status='PENDING'")
          .run(status,JSON.stringify(meta),executed_at,id,club.id).changes)continue;
      }else{
        const result=await client.from('remote_commands').update({status,payload:meta,executed_at})
          .eq('id',id).eq('club_id',club.id).eq('status','PENDING').select('id').maybeSingle();
        if(result.error)throw Error('Buyruq tasdig‘i saqlanmadi.');
        if(!result.data)continue;
      }
    }
    if(status!=='PENDING')continue;
    const {sentAt,phase,result,nonce,...legacy}=meta;
    const options=row.request_id?meta.options:legacy;
    const payload={id,clubId:Number(club.id),hardwareFingerprint:club.hardware_fingerprint,action,options,
      issuedAt:utc(row.created_at)||Date.now(),validUntil,nonce,cloudStatus:club.status,cloudExpiry:club.license_expires_at};
    const signature=crypto.createHmac('sha256',process.env.SOFTECH_CLOUD_KEY||'SOFTECH_CLOUD_RSA_HMAC_MASTER_SIGNING_KEY_2026').update('remote-command:'+JSON.stringify(payload)).digest('hex');
    envelopes.push({payload,signature});
  }
  return envelopes;
}
