import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,owner} from './online-fixture.mjs';
import {initializeCashControl,changeShift,shiftStatus,watchCheckout,trackMaintenance,nextOwnerNotice,ackOwnerNotice} from '../NetCafeServer/src/services/cashControl.js';
import {sendBookingNotice} from '../src/services/bookingNotice.js';
import {playerKey} from '../src/services/playerDirectory.js';
import {MobileAgent} from '../NetCafeServer/src/services/mobileAgent.js';
import {outsideReport} from '../NetCafeServer/src/services/cashControl.js';
import {runMoneyOperation} from '../NetCafeServer/src/services/moneyOperations.js';

function setup(t){
  const db=fixture();
  t.after(()=>db.close());
  db.exec(`ALTER TABLE bar_orders ADD COLUMN approval_status TEXT DEFAULT 'CONFIRMED';
    ALTER TABLE bar_orders ADD COLUMN paid_at TEXT;
    INSERT INTO tariffs(id,name) VALUES ('T','Test');`);
  initializeCashControl(db);
  const status=()=>shiftStatus(db,1);
  const start=startCash=>changeShift(db,owner,{action:'open',startCash}).shift;
  const close=(endCash,s=status().shift)=>changeShift(db,owner,{action:'close',shiftId:s.id,revision:s.revision,endCash,note:'test'}).closedShift;
  const pay=(amount,ch='CASH')=>db.prepare(`INSERT INTO transactions(id,amount,payment_type,payment_method,transaction_type)
     VALUES (hex(randomblob(8)),?,?,?,?)`).run(amount,ch,ch,amount<0?'REFUND':'PREPAID');
  const fund=(id,kind,channel,amount)=>{
    db.prepare("INSERT OR IGNORE INTO bookings(id,computer_id,start_time,end_time) VALUES(?,1,'2030-01-01','2030-01-02')").run(id);
    db.prepare("INSERT INTO booking_funds(club_id,booking_id,actor_id,kind,channel,amount,created_at) VALUES(1,?,7,?,?,?,CURRENT_TIMESTAMP)").run(id,kind,channel,amount);
  };
  return {db,status,start,close,pay,fund};
}

test('opening float, cash, card, refund and explicit zero. stale or duplicate close cannot post',t=>{
  const {db,start,close,status,pay}=setup(t);
  pay(80000);
  start(5000);initializeCashControl(db);
  assert.equal(status().shift.expectedCash,5000);
  assert.throws(()=>start(0),{statusCode:409});
  pay(25000);pay(-2000);pay(90000,'CARD');pay(5000,'CLICK');
  const current=status().shift;
  assert.equal(current.expectedCash,28000);assert.equal(current.systemCard,95000);
  pay(1000);assert.throws(()=>close(28000,current),{statusCode:409});
  for(const n of [null,'',undefined,'0',-1,NaN,Infinity,9.4])assert.throws(()=>close(n),{statusCode:400});
  const before=status().shift;
  assert.equal(close(0).cashDifference,-29000);
  assert.throws(()=>close(0,before),{statusCode:409});
  assert.equal(status().controls.history[0].actual,0);
  assert.equal(status().controls.history[0].note,'test');
  const log=db.prepare("SELECT * FROM audit_logs WHERE action_type='SHIFT_CLOSE'").get();
  assert.equal(JSON.parse(log.details).cashDifference,-29000);
  start(0);assert.throws(()=>close(0,before),{statusCode:409});
  assert.equal(close(800).cashDifference,800);
  start(0);assert.equal(close(0).cashDifference,0);
  assert.equal(db.prepare("SELECT count(*) n FROM owner_notices WHERE kind='SHIFT_CLOSE'").get().n,3);
});
test('opt-in policy gates new sales only, including self-login. Receipt lookup precedes the gate',t=>{
  const {db,start,close,pay}=setup(t),admin={...owner,role:'administrator'};
  const policy={action:'policy',required:true,revision:0};
  const view=actor=>shiftStatus(db,1,false,actor).controls;
  assert.equal(view(owner).policy.required,false);
  assert.equal(view(admin).outside,undefined);
  assert.throws(()=>changeShift(db,admin,policy),{statusCode:403});
  assert.equal(changeShift(db,owner,policy).policy.revision,1);
  assert.throws(()=>changeShift(db,owner,policy),{statusCode:409});
  initializeCashControl(db);
  const op=(operation,payload={},requestId='payment_001')=>runMoneyOperation(db,{clubId:1,actorId:7,operation,payload,requestId},()=>{
    pay(operation==='SESSION_CHECKOUT'?-2000:10000);
    return {status:200,body:{success:true}};
  });
  for(const k of ['TOPUP','BAR_SALE','SESSION_EXTEND','BOOKING_GROUP_START','SESSION_BATCH_START','BOOKING_CHECK_IN','CASHIER_SESSION_START'])
    assert.throws(()=>op(k),{statusCode:409,operationNotApplied:true});
  assert.throws(()=>op('BOOKING_CREATE_FREE',{payment:{amount:100}}),{shiftRequired:true});
  assert.throws(()=>op('BOOKING_ONLINE_REVIEW',{action:'approve'}),{shiftRequired:true});
  const login=()=>db.exec("INSERT INTO sessions(id,computer_id,tariff_id,ends_at) VALUES('aaa','pc-a','T','2030-01-01')");
  assert.throws(login,/smenani oching/);
  start(0);login();assert.equal(op('TOPUP').replayed,false);close(10000);
  assert.equal(op('TOPUP').replayed,true);
  assert.equal(op('SESSION_CHECKOUT').replayed,false);
  assert.equal(view(owner).outside.cash,-2000);
  assert.equal(view(owner).outside.n,1);
  assert.equal(view(owner).alerts[0].type,'NO_SHIFT_ALERT');
  changeShift(db,owner,{...policy,revision:1,required:false});
  op('TOPUP',{},'payment_002');
  assert.equal(view(owner).outside.cash,8000);
});

