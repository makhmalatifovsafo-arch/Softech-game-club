// Read-only presentation. Booking does not unlock or terminate a session.
export function reservationForComputer(db,pc,now=Date.now()) {
  if(db.prepare("SELECT 1 FROM sessions WHERE club_id=? AND computer_id=? AND status='ACTIVE'").get(pc.club_id,pc.id))return null;
  return db.prepare(`SELECT id,revision,start_time,end_time,no_show_at,is_vip FROM bookings
    WHERE club_id=? AND computer_ref=? AND needs_review=0 AND session_id IS NULL
      AND status IN ('PENDING','CONFIRMED') AND julianday(start_time)<=julianday(?) AND julianday(no_show_at)>julianday(?)
    ORDER BY start_time,id LIMIT 1`).get(pc.club_id,pc.id,new Date(now).toISOString(),new Date(now).toISOString())||null;
}
export function sendReservationState(db,manager,pcId,now=Date.now()) {
  const pc=db.prepare('SELECT id,club_id,pc_number FROM computers WHERE id=?').get(pcId);
  if(!pc)return;
  const b=reservationForComputer(db,pc,now);
  manager.send(pc.id,'BOOKING_STATE',{pcNumber:pc.pc_number,serverNow:now,reserved:!!b,
    bookingId:b?.id||null,revision:b?.revision||0,startTime:b?.start_time||null,endTime:b?.is_vip?null:b?.end_time||null});
}

// Include tomorrow's first arrivals and yesterday's grace windows across midnight.
export function upcomingReminders(db,clubId,now=Date.now()){
  const rows=db.prepare(`SELECT b.id,b.revision,b.computer_ref AS pc,c.name AS computerName,
    b.customer_name AS name,b.customer_phone AS phone,b.start_time AS start,b.end_time AS end,
    b.is_vip AS vip,b.no_show_at AS deadline,COALESCE(f.amount,0) AS deposit
    FROM bookings b JOIN computers c ON c.club_id=b.club_id AND c.id=b.computer_ref
    LEFT JOIN booking_funds f ON f.booking_id=b.id AND f.club_id=b.club_id AND f.kind='CAPTURE'
    WHERE b.club_id=? AND b.status IN ('PENDING','CONFIRMED') AND b.session_id IS NULL
    AND b.needs_review=0 AND b.no_show_at>? AND b.start_time<=?
    ORDER BY b.start_time,b.id`).all(clubId,new Date(now).toISOString(),new Date(now+16*60000).toISOString());
  return {now,rows:rows.map(b=>({...b,end:b.vip?null:b.end}))};
}
