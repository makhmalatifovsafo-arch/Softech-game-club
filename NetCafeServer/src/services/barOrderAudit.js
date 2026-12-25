// Record the transition inside the same transaction as inventory and money.
export function recordOrderEvent(db,id,action,actorId=null,extra={}) {
  const order=db.prepare('SELECT * FROM bar_orders WHERE id=?').get(id);
  if(!order?.fulfillment)return;
  const pc='PC-'+String(order.computer_id).padStart(2,'0');
  const actor=actorId==null?null:db.prepare('SELECT id,username FROM users WHERE id=? AND club_id=?').get(actorId,order.club_id);
  const lines=db.prepare('SELECT item_name,quantity,unit_price,total_price FROM bar_order_items WHERE order_id=? ORDER BY id').all(id);
  const details={orderId:id,orderNumber:order.order_number,sessionId:order.session_id,pcNumber:pc,
    actorUsername:actor?.username||(actorId==null?pc:String(actorId)),totalAmount:order.total_amount,
    paymentMethod:order.payment_method,paymentStatus:order.payment_status,fulfillment:order.fulfillment,
    items:lines.map(it=>it.item_name+' × '+it.quantity),lines,note:order.customer_note||'',...extra};
  db.prepare(`INSERT INTO audit_logs(club_id,shift_id,actor_user_id,actor_username,workstation_name,category,action_type,details,created_at)
    VALUES(?,(SELECT id FROM shifts WHERE club_id=? AND is_closed=0 ORDER BY opened_at DESC LIMIT 1),?,?,?,'BAR',?,?,datetime('now','localtime'))`)
    .run(order.club_id,order.club_id,actor?.id??null,details.actorUsername,pc,action,JSON.stringify(details));
}
