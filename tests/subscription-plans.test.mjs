import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {businessAccess,checkPayment,offers,quote,requireBusiness} from '../src/services/subscriptionPlans.js';
import {signClubLicense} from '../src/services/cloudActivationService.js';
import {verifyTelemetryLicense} from '../src/services/telemetryAuth.js';
import {openClubs} from '../src/services/playerDirectory.js';
import {MobileRelay} from '../src/services/mobileRelay.js';
import {sendBookingNotice} from '../src/services/bookingNotice.js';

const day=86400000,expiry=new Date(Date.now()+14*day).toISOString();
const common={name:'Test',status:'ACTIVE',total_workstations:20,license_expires_at:expiry};
test('licensed seats only, terms, no launch promotion, no Premium or invalid durations',()=>{
  for(const [months,days,standard,business] of [[1,30,400000,600000],[3,90,1140000,1710000],[6,180,2160000,3240000],[12,365,4080000,6120000]]){
    for(const [plan,total] of [['STANDARD',standard],['BUSINESS',business]]){
      const term=quote(plan,20,months);
      assert.equal(term.days,days);assert.equal(term.amount,total);
      assert.equal(checkPayment({...common,subscription_plan:'TRIAL',online_pcs:0},{plan,amount:total,months,seats:20,expectedExpiry:expiry}).amount,total);
    }
  }
  for(const [p,n,m] of [['PREMIUM',20,1],['STANDARD',20,2],['BUSINESS',0,1],['BUSINESS',1.2,1],['BUSINESS',10001,1]])assert.throws(()=>quote(p,n,m));
});
test('legacy and perpetual terms stay intact, plan is authenticated and bans take priority',()=>{
  const old={...common,id:22,license_expires_at:'9999-12-31T00:00:00Z'};
  assert.deepEqual(offers(old),[]);assert.throws(()=>checkPayment(old,{}));
  assert.throws(()=>checkPayment({...common,status:'BLOCKED'},{}));
  assert.throws(()=>checkPayment(common,{plan:'STANDARD'}));
  for(const plan of [null,'TRIAL','STANDARD','BUSINESS']){
    const club={...common,subscription_plan:plan,id:9};
    assert.equal(businessAccess(club),plan!=='STANDARD');
    const proof=signClubLicense(club,'HWID-TEST-123');
    assert.equal(verifyTelemetryLicense(proof).subscriptionPlan,plan??undefined);
    proof.payload.subscriptionPlan='INVALID';assert.equal(verifyTelemetryLicense(proof),null);
  }
  assert.throws(()=>requireBusiness({...common,subscription_plan:'STANDARD'}),e=>e.statusCode===403);
});
test('Standard is absent from booking list and cannot use direct relay or deliver owner alerts',async()=>{
  const clubs=[null,'TRIAL','STANDARD','BUSINESS'].map((subscription_plan,i)=>({...common,subscription_plan,id:i+1}));
  const agents=clubs.map(c=>({club_id:c.id,public_key:{onlineBooking:true},last_seen:new Date().toISOString()}));
  const relay={db:{prepare:q=>({all:()=>q.includes('mobile_agents')?agents:clubs})}};
  assert.deepEqual((await openClubs(relay)).clubs.map(c=>c.id),[1,2,4]);
  const fake={club:async()=>clubs[2],db:{prepare:()=>({get:()=>agents[2]})}};
  await assert.rejects(()=>MobileRelay.prototype.connection.call(fake,3),e=>e.statusCode===403);
  const before=process.env.SOFTECH_BOOKING_BOT_TOKEN;
  try{
    process.env.SOFTECH_BOOKING_BOT_TOKEN='test-only';
    let called=false;
    assert.equal(await sendBookingNotice(clubs[2],{kind:'owner',id:'owner-1',chat:'123'},()=>{called=true;}),'owner-1');
    assert.equal(called,false);
  }finally{if(before===undefined)delete process.env.SOFTECH_BOOKING_BOT_TOKEN;else process.env.SOFTECH_BOOKING_BOT_TOKEN=before;}
});
test('SQLite trial, payment, stale quote and duplicate protection, expired plan change, payment history',async()=>{
  process.env.SOFTECH_CLOUD_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'softech-plans-'));
  process.env.SUPERADMIN_INITIAL_PASSWORD='test-only-password-sandbox';
  process.env.SUPERADMIN_INITIAL_PIN='7283';
  const {db,initDatabase}=await import('../src/db/connection.js');
  initDatabase();
  try{
    const {TelemetryService}=await import('../src/db/telemetryService.js');
    const {BillingService}=await import('../src/services/billingService.js');
    const c=TelemetryService.registerClub({name:'Test Club',totalWorkstations:20,licenseDays:500});
    assert.equal(c.subscription_plan,'TRIAL');
    assert.equal(Math.ceil((Date.parse(c.license_expires_at)-Date.now())/day),14);
    assert.equal(BillingService.calculateMonthlyFee(c).monthlyFee,0);
    const p={plan:'STANDARD',seats:20,amount:4080000,monthsAdded:12,expectedExpiry:c.license_expires_at,paymentMethod:'BANK_TRANSFER',requestId:randomUUID()};
    const pay=body=>BillingService.recordPayment(c.id,body);
    const seats=(previousSeats,seats)=>BillingService.updateTariff(c.id,{action:'TRIAL_SEATS',previousSeats,seats});
    seats(20,25);assert.throws(()=>seats(20,30));assert.throws(()=>pay(p));seats(25,20);
    for(const diff of [{amount:100},{seats:1,amount:204000},{plan:'BUSINESS'},{plan:null,seats:null,expectedExpiry:null}])assert.throws(()=>pay({...p,...diff}));
    const paid=pay(p);
    assert.equal(Date.parse(paid.newExpiryDate)-Date.parse(c.license_expires_at),365*day);
    assert.equal(pay(p).paymentId,paid.paymentId);
    assert.equal(BillingService.getBillingSummary().mrr,340000);
    assert.throws(()=>seats(20,21));
    assert.throws(()=>pay({...p,requestId:randomUUID()}));
    assert.throws(()=>BillingService.updateTariff(c.id,{tariffType:'PER_PC',pricePerPc:1,fixedPrice:1}));
    const next={...p,plan:'BUSINESS',amount:6120000,requestId:randomUUID(),expectedExpiry:paid.newExpiryDate};
    assert.throws(()=>pay(next));
    next.expectedExpiry=new Date(Date.now()-day).toISOString();
    db.prepare('UPDATE clubs SET license_expires_at=? WHERE id=?').run(next.expectedExpiry,c.id);
    const before=Date.now();
    const renewed=pay(next);
    assert.ok(Date.parse(renewed.newExpiryDate)>=before+365*day);
    const info=BillingService.getAllClubsWithBilling().find(r=>r.id===c.id);
    assert.equal(info.totalPaid,10200000);assert.equal(info.history.length,2);
    assert.equal(info.lastPayment.plan,'BUSINESS');assert.equal(info.lastPayment.days,365);
    assert.equal(info.tariff.monthlyFee,600000);
  }finally{db.close();}
});
