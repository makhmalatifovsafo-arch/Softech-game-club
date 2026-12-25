// Cash drawer movements have their own shift boundary. Booking APPLY posts an
// ordinary PREPAID row backdated to CAPTURE; offset it at posting time.
export function initializeCashControl(db){
  db.exec(`CREATE TABLE IF NOT EXISTS shift_movements(
    id INTEGER PRIMARY KEY,club_id INTEGER NOT NULL,shift_id INTEGER,
    source TEXT NOT NULL,channel TEXT NOT NULL,amount REAL NOT NULL);
    CREATE INDEX IF NOT EXISTS movements_by_shift ON shift_movements(club_id,shift_id);
    CREATE TABLE IF NOT EXISTS shift_closures(
      shift_id INTEGER PRIMARY KEY,club_id INTEGER NOT NULL,closed_by INTEGER NOT NULL,
      cashier TEXT NOT NULL,note TEXT NOT NULL,expected REAL NOT NULL,difference REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS owner_notices(
      id INTEGER PRIMARY KEY AUTOINCREMENT,club_id INTEGER NOT NULL,kind TEXT NOT NULL,
      ref TEXT NOT NULL,details TEXT NOT NULL,created INTEGER NOT NULL,attempt INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER NOT NULL DEFAULT 0,sent INTEGER,recipient TEXT,UNIQUE(club_id,kind,ref));
    CREATE INDEX IF NOT EXISTS owner_due ON owner_notices(club_id,retry_at) WHERE sent IS NULL;
    CREATE INDEX IF NOT EXISTS owner_by_time ON owner_notices(club_id,kind,created);
    CREATE INDEX IF NOT EXISTS cash_control_alerts_v2 ON audit_logs(club_id,shift_id,id)
      WHERE action_type IN ('REFUND_ALERT','STOP_ALERT','MAINTENANCE_ON','NO_SHIFT_ALERT');
    CREATE TRIGGER IF NOT EXISTS remember_notice_owner AFTER INSERT ON owner_notices
    BEGIN
      UPDATE owner_notices SET recipient=(SELECT t.player_key FROM online_booking_staff t
        JOIN users u ON u.club_id=t.club_id AND u.id=t.actor_id
        WHERE t.club_id=NEW.club_id AND u.role='club_owner' AND t.verified_at IS NOT NULL
          AND t.chat IS NOT NULL AND t.player_key IS NOT NULL ORDER BY t.verified_at DESC,t.actor_id LIMIT 1)
      WHERE id=NEW.id;
    END;
    CREATE TABLE IF NOT EXISTS session_stops(
      club_id INTEGER NOT NULL,session_id TEXT NOT NULL,shift_id INTEGER,cashier TEXT NOT NULL,at INTEGER NOT NULL,
      PRIMARY KEY(club_id,session_id));
    CREATE INDEX IF NOT EXISTS stops_recent ON session_stops(club_id,shift_id,at);
    CREATE TRIGGER IF NOT EXISTS cancelled_cash_session AFTER UPDATE OF status ON sessions
    WHEN NEW.status='CANCELLED' AND OLD.status='ACTIVE'
    BEGIN
      INSERT OR IGNORE INTO session_stops(club_id,session_id,shift_id,cashier,at)
      VALUES(NEW.club_id,NEW.id,(SELECT id FROM shifts WHERE club_id=NEW.club_id AND is_closed=0 ORDER BY id DESC LIMIT 1),
        'Tizim',CAST(unixepoch('subsec')*1000 AS INTEGER));
    END;
    CREATE TRIGGER IF NOT EXISTS frequent_cash_stops AFTER INSERT ON session_stops
    WHEN (SELECT count(*) FROM session_stops WHERE club_id=NEW.club_id AND shift_id IS NEW.shift_id AND at>NEW.at-${limits.window*60000} AND at<=NEW.at)>=${limits.count}
      AND NOT EXISTS(SELECT 1 FROM owner_notices WHERE kind='STOP_ALERT' AND club_id=NEW.club_id AND created>NEW.at-${limits.window*60000} AND json_extract(details,'$.shiftId') IS NEW.shift_id)
    BEGIN
      INSERT INTO owner_notices(club_id,kind,ref,details,created)
        SELECT NEW.club_id,'STOP_ALERT',NEW.session_id,json_object('shiftId',NEW.shift_id,'cashier',NEW.cashier,'window',${limits.window},
          'count',count(*),'sessionId',NEW.session_id),NEW.at FROM session_stops
        WHERE club_id=NEW.club_id AND shift_id IS NEW.shift_id AND at>NEW.at-${limits.window*60000} AND at<=NEW.at;
      INSERT INTO audit_logs(club_id,shift_id,actor_username,category,action_type,details)
        SELECT NEW.club_id,NEW.shift_id,NEW.cashier,'FINANCE',kind,details FROM owner_notices WHERE id=last_insert_rowid();
    END;
    CREATE TRIGGER IF NOT EXISTS large_booking_refund AFTER INSERT ON booking_funds
      WHEN NEW.kind='REFUND' AND NEW.amount>=${limits.large}
    BEGIN
      INSERT INTO owner_notices(club_id,kind,ref,details,created)
      VALUES(NEW.club_id,'REFUND_ALERT','booking/'||NEW.id,json_object('bookingId',NEW.booking_id,'amount',NEW.amount,
        'channel',NEW.channel,'cashier',COALESCE((SELECT username FROM users WHERE id=NEW.actor_id AND club_id=NEW.club_id),'Tizim')),
        CAST(unixepoch('subsec')*1000 AS INTEGER));
      INSERT INTO audit_logs(club_id,shift_id,actor_username,category,action_type,details)
        SELECT NEW.club_id,(SELECT id FROM shifts WHERE club_id=NEW.club_id AND is_closed=0 ORDER BY id DESC LIMIT 1),
          json_extract(details,'$.cashier'),'FINANCE',kind,details FROM owner_notices WHERE id=last_insert_rowid();
    END;`);
  // Nullable provenance on old rows: never invent a timestamp or a cashier.
  const fields=new Set(db.prepare('PRAGMA table_info(shift_movements)').all().map(c=>c.name));
  for(const [name,type] of [['recorded','INTEGER'],['cashier','TEXT'],['reference','TEXT'],['operation','TEXT']])
    if(!fields.has(name))db.exec('ALTER TABLE shift_movements ADD COLUMN '+name+' '+type);
  db.exec(`CREATE TABLE IF NOT EXISTS drawer_policy(
      club_id INTEGER PRIMARY KEY,required INTEGER NOT NULL CHECK(required IN (0,1)),revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS drawer_withdrawals(
      id INTEGER PRIMARY KEY,club_id INTEGER NOT NULL,shift_id INTEGER NOT NULL,actor INTEGER NOT NULL,
      request_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('COLLECTION','EXPENSE')),
      amount INTEGER NOT NULL CHECK(amount>0),note TEXT NOT NULL,recorded INTEGER NOT NULL,
      cashier TEXT NOT NULL,UNIQUE(club_id,request_id));
    CREATE INDEX IF NOT EXISTS withdrawals_shift ON drawer_withdrawals(club_id,shift_id);
    CREATE INDEX IF NOT EXISTS unshifted_time ON shift_movements(club_id,recorded) WHERE shift_id IS NULL;
    DROP TRIGGER IF EXISTS till_transaction;
    DROP TRIGGER IF EXISTS till_deposit;
    CREATE TRIGGER till_transaction AFTER INSERT ON transactions
    BEGIN
      INSERT INTO shift_movements(club_id,shift_id,source,channel,amount,recorded,cashier,reference,operation)
      VALUES(NEW.club_id,(SELECT id FROM shifts WHERE club_id=NEW.club_id AND is_closed=0 ORDER BY id DESC LIMIT 1),
        'TX',CASE WHEN NEW.payment_type='REFUND' THEN NEW.payment_method ELSE COALESCE(NULLIF(NEW.payment_type,''),NEW.payment_method) END,
        NEW.amount,CAST(unixepoch('subsec')*1000 AS INTEGER),
        COALESCE((SELECT username FROM users WHERE club_id=NEW.club_id AND id=NEW.created_by),'Tizim'),NEW.id,
        CASE WHEN NEW.notes LIKE 'CLIENT_TOPUP%' THEN 'TOPUP'
             WHEN NEW.session_id IS NOT NULL AND NEW.transaction_type='PREPAID' AND EXISTS (
               SELECT 1 FROM shift_movements m WHERE m.id=(SELECT max(id) FROM shift_movements)
                 AND m.club_id=NEW.club_id AND m.source='APPLY' AND m.reference=NEW.session_id AND m.amount=-NEW.amount)
             THEN 'ALLOCATED' ELSE NEW.transaction_type END);
    END;
    CREATE TRIGGER till_deposit AFTER INSERT ON booking_funds WHEN NEW.channel IN ('CASH','CARD')
    BEGIN
      INSERT INTO shift_movements(club_id,shift_id,source,channel,amount,recorded,cashier,reference,operation)
      VALUES(NEW.club_id,(SELECT id FROM shifts WHERE club_id=NEW.club_id AND is_closed=0 ORDER BY id DESC LIMIT 1),
        NEW.kind,NEW.channel,CASE WHEN NEW.kind='CAPTURE' THEN NEW.amount ELSE -NEW.amount END,
        CAST(unixepoch('subsec')*1000 AS INTEGER),
        COALESCE((SELECT username FROM users WHERE club_id=NEW.club_id AND id=NEW.actor_id),'Tizim'),
        CASE WHEN NEW.kind='APPLY' THEN NEW.session_id ELSE CAST(NEW.booking_id AS TEXT) END,NEW.kind);
    END;
    CREATE TRIGGER IF NOT EXISTS notify_unshifted AFTER INSERT ON shift_movements
      WHEN NEW.shift_id IS NULL AND NEW.amount!=0 AND NEW.source!='APPLY' AND COALESCE(NEW.operation,'')!='ALLOCATED'
        AND NEW.channel IN ('CASH','CARD','CLICK','PAYME')
    BEGIN
      INSERT INTO owner_notices(club_id,kind,ref,details,created)
      VALUES(NEW.club_id,'NO_SHIFT_ALERT',CAST(NEW.id AS TEXT),
        json_object('cashier',NEW.cashier,'amount',NEW.amount,'channel',NEW.channel,'movementId',NEW.id),NEW.recorded);
      INSERT INTO audit_logs(club_id,shift_id,actor_username,category,action_type,details)
        SELECT NEW.club_id,NULL,NEW.cashier,'FINANCE',kind,details FROM owner_notices WHERE id=last_insert_rowid();
    END;
    CREATE TRIGGER IF NOT EXISTS require_open_shift BEFORE INSERT ON sessions
      WHEN NEW.status='ACTIVE' AND EXISTS(SELECT 1 FROM drawer_policy WHERE club_id=NEW.club_id AND required=1)
        AND NOT EXISTS(SELECT 1 FROM shifts WHERE club_id=NEW.club_id AND is_closed=0)
    BEGIN SELECT RAISE(ABORT,'Avval «Smena va kassa» orqali smenani oching.'); END;`);
  // Import an already running pre-upgrade shift once. No replay of old owner messages.
  for(const s of db.prepare('SELECT * FROM shifts WHERE is_closed=0 AND NOT EXISTS (SELECT 1 FROM shift_movements WHERE shift_id=shifts.id)').all()){
    db.prepare(`INSERT INTO shift_movements(club_id,shift_id,source,channel,amount)
      SELECT ?,?,'OPENING',channel,sum(amount) FROM (
        SELECT CASE WHEN payment_type='REFUND' THEN payment_method ELSE COALESCE(NULLIF(payment_type,''),payment_method) END channel,amount
          FROM transactions WHERE club_id=? AND datetime(created_at)>=datetime(?)
        UNION ALL SELECT f.channel,CASE WHEN f.kind='CAPTURE' THEN f.amount ELSE -f.amount END
          FROM booking_funds f WHERE f.club_id=? AND datetime(f.created_at)>=datetime(?) AND f.channel IN ('CASH','CARD')
          AND (f.kind!='APPLY' OR EXISTS (SELECT 1 FROM booking_funds c WHERE c.booking_id=f.booking_id AND c.kind='CAPTURE' AND datetime(c.created_at)>=datetime(?)))
        UNION ALL SELECT 'CASH',0) GROUP BY channel`).run(s.club_id,s.id,s.club_id,s.opened_at,s.club_id,s.opened_at,s.opened_at);
  }
}
const open=(db,club)=>db.prepare('SELECT * FROM shifts WHERE club_id=? AND is_closed=0 ORDER BY id DESC LIMIT 1').get(club);
const error=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const amount=n=>{if(!Number.isSafeInteger(n)||n<0||n>1e12)throw error('Naqd pulni butun so‘mda kiriting.');return n;};
const cashier=(db,club,id)=>db.prepare('SELECT username FROM users WHERE id=? AND club_id=?').get(id,club)?.username||'Tizim';
const cash=(n)=>Math.round(n*100)/100;
export function drawer(db,shift){
  const totals=db.prepare(`SELECT IFNULL(sum(CASE WHEN channel='CASH' AND source NOT IN ('EXPENSE','COLLECTION') THEN amount ELSE 0 END),0) systemCash,
    IFNULL(sum(CASE WHEN channel IN ('CARD','CLICK','PAYME') THEN amount ELSE 0 END),0) systemCard,
    IFNULL(sum(CASE WHEN source='EXPENSE' THEN -amount ELSE 0 END),0) expenses,
    IFNULL(sum(CASE WHEN source='COLLECTION' THEN -amount ELSE 0 END),0) collected,
    IFNULL(max(id),0) revision FROM shift_movements WHERE club_id=? AND shift_id=?`).get(shift.club_id,shift.id);
  return {...totals,systemCash:cash(totals.systemCash),systemCard:cash(totals.systemCard),
    expectedCash:cash(shift.start_cash+totals.systemCash-totals.expenses-totals.collected)};
}

