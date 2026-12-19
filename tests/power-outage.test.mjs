import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

async function fixture(){
  fs.mkdirSync('.test-output',{recursive:true});
  const dir=fs.mkdtempSync(path.resolve('.test-output/outage-'));
  for(const file of ['src','schema.sql','package.json'])fs.cpSync(path.join('NetCafeServer',file),path.join(dir,file),{recursive:true});
  process.env.NODE_ENV='test';
  const load=f=>import(pathToFileURL(path.join(dir,'src',f+'.js')));
  const {db,initDatabase}=await load('db');initDatabase();
  const power=await load('services/outageRecovery');
  const {checkoutOnce}=await load('services/sessionPayments');
  const now=Date.now(),boot=now-10000,cutoff=now-3600000;
  const until=step=>new Date(cutoff+step*60000).toISOString();
  db.exec("UPDATE club_settings SET vip_pricing_mode='CUSTOM',vip_custom_price=15000 WHERE club_id=1");
  const member=db.prepare("SELECT id FROM users WHERE username='gamer1'").get().id;
  for(const [index,id] of ['cash','vip','wallet','running'].entries()){
    const vip=id==='vip'||id==='running',wallet=id==='wallet',paid=vip?0:10000;
    db.prepare("INSERT INTO computers(id,club_id,name,pc_number,status) VALUES(?,1,?,?,'OCCUPIED')").run(id,id,301+index);
    db.prepare("INSERT INTO sessions(id,club_id,computer_id,tariff_id,user_id,started_at,ends_at,paid_amount,total_amount,status,notes) VALUES(?,1,?,'trf_standard_1h',?,?,?,?,?,'ACTIVE',?)")
      .run(id+'-sale',id,wallet?member:null,until(-30),until(30),paid,paid,vip?'POSTPAID':wallet?'CLIENT_BALANCE_PREPAID:'+member:'hours');
    db.prepare('UPDATE computers SET current_session_id=? WHERE id=?').run(id+'-sale',id);
    if(id==='cash')db.exec("INSERT INTO transactions(id,club_id,session_id,amount,payment_type) VALUES('first',1,'cash-sale',10000,'CASH')");
    if(wallet)db.prepare("INSERT INTO client_transactions(club_id,user_id,amount,type,payment_method,category,session_id) VALUES(1,?,10000,'SESSION_DEDUCT','BALANCE','GAME','wallet-sale')").run(member);
  }
  db.exec("INSERT INTO bar_orders(club_id,order_number,computer_id,session_id,total_amount,payment_status,approval_status) VALUES(1,'bar',301,'cash-sale',1500,'PENDING_AT_CHECKOUT','CONFIRMED')");
  db.prepare('INSERT INTO cashier_runtime VALUES(1,?,?)').run(cutoff-7200000,cutoff);
  const restart=()=>power.recoverOutage({now,boot,detect:()=>boot+500});
  const get=id=>db.prepare('SELECT * FROM sessions WHERE id=?').get(id+'-sale');
  const pay=id=>checkoutOnce({target:id+'-sale',clubId:1,actor:{id:5},data:{paymentMethod:'CASH',requestId:'receipt-'+id}});
  const balance=()=>db.prepare('SELECT balance FROM users WHERE id=?').get(member).balance;
  return {db,load,power,restart,now,boot,cutoff,get,pay,balance};
}

test('one hour blackout: cutoff at last checkpoint, VIP due, prepaid change after goods, balance once, server-only desk continues',async()=>{
  const {db,power,restart,now,cutoff,get,pay,balance}=await fixture();
  try{
    const before=balance(),closed=restart();
    assert.equal(closed.length,4);
    assert.equal(get('cash').status,'COMPLETED');
    assert.equal(Date.parse(get('vip').ends_at),cutoff);
    assert.equal(get('vip').total_amount,7500);
    assert.equal(get('cash').total_amount,5000);
    assert.equal(balance(),before);
    assert.equal(db.prepare('SELECT count(*) n FROM transactions').get().n,1);
    assert.deepEqual(restart(),[]);
    assert.throws(()=>pay('cash'),/Amallar/);
    const entries=db.prepare("SELECT id,details FROM audit_logs WHERE action_type='SESSION_INTERRUPTED'").all().map(r=>({id:r.id,...JSON.parse(r.details)}));
    assert.equal(entries.length,4);
    const cash=entries.find(r=>r.computerId==='cash');
    assert.equal(cash.refundDue,3500);
    assert.equal(entries.find(r=>r.computerId==='vip').amountDue,7500);
    assert.equal(entries.find(r=>r.computerId==='wallet').balanceRefund,5000);
    assert.equal(power.reconcileDeskPower('running',{},null,now),'WAITING');
    assert.equal(power.reconcileDeskPower('running',{uptimeSeconds:7200},null,now),'RESUMED');
    assert.equal(get('running').status,'ACTIVE');
    assert.equal(db.prepare("SELECT current_session_id id FROM computers WHERE id='running'").get().id,'running-sale');
    assert.equal(power.reconcileDeskPower('wallet',{uptimeSeconds:15},null,now),'REBOOTED');
    assert.equal(power.reconcileDeskPower('wallet',{uptimeSeconds:20},null,now),null);
    assert.equal(balance(),before+5000);
    assert.equal(power.reconcileDeskPower('vip',{uptimeSeconds:3},null,now),'REBOOTED');
    assert.equal(db.prepare('SELECT count(*) n FROM transactions').get().n,1);
    assert.throws(()=>power.confirmOutage(2,'cash-sale',cash.id,5));
    power.confirmOutage(1,'cash-sale',cash.id,5);
    power.confirmOutage(1,'cash-sale',cash.id,5);
    assert.equal(pay('vip').body.amountCollected,7500);
    assert.equal(pay('cash').body.cashRefund,3500);
    assert.equal(pay('cash').replayed,true);
    assert.equal(pay('vip').replayed,true);
    assert.equal(db.prepare('SELECT sum(amount) n FROM transactions').get().n,14000);
    assert.equal(db.prepare('SELECT count(*) n FROM bar_order_payments').get().n,1);
    assert.equal(db.prepare('SELECT count(*) n FROM session_interruptions WHERE settled_at IS NULL').get().n,0);
  }finally{db.close();}
});

