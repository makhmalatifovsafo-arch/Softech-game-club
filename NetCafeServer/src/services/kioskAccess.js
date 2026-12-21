import {createHash,createCipheriv,createPublicKey,diffieHellman,generateKeyPairSync,randomBytes,verify,timingSafeEqual} from 'node:crypto';

export const pinned='MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEz8TX7zib8PMOIQCCp6NWgTTm1WYy6qCFRwohpw0GJmh1nkviGRlsPQwI9MGqnVRJWcmJxwMhHs0O7bfb6kO2Iw==';
const valid32=s=>typeof s==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(s);
const tables=new WeakSet();
function init(db){
  if(tables.has(db))return;
  db.exec('CREATE TABLE IF NOT EXISTS kiosk_policy(club INTEGER NOT NULL,hwid TEXT NOT NULL,revision INTEGER NOT NULL,envelope TEXT NOT NULL,PRIMARY KEY(club,hwid));'+
    'CREATE TABLE IF NOT EXISTS kiosk_receipts(club INTEGER NOT NULL,hwid TEXT NOT NULL,pc_id TEXT NOT NULL,revision INTEGER NOT NULL,mac TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(club,hwid,pc_id))');
  tables.add(db);
}
function checked(envelope,license){
  const body=Buffer.from(envelope.body,'base64');
  const key=createPublicKey({key:Buffer.from(pinned,'base64'),type:'spki',format:'der'});
  if(!verify('sha256',body,{key,dsaEncoding:'ieee-p1363'},Buffer.from(envelope.signature,'base64')))throw Error('Invalid kiosk signature');
  const p=JSON.parse(body);
  if(p.kind!=='KIOSK_EXIT_V1'||!Number.isSafeInteger(p.revision)||p.revision<1||
     p.clubId!==Number(license.clubId)||p.hardwareFingerprint!==license.hardwareFingerprint||
     !valid32(p.salt)||!valid32(p.hash))throw Error('Invalid kiosk scope');
  return p;
}
const current=new WeakMap();
function policy(db,license){
  if(!license?.hardwareFingerprint||!Number(license.clubId))return null;
  const last=current.get(db);
  if(last&&last.club===Number(license.clubId)&&last.hwid===license.hardwareFingerprint)return last.value;
  init(db);
  const club=Number(license.clubId),hwid=license.hardwareFingerprint;
  const row=db.prepare('SELECT envelope FROM kiosk_policy WHERE club=? AND hwid=?').get(club,hwid);
  let value=null;
  if(row){
    const envelope=JSON.parse(row.envelope);
    value={envelope,p:checked(envelope,license)};
  }
  current.set(db,{club,hwid,value});
  return value;
}
export function saveKioskPolicy(db,license,envelope){
  const p=checked(envelope,license);
  init(db);
  db.prepare('INSERT INTO kiosk_policy VALUES(?,?,?,?) ON CONFLICT(club,hwid) DO UPDATE SET revision=excluded.revision,envelope=excluded.envelope WHERE excluded.revision>kiosk_policy.revision')
    .run(p.clubId,p.hardwareFingerprint,p.revision,JSON.stringify(envelope));
  current.delete(db);
}
export function kioskReport(db,license){
  const p=policy(db,license)?.p;
  if(!p)return {v:1,revision:0};
  const pcs=db.prepare(`SELECT c.pc_number AS n,CASE WHEN r.mac=coalesce(c.mac_address,'') THEN r.state ELSE 'waiting' END AS s
    FROM computers c LEFT JOIN kiosk_receipts r ON r.pc_id=c.id AND r.club=? AND r.hwid=? AND r.revision=?
    WHERE c.club_id=1 AND c.pc_number>0 ORDER BY c.pc_number LIMIT 500`).all(p.clubId,p.hardwareFingerprint,p.revision);
  return {v:1,revision:p.revision,pcs:pcs.map(row=>[row.n,row.s])};
}
function receipt(db,pc,p,state){
  db.prepare('INSERT INTO kiosk_receipts VALUES(?,?,?,?,?,?) ON CONFLICT(club,hwid,pc_id) DO UPDATE SET revision=excluded.revision,mac=excluded.mac,state=excluded.state')
    .run(p.clubId,p.hardwareFingerprint,pc.pcId,p.revision,pc.macAddress||'',state);
  pc.kioskState=state;
}

// Use the registered socket, never a target supplied by the acknowledgement.
// Only the verifier crosses the LAN and it is encrypted to this connection.
export function syncKiosk(db,license,pc,send){
  if(!pc)return;
  try{
    const value=policy(db,license);
    if(!value)return;
    const {p,envelope}=value;
    if(pc.kioskRevision!==p.revision){
      pc.kioskRevision=p.revision;
      pc.kioskProof=null;
      pc.kioskSent=0;
      receipt(db,pc,p,pc.kioskKey?'waiting':'upgrade');
    }
    if(!pc.kioskKey||pc.kioskState==='ok'||Date.now()-pc.kioskSent<15000)return;
    pc.kioskSent=Date.now();
    const peer=createPublicKey({key:Buffer.from(pc.kioskKey,'base64'),type:'spki',format:'der'});
    if(peer.asymmetricKeyDetails?.namedCurve!=='prime256v1')return;
    const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
    const key=createHash('sha256').update(diffieHellman({privateKey,publicKey:peer})).digest();
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
    pc.kioskProof=randomBytes(32);
    const data=Buffer.concat([cipher.update(JSON.stringify({envelope,proof:pc.kioskProof.toString('base64')})),cipher.final()]);
    send(pc.pcId,'KIOSK_POLICY',{peer:publicKey.export({type:'spki',format:'der'}).toString('base64'),
      iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')});
  }catch{ /* Kiosk sync must never block a session or a heartbeat. */ }
}
export function confirmKiosk(db,license,pc,ack){
  try{
    if(!pc?.kioskProof||!valid32(ack?.proof)||!timingSafeEqual(pc.kioskProof,Buffer.from(ack.proof,'base64')))return;
    const p=policy(db,license)?.p;
    if(!p||pc.kioskRevision!==p.revision||ack.revision!==p.revision)return;
    receipt(db,pc,p,ack.saved===true?'ok':'error');
    pc.kioskProof=null;
  }catch{}
}
