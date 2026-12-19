import crypto from 'node:crypto';
import {bookingError} from './bookingAvailability.js';
import {reviewOnlineBooking} from './bookingFoundation.js';
import {onlineQueue,playerBooking,requestSeats} from './onlineBooking.js';

const digest=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
export function pairCashier(db,actor,action,now=Date.now()){
  if(!['club_owner','administrator'].includes(actor.role)||actor.clubId!==1)
    throw bookingError('Klub egasi yoki administrator hisobiga kiring.',403);
  if(action==='unlink'){
    db.prepare('DELETE FROM online_booking_staff WHERE club_id=1 AND actor_id=?').run(actor.id);
    return {linked:false};
  }
  const code=crypto.randomBytes(8).toString('hex').toUpperCase();
  db.prepare(`INSERT INTO online_booking_staff(club_id,actor_id,code_hash,deadline) VALUES(1,?,?,?)
     ON CONFLICT(club_id,actor_id) DO UPDATE SET code_hash=excluded.code_hash,deadline=excluded.deadline`)
    .run(actor.id,digest(code),now+600000);
  return {code};
}
function staff(db,key,value){
  const user=db.prepare(`SELECT u.id,u.username,u.role,u.permissions,u.club_id AS clubId,t.chat
    FROM online_booking_staff t JOIN users u ON t.actor_id=u.id AND t.club_id=u.club_id
    WHERE t.club_id=1 AND t.${key}=? AND u.role IN ('club_owner','administrator')`).get(value);
  if(user){
    try{user.permissions=JSON.parse(user.permissions||'[]');}catch{return;}
    if(user.role==='administrator'&&(!Array.isArray(user.permissions)||
      !user.permissions.some(p=>['*','session:manage','sessions:manage'].includes(p))))return;
  }
  return user;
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
    const link=db.prepare('SELECT actor_id FROM online_booking_staff WHERE club_id=1 AND code_hash=? AND deadline>?').get(key,now);
    if(!link||!staff(db,'actor_id',link.actor_id))throw bookingError('Ulash kodi yoki xodim ruxsatini tekshiring.',403);
    if(!db.prepare(`UPDATE online_booking_staff SET chat=?,player_key=?,code_hash=NULL,deadline=NULL
      WHERE club_id=1 AND code_hash=? AND deadline>? AND actor_id IN
      (SELECT id FROM users WHERE club_id=1 AND role IN ('administrator','club_owner'))`).run(chat,player??null,key,now).changes)
      throw bookingError('Ulash kodi xato yoki muddati tugagan.',403);
    db.prepare(`INSERT OR IGNORE INTO online_booking_alerts(request_id,actor_id)
      SELECT r.id,s.actor_id FROM online_booking_requests r JOIN online_booking_staff s ON s.club_id=r.club_id
      WHERE s.chat=? AND s.club_id=1 AND r.state='WAITING'`).run(chat);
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
    return result.body;
  }
  return playerBooking(db,player,input,options);
}

// Queue delivery independently from the booking transaction. Never put the
// full card number, name, phone or bank reference in the Telegram notification.
export function nextBookingAlert(db,now=Date.now()){
  const alert=db.prepare(`SELECT a.id,a.actor_id,a.attempt,r.id AS request,r.starts,r.ends,r.is_vip,r.deposit,r.pc_number,r.sender
     FROM online_booking_alerts a JOIN online_booking_requests r ON r.id=a.request_id
     JOIN online_booking_staff t ON t.actor_id=a.actor_id AND t.club_id=r.club_id AND t.chat IS NOT NULL
     WHERE a.delivered=0 AND r.state='WAITING' AND a.retry_at<=? ORDER BY a.id LIMIT 1`).get(now);
  if(!alert)return;
  db.prepare('UPDATE online_booking_alerts SET attempt=attempt+1,retry_at=? WHERE id=?')
    .run(now+Math.min(300000,15000*2**Math.min(5,alert.attempt)),alert.id);
  const user=staff(db,'actor_id',alert.actor_id);
  if(!user)return;
  return {id:alert.id,chat:user.chat,request:alert.request,starts:alert.starts,ends:alert.is_vip?null:alert.ends,vip:!!alert.is_vip,
    deposit:alert.deposit,pc:alert.pc_number,pcs:requestSeats(db,alert.request).map(s=>s.pc_number),sender:alert.sender};
}
export function acknowledgeBookingAlert(db,id){
  db.prepare('UPDATE online_booking_alerts SET delivered=1 WHERE id=?').run(id);
}
