import {queueDecision,readyStaff} from './bookingDelivery.js';
import { runMoneyOperation } from './moneyOperations.js';
import { onlineSettings, checkOnlineDesk, requestSeats } from './onlineBooking.js';
import crypto from 'node:crypto';
import {captureBookingFunds,bookingFunds,releaseBookingFunds} from './bookingFunds.js';
import { assertBookingAvailability, bookingError, bookingInterval } from './bookingAvailability.js';

// Local reservation writes and receipts; no billing formulas.
function authorize(actor, manage = false) {
  if (!actor || !Number.isInteger(actor.clubId) || actor.clubId <= 0 || actor.id == null ||
    !['administrator', 'club_owner', 'superadmin'].includes(actor.role))
    throw bookingError('Bron amaliga ruxsat yo‘q.', 403, 'FORBIDDEN');
  const permissions = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (manage && actor.role === 'administrator' && !permissions.some(p => ['*', 'session:manage', 'sessions:manage'].includes(p)))
    throw bookingError('Seans boshqarish ruxsati kerak.', 403, 'FORBIDDEN');
}

function request(db, actor, operation, input, write, manage = true) {
  authorize(actor, manage);
  if (typeof input?.requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(input.requestId))
    throw bookingError('Amal uchun to‘g‘ri requestId kerak.');
  return runMoneyOperation(db, { clubId: actor.clubId, actorId: actor.id, operation,
    requestId: input.requestId, payload: input }, write);
}

function audit(db, actor, action, details, now) {
  // Fail with the transaction if the audit cannot be saved. No pre-commit WS.
  db.prepare(`INSERT INTO audit_logs(club_id,actor_user_id,actor_username,category,action_type,details,created_at)
    VALUES(?,?,?,'SYSTEM',?,?,?)`).run(actor.clubId, actor.id, actor.username || String(actor.id), action,
      JSON.stringify(details), new Date(now).toISOString());
}

export function readBookingSettings(db, actor) {
  authorize(actor, false);
  const row = db.prepare('SELECT grace_minutes,revision,creation_enabled FROM booking_settings WHERE club_id=?').get(actor.clubId);
  return { graceMinutes: row?.grace_minutes ?? 10, revision: row?.revision ?? 0, creationEnabled: row?.creation_enabled !== 0 };
}

export function saveBookingSettings(db, actor, input, now = Date.now()) {
  return request(db, actor, 'BOOKING_SETTINGS', input, () => {
    if (!Number.isInteger(input.graceMinutes) || input.graceMinutes < 1 || input.graceMinutes > 180)
      throw bookingError('Kutish vaqti 1–180 oralig‘idagi butun daqiqa bo‘lsin.');
    const before = readBookingSettings(db, actor);
    if (input.creationEnabled !== undefined && typeof input.creationEnabled !== 'boolean')
      throw bookingError('Yangi bron holati noto‘g‘ri.');
    if (input.expectedRevision !== before.revision) throw bookingError('Sozlama o‘zgargan. Qayta yuklang.', 409, 'REVISION_CONFLICT');
    db.prepare(`INSERT INTO booking_settings(club_id,grace_minutes,creation_enabled,revision) VALUES(?,?,?,1)
      ON CONFLICT(club_id) DO UPDATE SET grace_minutes=excluded.grace_minutes,creation_enabled=excluded.creation_enabled,revision=booking_settings.revision+1`)
      .run(actor.clubId, input.graceMinutes, Number(input.creationEnabled ?? before.creationEnabled));
    const settings = readBookingSettings(db, actor);
    audit(db, actor, 'BOOKING_SETTINGS_CHANGED', { before, after: settings }, now);
    return { status: 200, body: { success: true, settings } };
  }, false);
}

function bookingRow(db, clubId, id) {
  const row = db.prepare('SELECT * FROM bookings WHERE club_id=? AND id=?').get(clubId, id);
  if (!row) throw bookingError('Bron topilmadi.', 404, 'NOT_FOUND');
  return row;
}

