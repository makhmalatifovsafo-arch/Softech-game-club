import crypto from 'node:crypto';
import { db } from '../db.js';
import { runMoneyOperation } from './moneyOperations.js';
import { BarLedgerService } from './barLedgerService.js';
import { isPostpaidSession } from './sessionMode.js';
import { extendPrepaidMember, isPrepaidMember, isLiveMember, quoteMemberMinutes } from './memberBilling.js';
import { assertBookingAvailability } from './bookingAvailability.js';
import { hasBookingFunding, recordSessionPayment } from './bookingFunds.js';
import { extendFrozenPricePlan } from './prepaidTransferPlan.js';
import { calculateTimeFromAmount, calculateFromDurationHours, resolveZoneIdForComputer } from './pricingEngine.js';

const fail = (message, statusCode=400, code) => Object.assign(Error(message), {statusCode,code});
const stale = () => fail('Seans, stol yoki narx o‘zgardi. Hisob-kitobni qayta oching.',409,'SESSION_CHANGED');

function checkTarget(data,sessionId,computerId) {
  if ((data.sessionId!=null && data.sessionId!==sessionId) ||
      (data.expectedSessionId!=null && data.expectedSessionId!==sessionId) ||
      (data.computerId!=null && String(data.computerId)!==String(computerId) &&
       (data.sessionId!=null || data.expectedSessionId!=null || data.prepaidOnly))) throw stale();
}

function paymentChannel(value, balance=false) {
  if (['CASH','CARD','CLICK','PAYME'].includes(value) || (balance && value==='BALANCE')) return value;
  throw fail('To‘lov turi noto‘g‘ri.');
}

// Resolve the session inside the write lock. A retry must find its receipt
// before consulting a PC that might already have a different customer.
export function checkoutOnce({clubId,actor,target,data,early=false,broadcastUpdate}) {
  const transaction={afterCommit:[]};
  const result=runMoneyOperation(db,{clubId,actorId:actor.id,operation:'SESSION_CHECKOUT',
    requestId:data.requestId,payload:{target,data,early}},()=>{
    if(!target)throw fail('Seans yoki kompyuter tanlang.');
    const validatePreview=preview=>{
      checkTarget(data,preview.sessionId,preview.computerId);
      if(early && preview.sessionStatus!=='ACTIVE')throw stale();
      if((data.expectedBarBill!=null && data.expectedBarBill!==preview.barBill) ||
         (data.expectedPaidBefore!=null && data.expectedPaidBefore!==preview.paidBefore) ||
         (data.expectedSessionStatus && data.expectedSessionStatus!==preview.sessionStatus))throw stale();
      if(data.prepaidOnly && (preview.sessionId!==data.sessionId || preview.computerId!==data.computerId ||
          preview.isMember || preview.isPostpaid || preview.barBill>0 || preview.balanceRefund>0 || preview.amountToCollect>0))
        throw stale();
    };
    const body=BarLedgerService.executeSessionCheckout({target,clubId,transaction,validatePreview,
      paymentMethod:paymentChannel(data.paymentMethod??data.paymentType??'CASH'),cashierUserId:actor.id,broadcastUpdate});
    if(early)body.usedAmount=body.gameBill;
    return {status:200,body};
  });
  for(const notify of transaction.afterCommit){
    try { notify(); } catch(error){ console.warn('[Checkout] Post-commit notification failed',error.message); }
  }
  return result;
}

function positiveNumber(value) {
  if(typeof value!=='number' && !(typeof value==='string' && /^\d+(?:\.\d+)?$/.test(value)))throw fail('Vaqt yoki summa noto‘g‘ri.');
  const n=Number(value);
  if(!Number.isFinite(n) || n<=0 || n>Number.MAX_SAFE_INTEGER)throw fail('Vaqt yoki summa noto‘g‘ri.');
  return n;
}