test('network loss, ordinary restart, stale Windows events and client-only restart cannot end sessions',async()=>{
  const {db,power,now,boot,cutoff,get}=await fixture();
  try{
    const event='<Event><System><Provider Name="Microsoft-Windows-Kernel-Power"/><EventID>41</EventID><TimeCreated SystemTime="'+new Date(boot).toISOString()+'"/></System></Event>';
    assert.equal(power.unexpectedBootTime(event),boot);
    assert.ok(Number.isNaN(power.unexpectedBootTime(event.replace('41</EventID>','42</EventID>'))));
    assert.equal(power.outageCutoff({boot_ms:cutoff-3600000,alive_ms:cutoff},boot,boot-600000,now),null);
    assert.deepEqual(power.recoverOutage({now,boot,detect:()=>NaN}),[]);
    assert.deepEqual(power.recoverOutage({now:now+10000,boot,detect:()=>boot}),[]);
    assert.equal(power.reconcileDeskPower('cash',{uptimeSeconds:2},null,now),null);
    assert.equal(get('cash').status,'ACTIVE');
    assert.equal(get('vip').status,'ACTIVE');
  }finally{db.close();}
});

test('real HELLO and heartbeat routing restore only a surviving desk and never send a power-off',async()=>{
  const {db,restart,get,load}=await fixture();
  try{
    restart();
    const {ClientManager:C}=await load('services/clientManager');
    const {ProtocolDispatcher:P}=await load('handlers/protocolDispatcher');
    const {outageAuditDetails}=await load('services/auditService');
    const logs=()=>db.prepare("SELECT * FROM audit_logs WHERE action_type='SESSION_INTERRUPTED'").all()
      .map(r=>outageAuditDetails(r,JSON.parse(r.details)));
    assert.equal(logs().filter(l=>l.outageState==='WAITING').length,4);
    const sent=[];
    C.send=(id,cmd,data)=>sent.push({id,cmd,data});C.broadcast=()=>{};
    for(const pc of ['vip','running'])C.clients.set(pc,{macAddress:null});
    const config={zoneName:'Test',pricePerHour:15000};
    const payload={sessionSyncVersion:1,activeSessionId:null};
    P.syncSession('vip',config,payload);
    assert.equal(sent.length,0);
    db.exec("UPDATE club_settings SET vip_custom_price=21000 WHERE club_id=1");
    P.syncSession('vip',config,{...payload,uptimeSeconds:12},true);
    assert.equal(get('vip').total_amount,7500);
    assert.equal(get('vip').status,'COMPLETED');
    P.syncSession('running',config,{...payload,activeSessionId:'running-sale'});
    assert.equal(get('running').status,'ACTIVE');
    assert.deepEqual(sent.map(m=>[m.id,m.cmd]),[['running','START_SESSION']]);
    assert.equal(logs().find(l=>l.computerId==='running').outageState,'RESUMED');
    assert.equal(logs().find(l=>l.computerId==='vip').paymentPending,true);
  }finally{db.close();}
});

test('one damaged prepaid tariff cannot prevent recovery of other PCs or force a zero receipt',async()=>{
  const {db,restart,get,power,now}=await fixture();
  try{
    db.exec("UPDATE sessions SET prepaid_rate_plan='[null]' WHERE id='cash-sale'");
    const records=restart();
    assert.equal(records.find(d=>d.computerId==='cash').needsReview,true);
    assert.equal(get('vip').total_amount,7500);
    assert.throws(()=>power.reconcileDeskPower('cash',{uptimeSeconds:4},null,now),{code:'INVALID_PRICE_PLAN'});
    assert.equal(db.prepare("SELECT outcome FROM outage_checks WHERE computer_id='cash'").get().outcome,'WAITING');
    assert.equal(db.prepare("SELECT count(*) n FROM transactions WHERE session_id='cash-sale'").get().n,1);
  }finally{db.close();}
});