test('expenses and collections change drawer once, never the net sales, even across restarts',t=>{
  const {db,start,close,pay,status}=setup(t);
  start(5000);pay(100000);pay(40000,'CARD');
  const initial=status().shift;
  const body={action:'withdraw',kind:'COLLECTION',requestId:'first_out',shiftId:initial.id,revision:initial.revision,amount:30000,note:'Bank'};
  const save=(delta={})=>changeShift(db,owner,{...body,...delta});
  assert.throws(()=>changeShift(db,{...owner,role:'administrator'},body),{statusCode:403});
  for(const amount of [-1,0,0.5,105001,'10000'])assert.throws(()=>save({amount}),{statusCode:400});
  assert.throws(()=>save({note:' '}),{statusCode:400});
  const id=save().withdrawalId;
  assert.equal(save().withdrawalId,id);
  assert.throws(()=>save({amount:31000}),{statusCode:409});
  assert.throws(()=>save({requestId:'second_out'}),{statusCode:409});
  assert.throws(()=>close(105000,initial),{statusCode:409});
  save({requestId:'second_out',kind:'EXPENSE',revision:status().shift.revision,amount:20000,note:'Elektr'});
  initializeCashControl(db);
  const live=status().shift;
  assert.deepEqual([live.systemCash,live.systemCard,live.expectedCash,live.expenses,live.collected],[100000,40000,55000,20000,30000]);
  assert.equal(close(50000).cashDifference,-5000);
  assert.equal(status().lastClosedShift.cashDifference,-5000);
  assert.equal(save().replayed,true);
  const history=status().controls.history[0];
  assert.deepEqual([history.expected,history.expenses,history.collected,history.difference],[55000,20000,30000,-5000]);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_logs WHERE action_type IN ('COLLECTION','EXPENSE')").get().n,2);
  assert.equal(shiftStatus(db,1,false,owner).controls.withdrawals.length,2);
  start(15000);assert.equal(status().shift.expectedCash,15000);
});

test('outside report paginates by club and Tashkent day, ignores deposit allocation and internal balances',t=>{
  const {db,pay,fund}=setup(t);
  fund(1,'CAPTURE','CARD',20000);
  db.exec("INSERT INTO sessions(id,computer_id,tariff_id,ends_at) VALUES('p1','pc-a','T','2030-01-01')");
  db.exec("INSERT INTO booking_funds(club_id,booking_id,actor_id,kind,channel,amount,created_at,session_id) VALUES(1,1,7,'APPLY','CARD',20000,CURRENT_TIMESTAMP,'p1')");
  db.exec("INSERT INTO transactions(id,amount,payment_type,payment_method,transaction_type,session_id) VALUES('posted',20000,'CARD','CARD','PREPAID','p1')");
  db.exec("INSERT INTO bookings(id,computer_id,start_time,end_time) VALUES(2,1,'2030-01-03','2030-01-04')");
  db.exec("INSERT INTO booking_funds(club_id,booking_id,actor_id,kind,channel,amount,created_at,user_id) VALUES(1,2,7,'CAPTURE','BALANCE',5000,CURRENT_TIMESTAMP,7)");
  for(let i=0;i<50;i++)pay(1000);
  const stamp=Date.parse('2030-03-01T19:00:00Z');
  db.prepare('UPDATE shift_movements SET recorded=?').run(stamp);
  pay(-3000);db.prepare('UPDATE shift_movements SET recorded=? WHERE id=(SELECT max(id) FROM shift_movements)').run(stamp-1);
  const page=outsideReport(db,1,'2030-03-02');
  assert.deepEqual([page.n,page.rows.length,page.cash,page.card],[51,50,50000,20000]);
  assert.equal(outsideReport(db,1,page.date,page.next).rows.length,1);
  assert.equal(outsideReport(db,1,'2030-03-01').cash,-3000);
  assert.equal(outsideReport(db,2,page.date).n,0);
  assert.throws(()=>outsideReport(db,1,'2030-02-30'),{statusCode:400});
  assert.throws(()=>outsideReport(db,1,page.date,-1),{statusCode:400});
});

