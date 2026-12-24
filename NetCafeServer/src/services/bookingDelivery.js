import {bookingError} from './bookingAvailability.js';

export function initDelivery(db){
  const upgrade=!db.prepare('PRAGMA table_info(online_booking_staff)').all().some(c=>c.name==='verified_at');
  const add=(table,column,type)=>{
    if(!db.prepare('PRAGMA table_info('+table+')').all().some(c=>c.name===column))
      db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' '+type);
  };
  add('online_booking_staff','verified_at','INTEGER');
  add('online_booking_staff','legacy_link','INTEGER NOT NULL DEFAULT 0');
  add('online_booking_settings','legacy_open','INTEGER NOT NULL DEFAULT 0');
  add('online_booking_settings','contact','TEXT');
  add('online_booking_settings','address','TEXT');
  add('online_booking_requests','customer_chat','TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS online_booking_delivery(
    id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER UNIQUE, request_id INTEGER UNIQUE,
    chat TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL, CHECK ((actor_id IS NULL) <> (request_id IS NULL))
  );`);
  // Only already published clubs with a still authorized recipient can keep
  // accepting during migration. A legacy pairing is not proof of delivery.
  if(upgrade){
    const rows=db.prepare(`SELECT t.actor_id,t.chat FROM online_booking_staff t
      JOIN online_booking_settings s ON s.club_id=t.club_id
      WHERE t.club_id=1 AND t.chat IS NOT NULL AND s.enabled=1`).all();
    for(const row of rows){
      if(!/^[1-9]\d{0,16}$/.test(row.chat)||!staff(db,'actor_id',row.actor_id))continue;
      db.prepare('UPDATE online_booking_settings SET legacy_open=1 WHERE club_id=1').run();
      db.prepare('UPDATE online_booking_staff SET legacy_link=1 WHERE club_id=1 AND actor_id=?').run(row.actor_id);
      // Only on the v1.3.25 schema transition. A restart reuses the same pending job.
      testDelivery(db,row.actor_id,Date.now());
    }
  }
}

// Same permission check when publishing, pairing, reading the queue and sending.
export function staff(db,key,value){
  if(!['chat','actor_id'].includes(key))throw Error('Invalid staff selector');
  const user=db.prepare(`SELECT u.id,u.username,u.role,u.permissions,u.club_id AS clubId,t.chat,t.verified_at
    FROM online_booking_staff t JOIN users u ON t.actor_id=u.id AND t.club_id=u.club_id
    WHERE t.club_id=1 AND t.${key}=? AND u.role IN ('club_owner','administrator')`).get(value);
  if(user){
    try{user.permissions=JSON.parse(user.permissions||'[]');}catch{return;}
    if(user.role==='administrator'&&(!Array.isArray(user.permissions)||
      !user.permissions.some(p=>['*','session:manage','sessions:manage'].includes(p))))return;
  }
  return user;
}
export function readyStaff(db,clubId,allowLegacy=false){
  const links=db.prepare('SELECT actor_id FROM online_booking_staff WHERE club_id=? AND chat IS NOT NULL AND (verified_at IS NOT NULL OR (?=1 AND legacy_link=1))').all(clubId,Number(allowLegacy));
  return links.filter(link=>staff(db,'actor_id',link.actor_id)?.clubId===clubId);
}

export function testDelivery(db,id,now){
  const user=staff(db,'actor_id',id);
  if(!user?.chat)throw bookingError('Avval Telegram hisobingizni ulang.',409);
  const current=db.prepare('SELECT chat,created FROM online_booking_delivery WHERE actor_id=?').get(id);
  if(current?.chat===user.chat&&current.created>now-30000)return {pending:true};
  db.prepare('INSERT OR REPLACE INTO online_booking_delivery(actor_id,chat,created) VALUES(?,?,?)').run(id,user.chat,now);
  return {pending:true};
}

// The authenticated player chat is retained only for an outstanding bank decision.
// The result and the delivery job commit together. No network I/O during checkout.
export function queueDecision(db,row,now){
  if(!row.customer_chat)return;
  db.prepare('INSERT INTO online_booking_delivery(request_id,chat,created) VALUES(?,?,?)').run(row.id,row.customer_chat,now);
  db.prepare('UPDATE online_booking_requests SET customer_chat=NULL WHERE id=?').run(row.id);
}
export function nextDelivery(db,now){
  const job=db.prepare('SELECT * FROM online_booking_delivery WHERE retry_at<=? ORDER BY retry_at,id LIMIT 1').get(now);
  if(!job)return;
  const discard=()=>{db.prepare('DELETE FROM online_booking_delivery WHERE id=?').run(job.id);};
  if(now-job.created>7*86400000)return discard();
  const id='delivery-'+job.id;
  db.prepare('UPDATE online_booking_delivery SET attempt=attempt+1,retry_at=? WHERE id=?')
    .run(now+Math.min(300000,15000*2**Math.min(5,job.attempt)),job.id);
  if(job.actor_id!=null){
    if(staff(db,'actor_id',job.actor_id)?.chat!==job.chat)return discard();
    return {id,kind:'test',chat:job.chat};
  }
  const row=db.prepare(`SELECT r.id,r.player,r.state,r.starts,r.ends,r.is_vip,r.deposit,r.booking_id,s.contact,s.address
    FROM online_booking_requests r LEFT JOIN online_booking_settings s ON s.club_id=r.club_id
    WHERE r.club_id=1 AND r.id=?`).get(job.request_id);
  if(!row||!['APPROVED','REJECTED','RETURNED'].includes(row.state))return discard();
  const seats=db.prepare(`SELECT s.pc_number,b.status,b.no_show_at FROM online_booking_seats s
    LEFT JOIN bookings b ON b.id=s.booking_id AND b.club_id=1 WHERE s.request_id=? ORDER BY s.pc_number`).all(row.id);
  // Do not announce an old approval as a live reservation after a cancellation or check-in.
  const changed=row.state==='APPROVED'&&seats.some(s=>s.status!=='CONFIRMED'||Date.parse(s.no_show_at)<=now);
  return {id,kind:'decision',chat:job.chat,player:row.player,request:row.id,booking:row.booking_id,
    decision:changed?'UPDATED':row.state,pcs:seats.map(s=>s.pc_number),starts:row.starts,
    ends:row.is_vip?null:row.ends,vip:!!row.is_vip,deposit:row.deposit,contact:row.contact,address:row.address};
}
export function ackDelivery(db,id,now){
  const key=Number(id.slice('delivery-'.length));
  const job=db.prepare('SELECT * FROM online_booking_delivery WHERE id=?').get(key);
  if(!job)return;
  if(job.actor_id!=null&&staff(db,'actor_id',job.actor_id)?.chat===job.chat){
    // Include payments reported between pairing and a successful test.
    db.prepare(`INSERT OR IGNORE INTO online_booking_alerts(request_id,actor_id)
      SELECT id,? FROM online_booking_requests WHERE club_id=1 AND state='WAITING'`).run(job.actor_id);
    db.prepare('UPDATE online_booking_staff SET verified_at=?,legacy_link=0 WHERE club_id=1 AND actor_id=? AND chat=?').run(now,job.actor_id,job.chat);
  }
  db.prepare('DELETE FROM online_booking_delivery WHERE id=?').run(key);
}
