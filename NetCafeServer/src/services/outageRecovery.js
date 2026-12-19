import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {db} from '../db.js';
import {BarLedgerService} from './barLedgerService.js';
import {isLiveMember,settleMemberUsage} from './memberBilling.js';
import {bookingFundingPreview,refundFundingWallet} from './bookingFunds.js';
import {isPostpaidSession} from './sessionMode.js';

const intervalMs=5000;
let timer;

export function unexpectedBootTime(xml){
  if(!/<EventID\b[^>]*>\s*41\s*<\/EventID>/i.test(xml) ||
     !/<Provider\b[^>]*\bName=['"]Microsoft-Windows-Kernel-Power['"]/i.test(xml))return NaN;
  return Date.parse(xml.match(/<TimeCreated\b[^>]*\bSystemTime=['"]([^'"]+)/i)?.[1]||'');
}

function lastUnexpectedBoot(){
  if(process.platform!=='win32')return NaN;
  try{
    const xml=execFileSync(path.join(process.env.SystemRoot||'C:\\Windows','System32','wevtutil.exe'),
      ['qe','System',"/q:*[System[Provider[@Name='Microsoft-Windows-Kernel-Power'] and EventID=41]]",'/rd:true','/c:1','/f:xml'],
      {encoding:'utf8',timeout:4000,windowsHide:true,stdio:['ignore','pipe','ignore']});
    return unexpectedBootTime(xml);
  }catch(error){console.warn('[Power] Windows event log unavailable',error.code);return NaN;}
}

// Event 41 is recorded at the next boot, not when power disappeared. Never
// bill the downtime or use a lost WebSocket / internet link as evidence.
export function outageCutoff(prior,boot,observed,now){
  if(!prior || ![prior.boot_ms,prior.alive_ms,boot,observed,now].every(Number.isFinite))return null;
  if(prior.boot_ms>=boot-2000 || prior.alive_ms<prior.boot_ms || prior.alive_ms>=boot ||
     observed<=prior.alive_ms || observed>now || Math.abs(observed-boot)>180000)return null;
  return prior.alive_ms;
}

function closeInterrupted(session,cutoff,auditId=0,frozenPostpaid=null){
  const id=session.id,clubId=session.club_id,start=Date.parse(session.started_at);
  if(!Number.isFinite(start) || start>cutoff)return;
  const postpaid=isPostpaidSession(session);
  // A prepaid session that had already expired belongs to normal expiration.
  if(!postpaid && Date.parse(session.ends_at)<=cutoff)return;
  const endedAt=new Date(cutoff).toISOString();
  const before=BarLedgerService.getSessionCheckoutPreview(id,clubId,cutoff,frozenPostpaid);
  if(before.sessionId!==id || before.computerId!==session.computer_id)throw Error('Stol mos kelmadi.');
  const settlement=settleMemberUsage(id,new Date(cutoff),true,true);
  const gameBill=isLiveMember(session)?settlement.totalAmount:before.gameBill;
  const funding=bookingFundingPreview(db,session,gameBill,before.barBill);
  if(funding)refundFundingWallet(db,session,funding);
  const balanceRefund=settlement?.refundAmount || funding?.balanceRefund || 0;
  const amountDue=before.amountToCollect,refundDue=before.cashRefund;
  const finalBill=gameBill+before.barBill;
  const paidBefore=isLiveMember(session)?gameBill:before.paidBefore;
  if(![paidBefore,gameBill,before.barBill,balanceRefund,amountDue,refundDue].every(n=>Number.isFinite(n)&&n>=0) ||
      Math.abs(paidBefore+amountDue-refundDue-balanceRefund-finalBill)>1e-6)throw Error('Seans hisobi mos kelmadi.');
  // Keep confirmed orders attached even after a new customer takes this PC.
  const attach=db.prepare('UPDATE bar_orders SET session_id=? WHERE id=? AND club_id=? AND session_id IS NULL');
  for(const order of before.pendingOrderIds)attach.run(id,order,clubId);
  const updated=db.prepare("UPDATE sessions SET status='COMPLETED',ends_at=?,total_amount=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND club_id=? AND status='ACTIVE'")
    .run(endedAt,gameBill,id,clubId);
  if(updated.changes!==1)throw Error('Seans o‘zgardi.');
  db.prepare("UPDATE computers SET status='LOCKED',current_session_id=NULL WHERE id=? AND club_id=? AND current_session_id=?")
    .run(session.computer_id,clubId,id);
  // A physical payment is an obligation until a cashier confirms checkout.
  // Member refunds above are actual, atomic wallet credits.
  const pending=amountDue>0 || refundDue>0 || before.barBill>0 || !!funding;
  const details={reason:'UNEXPECTED_SHUTDOWN',sessionId:id,computerId:session.computer_id,computerName:before.computerName,
    pcNumber:session.pc_number,customerName:before.customerName,startedAt:session.started_at,endedAt,
    isPostpaid:postpaid,gameBill,barBill:before.barBill,finalBill,paidBefore,refundDue,amountDue,balanceRefund,paymentPending:pending};
  db.prepare('INSERT INTO session_interruptions(session_id,club_id,ended_at,prepaid_credit,settled_at,audit_id) VALUES(?,?,?,?,?,?)')
    .run(id,clubId,endedAt,before.prepaidCredit,pending?null:endedAt,auditId);
  return details;
}

// Freeze the bill immediately, but do not move any money until the actual
// workstation reconnects or an operator confirms that it also lost power.
function stageInterruption(session,cutoff){
  let details;
  db.exec('SAVEPOINT trial');
  try{
    details=closeInterrupted(session,cutoff);
  }catch(error){
    // Quarantine only this bill. A missing tariff must not keep every other
    // desk from recovering or make a provisional zero look like a final bill.
    console.warn('[Power] Bill requires review',session.id,error.code||'CHECK_BILL');
    details={reason:'UNEXPECTED_SHUTDOWN',sessionId:session.id,computerId:session.computer_id,
      pcNumber:session.pc_number,computerName:session.name,endedAt:new Date(cutoff).toISOString(),
      startedAt:session.started_at,needsReview:true};
  }finally{db.exec('ROLLBACK TO trial; RELEASE trial');}
  if(!details)return;
  const endedAt=details.endedAt;
  const audit=db.prepare("INSERT INTO audit_logs(club_id,shift_id,actor_username,workstation_id,workstation_name,category,action_type,details,created_at) VALUES(?,(SELECT id FROM shifts WHERE club_id=? AND is_closed=0 ORDER BY opened_at DESC LIMIT 1),'System',?,?,'SESSION','SESSION_INTERRUPTED',?,datetime(?,'localtime'))")
    .run(session.club_id,session.club_id,session.pc_number,details.computerName,JSON.stringify(details),endedAt);
  db.prepare("INSERT INTO outage_checks(audit_id,session_id,computer_id,club_id,cutoff,original_end,original_total,original_mac) VALUES(?,?,?,?,?,?,?,?)")
    .run(audit.lastInsertRowid,session.id,session.computer_id,session.club_id,cutoff,session.ends_at,session.total_amount,session.mac_address);
  db.prepare("UPDATE sessions SET status='COMPLETED',ends_at=?,total_amount=? WHERE id=? AND status='ACTIVE'")
    .run(endedAt,details.gameBill??session.total_amount,session.id);
  db.prepare("UPDATE computers SET current_session_id=NULL,status='LOCKED' WHERE id=? AND current_session_id=?")
    .run(session.computer_id,session.id);
  return details;
}

function resolve(check,outcome,actor=null){
  db.exec('BEGIN IMMEDIATE');
  try{
    if(db.prepare("UPDATE outage_checks SET outcome=?,confirmed_by=? WHERE audit_id=? AND outcome='WAITING'")
        .run(outcome,actor,check.audit_id).changes!==1)throw Error('Holat o‘zgargan.');
    if(db.prepare("UPDATE sessions SET status='ACTIVE',ends_at=?,total_amount=? WHERE id=? AND club_id=? AND computer_id=? AND status='COMPLETED' AND ends_at=?")
        .run(check.original_end,check.original_total,check.session_id,check.club_id,check.computer_id,new Date(check.cutoff).toISOString()).changes!==1)
      throw Error('Oldingi seans o‘zgargan.');
    if(db.prepare("UPDATE computers SET current_session_id=?,status='OCCUPIED' WHERE id=? AND club_id=? AND current_session_id IS NULL")
        .run(check.session_id,check.computer_id,check.club_id).changes!==1)throw Error('Stol band.');
    if(outcome!=='RESUMED'){
      const row=db.prepare('SELECT s.*,c.pc_number FROM sessions s JOIN computers c ON s.computer_id=c.id WHERE s.id=?').get(check.session_id);
      const estimate=JSON.parse(db.prepare('SELECT details FROM audit_logs WHERE id=?').get(check.audit_id).details);
      const final=closeInterrupted(row,check.cutoff,check.audit_id,estimate.isPostpaid?estimate.gameBill:null);
      if(!final)throw Error('Hisobni tekshiring.');
      db.prepare('UPDATE outage_checks SET final_details=? WHERE audit_id=?').run(JSON.stringify(final),check.audit_id);
      if(!estimate.needsReview)for(const field of ['finalBill','refundDue','amountDue','balanceRefund']){
        if(estimate[field]!==final[field])throw Error('Hisob o‘zgardi. Tekshirish kerak.');
      }
    }
    db.exec('COMMIT');
    return outcome;
  }catch(error){db.exec('ROLLBACK');throw error;}
}

export function confirmOutage(clubId,sessionId,auditId,actor){
  const check=db.prepare('SELECT * FROM outage_checks WHERE audit_id=? AND club_id=? AND session_id=?').get(auditId,clubId,sessionId);
  if(!check || check.outcome==='RESUMED')throw Error('Yopiladigan seans topilmadi.');
  if(check.outcome==='WAITING')resolve(check,'CASHIER',String(actor));
  return {success:true};
}

// Only use the desk already authenticated by the dispatcher. A session ID
// reported by a client never selects a database row or supplies a price.
export function reconcileDeskPower(pcId,payload,macAddress,now=Date.now()){
  const check=db.prepare("SELECT * FROM outage_checks WHERE computer_id=? AND outcome='WAITING'").get(pcId);
  if(!check)return null;
  const mac=v=>String(v||'').replace(/[^a-f0-9]/gi,'').toUpperCase();
  if(mac(check.original_mac) && mac(check.original_mac)!=='000000000000' && mac(check.original_mac)!==mac(macAddress))return 'WAITING';
  if(payload.activeSessionId===check.session_id)return resolve(check,'RESUMED');
  if(!Number.isSafeInteger(payload.uptimeSeconds)||payload.uptimeSeconds<0)return 'WAITING';
  const clientBoot=now-payload.uptimeSeconds*1000;
  // Allow for truncation to seconds and network delivery. No comparison of
  // the client wall clock to the cashier clock is necessary.
  if(clientBoot<check.cutoff-2000)return resolve(check,'RESUMED');
  if(clientBoot>check.cutoff+2000)return resolve(check,'REBOOTED');
  return 'WAITING';
}

export function recoverOutage({now=Date.now(),boot=now-Math.floor(os.uptime()*1000),detect=lastUnexpectedBoot}={}){
  const prior=db.prepare('SELECT * FROM cashier_runtime WHERE id=1').get();
  const sessions=db.prepare("SELECT s.*,c.pc_number,c.mac_address,c.name FROM sessions s JOIN computers c ON c.id=s.computer_id AND c.club_id=s.club_id WHERE s.status='ACTIVE'").all();
  const event=prior && prior.alive_ms<boot && sessions.length ? detect() : NaN;
  const cutoff=outageCutoff(prior,boot,event,now);
  const closed=[];
  db.exec('BEGIN IMMEDIATE');
  try{
    if(cutoff!==null){
      for(const session of sessions){
        const result=stageInterruption(session,cutoff);
        if(result)closed.push(result);
      }
    }
    db.prepare('INSERT OR REPLACE INTO cashier_runtime(id,boot_ms,alive_ms) VALUES(1,?,?)').run(boot,now);
    db.exec('COMMIT');
    return closed;
  }catch(error){db.exec('ROLLBACK');throw error;}
}

export function startOutageRecovery(){
  if(timer)return;
  const closed=recoverOutage();
  if(closed.length)console.log('[Power] Interrupted sessions recorded:',closed.length);
  const tick=db.prepare("UPDATE cashier_runtime SET alive_ms=? WHERE id=1 AND EXISTS(SELECT 1 FROM sessions WHERE status='ACTIVE')");
  timer=setInterval(()=>{
    try{tick.run(Date.now());}
    catch(error){console.warn('[Power] Checkpoint failed',error.code);}
  },intervalMs);
  timer.unref();
}

export function stopOutageRecovery(){
  if(!timer)return;
  clearInterval(timer);timer=null;
  db.exec('DELETE FROM cashier_runtime WHERE id=1');
}