test('new owner notifications carry amounts but not private expense reasons',async t=>{
  const {db,pay,start,status}=setup(t),chat='87654321',token='fake-test-only';
  process.env.SOFTECH_BOOKING_BOT_TOKEN=token;
  db.prepare('INSERT INTO online_booking_staff(club_id,actor_id,chat,player_key,verified_at) VALUES(1,7,?,?,1)').run(chat,playerKey(22,chat,token));
  pay(500);changeShift(db,owner,{action:'policy',revision:0,required:true});start(20000);
  for(const kind of ['EXPENSE','COLLECTION']){
    const s=status().shift;
    changeShift(db,owner,{action:'withdraw',kind,requestId:'id_'+kind,amount:5000,note:'PRIVATE',revision:s.revision,shiftId:s.id});
  }
  const messages=[];
  for(let i=0;i<5;i++){
    const job=nextOwnerNotice(db);assert.equal(job.data.note,undefined);
    const ack=await sendBookingNotice({id:22,name:'Test'},job,async(_,opt)=>{
      messages.push(JSON.parse(opt.body).text);return {ok:true,json:async()=>({ok:true})};
    });
    assert.ok(ackOwnerNotice(db,ack));
  }
  const text=messages.join(' ');
  for(const word of ['Smenasiz','Majburiy smena','Xarajat','Inkassatsiya'])assert.ok(text.includes(word));
  assert.ok(!text.includes('PRIVATE'));
});
test('deposit captured once, applied next shift, card refund does not reduce drawer',t=>{
  const {start,close,status,fund,pay}=setup(t);
  start(0);fund(1,'CAPTURE','CASH',10000);fund(2,'CAPTURE','CARD',60000);
  assert.equal(close(10000).cashDifference,0);
  start(0);fund(1,'APPLY','CASH',10000);pay(10000);pay(25000);
  fund(2,'REFUND','CARD',60000);
  const {shift,controls}=status();
  assert.equal(shift.expectedCash,25000);assert.equal(shift.systemCard,-60000);
  assert.equal(controls.alerts[0].details.bookingId,2);
  assert.equal(controls.alerts[0].details.cashier,'owner');
});
test('distinct cancellations and early returns in a rolling window, VIP and power outages excluded',t=>{
  const {db,start,status}=setup(t);start(0);
  const now=Date.now();
  function stop(id,amount,minutes,opts={},at=now){
    db.prepare("INSERT INTO sessions(id,computer_id,tariff_id,ends_at) VALUES(?,'pc-a','T','2030-01-01')").run(id);
    watchCheckout(db,1,7,{sessionStatus:'ACTIVE',sessionId:id,computerId:'pc-a',refundAmount:amount,paidBefore:20000,playedMinutes:minutes,...opts},at);
  }
  stop('old',1000,20,{},now-31*60000);
  stop('vip',0,5,{isPostpaid:true});stop('outage',85000,1,{interruptedAt:'date'});
  stop('small',15000,1);
  assert.equal(status().controls.alerts.length,0);
  stop('fast',16000,10);
  assert.equal(status().controls.alerts[0].details.fast,true);
  db.exec("UPDATE sessions SET status='CANCELLED' WHERE id='small'");
  assert.equal(status().controls.alerts.length,1);
  stop('large',50000,40,{paidBefore:100000});
  stop('fourth',2000,15);
  const logs=status().controls.alerts;
  assert.equal(logs.filter(x=>x.type==='REFUND_ALERT').length,2);
  assert.deepEqual(logs.filter(x=>x.type==='STOP_ALERT').map(x=>x.details.count),[3]);
});
test('only verified club owner receives maintenance first, Telegram failure retries and ACK ends delivery',async t=>{
  const {db,start,close,status}=setup(t);
  const token='fake-test-only',chat='87654321',key=playerKey(22,chat,token);
  process.env.SOFTECH_BOOKING_BOT_TOKEN=token;
  start(8000);close(1000);
  assert.equal(trackMaintenance(db,'pc-a','bad'),false);
  for(let i=0;i<2;i++)assert.equal(trackMaintenance(db,'pc-a','a'.repeat(32)),true);
  assert.equal(status().controls.waiting,3);
  assert.equal(nextOwnerNotice(db),undefined);
  db.prepare('INSERT INTO online_booking_staff(club_id,actor_id,chat,player_key) VALUES(1,7,?,?)').run(chat,key);
  assert.equal(nextOwnerNotice(db),undefined);
  db.exec("UPDATE online_booking_staff SET verified_at=1; UPDATE users SET role='administrator' WHERE id=7");
  assert.equal(nextOwnerNotice(db),undefined);
  db.exec("UPDATE users SET role='club_owner' WHERE id=7");
  const now=Date.now(),job=nextOwnerNotice(db,now),club={id:22,name:'Test'};
  assert.equal(job.event,'MAINTENANCE_ON');
  const texts=[];
  const mock=async(url,options)=>{const body=JSON.parse(options.body);assert.equal(body.chat_id,chat);texts.push(body.text);return {ok:true,json:async()=>({ok:true})};};
  assert.equal(await sendBookingNotice({id:23},job,mock),undefined);assert.equal(texts.length,0);
  assert.equal(await sendBookingNotice(club,job,async()=>({ok:false})),undefined);
  const opening=nextOwnerNotice(db,now);
  assert.ok(ackOwnerNotice(db,await sendBookingNotice(club,opening,mock)));
  assert.match(texts.shift(),/ochildi/);
  const shift=nextOwnerNotice(db,now);
  assert.equal(shift.data.note,undefined);
  assert.equal(shift.event,'SHIFT_CLOSE');
  assert.ok(ackOwnerNotice(db,await sendBookingNotice(club,shift,mock)));
  assert.match(texts[0],/Kamomad/);
  assert.equal(nextOwnerNotice(db,now+9999),undefined);
  const retry=nextOwnerNotice(db,now+10000);assert.equal(retry.id,job.id);
  assert.ok(ackOwnerNotice(db,await sendBookingNotice(club,retry,mock)));
  assert.match(texts[1],/PC-01 kompyuterida texnik xizmat rejimi yoqildi/);
  assert.equal(status().controls.waiting,0);assert.equal(nextOwnerNotice(db,now+60000),undefined);
});