function calculateExtension(clubId,target,data) {
  if(!target)throw fail('Seans tanlang.');
  const key=String(target);
  const pcNumber=/^(?:pc[_-]?)?\d+$/i.test(key)?Number(key.replace(/\D/g,'')):-1;
  const session=db.prepare("SELECT * FROM sessions WHERE club_id=? AND id=?").get(clubId,key)
    ?? db.prepare('SELECT s.* FROM computers c JOIN sessions s ON s.id=c.current_session_id AND s.club_id=c.club_id AND s.computer_id=c.id WHERE c.club_id=? AND (c.id=? OR c.name=? OR c.pc_number=?) ORDER BY c.id=? DESC LIMIT 1')
      .get(clubId,key,key,pcNumber,key);
  if(session?.status!=='ACTIVE')throw fail('Uzaytirish uchun faol seans topilmadi.');
  if(isPostpaidSession(session) || isLiveMember(session))
    throw fail('Cheklanmagan seansga vaqt qo‘shilmaydi.',409,'POSTPAID_EXTENSION_NOT_ALLOWED');
  checkTarget(data,session.id,session.computer_id);
  const start=Date.parse(session.ends_at);
  if(!Number.isFinite(start) || start<=Date.now() || session.prepaid_settled_at ||
     (data.expectedEndsAt!=null && new Date(data.expectedEndsAt).getTime()!==start))throw stale();
  const zone=resolveZoneIdForComputer(session.computer_id,clubId);
  let minutes;
  if(data.addHours!=null)minutes=Math.round(positiveNumber(data.addHours)*60);
  else if(data.addAmount!=null)minutes=calculateTimeFromAmount(new Date(start),positiveNumber(data.addAmount),false,clubId,zone).totalMinutes;
  else minutes=positiveNumber(data.additionalMinutes);
  if(!Number.isInteger(minutes) || minutes<1 || minutes>1440)throw fail('1 dan 1440 gacha butun daqiqa tanlang.');
  const member=isPrepaidMember(session);
  const amount=member ? quoteMemberMinutes(session.computer_id,minutes,new Date(start)).amount
    : calculateFromDurationHours(new Date(start),minutes/60,false,clubId,zone).totalAmount;
  if(!Number.isSafeInteger(amount) || amount<0)throw fail('Tarif summasi noto‘g‘ri.');
  if(data.expectedAmount!=null && amount!==data.expectedAmount)throw stale();
  if(data.addAmount!=null && data.addHours==null && amount>Number(data.addAmount))throw stale();
  const paymentType=member?'BALANCE':paymentChannel(data.paymentType??'CASH',hasBookingFunding(db,session.id));
  const newEndsAt=new Date(start+minutes*60000).toISOString();
  return {session,quote:{sessionId:session.id,computerId:session.computer_id,addedMinutes:minutes,
    addedAmount:amount,previousEndsAt:session.ends_at,newEndsAt,paymentType}};
}

export function extensionPreview(clubId,target,data) {
  return calculateExtension(clubId,target,data).quote;
}

export function extendOnce({clubId,actor,target,data}) {
  return runMoneyOperation(db,{clubId,actorId:actor.id,operation:'SESSION_EXTEND',requestId:data.requestId,payload:{target,data}},()=>{
    const {session,quote}=calculateExtension(clubId,target,data);
    const {sessionId,computerId,addedMinutes,addedAmount:amount,paymentType,newEndsAt}=quote;
    if(isPrepaidMember(session)){
      const applied=extendPrepaidMember(sessionId,addedMinutes,true);
      if(applied.amount!==amount || applied.endsAt!==newEndsAt)throw stale();
    }else{
      assertBookingAvailability(db,{clubId,computerId,start:session.ends_at,end:newEndsAt,excludeSessionId:sessionId});
      const plan=extendFrozenPricePlan(session,newEndsAt);
      const update=db.prepare("UPDATE sessions SET ends_at=?,total_amount=total_amount+?,paid_amount=paid_amount+?,prepaid_rate_plan=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND club_id=? AND status='ACTIVE' AND ends_at=?")
        .run(newEndsAt,amount,amount,JSON.stringify(plan),sessionId,clubId,session.ends_at);
      if(update.changes!==1)throw stale();
      if(amount>0 && paymentType==='BALANCE'){
        if(!session.user_id || db.prepare("UPDATE users SET balance=balance-? WHERE id=? AND club_id=? AND role='client' AND balance>=?")
          .run(amount,session.user_id,clubId,amount).changes!==1)throw fail('Uzaytirish uchun mijoz balansi yetarli emas.',409);
        recordSessionPayment(db,{clubId,sessionId,userId:session.user_id,amount,channel:'BALANCE',actor,createdAt:new Date().toISOString()});
      }else if(amount>0){
        db.prepare("INSERT INTO transactions (id,club_id,session_id,amount,payment_type,payment_method,created_by,notes) VALUES (?,?,?,?,?,?,?,'SESSION_EXTEND')")
          .run('tx_'+crypto.randomUUID(),clubId,sessionId,amount,paymentType,paymentType,String(actor.id));
      }
    }
    return {status:200,body:{success:true,...quote,remainingSeconds:Math.max(0,Math.floor((Date.parse(newEndsAt)-Date.now())/1000))}};
  });
}
