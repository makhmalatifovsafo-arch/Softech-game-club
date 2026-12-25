import crypto from 'node:crypto';
import {getClubSettings} from '../db.js';
import {bookingError,assertBookingAvailability} from './bookingAvailability.js';
import {calculateIntervalPrice,requireRateForMoment,resolveZoneIdForComputer} from './pricingEngine.js';
import {bookingFunds,bookingFundingQuote} from './bookingFunds.js';
import {checkOnlineDesk} from './onlineBooking.js';
import {prepareCashierSession,cashierSessionQuote,writeCashierSession} from './cashierSessionStart.js';
import {runMoneyOperation} from './moneyOperations.js';
export {bookingMove};

const fail=message=>bookingError(message,409,'BOOKING_MOVE_CONFLICT');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function authorize(actor){
  if(!actor||actor.id==null||!Number.isInteger(actor.clubId)||actor.clubId<=0||
     !['club_owner','administrator','superadmin'].includes(actor.role)||
     (actor.role==='administrator'&&!actor.permissions?.some(p=>['*','session:manage','sessions:manage'].includes(p))))
    throw bookingError('Seans boshqarish ruxsati kerak.',403);
}
function loadMoves(db,clubId,entries,now){
  if(!Array.isArray(entries)||entries.length<1||entries.length>100||
     entries.some(x=>!Number.isSafeInteger(x?.id)||typeof x.to!=='string'||!x.to)||
     new Set(entries.map(x=>x.id)).size!==entries.length||new Set(entries.map(x=>x.to)).size!==entries.length)
    throw bookingError('Har bir bron uchun alohida PC tanlang.');
  const rows=entries.map(x=>{
    const b=db.prepare('SELECT * FROM bookings WHERE id=? AND club_id=?').get(x.id,clubId);
    if(!b||b.needs_review||!b.computer_ref||!['PENDING','CONFIRMED'].includes(b.status)||b.session_id||
       b.revision!==x.revision||!(Date.parse(b.no_show_at)>now))throw fail('Bron eskirgan. Ro‘yxatni yangilang.');
    return {b,desk:checkOnlineDesk(db,clubId,x.to)};
  });
  if(rows.length>1&&rows.some(({b})=>!b.group_id||b.group_id!==rows[0].b.group_id))
    throw fail('Bir amal uchun bitta guruhdan tanlang.');
  return rows;
}
function rateFor(zone,clubId,start,end,vip){
  if(!vip)return calculateIntervalPrice(new Date(start),new Date(end),false,clubId,zone,72).totalAmount;
  const settings=getClubSettings(clubId),rate=requireRateForMoment(new Date(start),true,clubId,zone);
  const value=Number(settings.vip_pricing_mode==='CUSTOM'?settings.vip_custom_price:rate.pricePerHour);
  if(!settings.vip_enabled||rate.isVipPostpaidAllowed===false||!Number.isFinite(value)||value<=0)
    throw fail('Tanlangan xonada VIP Postpaid mavjud emas.');
  return value;
}

