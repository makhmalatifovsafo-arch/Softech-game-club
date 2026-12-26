import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {copyCashierFiles} from './cashier-fixture-files.mjs';
import {combineDailyReports,MobileDashboard} from '../src/services/mobileDashboard.js';
import {reportInsights} from '../public/mobile/report-view.js';

test('cashier and mobile agree on mixed payments, balance, refund on a later day and product count',async()=>{
 fs.mkdirSync('.test-output',{recursive:true});
 const root=fs.mkdtempSync(path.resolve('.test-output/mobile-ledger-'));
 copyCashierFiles(root,'src',true);
 process.env.NODE_ENV='test';
 const load=name=>import(pathToFileURL(path.join(root,'src',name+'.js')));
 const {db,initDatabase}=await load('db');initDatabase();
 const {BarLedgerService}=await load('services/barLedgerService');
 const {MobileSnapshotSync}=await load('services/mobileSnapshotSync');
 const from='2025-03-19',to='2025-03-20';
 try{
  new MobileSnapshotSync({db});
  db.exec(`
   INSERT INTO computers(id,club_id,name,pc_number,status) VALUES('desk',1,'PC-920',920,'ONLINE');
   INSERT INTO sessions(id,club_id,computer_id,tariff_id,started_at,ends_at,paid_amount,total_amount,status,notes)
   VALUES('late',1,'desk','trf_standard_1h','2025-03-19 11:00','2025-03-20 11:00',20000,7000,'COMPLETED','test');
   INSERT INTO transactions(id,club_id,session_id,amount,payment_type,transaction_type,notes,created_at) VALUES
   ('prepaid',1,'late',20000,'CASH','PREPAID','PC-920','2025-03-19 11:00'),
   ('refund',1,'late',-13000,'CASH',NULL,'REFUND','2025-03-20 11:00'),
   ('sale-a',1,NULL,8000,'CASH',NULL,'BAR_SALE','2025-03-20 11:00'),
   ('sale-b',1,NULL,17000,'CARD',NULL,'BAR_SALE','2025-03-20 11:00'),
   ('topup',1,NULL,50000,'CARD',NULL,'CLIENT_TOPUP:Test','2025-03-20 11:00');
   INSERT INTO bar_orders(id,club_id,order_number,total_amount,payment_method,payment_status,approval_status,created_at) VALUES
   (451,1,'split',25000,'ON_PC_SESSION','PENDING_AT_CHECKOUT','CONFIRMED','2025-03-19 10:00'),
   (452,1,'account',5000,'CLIENT_BALANCE','PAID','CONFIRMED','2025-03-20 10:00');
   INSERT INTO bar_order_items(order_id,bar_item_id,item_name,quantity,unit_price,total_price,buy_price) VALUES
   (451,1,'Cola',1,25000,25000,9000),(452,2,'Suv',1,5000,5000,2000);
   UPDATE bar_orders SET payment_status='PAID',paid_at='2025-03-20 11:00' WHERE id=451;
   INSERT INTO bar_order_payments(order_id,club_id,payment_method,amount) VALUES(451,1,'CASH',8000),(451,1,'CARD',17000);
  `);
  assert.equal(db.prepare('SELECT day FROM mobile_report_refresh').get().day,from);
  const read=(a,b)=>BarLedgerService.getDailyFinancialReport({clubId:1,fromDate:a,toDate:b});
  const desk=read(from,to);
  const days=[from,to].map(d=>({...read(d,d),filter:{from:d,to:d}}));
  const phone=combineDailyReports(days,from,to);
  assert.equal(phone.breakdown.total,82000);
  assert.equal(phone.breakdown.cash,15000);
  assert.equal(phone.breakdown.card,67000);
  assert.equal(phone.breakdown.gameReceipts,7000);
  assert.equal(phone.breakdown.barBalance,5000);
  assert.equal(phone.summary.barProfit,19000);
  assert.deepEqual(phone.summary,desk.summary);
  const sorted=b=>({...b,rows:[...b.rows].sort((a,b)=>a.id.localeCompare(b.id))});
  assert.deepEqual(sorted(phone.breakdown),sorted(desk.breakdown));
  assert.deepEqual(phone.products.find(p=>p.name==='Cola'),{name:'Cola',quantity:1,sales:25000});
  assert.throws(()=>combineDailyReports([days[0],days[0]],from,to),e=>e.statusCode===409);
  const malformed=structuredClone(days);
  delete malformed[0].breakdown.receipts;
  assert.throws(()=>combineDailyReports(malformed,from,to),e=>e.statusCode===409);
  days[0].breakdown.total++;
  assert.throws(()=>combineDailyReports(days,from,to),e=>e.statusCode===409);
 }finally{db.close();}
});
test('card deposits and refunds stay separate from receipts, balances are not added across dates',()=>{
 const dates=['2025-05-02','2025-05-03'];
 const input=dates.map((d,i)=>({filter:{from:d,to:d},breakdown:{cash:0,card:0,total:0,rows:[],
  bookingDeposits:{cashCaptured:0,cashRefunded:0,cardCaptured:i?0:25000,cardRefunded:i?10000:0,cardHeld:i?15000:25000,cardRefundPending:i?5000:0}}}));
 const r=combineDailyReports(input.reverse(),...dates);
 const d=r.breakdown.bookingDeposits;
 assert.equal(r.breakdown.total,0);
 assert.deepEqual([d.cardCaptured,d.cardRefunded,d.cardHeld,d.cardRefundPending],[25000,10000,15000,5000]);
 const view=reportInsights(r,{esc:String,money:String});
 assert.match(view,/25000/);assert.match(view,/10000/);
 const revised=input.map(r=>({...r,capturedAt:r.filter.from===dates[0]?'2025-05-04T11:30Z':'2025-05-04T10:40Z'}));
 assert.equal(combineDailyReports(revised,...dates).breakdown.bookingDeposits.cardHeld,25000);
});
test('summary and detailed dashboard returns agree, stale report is not live even if the PC is online',async()=>{
 const date='2026-04-03',old=new Date(Date.now()-600000).toISOString();
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(':memory:');
 try{
  const service=new MobileDashboard({db});
  service.sessionInfo=async()=>({});
  const insert=db.prepare('INSERT INTO mobile_dashboard_data(club_id,data_key,payload,captured_at) VALUES (1,?,?,?)');
  insert.run('metadata',JSON.stringify({serverDate:date}),new Date().toISOString());
  insert.run('report:'+date,JSON.stringify({accountingVersion:2,filter:{from:date,to:date},breakdown:{total:20000,cash:20000,card:0,receipts:{GAME:{CASH:20000}},rows:Array.from({length:850},(_,i)=>({id:i,category:'GAME',description:'Payment',amount:1}))}}),old);
  const read=extra=>service.read({role:'manager'},{id:1},new URL('https://test/?resource=reports'+extra));
  const summary=await read('&view=summary'),full=await read('');
  assert.equal(summary.meta.serverOnline,true);assert.equal(summary.meta.snapshotFresh,false);
  assert.equal(summary.data.detailCount,850);assert.equal(summary.data.breakdown.rows.length,0);
  assert.equal(full.data.breakdown.rows.length,850);
  assert.equal(full.data.breakdown.total,summary.data.breakdown.total);
  const week=await read('&period=7&from=2026-03-27&to=2026-04-02');
  assert.deepEqual(week.data.filter,{from:'2026-03-28',to:date});
  assert.equal(week.meta.missingDates.length,6);
  assert.deepEqual((await read('&period=month')).data.filter,{from:'2026-04-01',to:date});
  assert.ok(JSON.stringify(summary).length<JSON.stringify(full).length/10);
 }finally{db.close();}
});
