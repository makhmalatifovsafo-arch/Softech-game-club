import crypto from 'node:crypto';
import {initDelivery,readyStaff} from './bookingDelivery.js';
import { assertBookingAvailability, bookingError, bookingInterval } from './bookingAvailability.js';

export function initializeOnlineBooking(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS online_booking_settings(
    club_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
    deposit INTEGER NOT NULL,card TEXT NOT NULL,recipient TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS online_booking_staff(
      club_id INTEGER NOT NULL,actor_id INTEGER NOT NULL,chat TEXT,code_hash TEXT,deadline INTEGER,
      PRIMARY KEY(club_id,actor_id), UNIQUE(club_id,chat));
    CREATE TABLE IF NOT EXISTS online_booking_alerts(
      id INTEGER PRIMARY KEY,request_id INTEGER NOT NULL,actor_id INTEGER NOT NULL,attempt INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER NOT NULL DEFAULT 0,delivered INTEGER NOT NULL DEFAULT 0, UNIQUE(request_id,actor_id));
    CREATE TABLE IF NOT EXISTS online_booking_requests(
    id INTEGER PRIMARY KEY AUTOINCREMENT, club_id INTEGER NOT NULL, player TEXT NOT NULL,
    request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, pc TEXT NOT NULL, pc_number INTEGER NOT NULL,
    room TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, starts TEXT NOT NULL, ends TEXT NOT NULL,
    estimated INTEGER, created INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'PAYMENT',
    deposit INTEGER NOT NULL,deadline INTEGER NOT NULL,card_suffix TEXT NOT NULL,
    claimed_at INTEGER, sender TEXT,bank_ref TEXT, booking_id INTEGER, UNIQUE(club_id,bank_ref), UNIQUE(club_id,player,request_id));
    CREATE TABLE IF NOT EXISTS online_booking_seats(
      request_id INTEGER NOT NULL REFERENCES online_booking_requests(id), pc TEXT NOT NULL,
      pc_number INTEGER NOT NULL,room TEXT NOT NULL,deposit INTEGER NOT NULL CHECK(deposit>0),
      booking_id INTEGER UNIQUE REFERENCES bookings(id), PRIMARY KEY(request_id,pc));
    INSERT INTO online_booking_seats(request_id,pc,pc_number,room,deposit,booking_id)
      SELECT id,pc,pc_number,room,deposit,booking_id FROM online_booking_requests r
      WHERE NOT EXISTS(SELECT 1 FROM online_booking_seats s WHERE s.request_id=r.id);
    CREATE INDEX IF NOT EXISTS idx_online_pending ON online_booking_requests(club_id,state,starts);
    CREATE INDEX IF NOT EXISTS idx_online_owner ON online_booking_requests(club_id,player,id);`);
  initDelivery(db);
  // A legacy request has no room identity. Keep its name check only and
  // never infer which of two same-named rooms a previous player selected.
  if(!db.prepare('PRAGMA table_info(online_booking_seats)').all().some(c=>c.name==='room_id'))
    db.exec('ALTER TABLE online_booking_seats ADD COLUMN room_id INTEGER');
  if(!db.prepare('PRAGMA table_info(online_booking_staff)').all().some(c=>c.name==='player_key'))
    db.exec('ALTER TABLE online_booking_staff ADD COLUMN player_key TEXT');
  for(const table of ['bookings','online_booking_requests']){
    if(!db.prepare('PRAGMA table_info('+table+')').all().some(c=>c.name==='is_vip'))
      db.exec('ALTER TABLE '+table+' ADD COLUMN is_vip INTEGER NOT NULL DEFAULT 0 CHECK(is_vip IN (0,1))');
  }
}

export function onlineSettings(db,clubId) {
  const config=db.prepare('SELECT * FROM online_booking_settings WHERE club_id=?').get(clubId);
  const enabled=config?.enabled===1;
  const recipients=readyStaff(db,clubId).length;
  const eligible=config?.legacy_open===1?readyStaff(db,clubId,true).length>0:
    !!config?.contact && !!config.address && recipients>0;
  const accepting=enabled && eligible && db.prepare('SELECT creation_enabled FROM booking_settings WHERE club_id=?').get(clubId)?.creation_enabled!==0;
  return {enabled,accepting,recipients,contact:config?.contact,address:config?.address,deposit:config?.deposit,recipient:config?.recipient,last4:config?.card.slice(-4)};
}

// Closing a session leaves an idle kiosk LOCKED. Use the same room fallback
// as the cashier, and exclude PCs awaiting outage reconciliation.
function desks(db){
  const recovery=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='outage_checks'").get();
  const pixels=db.prepare("PRAGMA table_info(grid_layout)").all().some(col=>col.name==='x');
  const position=pixels?'COALESCE(g.x,g.grid_x*120) AS posX,COALESCE(g.y,g.grid_y*120) AS posY':'g.grid_x*120 AS posX,g.grid_y*120 AS posY';
  return `SELECT c.id,c.pc_number,${position},COALESCE(NULLIF(c.zone_id,0),g.zone_id) AS zone_id,COALESCE(z.name,'Umumiy zal') AS room
    FROM computers c LEFT JOIN grid_layout g ON g.club_id=c.club_id AND g.computer_id=c.pc_number
    LEFT JOIN zones z ON z.id=COALESCE(NULLIF(c.zone_id,0),g.zone_id) AND (z.club_id=c.club_id OR z.club_id IS NULL)
    WHERE c.club_id=? AND c.pc_number>0 AND c.status<>'MAINTENANCE' AND COALESCE(g.is_visible,1)=1
    ${recovery?"AND NOT EXISTS(SELECT 1 FROM outage_checks o WHERE o.computer_id=c.id AND o.outcome='WAITING')":''}`;
}
// Expose the outline only for rooms already offered for booking. No local
// machine identifiers, private rooms, network settings or tariff rows.
function publicOutlines(db,clubId,pcs){
  const ids=new Set(pcs.map(p=>p.roomId).filter(Boolean));
  if(!ids.size)return [];
  const fields=new Set(db.prepare('PRAGMA table_info(zones)').all().map(c=>c.name));
  if(!['x','y','width','height','zone_type'].every(k=>fields.has(k)))return [];
  const poly=fields.has('polygon_points');
  const rows=db.prepare('SELECT id,x,y,width,height,zone_type,'+(poly?'polygon_points':'NULL AS polygon_points')+' FROM zones WHERE club_id=? ORDER BY id').all(clubId);
  const outlines=[];
  for(const r of rows){
    if(!ids.has(r.id)||outlines.length>=64)continue;
    let points;
    if(r.polygon_points){
      try{
        const raw=JSON.parse(r.polygon_points);
        if(!Array.isArray(raw)||raw.length<3||raw.length>128||raw.some(p=>!Number.isFinite(p?.x)||!Number.isFinite(p?.y)))continue;
        points=raw.map(p=>[p.x,p.y]);
      }catch{continue;}
    }
    outlines.push({id:r.id,x:r.x,y:r.y,w:r.width,h:r.height,ps:r.zone_type==='PS5',points});
  }
  return outlines;
}
export function checkOnlineDesk(db,clubId,pc) {
  const row=db.prepare(desks(db)+' AND c.id=?').get(clubId,pc);
  if(!row) throw bookingError('Kompyuter hozir bron uchun ochiq emas.',409);
  return row;
}
export function requestSeats(db,id){
  return db.prepare('SELECT * FROM online_booking_seats WHERE request_id=? ORDER BY pc_number').all(id);
}

function summary(db,row,now) {
  const seats=db.prepare(`SELECT s.pc_number pc,s.room,s.room_id roomId,s.deposit,s.booking_id AS bookingId,b.status,b.no_show_at AS deadline,
    COALESCE(f.amount,0) AS refund,ss.started_at AS actualStart,ss.ends_at AS plannedEnd,ss.notes
    FROM online_booking_seats s LEFT JOIN bookings b ON b.id=s.booking_id AND b.club_id=?
    LEFT JOIN sessions ss ON ss.id=b.session_id AND ss.club_id=b.club_id
    LEFT JOIN booking_funds f ON f.booking_id=b.id AND f.club_id=b.club_id AND f.kind='REFUND'
    WHERE s.request_id=? ORDER BY s.pc_number`).all(row.club_id,row.id).map(({notes,...seat})=>({
      ...seat,plannedEnd:seat.status==='ACTIVE'&&!String(notes||'').startsWith('POSTPAID')?seat.plannedEnd:null
    }));
  const first=seats[0],states=new Set(seats.map(s=>s.status));
  const state=row.booking_id?(states.size>1?'PARTIAL':first?.status):null;
  return {id:row.id,pc:first?.pc??row.pc_number,room:first?.room??row.room,seats,
    start:row.starts,end:row.is_vip?null:row.ends,vip:!!row.is_vip,estimate:row.estimated,
    deposit:row.deposit,deadline:row.deadline,last4:row.card_suffix,
    refund:seats.reduce((sum,p)=>sum+p.refund,0),
    state:state || (row.state==='PAYMENT' && row.deadline<=now?'EXPIRED':row.state),
    bookingId:row.booking_id,noShowAt:first?.deadline??null};
}
export function onlineQueue(db,clubId,now=Date.now(),actor={}){
  const rows=db.prepare("SELECT * FROM online_booking_requests WHERE club_id=? AND state='WAITING' ORDER BY (starts<=?),starts,id LIMIT 101").all(clubId,new Date(now).toISOString());
  const account=db.prepare('SELECT chat,verified_at FROM online_booking_staff WHERE club_id=? AND actor_id=?').get(clubId,actor.id??-1);
  const linked=!!account?.chat,verified=linked&&!!account.verified_at;
  const testing=linked&&!!db.prepare('SELECT 1 FROM online_booking_delivery WHERE actor_id=?').get(actor.id);
  return {...onlineSettings(db,clubId),linked,verified,testing,canConfigure:['club_owner','superadmin'].includes(actor.role),
    more:rows.length>100,requests:rows.slice(0,100).map(r=>({...summary(db,r,now),name:r.name,phone:r.phone,
      sender:r.sender,claimedAt:r.claimed_at,expired:Date.parse(r.starts)<=now,
      notified:!!db.prepare('SELECT 1 FROM online_booking_alerts WHERE request_id=? AND delivered=1').get(r.id)}))};
}

function logPlayerStep(db,request,step,now){
  const seats=db.prepare('SELECT pc_number FROM online_booking_seats WHERE request_id=? ORDER BY pc_number').all(request.id);
  db.prepare(`INSERT INTO audit_logs(club_id,actor_username,category,action_type,details,created_at)
    VALUES(?,'Telegram mijoz','SYSTEM',?,?,?)`).run(request.club_id,'ONLINE_BOOKING_'+step,
    JSON.stringify({request:request.id,depositAmount:request.deposit,startTime:request.starts,
      endTime:request.is_vip?null:request.ends,pcs:seats.map(s=>s.pc_number)}),new Date(now).toISOString());
}

export function playerBooking(db,player,input,options){
  if(input?.action!=='submit')return processBooking(db,player,input,options);
  db.exec('BEGIN IMMEDIATE');
  try{
    const result=processBooking(db,player,input,options);
    db.exec('COMMIT');
    return result;
  }catch(error){db.exec('ROLLBACK');throw error;}
}

function processBooking(db,player,input,{now=Date.now(),price,vipRate,notify,verifiedChat}={}){
  // Each cashier owns one local tenant. No tenant, role, price or payment
  // fields are accepted from a customer.
  const clubId=1;
  if(!/^[a-f0-9]{64}$/.test(player)||!input||typeof input!=='object')throw bookingError('Telegram orqali kiring.',401);
  const {action}=input;
  const owner=(id)=>db.prepare('SELECT * FROM online_booking_requests WHERE club_id=? AND player=? AND id=?')
    .get(clubId,player,Number.isSafeInteger(id)?id:-1);
  function receipt(row){
    const config=db.prepare('SELECT contact,address FROM online_booking_settings WHERE club_id=?').get(clubId);
    const result={...summary(db,row,now),...config};
    if(result.state==='PAYMENT'){
      if(!onlineSettings(db,clubId).accepting)return {...result,paymentPaused:true};
      const config=db.prepare('SELECT card,recipient FROM online_booking_settings WHERE club_id=?').get(clubId);
      if(config?.card.slice(-4)===row.card_suffix)return {...result,...config};
      return {...result,paymentPaused:true};
    }
    return result;
  }
  if(action==='mine'){
    const rows=db.prepare('SELECT * FROM online_booking_requests WHERE club_id=? AND player=? ORDER BY id DESC LIMIT 30').all(clubId,player);
    return {requests:rows.map(receipt),now};
  }
  if(action==='paid'){
    const row=owner(input.id);
    if(!row)throw bookingError('So‘rov topilmadi.',404);
    if(row.state!=='PAYMENT')return receipt(row);
    if(now>row.deadline+86400000)throw bookingError('To‘lov yuzasidan bevosita klubga murojaat qiling.',409);
    if(!/^\d{4}$/.test(String(input.sender??''))||input.deposit!==row.deposit)
      throw bookingError('Yuboruvchi kartaning oxirgi 4 raqamini va summani tekshiring.');
    db.exec('BEGIN IMMEDIATE');
    try{
      if(!db.prepare("UPDATE online_booking_requests SET state='WAITING',sender=?,claimed_at=?,customer_chat=? WHERE id=? AND state='PAYMENT' AND player=?")
        .run(String(input.sender),now,verifiedChat??null,row.id,player).changes)throw bookingError('So‘rov o‘zgargan.',409);
      const alert=db.prepare('INSERT INTO online_booking_alerts(request_id,actor_id) VALUES(?,?)');
      for(const receiver of readyStaff(db,clubId,true))alert.run(row.id,receiver.actor_id);
      logPlayerStep(db,row,'CLAIMED',now);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    notify?.();return receipt(owner(row.id));
  }
  if(action==='withdraw'){
    const row=owner(input.id);
    if(!row)throw bookingError('So‘rov topilmadi.',404);
    if(row.state==='WITHDRAWN')return summary(db,row,now);
    db.exec('BEGIN IMMEDIATE');
    try{
      if(!db.prepare("UPDATE online_booking_requests SET state='WITHDRAWN' WHERE id=? AND player=? AND club_id=? AND state='PAYMENT'")
        .run(row.id,player,clubId).changes)
        throw bookingError('Holat o‘zgargan. Bronlaringizni yangilang.',409);
      logPlayerStep(db,row,'WITHDRAWN',now);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    notify?.();return summary(db,owner(row.id),now);
  }
  if(!['slots','submit'].includes(action))throw bookingError('Noma’lum amal.',403);
  const vip=input.vip===true;
  if(vip && input.end!=null)throw bookingError('VIP Postpaid uchun tugash vaqtini tanlamang.');
  // The legacy NOT NULL end column stores the check-in deadline for VIP.
  // Overlap checks always use the explicit flag, never that deadline as an end.
  const graceMinutes=db.prepare('SELECT grace_minutes FROM booking_settings WHERE club_id=?').get(clubId)?.grace_minutes??10;
  const vipDeadline=Date.parse(input.start)+graceMinutes*60000;
  const slot=bookingInterval(input.start,vip&&Number.isFinite(vipDeadline)?new Date(vipDeadline).toISOString():input.end);
  const minutes=(slot.endMs-slot.startMs)/60000;
  const contact=String(input.phone??'').replace(/[ ()-]/g,'');
  const phone=/^\d{9}$/.test(contact)?'+998'+contact:contact;
  const name=String(input.name??'').trim().replace(/\s+/g,' ');
  let fingerprint,ids;
  if(action==='submit'){
    ids=input.pcs??[input.pc];
    if((input.pcs!=null&&input.pc!=null)||!Array.isArray(ids)||ids.length<1||ids.length>100||new Set(ids).size!==ids.length||
      ids.some(id=>typeof id!=='string'||!id||id.length>150)||typeof input.requestId!=='string'||!/^[0-9a-f-]{36}$/.test(input.requestId))
      throw bookingError('Kompyuterni qayta tanlang.');
    if(!/^[\p{L}][\p{L}\p{M} .’‘ʻʼ'\x60-]{1,59}$/u.test(name)||!/^\+998\d{9}$/.test(phone))throw bookingError('Ism va +998 telefon raqamini tekshiring.');
    const rooms=input.roomIds;
    if(rooms!==undefined&&(!Array.isArray(rooms)||rooms.length!==ids.length||rooms.some(r=>!Number.isSafeInteger(r)||r<0)))
      throw bookingError('Xonani qayta tanlang.');
    const identity=rooms?ids.map((id,i)=>[id,rooms[i]]).sort(([a],[b])=>a<b?-1:a>b?1:0):ids.length===1?ids[0]:[...ids].sort();
    fingerprint=crypto.createHash('sha256').update(JSON.stringify([identity,slot.start,vip?'VIP':slot.end,name,phone])).digest('hex');
    const previous=db.prepare('SELECT * FROM online_booking_requests WHERE club_id=? AND player=? AND request_id=?').get(clubId,player,input.requestId);
    if(previous){
      if(previous.fingerprint!==fingerprint)throw bookingError('So‘rov ma’lumotlari o‘zgargan.',409);
      return receipt(previous);
    }
  }
  const settings=onlineSettings(db,clubId);
  if(!settings.accepting)throw bookingError('Klub hozir yangi so‘rov qabul qilmayapti.',409);
  if(slot.startMs<=now||slot.startMs>now+7*86400000||slot.startMs%900000!==0||(!vip&&![30,60,90,120,180,240].includes(minutes)))
    throw bookingError('Yaqin 7 kun ichida kelajakdagi vaqtni tanlang.');
  const prices=new Map();
  function estimate(pc){
    if(!prices.has(pc.zone_id)){
      let n=null;
      try{n=vip?vipRate?.(slot.start,pc.zone_id):price?.(slot.start,slot.end,pc.zone_id);}catch{}
      prices.set(pc.zone_id,Number.isFinite(n)&&(vip?n>0:Number.isSafeInteger(n)&&n>=0)?n:null);
    }
    return prices.get(pc.zone_id);
  }
  // A payment window excludes other online applicants, not staff or active games.
  // Recheck actual sessions and bookings at the time of approval.
  const held=new Set(db.prepare(`SELECT s.pc FROM online_booking_requests r JOIN online_booking_seats s ON r.id=s.request_id WHERE r.club_id=? AND (?=1 OR starts<?) AND (is_vip=1 OR ends>?)
    AND ((state='PAYMENT' AND deadline>?) OR (state='WAITING' AND claimed_at<deadline AND starts>?))`)
    .all(clubId,Number(vip),slot.end,slot.start,now,new Date(now).toISOString()).map(r=>r.pc));
  const check=pc=>{
    if(held.has(pc.id))throw bookingError('Bu vaqtga boshqa so‘rov bor.',409);
    assertBookingAvailability(db,{clubId,computerId:pc.id,start:slot.start,end:slot.end,openEnded:vip});
  };
  if(action==='slots'){
    const pcs=db.prepare(desks(db)+' ORDER BY c.pc_number').all(clubId).map(pc=>{
      let free=true;
      try{check(pc);}catch(e){if(e.statusCode!==409)throw e;free=false;}
      const total=estimate(pc);
      return {id:pc.id,number:pc.pc_number,roomId:pc.zone_id??0,room:pc.room,x:pc.posX,y:pc.posY,free:free&&slot.startMs>=now+300000&&((!vip&&!price)||total!==null),estimate:total};
    });
    return {pcs,rooms:publicOutlines(db,clubId,pcs),now,contact:settings.contact,address:settings.address,deposit:settings.deposit,graceMinutes,vip,multi:true};
  }
  const selected=ids.map((id,i)=>{
    const desk=checkOnlineDesk(db,clubId,id);
    if(input.roomIds&&input.roomIds[i]!== (desk.zone_id??0))
      throw bookingError('PC boshqa xonaga ko‘chirilgan. Xaritani yangilang va qayta tanlang.',409);
    return desk;
  }).sort((a,b)=>a.pc_number-b.pc_number);
  for(const pc of selected){
    check(pc);
    if(vip&&estimate(pc)===null)throw bookingError('Bu PC yoki vaqtda VIP Postpaid mavjud emas.',409);
    if(price&&estimate(pc)===null)throw bookingError('Bu vaqtga tarif topilmadi. Boshqa vaqtni tanlang.',409);
  }
  const desk=selected[0],deposit=settings.deposit*selected.length;
  const total=selected.some(p=>estimate(p)===null)?null:selected.reduce((sum,p)=>sum+estimate(p),0);
  if(input.deposit!==deposit)throw bookingError('Depozit o‘zgardi. Vaqtni qayta tekshiring.',409);
  const pending=db.prepare(`SELECT * FROM online_booking_requests WHERE club_id=? AND player=? AND (state='WAITING' OR (state='PAYMENT' AND deadline>?)) AND starts>?`)
    .all(clubId,player,now,new Date(now).toISOString());
  if(pending.some(r=>(vip||r.starts<slot.end)&&(r.is_vip||r.ends>slot.start)))throw bookingError('Shu vaqtga so‘rov yuborgansiz. Bronlarimni tekshiring.',409);
  if(db.prepare('SELECT COUNT(*) AS n FROM online_booking_requests WHERE club_id=? AND player=? AND created>?')
    .get(clubId,player,now-3600000).n>=10)throw bookingError('So‘rovlar ko‘p. Keyinroq qayta urinib ko‘ring.',429);
  if(pending.length)throw bookingError('Avval kutayotgan so‘rovingizni yakunlang.',409);
  if(slot.startMs<now+5*60000)throw bookingError('Kamida 5 daqiqa keyingi vaqtni tanlang.');
  const result=db.prepare(`INSERT INTO online_booking_requests(club_id,player,request_id,fingerprint,pc,pc_number,room,name,phone,starts,ends,estimated,created,deposit,deadline,card_suffix,is_vip)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(clubId,player,input.requestId,fingerprint,desk.id,desk.pc_number,desk.room,name,phone,slot.start,slot.end,total,now,
      deposit,Math.min(now+600000,slot.startMs),settings.last4,Number(vip));
  const add=db.prepare('INSERT INTO online_booking_seats(request_id,pc,pc_number,room,deposit,room_id) VALUES(?,?,?,?,?,?)');
  for(const p of selected)add.run(result.lastInsertRowid,p.id,p.pc_number,p.room,settings.deposit,p.zone_id??0);
  const created=owner(Number(result.lastInsertRowid));
  logPlayerStep(db,created,'REQUESTED',now);
  return receipt(created);
}