// Stage the whole mapping before checking collisions. Swapping two reserved
// desks is valid, but an unselected reservation is never excluded.
function prepare(db,actor,input,now){
  const {clubId}=actor;
  const rows=loadMoves(db,clubId,input.entries,now);
  const starting=input.action==='start';
  if(!starting&&input.action!=='move')throw bookingError('Ko‘chirish amalini tanlang.');
  if(!starting&&rows.every(({b,desk})=>b.computer_ref===desk.id))throw bookingError('Boshqa PC tanlang.');
  if(starting&&!['until','duration','vip'].includes(input.timing))throw bookingError('Seans vaqtini tanlang.');
  if(starting&&!['CASH','CARD'].includes(input.paymentType))throw bookingError('Qo‘shimcha to‘lov usulini tanlang.');
  for(const {b,desk} of rows){
    if(b.computer_ref===desk.id)continue;
    db.prepare('UPDATE bookings SET computer_ref=?,computer_id=?,revision=revision+1 WHERE id=? AND club_id=?')
      .run(desk.id,desk.pc_number,b.id,clubId);
    // Preserve the original request and immutable funding rows. Update only
    // the player-facing assignment, linked by the original booking ID.
    db.prepare('UPDATE online_booking_seats SET pc_number=?,room=?,room_id=? WHERE booking_id=?').run(desk.pc_number,desk.room,desk.zone_id??0,b.id);
  }
  const plans=[];
  const items=rows.map(({b,desk})=>{
    const moved=desk.id!==b.computer_ref;
    const vip=!!b.is_vip||starting&&input.timing==='vip';
    const source=resolveZoneIdForComputer(b.computer_ref,clubId);
    const start=starting?now:Math.max(Math.floor(now/60000)*60000,Date.parse(b.start_time));
    const minutes=(Date.parse(b.end_time)-Date.parse(b.start_time))/60000;
    let quote,end=b.end_time;
    if(starting){
      if(b.is_vip&&input.timing!=='vip')throw fail('VIP broni VIP Postpaid rejimida ochiladi.');
      const mode=vip?'postpaid':input.timing==='until'?'endtime':'hours';
      const plan=prepareCashierSession(db,actor,{expectedRevision:b.revision+Number(moved),mode,
        paymentType:vip?'POSTPAID':input.paymentType,durationMinutes:minutes,targetEndTime:b.end_time},
        {bookingId:b.id,now});
      plans.push(plan);quote=cashierSessionQuote(plan);end=quote.endTime;
    }else{
      assertBookingAvailability(db,{clubId,computerId:desk.id,start:new Date(start).toISOString(),end,excludeBookingId:b.id,openEnded:vip});
      const value=rateFor(desk.zone_id,clubId,start,end,vip);
      const funding=bookingFundingQuote(db,b,vip?0:value,vip);
      quote={price:vip?0:value,currentRate:vip?value:null,depositApplied:funding?.depositApplied||0,
        additionalPayment:funding?.additionalPayment??(vip?0:value),cashRefundPending:funding?.cashRefundPending||0,
        cardRefundPending:funding?.cardRefundPending||0,balanceRelease:funding?.balanceRelease||0};
    }
    const deposit=bookingFunds(db,b).held;
    let oldPrice=null;
    const price=vip?quote.currentRate:quote.price;
    try{oldPrice=rateFor(source,clubId,quote.asOf||start,end,vip);}catch{} // The original room can have been retired.
    return {id:b.id,revision:b.revision,from:b.computer_id,to:desk.pc_number,target:desk.id,room:desk.room,vip,price,oldPrice,deposit,
      end:vip?null:end,additionalPayment:quote.additionalPayment,cardRefundPending:quote.cardRefundPending||0,
      cashRefundPending:quote.cashRefundPending||0,balanceRelease:quote.balanceRelease||0};
  });
  const totals={};
  for(const key of ['deposit','additionalPayment','cardRefundPending','cashRefundPending','balanceRelease'])
    totals[key]=items.reduce((sum,p)=>sum+p[key],0);
  const quoteRevision=digest([clubId,actor.id,input.action,input.timing,input.paymentType,
    items.map(({end,...p})=>p),plans.map(p=>p.quoteRevision)]);
  return {rows,plans,body:{success:true,items,...totals,quoteRevision}};
}

function preview(db,actor,input,now){
  db.exec('SAVEPOINT booking_move_preview');
  try{return prepare(db,actor,input,now).body;}
  finally{db.exec('ROLLBACK TO booking_move_preview; RELEASE booking_move_preview');}
}
function commit(db,actor,input,now){
  if(typeof input.requestId!=='string'||!input.quoteRevision)throw bookingError('Avval hisobni tekshiring.');
  let plans=[];
  const result=runMoneyOperation(db,{clubId:actor.clubId,actorId:actor.id,operation:'BOOKING_MOVE',requestId:input.requestId,payload:input},()=>{
    const prepared=prepare(db,actor,input,now);
    if(input.quoteRevision!==prepared.body.quoteRevision)throw fail('PC yoki hisob o‘zgardi. Qayta tekshiring.');
    plans=prepared.plans;
    const items=prepared.body.items.map((item,i)=>{
      const {b,desk}=prepared.rows[i];
      if(b.computer_ref!==desk.id){
        db.prepare(`INSERT INTO audit_logs(club_id,actor_user_id,actor_username,category,action_type,details,created_at)
          VALUES(?,?,?,'SESSION','BOOKING_MOVED',?,?)`).run(actor.clubId,actor.id,actor.username||String(actor.id),
            JSON.stringify({bookingId:b.id,groupId:b.group_id,from:b.computer_id,to:desk.pc_number,action:input.action,
              deposit:item.deposit,price:item.price,oldPrice:item.oldPrice}),new Date(now).toISOString());
      }
      const started=plans[i]?writeCashierSession(db,plans[i],actor,now):null;
      return {...item,sessionId:started?.sessionId??null};
    });
    return {status:200,body:{...prepared.body,items}};
  });
  return {...result,plans};
}
function bookingMove(db,actor,input,previewOnly,now=Date.now()){
  authorize(actor);
  if(!input||typeof input!=='object')throw bookingError('So‘rovni tekshiring.');
  return previewOnly?preview(db,actor,input,now):commit(db,actor,input,now);
}