function audit(db,club,shiftId,actor,kind,d,ref){
  const details=JSON.stringify(d);
  db.prepare(`INSERT INTO audit_logs(club_id,shift_id,actor_user_id,actor_username,category,action_type,details)
    VALUES(?,?,?,?,?,?,?)`).run(club,shiftId??null,actor??null,d.cashier||'Tizim',kind==='MAINTENANCE_ON'?'SYSTEM':'FINANCE',kind,details);
  db.prepare('INSERT INTO owner_notices(club_id,kind,ref,details,created) VALUES(?,?,?,?,?)').run(club,kind,ref,details,Date.now());
}

const manager=actor=>['club_owner','superadmin'].includes(actor?.role);
function policyFor(db,club){
  const row=db.prepare('SELECT required,revision FROM drawer_policy WHERE club_id=?').get(club);
  return {required:!!row?.required,revision:row?.revision??0};
}
export function requireOpenShift(db,club){
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='drawer_policy'").get()&&
     policyFor(db,club).required&&!open(db,club))throw Object.assign(error('Avval «Smena va kassa» orqali smenani oching.',409),{shiftRequired:true});
}
function savePolicy(db,actor,club,who,current,body){
  if(!manager(actor))throw error('Smena tartibini faqat klub egasi o‘zgartiradi.',403);
  const before=policyFor(db,club);
  if(typeof body.required!=='boolean')throw error('Smena rejimini tanlang.');
  if(body.revision!==before.revision)throw error('Smena tartibi yangilangan. Qayta tekshiring.',409);
  if(body.required!==before.required){
    db.prepare(`INSERT INTO drawer_policy VALUES(?,?,1) ON CONFLICT(club_id) DO UPDATE
      SET required=excluded.required,revision=drawer_policy.revision+1`).run(club,Number(body.required));
    audit(db,club,current?.id,actor.id,'SHIFT_POLICY',{cashier:who,required:body.required},String(before.revision+1));
  }
  return {policy:policyFor(db,club)};
}

