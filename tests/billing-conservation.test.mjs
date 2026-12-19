import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

// End-to-end ledger checks in one disposable database. Every case gets its own
// savepoint so the 100k gate has bounded memory and no dependency on earlier rows.
test('100000 checkouts reconcile the receipt, bar, session, cash and member balance to the som', {timeout:600000}, async()=>{
  fs.mkdirSync('.test-output',{recursive:true});
  const dir=fs.mkdtempSync(path.resolve('.test-output/billing-gate-'));
  for(const f of ['src','schema.sql','package.json'])fs.cpSync(path.join('NetCafeServer',f),path.join(dir,f),{recursive:true});
  process.env.NODE_ENV='test';
  const load=name=>import(pathToFileURL(path.join(dir,'src',name+'.js')));
  const {db,initDatabase}=await load('db');initDatabase();
  const {BarLedgerService}=await load('services/barLedgerService');
  const RealDate=Date,now=Date.now();
  globalThis.Date=class extends RealDate{
    constructor(...args){super(...(args.length?args:[now]));}
    static now(){return now;}
  };
  const iso=ms=>new Date(ms).toISOString();
  let seed=123456;
  const pick=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>5)%n;};
  let i=0;
  try{
    db.exec("UPDATE club_settings SET vip_pricing_mode='CUSTOM',vip_custom_price=18000 WHERE club_id=1");
    db.exec("INSERT INTO computers(id,club_id,name,pc_number,status) VALUES('desk',1,'Desk',501,'ONLINE')");
    const user=db.prepare("SELECT id FROM users WHERE username='gamer1'").get().id;
    const session=db.prepare(`INSERT INTO sessions(id,club_id,computer_id,tariff_id,user_id,started_at,ends_at,paid_amount,total_amount,status,notes,prepaid_rate_plan,postpaid_carried_amount)
      VALUES('bill',1,'desk','trf_standard_1h',?,?,?,?,?,'ACTIVE',?,?,?)`);
    const setBalance=db.prepare('UPDATE users SET balance=? WHERE id=?');
    const getBalance=db.prepare('SELECT balance FROM users WHERE id=?');
    const paid=db.prepare("INSERT INTO transactions(id,club_id,session_id,amount,payment_type,payment_method,transaction_type) VALUES('paid',1,'bill',?,?,?,'PREPAID')");
    const debit=db.prepare("INSERT INTO client_transactions(club_id,user_id,amount,type,payment_method,category,session_id) VALUES(1,?,?,'SESSION_DEDUCT','BALANCE','GAME','bill')");
    const bar=db.prepare("INSERT INTO bar_orders(club_id,order_number,computer_id,session_id,total_amount,payment_status,approval_status) VALUES(1,'bar',501,'bill',?,'PENDING_AT_CHECKOUT','CONFIRMED')");
    const ledger=db.prepare("SELECT COALESCE(sum(amount),0) net,COALESCE(sum(CASE WHEN transaction_type='BAR_SALE' THEN amount ELSE 0 END),0) bar FROM transactions WHERE session_id='bill'");
    const closed=db.prepare("SELECT status,total_amount,paid_amount FROM sessions WHERE id='bill'");
    const barTotal=db.prepare("SELECT coalesce(sum(amount),0) total FROM bar_order_payments WHERE club_id=1");
    db.exec('BEGIN IMMEDIATE');
    for (;i<100000;i++){
      if(i && i%10000===0)console.log(i,'verified');
      const member=i%5===0,vip=i%5===1;
      let a=1+pick(120),b=1+pick(120),rate1=100+pick(400),rate2=100+pick(500);
      if(i%7===0){a=b=60;rate1=10000/60;rate2=15000/60;}
      const minutes=a+b,elapsed=i%13===0?0:i%13===1?minutes*60:i%13===2?a*60:pick(minutes*60+120);
      const from=now-elapsed*1000,until=from+minutes*60000;
      const price=vip?0:Math.round(a*rate1+b*rate2),carry=vip?pick(15000):0;
      // Independent integer seconds, rounding once. The exact same quantities
      // are represented by both historical minute plans and split price plans.
      const usedSeconds=Math.min(minutes*60,elapsed);
      const game=vip?carry+elapsed*5:Math.floor((Math.min(usedSeconds,a*60)*Math.round(rate1*60)+Math.max(0,usedSeconds-a*60)*Math.round(rate2*60)+1800)/3600);
      const unused=price-(vip?0:game);
      const goods=[0,unused,unused+1,Math.max(0,unused-1),pick(40000)][pick(5)];
      const channel=pick(2)?'CARD':'CASH';
      const plan=vip?null:JSON.stringify(i%2?{version:2,segments:[[from,from+a*60000,a*rate1],[from+a*60000,until,b*rate2]]}
        :[...Array(a).fill(rate1),...Array(b).fill(rate2)]);
      db.exec('SAVEPOINT one_bill');
      session.run(member?user:null,iso(from),iso(until),price,price,member?'CLIENT_BALANCE_PREPAID:'+user:vip?'POSTPAID':'hours',plan,carry);
      db.exec("UPDATE computers SET current_session_id='bill' WHERE id='desk'");
      if(member){setBalance.run(500000-price,user);debit.run(user,price);}
      else if(!vip)paid.run(price,channel,channel);
      if(goods)bar.run(goods);
      const transaction={afterCommit:[]};
      const result=BarLedgerService.executeSessionCheckout({target:'bill',clubId:1,paymentMethod:pick(2)?'CASH':'CARD',transaction});
      const row=ledger.get(),s=closed.get();
      assert.equal(result.gameBill,game);
      assert.equal(result.finalBill,game+goods);
      assert.equal(result.amountCollected,member?goods:Math.max(0,game+goods-price));
      assert.equal(result.cashRefund,member?0:Math.max(0,price-game-goods));
      assert.equal(result.refundAmount,member?unused:Math.max(0,price-game-goods));
      assert.equal(result.balanceRefund,member?unused:0);
      assert.equal(row.bar,goods);
      assert.equal(barTotal.get().total,goods);
      assert.equal(row.net,member?goods:game+goods);
      assert.equal(s.status,'COMPLETED');
      assert.equal(s.total_amount,game);
      assert.equal(s.paid_amount,game);
      if(member){
        assert.equal(getBalance.get(user).balance,500000-game);
        assert.equal(result.memberSummary.refundAmount,unused);
      }
      assert.equal(transaction.afterCommit.length,1);
      db.exec('ROLLBACK TO one_bill; RELEASE one_bill');
    }
    db.exec('ROLLBACK');
  }catch(e){e.message='Billing case '+i+' (seed '+seed+'): '+e.message;throw e;}
  finally{globalThis.Date=RealDate;db.close();}
});
