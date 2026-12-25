import assert from 'node:assert/strict';
import {seedReceiver} from './online-fixture.mjs';
import {DatabaseSync} from 'node:sqlite';

// Runs only against startup.test's copied server and disposable database.
export async function checkBookingSessionFlow({api,databasePath}) {
  const db=new DatabaseSync(databasePath);db.exec('PRAGMA busy_timeout=5000');
  try {
    const online='/api/bookings/online';
    const config=await api(online);
    assert.equal(config.status,200);
    assert.equal(config.body.accepting,false);
    assert.ok(config.body.cloudId>0);
    const offer={action:'publish',enabled:true,contact:'+998900000001',address:'Test manzil',
      card:'0000000000000000',recipient:'Test',deposit:15000};
    assert.equal((await api(online,'POST',{...offer,requestId:'online-no-staff-test'})).status,409);
    const receiver=db.prepare("INSERT INTO users(club_id,username,password_hash,role,permissions) VALUES(1,'telegram_fixture','test','administrator','[\"session:manage\"]')").run();
    seedReceiver(db,receiver.lastInsertRowid);
    const published=await api(online,'POST',{...offer,requestId:'online-setup-test'});
    assert.equal(published.status,200,JSON.stringify(published.body));
    assert.equal(published.body.accepting,true);
    assert.equal(published.body.last4,'0000');
    assert.ok(!JSON.stringify((await api(online)).body).includes('0000000000000000'));
    const pair=await api(online,'POST',{action:'pair'});
    assert.match(pair.body.code,/^[A-F0-9]{16}$/);
    assert.equal((await api(online,'POST',{action:'unlink'})).status,200);
    assert.equal((await api(online,'POST',{action:'publish',enabled:false,requestId:'online-pause-test'})).body.accepting,false);
    const room=await api('/api/zones','POST',{name:'Booking regression',tariffs:[{name:'Hourly',price_per_hour:10000,
      start_time:'00:00',end_time:'00:00',days_of_week:[1,2,3,4,5,6,7],is_vip_postpaid_allowed:true}]});
    assert.equal(room.status,201,JSON.stringify(room.body));
    const pcs=[];
    for(const n of [961,962]){
      const added=await api('/api/admin/computers','POST',{name:'Booking-'+n,pcNumber:n});
      assert.equal(added.status,201,JSON.stringify(added.body));pcs.push(added.body.computer.id);
      db.prepare('UPDATE computers SET zone_id=? WHERE id=?').run(room.body.zone.id,pcs.at(-1));
    }
    let seq=0;
    async function create(pc=pcs[0],payment,start=Date.now()+3600000){
      const response=await api('/api/bookings','POST',{requestId:'booking-http-create-'+(++seq),computerId:pc,
        customerName:'Test guest',startTime:new Date(start).toISOString(),endTime:new Date(start+3600000).toISOString(),payment});
      assert.equal(response.status,201,JSON.stringify(response.body));return response.body.booking;
    }
    const b=await create();
    const movePreview=await api('/api/bookings/move-preview','POST',{entries:[{id:b.id,revision:b.revision,to:pcs[1]}],action:'move'});
    assert.equal(movePreview.status,200,JSON.stringify(movePreview.body));
    assert.equal(movePreview.body.items[0].to,962);
    assert.equal(db.prepare('SELECT computer_ref FROM bookings WHERE id=?').get(b.id).computer_ref,pcs[0]);
    assert.equal((await api('/api/bookings/'+b.id+'/status','PUT',{status:'ACTIVE'})).status,409);
    assert.equal((await api('/api/bookings/'+b.id,'DELETE',{})).status,400,'No untracked destructive delete');
    // Set the copied fixture's reservation to a current interval, without waiting an hour.
    db.prepare('UPDATE bookings SET start_time=?,end_time=?,no_show_at=? WHERE id=?').run(
      new Date(Date.now()-60000).toISOString(),new Date(Date.now()+3600000).toISOString(),new Date(Date.now()+600000).toISOString(),b.id);
    const ordinary={computerId:pcs[0],mode:'hours',durationMinutes:60,paymentType:'CASH'};
    assert.equal((await api('/api/sessions/start','POST',ordinary)).status,409);
    assert.equal((await api('/api/sessions/batch-start','POST',{mode:'hours',durationMinutes:60,computerIds:[pcs[1],pcs[0]]})).status,409);
    assert.equal(db.prepare("SELECT count(*) n FROM sessions WHERE computer_id IN (?,?) AND status='ACTIVE'").get(...pcs).n,0,'failed batch is atomic');
    const input={...ordinary,expectedRevision:b.revision};
    const quote=await api('/api/bookings/'+b.id+'/check-in-preview','POST',input);
    assert.equal(quote.status,200,JSON.stringify(quote.body));assert.equal(quote.body.amount,10000);
    const body={...input,quoteRevision:quote.body.quoteRevision,requestId:'booking-http-checkin'};
    const start=await api('/api/bookings/'+b.id+'/check-in','POST',body);
    assert.equal(start.status,201,JSON.stringify(start.body));
    assert.equal((await api('/api/bookings/'+b.id+'/check-in','POST',body)).body.sessionId,start.body.sessionId);
    assert.equal(db.prepare('SELECT count(*) n FROM transactions WHERE session_id=?').get(start.body.sessionId).n,1);
    // An ordinary extension cannot cross a newly reserved following interval.
    const before=db.prepare('SELECT * FROM sessions WHERE id=?').get(start.body.sessionId);
    // Anchor both sides of the boundary to the persisted session, even if
    // the test runner's wall clock changes between the two HTTP requests.
    const end=Date.parse(before.ends_at);
    const overlap=await api('/api/bookings','POST',{requestId:'booking-overlap-http',computerId:pcs[0],
      customerName:'Test guest',startTime:new Date(end-60000).toISOString(),endTime:new Date(end+3600000).toISOString()});
    assert.equal(overlap.status,409,JSON.stringify(overlap.body));
    const next=await create(pcs[0],undefined,end+60000);
    assert.equal((await api('/api/sessions/'+start.body.sessionId+'/extend','POST',{additionalMinutes:30})).status,409);
    assert.equal(db.prepare('SELECT ends_at FROM sessions WHERE id=?').get(start.body.sessionId).ends_at,before.ends_at);
    // Existing checkout remains the sole billing path: 30 minutes game + 5000 bar = retained 10000.
    const item=await api('/api/bar/items','POST',{name:'Booking drink',category:'DRINKS',buyPrice:2000,sellPrice:5000,stockQuantity:5});
    assert.equal(item.status,201,JSON.stringify(item.body));
    const order=await api('/api/bar/orders','POST',{computerId:pcs[0],sessionId:start.body.sessionId,
      items:[{barItemId:item.body.item?.id||item.body.id,quantity:1}],paymentMethod:'ON_PC_SESSION',paymentStatus:'PENDING_AT_CHECKOUT',requestId:'booking-http-drink'});
    assert.equal(order.status,201,JSON.stringify(order.body));
    const half=Date.now()-1800000;
    db.prepare('UPDATE sessions SET started_at=?,ends_at=? WHERE id=?').run(new Date(half).toISOString(),new Date(half+3600000).toISOString(),start.body.sessionId);
    const checkout=await api('/api/sessions/'+start.body.sessionId+'/checkout-preview');
    assert.equal(checkout.status,200,JSON.stringify(checkout.body));
    const close=await api('/api/sessions/'+start.body.sessionId+'/checkout','POST',{paymentMethod:'CASH'});
    assert.equal(close.status,200,JSON.stringify(close.body));
    assert.equal(db.prepare('SELECT status FROM bookings WHERE id=?').get(b.id).status,'COMPLETED');
    const retained=db.prepare('SELECT sum(amount) amount FROM transactions WHERE session_id=?').get(start.body.sessionId).amount;
    assert.ok(Math.abs(retained-10000)<=10,'Booking checkout must retain game + bar once: '+retained);
    assert.equal(db.prepare("SELECT count(*) n FROM audit_logs WHERE action_type='BOOKING_CHECKED_IN' AND json_extract(details,'$.bookingId')=?").get(b.id).n,1);
    assert.equal((await api('/api/bookings/'+next.id+'/cancel','POST',{expectedRevision:next.revision,requestId:'booking-http-cancel',reason:'Finished test'})).status,200);
    // Paid bookings reach the same session/checkout endpoints and preserve one receipt.
    const paid=await create(pcs[0],{kind:'CASH',amount:3000});
    db.prepare('UPDATE bookings SET start_time=?,end_time=?,no_show_at=? WHERE id=?').run(
      new Date(Date.now()-60000).toISOString(),new Date(Date.now()+3600000).toISOString(),new Date(Date.now()+600000).toISOString(),paid.id);
    const paidInput={...ordinary,expectedRevision:paid.revision,requestId:'booking-http-paid-checkin'};
    const paidQuote=await api('/api/bookings/'+paid.id+'/check-in-preview','POST',paidInput);
    assert.equal(paidQuote.status,200,JSON.stringify(paidQuote.body));
    assert.equal(paidQuote.body.depositApplied,3000);assert.equal(paidQuote.body.additionalPayment,7000);
    paidInput.quoteRevision=paidQuote.body.quoteRevision;
    const paidStart=await api('/api/bookings/'+paid.id+'/check-in','POST',paidInput);
    assert.equal(paidStart.status,201,JSON.stringify(paidStart.body));
    assert.equal((await api('/api/bookings/'+paid.id+'/check-in','POST',paidInput)).body.sessionId,paidStart.body.sessionId);
    assert.equal(db.prepare('SELECT sum(amount) n FROM transactions WHERE session_id=?').get(paidStart.body.sessionId).n,10000);
    // A deposit-backed prepaid session must bill its extension too, not refund it all.
    const extension_route='/api/sessions/'+paidStart.body.sessionId+'/extend';
    const extension_quote=await api(extension_route+'-preview','POST',{additionalMinutes:60});
    assert.equal(extension_quote.status,200,JSON.stringify(extension_quote.body));
    const extension_input={additionalMinutes:60,paymentType:'CASH',expectedAmount:extension_quote.body.addedAmount,
      expectedEndsAt:extension_quote.body.previousEndsAt,requestId:'booking-http-paid-extension'};
    const extended=await api(extension_route,'POST',extension_input);
    assert.deepEqual((await api(extension_route,'POST',extension_input)).body,extended.body);
    assert.equal((await api(extension_route,'POST',{...extension_input,additionalMinutes:30})).status,409);
    const extension_stale=await api(extension_route,'POST',{...extension_input,requestId:'booking-http-extension_stale-extension'});
    assert.equal(extension_stale.status,409);
    assert.equal(extension_stale.body.operationNotApplied,true);
    assert.equal(extended.status,200,JSON.stringify(extended.body));
    const extendedRow=db.prepare('SELECT * FROM sessions WHERE id=?').get(paidStart.body.sessionId);
    const shift=Date.now()-90*60000-Date.parse(extendedRow.started_at);
    const plan=JSON.parse(extendedRow.prepaid_rate_plan);
    if(plan.version===2)plan.segments=plan.segments.map(([a,b,value])=>[a+shift,b+shift,value]);
    db.prepare('UPDATE sessions SET started_at=?,ends_at=?,prepaid_rate_plan=? WHERE id=?').run(
      new Date(Date.parse(extendedRow.started_at)+shift).toISOString(),
      new Date(Date.parse(extendedRow.ends_at)+shift).toISOString(),JSON.stringify(plan),extendedRow.id);
    const extendedBill=await api('/api/sessions/'+extendedRow.id+'/checkout-preview');
    assert.equal(extendedBill.status,200,JSON.stringify(extendedBill.body));
    assert.ok(Math.abs(extendedBill.body.gameBill-15000)<=10,'90 of 120 prepaid minutes must cost 15000: '+JSON.stringify(extendedBill.body));
    assert.ok(Math.abs(extendedBill.body.refundAmount-5000)<=10);
    assert.equal((await api('/api/sessions/'+paidStart.body.sessionId+'/checkout','POST',{paymentMethod:'CASH'})).status,200);
    const cancelledDeposit=await create(pcs[0],{kind:'CASH',amount:4500});
    const cancelledPaid=await api('/api/bookings/'+cancelledDeposit.id+'/cancel','POST',{
      expectedRevision:cancelledDeposit.revision,requestId:'booking-http-paid-cancel',reason:'Refund test'});
    assert.equal(cancelledPaid.status,200,JSON.stringify(cancelledPaid.body));
    assert.equal(cancelledPaid.body.funds.cashRefundPending,4500);
    const refundBody={expectedRevision:cancelledPaid.body.booking.revision,requestId:'booking-http-paid-refund',amount:4500,confirmed:true};
    const refund=await api('/api/bookings/'+cancelledDeposit.id+'/refund','POST',refundBody);
    assert.equal(refund.status,200,JSON.stringify(refund.body));assert.equal(refund.body.funds.held,0);
    assert.equal((await api('/api/bookings/'+cancelledDeposit.id+'/refund','POST',refundBody)).status,200);
    assert.equal(db.prepare("SELECT count(*) n FROM booking_funds WHERE booking_id=? AND kind='REFUND'").get(cancelledDeposit.id).n,1);
    // Expiry runs on the actual server timer and keeps history, without creating a session.
    const missed=await create(pcs[1]);
    db.prepare('UPDATE bookings SET start_time=?,no_show_at=? WHERE id=?').run(new Date(Date.now()-1200000).toISOString(),new Date(Date.now()-60000).toISOString(),missed.id);
    for(let i=0;i<70&&db.prepare('SELECT status FROM bookings WHERE id=?').get(missed.id).status!=='NO_SHOW';i++)await new Promise(r=>setTimeout(r,100));
    assert.equal(db.prepare('SELECT status FROM bookings WHERE id=?').get(missed.id).status,'NO_SHOW');
    const groupInput={requestId:'booking-http-group-create',computerIds:pcs,customerName:'Group',startTime:new Date(Date.now()+3600000).toISOString(),endTime:new Date(Date.now()+7200000).toISOString(),payment:{kind:'CASH',amount:6000}};
    const allocation=await api('/api/bookings/allocation-preview','POST',groupInput);assert.equal(allocation.status,200,JSON.stringify(allocation.body));assert.deepEqual(allocation.body.allocations.map(p=>p.deposit),[3000,3000]);
    const createdGroup=await api('/api/bookings','POST',groupInput);assert.equal(createdGroup.status,201,JSON.stringify(createdGroup.body));const group=createdGroup.body;
    db.prepare('UPDATE bookings SET start_time=?,end_time=?,no_show_at=? WHERE group_id=?').run(new Date(Date.now()-60000).toISOString(),new Date(Date.now()+3600000).toISOString(),new Date(Date.now()+600000).toISOString(),group.groupId);
    const listed=await api('/api/bookings?groupId='+group.groupId);assert.equal(listed.body.bookings.length,2);assert.equal(listed.body.bookings[0].groupId,group.groupId);
    const groupBody={requestId:'booking-http-group-checkin',mode:'hours',durationMinutes:60,paymentType:'CASH',expectedRevisions:Object.fromEntries(group.bookings.map(b=>[b.id,b.revision]))};
    const groupQuote=await api('/api/booking-groups/'+group.groupId+'/check-in-preview','POST',groupBody);assert.equal(groupQuote.status,200,JSON.stringify(groupQuote.body));assert.equal(groupQuote.body.additionalPayment,14000);groupBody.quoteRevision=groupQuote.body.quoteRevision;
    const groupStart=await api('/api/booking-groups/'+group.groupId+'/check-in','POST',groupBody);assert.equal(groupStart.status,201,JSON.stringify(groupStart.body));assert.equal(groupStart.body.items.length,2);assert.equal(groupStart.body.notificationPending,undefined);
    const groupBill=await api('/api/booking-groups/'+group.groupId+'/checkout-preview','POST',{});assert.equal(groupBill.status,200,JSON.stringify(groupBill.body));assert.equal(groupBill.body.depositApplied,6000);
    const groupCloseBody={requestId:'booking-http-group-close',sessionIds:groupBill.body.sessionIds,paymentMethod:'CASH'};
    const groupClose=await api('/api/booking-groups/'+group.groupId+'/checkout','POST',groupCloseBody);assert.equal(groupClose.status,200,JSON.stringify(groupClose.body));assert.equal(groupClose.body.paidBefore,20000);
    const replay=await api('/api/booking-groups/'+group.groupId+'/checkout','POST',groupCloseBody);assert.equal(replay.body.refundAmount,groupClose.body.refundAmount);
    console.log('PASS booking HTTP: collisions, batch rollback, check-in replay, extension guard, bar checkout and no-show history');
  }finally{db.close();}
}