export function reservationAllocation(db,actor,input) {
  authorize(actor,true);
  const ids=input.computerIds??[input.computerId];
  if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)
    throw bookingError('1–100 ta turli kompyuterni tanlang.');
  if(input.computerIds&&input.computerId!=null)throw bookingError('Kompyuter tanlovini qayta tekshiring.');
  const payment=input.payment??{kind:'NONE',amount:0};
  if(!['NONE','CASH','BALANCE'].includes(payment.kind)||!Number.isSafeInteger(payment.amount)||payment.amount<0||payment.amount>100000000||
    (payment.kind==='NONE'?payment.amount!==0:payment.amount===0))throw bookingError('Depozit summasini to‘g‘ri kiriting.');
  if(payment.kind==='BALANCE'&&!db.prepare("SELECT 1 FROM users WHERE club_id=? AND id=? AND role='client'").get(actor.clubId,Number.isSafeInteger(payment.userId)?payment.userId:-1))throw bookingError('Balans egasini tanlang.');
  const pcs=ids.map(id=>{const pc=db.prepare('SELECT id,name,pc_number FROM computers WHERE club_id=? AND id=? AND pc_number>0').get(actor.clubId,id);if(!pc)throw bookingError('Kompyuter topilmadi.',404);return pc;}).sort((a,b)=>a.pc_number-b.pc_number||a.id.localeCompare(b.id));
  const each=Math.floor(payment.amount/pcs.length),remainder=payment.amount%pcs.length;
  return {totalDeposit:payment.amount,count:pcs.length,payment,allocations:pcs.map((pc,i)=>({computerId:pc.id,computerName:pc.name,deposit:each+(i<remainder?1:0)}))};
}

export function createFreeReservation(db, actor, input, now = Date.now()) {
  return request(db, actor, 'BOOKING_CREATE_FREE', input, () => {
    const allocation=reservationAllocation(db,actor,input),groupId=allocation.count>1?crypto.randomUUID():null;
    const entries=allocation.allocations.map(item=>writeReservation(db,actor,{...input,computerId:item.computerId,
      payment:item.deposit?{...allocation.payment,amount:item.deposit}:{kind:'NONE',amount:0}},now,groupId));
    return {status:201,body:{success:true,groupId,totalDeposit:allocation.totalDeposit,allocations:allocation.allocations,
      booking:entries[0].booking,funds:entries[0].funds,bookings:entries.map(e=>({...e.booking,funds:e.funds}))}};
  });
}

