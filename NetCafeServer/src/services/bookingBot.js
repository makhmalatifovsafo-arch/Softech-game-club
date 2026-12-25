import crypto from 'node:crypto';
import {bookingError} from './bookingAvailability.js';
import {reviewOnlineBooking} from './bookingFoundation.js';
import {onlineQueue,playerBooking,requestSeats} from './onlineBooking.js';

import {staff,testDelivery,nextDelivery,ackDelivery} from './bookingDelivery.js';
const digest=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
export function pairCashier(db,actor,action,now=Date.now()){
  if(!['club_owner','administrator'].includes(actor.role)||actor.clubId!==1)
    throw bookingError('Klub egasi yoki administrator hisobiga kiring.',403);
  if(action==='test')return testDelivery(db,actor.id,now);
  if(action==='unlink'){
    db.prepare('DELETE FROM online_booking_delivery WHERE actor_id=?').run(actor.id);
    db.prepare('DELETE FROM online_booking_staff WHERE club_id=1 AND actor_id=?').run(actor.id);
    return {linked:false};
  }
  const code=crypto.randomBytes(8).toString('hex').toUpperCase();
  db.prepare(`INSERT INTO online_booking_staff(club_id,actor_id,code_hash,deadline) VALUES(1,?,?,?)
     ON CONFLICT(club_id,actor_id) DO UPDATE SET code_hash=excluded.code_hash,deadline=excluded.deadline`)
    .run(actor.id,digest(code),now+600000);
  return {code};
}
export function bookingStaff(db){
  const roster={};
  const linked=db.prepare('SELECT actor_id,player_key FROM online_booking_staff WHERE club_id=1 AND chat IS NOT NULL AND player_key IS NOT NULL').all();
  for(const row of linked){
    const user=staff(db,'actor_id',row.actor_id);
    if(user&&/^[a-f0-9]{64}$/.test(row.player_key))roster[row.player_key]=user.role;
  }
  return roster;
}
export function handleBookingBot(db,identity,input,options={}){
  const {player,chat}=identity;
  if(!/^[1-9]\d{0,16}$/.test(chat))throw bookingError('Telegram orqali kiring.',401);
  const now=options.now??Date.now();
  if(input?.action==='pair'){
    const key=digest(String(input.code).trim().toUpperCase());
    if(db.prepare('SELECT 1 FROM online_booking_staff WHERE club_id=1 AND chat=? AND code_hash IS NOT ?').get(chat,key))
      throw bookingError('Bu Telegram boshqa xodimga ulangan.',409);
    const link=db.prepare('SELECT actor_id,chat FROM online_booking_staff WHERE club_id=1 AND code_hash=? AND deadline>?').get(key,now);
    if(!link||!staff(db,'actor_id',link.actor_id))throw bookingError('Ulash kodi yoki xodim ruxsatini tekshiring.',403);
    db.exec('BEGIN IMMEDIATE');
    try{
    if(!db.prepare(`UPDATE online_booking_staff SET verified_at=NULL,legacy_link=0,chat=?,player_key=?,code_hash=NULL,deadline=NULL
      WHERE club_id=1 AND code_hash=? AND deadline>? AND actor_id IN
      (SELECT id FROM users WHERE club_id=1 AND role IN ('administrator','club_owner'))`).run(chat,player??null,key,now).changes)
      throw bookingError('Ulash kodi xato yoki muddati tugagan.',403);
    testDelivery(db,link.actor_id,now);
    if(link.chat!==chat)db.prepare("DELETE FROM online_booking_alerts WHERE actor_id=? AND request_id IN (SELECT id FROM online_booking_requests WHERE state='WAITING')").run(link.actor_id);
    db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return {paired:true};
  }
  if(input?.action==='queue'||input?.action==='review'){
    const user=staff(db,'chat',chat);
    if(!user)throw bookingError('Telegram kassaga ulanmagan.',403);
    if(input.action==='queue'){
      db.prepare('UPDATE online_booking_staff SET player_key=? WHERE club_id=1 AND chat=? AND player_key IS NOT ?').run(player??null,chat,player??null);
      return {...onlineQueue(db,1,now,user),staffRole:user.role};
    }
    if(!['approve','reject','returned'].includes(input.decision))throw bookingError('Qaror noto‘g‘ri.');
    const {id,amount,checked,requestId,reference}=input;
    const result=reviewOnlineBooking(db,user,{action:input.decision,id,amount,checked,requestId,reference},now,options.vipRate);
    if(!result.replayed)options.notify?.();
    // Return the updated staff view in the same encrypted response. The
    // decision is committed already, so a refresh failure must not undo it.
    if(input.includeQueue===true){
      try{return {...result.body,queue:{...onlineQueue(db,1,now,user),staffRole:user.role}};}
      catch{ /* A separate queue read remains available. */ }
    }
    return result.body;
  }
  return playerBooking(db,player,input,{...options,verifiedChat:chat});
}

// Queue delivery independently from the booking transaction. Never put the
// full card number, name, phone or bank reference in the Telegram notification.
export function nextBookingAlert(db,now=Date.now()){
  const delivery=nextDelivery(db,now);
  if(delivery)return delivery;
  const alert=db.prepare(`SELECT a.id,a.actor_id,a.attempt,r.id AS request,r.starts,r.ends,r.is_vip,r.deposit,r.pc_number,r.sender
     FROM online_booking_alerts a JOIN online_booking_requests r ON r.id=a.request_id
     JOIN online_booking_staff t ON t.actor_id=a.actor_id AND t.club_id=r.club_id AND t.chat IS NOT NULL AND (t.verified_at IS NOT NULL OR t.legacy_link=1)
     WHERE a.delivered=0 AND r.state='WAITING' AND a.retry_at<=? ORDER BY a.id LIMIT 1`).get(now);
  if(!alert)return;
  db.prepare('UPDATE online_booking_alerts SET attempt=attempt+1,retry_at=? WHERE id=?')
    .run(now+Math.min(300000,15000*2**Math.min(5,alert.attempt)),alert.id);
  const user=staff(db,'actor_id',alert.actor_id);
  if(!user)return;
  // Three attempts with no acknowledgement pause new offers for this
  // recipient. Keep the payment in the cashier queue and retry the link.
  if(alert.attempt>=3){
    db.prepare('UPDATE online_booking_staff SET verified_at=NULL,legacy_link=0 WHERE actor_id=? AND club_id=1').run(user.id);
    db.prepare('UPDATE online_booking_alerts SET attempt=0,retry_at=0 WHERE id=?').run(alert.id);
    testDelivery(db,user.id,now);
    return nextDelivery(db,now);
  }
  return {id:alert.id,chat:user.chat,request:alert.request,starts:alert.starts,ends:alert.is_vip?null:alert.ends,vip:!!alert.is_vip,
    deposit:alert.deposit,pc:alert.pc_number,pcs:requestSeats(db,alert.request).map(s=>s.pc_number),sender:alert.sender};
}
export function acknowledgeBookingAlert(db,id,now=Date.now()){
  if(typeof id==='string'&&/^delivery-[1-9]\d*$/.test(id))return ackDelivery(db,id,now);
  db.prepare('UPDATE online_booking_alerts SET delivered=1 WHERE id=?').run(id);
}