function withdraw(db,actor,club,who,current,body){
  if(!manager(actor))throw error('Naqd chiqimni faqat klub egasi tasdiqlaydi.',403);
  const {kind,requestId,shiftId}=body,value=amount(body.amount),note=typeof body.note==='string'?body.note.trim():'';
  if(!['EXPENSE','COLLECTION'].includes(kind)||value===0||!Number.isSafeInteger(shiftId)||
    typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(requestId))throw error('Chiqim ma’lumotlari noto‘g‘ri.');
  if(note.length<3||note.length>200)throw error('Sabab yoki pulni olgan shaxsni yozing (3–200 belgi).');
  const old=db.prepare('SELECT * FROM drawer_withdrawals WHERE club_id=? AND request_id=?').get(club,requestId);
  if(old){
    if(old.actor!==actor.id||old.kind!==kind||old.amount!==value||old.note!==note||old.shift_id!==shiftId)
      throw error('Bu raqam bilan boshqa chiqim saqlangan.',409);
    return {withdrawalId:old.id,replayed:true};
  }
  if(!current||current.id!==shiftId)throw error('Smena o‘zgargan. Qayta tekshiring.',409);
  const totals=drawer(db,current);
  if(body.revision!==totals.revision)throw error('Kassada yangi amal bor. Qoldiqni tekshiring.',409);
  if(value>totals.expectedCash)throw error('Chiqim kutilgan naqd qoldiqdan katta.');
  const recorded=Date.now();
  const id=Number(db.prepare(`INSERT INTO drawer_withdrawals(club_id,shift_id,actor,request_id,kind,amount,note,recorded,cashier)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(club,shiftId,actor.id,requestId,kind,value,note,recorded,who).lastInsertRowid);
  db.prepare(`INSERT INTO shift_movements(club_id,shift_id,source,channel,amount,recorded,cashier,reference,operation)
    VALUES(?,?,?,'CASH',?,?,?,?,?)`).run(club,shiftId,kind,-value,recorded,who,String(id),kind);
  audit(db,club,shiftId,actor.id,kind,{shiftId,cashier:who,amount:value,note,withdrawalId:id,expectedCash:cash(totals.expectedCash-value)},String(id));
  return {withdrawalId:id};
}

// Match the booking day boundary in Asia/Tashkent, regardless of the PC timezone.
export function outsideReport(db,club,day,before=0){
  const date=day||new Date(Date.now()+5*3600000).toISOString().slice(0,10);
  const start=Date.parse(date+'T00:00:00+05:00');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(start)||new Date(start+5*3600000).toISOString().slice(0,10)!==date||
    !Number.isSafeInteger(before)||before<0)throw error('Sana yoki sahifa noto‘g‘ri.');
  const where=`club_id=? AND shift_id IS NULL AND recorded>=? AND recorded<? AND amount!=0
    AND source!='APPLY' AND operation!='ALLOCATED' AND channel IN ('CASH','CARD','CLICK','PAYME')`;
  const args=[club,start,start+86400000];
  const totals=db.prepare(`SELECT count(*) n,coalesce(sum(CASE WHEN channel='CASH' THEN amount ELSE 0 END),0) cash,
    coalesce(sum(CASE WHEN channel!='CASH' THEN amount ELSE 0 END),0) card FROM shift_movements WHERE `+where).get(...args);
  const rows=db.prepare(`SELECT id,recorded,operation,channel,amount,cashier FROM shift_movements WHERE `+where+
    ' AND (?=0 OR id<?) ORDER BY id DESC LIMIT 51').all(...args,before,before);
  return {date,...totals,cash:cash(totals.cash),card:cash(totals.card),rows:rows.slice(0,50),next:rows.length>50?rows[49].id:null};
}
export function shiftStatus(db,club,indicator=false,actor){
  const s=open(db,club);
  if(indicator){
    const latest=db.prepare(`SELECT id,action_type kind FROM audit_logs WHERE club_id=? AND shift_id IS ?
      AND action_type IN ('REFUND_ALERT','STOP_ALERT','MAINTENANCE_ON','NO_SHIFT_ALERT') ORDER BY id DESC LIMIT 1`).get(club,s?.id??null);
    return {success:true,openId:s?.id??null,latest:latest??null};
  }
  const controls={ownerLinked:!!ownerLink(db,club),limits,
    policy:policyFor(db,club),canManage:manager(actor),
    outside:manager(actor)?outsideReport(db,club):undefined,
    withdrawals:db.prepare(`SELECT id,shift_id shiftId,cashier,recorded,kind,amount,note FROM drawer_withdrawals
      WHERE club_id=? AND (shift_id=? OR ?=1) ORDER BY id DESC LIMIT 100`).all(club,s?.id??null,Number(manager(actor))),
    history:db.prepare(`SELECT c.shift_id id,c.cashier,c.note,c.expected,c.difference,s.end_cash actual,s.closed_at closedAt,
      s.opened_at openedAt,u.username openedBy,s.start_cash startCash,s.system_cash systemCash,s.system_card systemCard,
      coalesce(sum(CASE WHEN w.kind='EXPENSE' THEN w.amount ELSE 0 END),0) expenses,
      coalesce(sum(CASE WHEN w.kind='COLLECTION' THEN w.amount ELSE 0 END),0) collected
      FROM shift_closures c JOIN shifts s ON s.id=c.shift_id AND s.club_id=c.club_id
      LEFT JOIN users u ON u.id=s.opened_by_user_id AND u.club_id=s.club_id
      LEFT JOIN drawer_withdrawals w ON w.club_id=c.club_id AND w.shift_id=c.shift_id
      WHERE c.club_id=? GROUP BY c.shift_id ORDER BY c.shift_id DESC LIMIT 30`).all(club),
    waiting:db.prepare('SELECT count(*) n FROM owner_notices WHERE club_id=? AND sent IS NULL AND created>=?').get(club,Date.now()-86400000).n,
    alerts:db.prepare(`SELECT action_type,created_at,details FROM audit_logs WHERE club_id=?
      AND action_type IN ('REFUND_ALERT','STOP_ALERT','MAINTENANCE_ON','NO_SHIFT_ALERT') AND shift_id IS ? ORDER BY id DESC LIMIT 10`).all(club,s?.id??null)
      .map(row=>({type:row.action_type,at:row.created_at,details:JSON.parse(row.details)}))};
  if(!s){
    const last=db.prepare('SELECT s.*,c.difference FROM shifts s LEFT JOIN shift_closures c ON c.shift_id=s.id AND c.club_id=s.club_id WHERE s.club_id=? AND s.is_closed=1 ORDER BY s.id DESC LIMIT 1').get(club);
    return {success:true,controls,hasOpenShift:false,shift:null,lastClosedShift:last?{id:last.id,openedAt:last.opened_at,closedAt:last.closed_at,
      startCash:last.start_cash,endCash:last.end_cash,systemCash:last.system_cash,systemCard:last.system_card,
      cashDifference:last.difference??cash(last.end_cash-last.start_cash-last.system_cash)}:null};
  }
  const current=drawer(db,s);
  const bar=db.prepare(`SELECT coalesce(sum(total_amount),0) total,
    coalesce(sum(CASE WHEN session_id IS NOT NULL OR computer_id IS NOT NULL OR payment_method='ON_PC_SESSION' THEN total_amount ELSE 0 END),0) attached
    FROM bar_orders WHERE club_id=? AND payment_status='PAID' AND approval_status='CONFIRMED' AND datetime(coalesce(paid_at,created_at))>=datetime(?)`).get(club,s.opened_at);
  const games=db.prepare(`SELECT coalesce(sum(amount),0) total FROM transactions WHERE club_id=? AND datetime(created_at)>=datetime(?)
    AND transaction_type IN ('PREPAID','POSTPAID_SETTLEMENT') AND (notes IS NULL OR (notes NOT LIKE 'BAR_SALE%' AND notes NOT LIKE 'CLIENT_TOPUP%' AND notes NOT LIKE '%REFUND%'))`).get(club,s.opened_at);
  const sessionsCount=db.prepare('SELECT count(*) n FROM sessions WHERE club_id=? AND datetime(started_at)>=datetime(?)').get(club,s.opened_at).n;
  return {success:true,controls,hasOpenShift:true,shift:{id:s.id,clubId:club,openedByUserId:s.opened_by_user_id,openedAt:s.opened_at,
    startCash:s.start_cash,...current,totalRevenue:current.systemCash+current.systemCard,gameRevenue:games.total,sessionsCount,
    totalBarSales:bar.total,barInSessionSales:bar.attached,barDirectSales:bar.total-bar.attached}};
}

export function changeShift(db,actor,body){
  const club=actor.clubId||1;
  const action=String(body?.action||'').toLowerCase();
  const who=cashier(db,club,actor.id);
  db.exec('BEGIN IMMEDIATE');
  try{
    const current=open(db,club);
    let response;
    if(action==='policy')response=savePolicy(db,actor,club,who,current,body);
    else if(action==='withdraw')response=withdraw(db,actor,club,who,current,body);
    else if(action==='open'){
      if(current)throw error('Avval joriy smenani yoping.',409);
      const start=amount(body.startCash??body.start_cash);
      db.prepare('INSERT INTO shifts(club_id,opened_by_user_id,start_cash,is_closed) VALUES(?,?,?,0)').run(club,actor.id,start);
      const shift=open(db,club);
      db.prepare("INSERT INTO shift_movements(club_id,shift_id,source,channel,amount) VALUES(?,?,'OPENING','CASH',0)").run(club,shift.id);
      audit(db,club,shift.id,actor.id,'SHIFT_OPEN',{shiftId:shift.id,startCash:start,cashier:who},String(shift.id));
      response={shift:{id:shift.id,openedByUserId:actor.id,openedAt:shift.opened_at,clubId:club,startCash:start,isClosed:false}};
    }else if(action==='close'){
      if(!current||body.shiftId!==current.id)throw error('Smena o‘zgargan. Ma’lumotlarni yangilang.',409);
      const endCash=amount(body.endCash??body.end_cash);
      const totals=drawer(db,current);
      if(body.revision!==totals.revision)throw error('Kassada yangi amal bor. Pulni qayta sanang.',409);
      const difference=cash(endCash-totals.expectedCash),note=typeof body.note==='string'?body.note.trim():'';
      if(note.length>300)throw error('Izoh 300 belgidan oshmasin.');
      const result=db.prepare(`UPDATE shifts SET closed_at=CURRENT_TIMESTAMP,end_cash=?,system_cash=?,system_card=?,is_closed=1
        WHERE id=? AND club_id=? AND is_closed=0 RETURNING closed_at`).get(endCash,totals.systemCash,totals.systemCard,current.id,club);
      if(!result)throw error('Smena yopilgan.',409);
      db.prepare('INSERT INTO shift_closures(shift_id,club_id,closed_by,cashier,note,expected,difference) VALUES(?,?,?,?,?,?,?)')
        .run(current.id,club,actor.id,who,note,totals.expectedCash,difference);
      const closedShift={...totals,id:current.id,shiftId:current.id,openedAt:current.opened_at,closedAt:result.closed_at,
        startCash:current.start_cash,endCash,cashDifference:difference,cashier:who,note};
      audit(db,club,current.id,actor.id,'SHIFT_CLOSE',closedShift,String(current.id));
      response={closedShift};
    }else throw error('Smenani ochish yoki yopishni tanlang.');
    db.exec('COMMIT');return {success:true,...response};
  }catch(e){db.exec('ROLLBACK');throw e;}
}

export function trackMaintenance(db,pcId,eventId){
  if(typeof eventId!=='string'||!(/^[a-f0-9]{32}$/i).test(eventId))return false;
  const pc=db.prepare('SELECT club_id,pc_number FROM computers WHERE id=?').get(pcId);
  if(!pc||pc.pc_number<=0)return false;
  const ref=pcId+'/'+eventId;
  db.exec('BEGIN IMMEDIATE');
  try{
    if(!db.prepare("SELECT 1 FROM owner_notices WHERE club_id=? AND kind='MAINTENANCE_ON' AND ref=?").get(pc.club_id,ref)){
      audit(db,pc.club_id,open(db,pc.club_id)?.id,null,'MAINTENANCE_ON',
        {pcNumber:pc.pc_number,cashier:'PC-'+String(pc.pc_number).padStart(2,'0')},ref);
    }
    db.exec('COMMIT');return true;
  }catch(e){db.exec('ROLLBACK');throw e;}
}

export const limits={large:50000,fast:10000,minutes:10,percent:80,count:3,window:30};
export function watchCheckout(db,club,actorId,p,now=Date.now()){
  if(p.sessionStatus!=='ACTIVE'||!actorId||p.interruptedAt)return;
  const session=db.prepare('SELECT ends_at,computer_id FROM sessions WHERE club_id=? AND id=?').get(club,p.sessionId);
  const pc=db.prepare('SELECT pc_number FROM computers WHERE club_id=? AND id=?').get(club,p.computerId);
  const shiftId=open(db,club)?.id??null;
  const returned=Number(p.refundAmount||0)+Number(p.balanceRefund||0);
  const d={shiftId,cashier:cashier(db,club,actorId),pcNumber:pc?.pc_number,sessionId:p.sessionId,minutes:p.playedMinutes,
    amount:returned,cashRefund:p.refundAmount||0,balanceRefund:p.balanceRefund||0,paidBefore:p.paidBefore||0};
  const fast=returned>=limits.fast&&d.minutes<=limits.minutes&&d.paidBefore>0&&returned*100>=d.paidBefore*limits.percent;
  if(returned>=limits.large||fast)audit(db,club,shiftId,actorId,'REFUND_ALERT',{...d,fast},p.sessionId);
  if(p.isPostpaid||!session?.ends_at||returned<=0||Date.parse(session.ends_at)<=now)return;
  db.prepare('INSERT OR IGNORE INTO session_stops(club_id,session_id,shift_id,cashier,at) VALUES(?,?,?,?,?)')
    .run(club,d.sessionId,d.shiftId,d.cashier,now);
}

export function ownerLink(db,club){
  const link=db.prepare(`SELECT u.*,t.chat,t.player_key FROM online_booking_staff t JOIN users u ON u.id=t.actor_id AND u.club_id=t.club_id
    WHERE u.club_id=? AND u.role='club_owner' AND t.verified_at IS NOT NULL AND t.chat IS NOT NULL AND t.player_key IS NOT NULL
    ORDER BY t.verified_at DESC,t.actor_id LIMIT 1`).get(club);
  return link&&link.is_active!==0?link:null;
}

// A club server has local tenant 1. The signed relay resolves the public club ID.
// Never fall back to the staff booking queue or the licensing administrator.
export function nextOwnerNotice(db,now=Date.now()){
  const row=db.prepare(`SELECT * FROM owner_notices WHERE club_id=1 AND sent IS NULL AND retry_at<=?
    AND created>=? ORDER BY (kind='MAINTENANCE_ON') DESC,id LIMIT 1`).get(now,now-86400000);
  if(!row)return;
  const link=ownerLink(db,1);
  if(!link)return;
  if(row.recipient&&row.recipient!==link.player_key){
    db.prepare('UPDATE owner_notices SET retry_at=? WHERE id=?').run(now+86400000,row.id);return;
  }
  db.prepare('UPDATE owner_notices SET attempt=attempt+1,retry_at=?,recipient=? WHERE id=?')
    .run(now+Math.min(300000,10000*2**Math.min(5,row.attempt)),link.player_key,row.id);
  const fields=['shiftId','cashier','pcNumber','startCash','expectedCash','endCash','cashDifference','bookingId','amount','balanceRefund','fast','count','window','required','channel','movementId','withdrawalId'];
  const data=JSON.parse(row.details,(key,value)=>!key||fields.includes(key)?value:undefined);
  return {id:'owner-'+row.id,kind:'owner',event:row.kind,chat:link.chat,player:link.player_key,created:row.created,data};
}
export function ackOwnerNotice(db,id){
  if(typeof id!=='string'||!/^owner-[1-9]\d*$/.test(id))return false;
  db.prepare('UPDATE owner_notices SET sent=? WHERE id=? AND club_id=1 AND sent IS NULL').run(Date.now(),Number(id.slice(6)));
  return true;
}