function writeReservation(db,actor,input,now,groupId,vip=false) {
    // Check only new writes: a committed request must remain replayable while paused.
    if (!readBookingSettings(db, actor).creationEnabled)
      throw bookingError('Yangi bron qabul qilish vaqtincha to‘xtatilgan. Mavjud bronlar ishlashda davom etadi.', 409, 'BOOKING_CREATION_PAUSED');
    if (input.payment?.kind==='NONE' && input.payment.amount!==0)
      throw bookingError('To‘lovsiz bron summasi 0 bo‘lishi kerak.');
    if (input.depositAmount != null || input.status != null || input.sessionId != null || input.clubId != null)
      throw bookingError('Bronning holati, klubi va to‘lovi server tomonidan belgilanadi.');
    const name = String(input.customerName ?? '').trim();
    if (!name || name.length > 160) throw bookingError('Mijoz ismini kiriting (160 belgigacha).');
    const interval = bookingInterval(input.startTime, input.endTime);
    if (interval.startMs < now) throw bookingError('O‘tgan vaqtga yangi bron yaratib bo‘lmaydi.');
    const { pc } = assertBookingAvailability(db, { clubId: actor.clubId, computerId: input.computerId,
      start: interval.start, end: interval.end, openEnded:vip });
    const { graceMinutes } = readBookingSettings(db, actor);
    if(graceMinutes<1)throw bookingError('Avval bron kutish vaqtini kamida 1 daqiqa qilib saqlang.');
    const noShow = new Date(Math.min(vip?Infinity:interval.endMs, interval.startMs + graceMinutes * 60000)).toISOString();
    const result = db.prepare(`INSERT INTO bookings(club_id,computer_id,computer_ref,customer_name,customer_phone,
      start_time,end_time,note,status,created_by,created_at,grace_minutes,no_show_at,booking_version,is_vip)
      VALUES(?,?,?,?,?,?,?,?,'CONFIRMED',?,?,?,?,2,?)`).run(actor.clubId, pc.pc_number, pc.id, name,
        String(input.customerPhone ?? '').slice(0,60), interval.start, vip?noShow:interval.end, String(input.note ?? '').slice(0,2000),
        String(actor.id), new Date(now).toISOString(), graceMinutes, noShow,Number(vip));
    const id=Number(result.lastInsertRowid);
    if(groupId)db.prepare('UPDATE bookings SET group_id=? WHERE id=? AND club_id=?').run(groupId,id,actor.clubId);
    let booking = bookingRow(db, actor.clubId, id);
    captureBookingFunds(db,booking,input.payment,actor,now);
    booking=bookingRow(db,actor.clubId,booking.id);
    audit(db, actor, 'BOOKING_CREATED', { bookingId: booking.id, computerId: pc.id,
      startTime: booking.start_time, endTime: vip?null:booking.end_time, vip, graceMinutes, amount: 0,groupId,depositAmount:input.payment.amount }, now);
    return {booking, funds:bookingFunds(db,booking)};
}