test('immediate owner relay even during a poll and with booking disabled, no delivery to replacement chat',async t=>{
  const {db,status}=setup(t);
  const token='fake-test-only',chat='87654321',key=playerKey(22,chat,token);
  process.env.SOFTECH_BOOKING_BOT_TOKEN=token;
  db.prepare('INSERT INTO online_booking_staff(club_id,actor_id,chat,player_key,verified_at) VALUES(1,7,?,?,1)').run(chat,key);
  let unblock,called=0;
  const first=new Promise(done=>unblock=done);
  const agent=new MobileAgent({db,getLicense:()=>({payload:{clubId:22}}),getCloudUrl:()=> 'https://test.invalid',
    isOperational:()=>true,onlineBooking:()=>false,nextBookingAlert:()=>nextOwnerNotice(db),
    acknowledgeBookingAlert:id=>ackOwnerNotice(db,id),
    fetcher:async(_,opts)=>{
      const item=JSON.parse(opts.body).bookingNotice;
      if(!item){await first;return {ok:true,json:async()=>({})};}
      const noticeAck=await sendBookingNotice({id:22,name:'Test'},item,async()=>{
        called++;return {ok:true,json:async()=>({ok:true})};
      });
      return {ok:true,json:async()=>({noticeAck})};
    }});
  const poll=agent.tick();
  trackMaintenance(db,'pc-a','c'.repeat(32));
  agent.requestSoon();unblock();await poll;
  await new Promise(done=>setImmediate(done));
  assert.equal(called,1);assert.equal(status().controls.waiting,0);
  trackMaintenance(db,'pc-b','d'.repeat(32));
  db.prepare("UPDATE online_booking_staff SET chat='3456789',player_key=?").run(playerKey(22,'3456789',token));
  await agent.tick();assert.equal(called,1);
});