// Only the cashier can turn a request into a reservation. Both the decision
// and the regular booking share the same immediate transaction and receipt.
export function reviewOnlineBooking(db,actor,input,now=Date.now(),vipRate){
  return request(db,actor,'BOOKING_ONLINE_REVIEW',input,()=>{
    const {clubId}=actor;
    if(input.action==='publish' && typeof input.enabled==='boolean'){
      if(!['club_owner','superadmin'].includes(actor.role))throw bookingError('Faqat klub egasi to‘lov rekvizitini o‘zgartiradi.',403);
      const old=db.prepare('SELECT * FROM online_booking_settings WHERE club_id=?').get(clubId);
      const card=String(input.card||old?.card||'').replace(/ /g,'');
      const recipient=String(input.recipient??old?.recipient??'').trim();
      const deposit=input.deposit??old?.deposit;
      const contact=String(input.contact??old?.contact??'').replace(/[ ()-]/g,'');
      const address=String(input.address??old?.address??'').trim().replace(/\s+/g,' ');
      if((input.enabled||contact)&&!/^\+998\d{9}$/.test(contact))throw bookingError('Klub telefonini +998 bilan kiriting.');
      if((input.enabled||address)&&(address.length<3||address.length>160||/[\p{C}]/u.test(address)))throw bookingError('Klub manzilini kiriting.');
      if(input.enabled&&!readyStaff(db,clubId).length)throw bookingError('Avval Telegram xodimini ulang va sinov xabari yetkazilishini tekshiring.',409);
      if(!/^\d{16}$/.test(card)||recipient.length<2||recipient.length>70||!Number.isSafeInteger(deposit)||deposit<1||deposit>100000000)
        throw bookingError('16 raqamli karta, egasi va musbat depozit summasini kiriting.');
      if(old&&card!==old.card&&db.prepare("SELECT 1 FROM online_booking_requests WHERE club_id=? AND ((state='PAYMENT' AND deadline>?) OR state='WAITING')").get(clubId,now))
        throw bookingError('Avval kutayotgan o‘tkazmalarni yakunlang.',409);
      db.prepare(`INSERT INTO online_booking_settings(club_id,enabled,card,recipient,deposit,contact,address) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(club_id) DO UPDATE SET legacy_open=0,enabled=excluded.enabled,card=excluded.card,recipient=excluded.recipient,deposit=excluded.deposit,contact=excluded.contact,address=excluded.address`)
        .run(clubId,Number(input.enabled),card,recipient,deposit,contact,address);
      db.prepare('UPDATE online_booking_staff SET legacy_link=0 WHERE club_id=? AND legacy_link=1').run(clubId);
      audit(db,actor,'ONLINE_BOOKING_SETTINGS',{enabled:input.enabled},now);
      return {status:200,body:{success:true,...onlineSettings(db,clubId)}};
    }
    if(!['approve','reject','returned'].includes(input.action)||!Number.isSafeInteger(input.id))throw bookingError('Amal noto‘g‘ri.');
    const row=db.prepare('SELECT * FROM online_booking_requests WHERE club_id=? AND id=?').get(clubId,input.id);
    if(!row||row.state!=='WAITING')throw bookingError('So‘rov holati o‘zgargan.',409);
    if(input.amount!==row.deposit||input.checked!==true)throw bookingError('O‘tkazma va summani bankdan tekshiring.');
    const ref=input.action==='reject'?null:String(input.reference??'').trim().toUpperCase();
    if(ref!==null){
      if(!/^[A-Z0-9_-]{5,64}$/.test(ref))throw bookingError('Bank operatsiyasi ID raqamini kiriting.');
      if(db.prepare('SELECT 1 FROM online_booking_requests WHERE club_id=? AND bank_ref=?').get(clubId,ref))
        throw bookingError('Ushbu o‘tkazma ishlatilgan.',409);
    }
    let reservation=null;
    if(input.action==='approve'){
      if(Date.parse(row.starts)<=now)throw bookingError('Vaqt o‘tgan. Pul tushgan bo‘lsa, avval qaytaring.',409);
      const seats=requestSeats(db,row.id);
      if(!seats.length||seats.reduce((n,s)=>n+s.deposit,0)!==row.deposit)throw bookingError('Depozit taqsimotini tekshiring.',409);
      const groupId=seats.length>1?crypto.randomUUID():null;
      for(const seat of seats){
        const desk=checkOnlineDesk(db,clubId,seat.pc);
        if(desk.pc_number!==seat.pc_number||desk.room!==seat.room||(seat.room_id!=null&&seat.room_id!==(desk.zone_id??0)))
          throw bookingError('Stol yoki xona o‘zgargan. Mijoz bilan bog‘laning.',409);
        if(row.is_vip && !(vipRate?.(row.starts,desk.zone_id)>0))
          throw bookingError('VIP Postpaid bu vaqtda mavjud emas. Pul tushgan bo‘lsa mijoz bilan bog‘laning.',409);
        const b=writeReservation(db,actor,{computerId:seat.pc,customerName:row.name,customerPhone:row.phone,
          startTime:row.starts,endTime:row.ends,payment:{kind:'CARD',amount:seat.deposit},note:'Telegram №'+row.id},now,groupId,!!row.is_vip).booking;
        db.prepare('UPDATE online_booking_seats SET booking_id=? WHERE request_id=? AND pc=?').run(b.id,row.id,seat.pc);
        reservation??=b;
      }
    }
    const state=reservation?'APPROVED':input.action==='returned'?'RETURNED':'REJECTED',bookingId=reservation?.id??null;
    db.prepare('UPDATE online_booking_requests SET state=?,booking_id=?,bank_ref=? WHERE id=? AND club_id=?').run(state,bookingId,ref,row.id,clubId);
    queueDecision(db,row,now);
    audit(db,actor,'ONLINE_BOOKING_'+state,{request:row.id,bookingId,amount:row.deposit},now);
    return {status:200,body:{success:true,state,bookingId}};
  });
}

export function cancelFreeReservation(db, actor, input, now = Date.now()) {
  return request(db, actor, 'BOOKING_CANCEL_FREE', input, () => {
    const row = bookingRow(db, actor.clubId, input.bookingId);
    if (![1,2].includes(row.booking_version)) throw bookingError('Bu bron uchun boshqa bekor qilish oqimi kerak.', 409);
    if (input.expectedRevision !== row.revision) throw bookingError('Bron o‘zgargan. Qayta yuklang.', 409, 'REVISION_CONFLICT');
    if (!['PENDING','CONFIRMED'].includes(row.status) || row.session_id)
      throw bookingError('Bu holatdagi bronni bekor qilib bo‘lmaydi.', 409, 'BOOKING_STATE_CONFLICT');
    const reason = String(input.reason ?? '').trim();
    if (!reason || reason.length > 500) throw bookingError('Bekor qilish sababini kiriting (500 belgigacha).');
    db.prepare(`UPDATE bookings SET status='CANCELLED',revision=revision+1,cancelled_at=?,cancellation_reason=? WHERE id=? AND club_id=?`)
      .run(new Date(now).toISOString(), reason, row.id, actor.clubId);
    audit(db, actor, 'BOOKING_CANCELLED', { bookingId: row.id, computerId: row.computer_ref, reason }, now);
    const booking=bookingRow(db,actor.clubId,row.id);
    const funds=releaseBookingFunds(db,booking,actor,now);
    return { status: 200, body: { success: true, booking, funds } };
  });
}

// Explicit bounded sweep, also used by the server's accepted-startup timer.
// A separate transaction per booking; cash refunds require a cashier confirmation.
export function expireFreeReservations(db, clubId, now = Date.now(), limit = 50) {
  if (!Number.isInteger(clubId) || clubId <= 0 || !Number.isInteger(limit) || limit < 1 || limit > 100)
    throw bookingError('Bron navbati parametrlari noto‘g‘ri.');
  const ids = db.prepare(`SELECT id FROM bookings WHERE club_id=? AND booking_version=2
    AND needs_review=0 AND session_id IS NULL AND status IN ('PENDING','CONFIRMED') AND no_show_at<=? ORDER BY no_show_at,id LIMIT ?`)
    .all(clubId, new Date(now).toISOString(), limit);
  let expired = 0;
  for (const { id } of ids) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = bookingRow(db, clubId, id);
      if (row.booking_version === 2 && !row.needs_review && !row.session_id &&
        ['PENDING','CONFIRMED'].includes(row.status) && Date.parse(row.no_show_at) <= now) {
        db.prepare(`UPDATE bookings SET status='NO_SHOW',revision=revision+1,cancelled_at=?,cancellation_reason='NO_SHOW' WHERE id=? AND club_id=?`)
          .run(new Date(now).toISOString(), id, clubId);
        audit(db, { clubId, id: null, username: 'Tizim' }, 'BOOKING_NO_SHOW', { bookingId: id, computerId: row.computer_ref }, now);
        releaseBookingFunds(db,{...row,status:'NO_SHOW'},{id:null,username:'Tizim'},now);
        expired++;
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return expired;
}

export function confirmBookingCashRefund(db,actor,input,now=Date.now()) {
  return request(db,actor,'BOOKING_CASH_REFUND',input,()=>{
    const b=bookingRow(db,actor.clubId,input.bookingId),funds=bookingFunds(db,b);
    if(input.expectedRevision!==b.revision)throw bookingError('Bron o‘zgargan. Qayta yuklang.',409);
    const byCard=funds.source?.channel==='CARD';
    const due=byCard?funds.cardRefundPending:funds.cashRefundPending;
    if(!due || input.amount!==due || input.confirmed!==true || (byCard&&input.channel!=='CARD'))
      throw bookingError('Qaytim summasini, usulini va pul qaytarilganini tasdiqlang.',409);
    const result=releaseBookingFunds(db,b,actor,now,{confirmCash:!byCard,confirmCard:byCard});
    db.prepare('UPDATE bookings SET revision=revision+1 WHERE id=? AND club_id=?').run(b.id,b.club_id);
    return {status:200,body:{success:true,booking:bookingRow(db,b.club_id,b.id),funds:result}};
  });
}
