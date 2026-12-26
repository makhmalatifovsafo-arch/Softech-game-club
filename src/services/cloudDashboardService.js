import {billingDetails,perpetual,plans,quote,recurringFee,validateSeatChange} from './subscriptionPlans.js';
import {mergeFinancialReports,cloudFinancialReports,platformAnalytics,platformPeriod} from './financialTelemetry.js';
import { formatClubInspector } from './clubInspector.js';
﻿const failure=(message,statusCode=503)=>Object.assign(new Error(message),{statusCode});
export function monthlyFee(club){
 if(perpetual(club)||club.subscription_plan==='TRIAL')return {tariffType:'PER_PC',monthlyFee:0,description:perpetual(club)?'Muddatsiz':'14 kun sinov',pricePerPc:0,totalPcs:club.total_workstations};
 const type=['FIXED','FIXED_MONTHLY'].includes(club.tariff_type)?'FIXED':'PER_PC';
 const price=plans[club.subscription_plan]?.price??Number(club.tariff_price_per_pc??20000),fixed=Number(club.tariff_fixed_price??500000),count=Number(club.total_workstations??0);
 return {tariffType:type,monthlyFee:type==='FIXED'?fixed:count*price,description:type==='FIXED'?`${fixed} UZS / oy`:`${count} PC × ${price} UZS`,pricePerPc:price,totalPcs:count};
}
export function licenseStatus(club){
 const days=Math.ceil((Date.parse(club.license_expires_at)-Date.now())/86400000);
 const blocked=['BLOCKED','SUSPENDED','SUSPENDED_PAYMENT','PENDING'].includes(club.status);
 const code=blocked||!Number.isFinite(days)||days<=0?'RED':days<=3?'YELLOW':'GREEN';
 return {code,daysLeft:Number.isFinite(days)?days:0,label:blocked?'Bloklangan':code==='RED'?'Muddati tugagan':`${days} kun qoldi`,badgeClass:code==='RED'?'text-rose-400':code==='YELLOW'?'text-amber-400':'text-emerald-400'};
}
export function validatePayment(input){
 const amount=Number(input.amount),months=Number(input.monthsAdded??1),clubId=Number(input.clubId),method=String(input.paymentMethod??'CLICK').toUpperCase();
 if(!Number.isSafeInteger(clubId)||clubId<1||!Number.isFinite(amount)||amount<=0||amount>1e12||!Number.isInteger(months)||months<1||months>36||!['CASH','CLICK','PAYME','BANK_TRANSFER'].includes(method))throw failure('Klub, summa, to‘lov turi yoki oylar soni noto‘g‘ri.',400);
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.requestId??''))throw failure('Takror to‘lovdan himoya uchun requestId talab qilinadi.',400);
 const plan=input.plan??null,seats=input.seats??null,expectedExpiry=input.expectedExpiry??null;
 if(plan!==null){
   if(typeof plan!=='string'||quote(plan,seats,months).amount!==amount||!Number.isFinite(Date.parse(expectedExpiry)))throw failure('Tarif narxi yoki muddat mos emas.',400);
 }else if(seats!=null||expectedExpiry!=null)throw failure('Tarifni tanlang.',400);
 return {plan,seats,expectedExpiry,clubId,amount:Math.round(amount*100)/100,months,method,requestId:input.requestId,notes:String(input.notes??'').slice(0,2000)};
}
export class CloudDashboardService {
 constructor(client){if(!client)throw failure('Supabase service role sozlanmagan.');this.client=client;}
 async rows(table,filter){
  const rows=[];for(let from=0;;from+=1000){let query=this.client.from(table).select('*').order('id',{ascending:true}).range(from,from+999);if(filter)query=filter(query);const r=await query;if(r.error)throw failure(table+' ma’lumotlarini o‘qib bo‘lmadi.');rows.push(...(r.data||[]));if(!r.data||r.data.length<1000)return rows;}
 }
 async billing(now=new Date()){
  const [clubs,payments]=await Promise.all([this.rows('clubs'),this.rows('subscription_payments')]);
  const localMonth=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit'});
  const month=localMonth.format(now),byClub=new Map();
  const current=payments.filter(p=>{
   const id=Number(p.club_id);
   if(!byClub.has(id))byClub.set(id,[]);
   byClub.get(id).push(p);
   const stamp=Date.parse(p.created_at);
   return Number.isFinite(stamp)&&localMonth.format(stamp)===month;
  });
  const list=clubs.map(c=>{const fee=monthlyFee(c);return {id:c.id,name:c.name,slug:c.slug,ownerName:c.owner_name,ownerPhone:c.owner_phone,city:c.city,status:c.status,onlinePcs:Date.parse(c.last_heartbeat_at||c.last_heartbeat)>Date.now()-90000?Number(c.online_pcs??0):null,totalWorkstations:c.total_workstations,licenseExpiresAt:c.license_expires_at,tariff:{type:fee.tariffType,pricePerPc:fee.pricePerPc,fixedPrice:Number(c.tariff_fixed_price??500000),monthlyFee:fee.monthlyFee,description:fee.description},licenseStatus:licenseStatus(c),...billingDetails(c,byClub.get(Number(c.id))||[])};});
  const summary={totalClubs:clubs.length,mrr:clubs.reduce((n,c,i)=>n+recurringFee(c,list[i].tariff.monthlyFee,byClub.get(Number(c.id))?.at(-1),+now),0),currentMonthCollected:current.reduce((n,p)=>n+Number(p.amount),0),currentMonthPaymentsCount:current.length,statusCounts:{green:0,yellow:0,red:0},recentPayments:payments.slice(-10).reverse().map(p=>({...p,club_name:clubs.find(c=>Number(c.id)===Number(p.club_id))?.name??'Klub'}))};
  for(const c of list)summary.statusCounts[c.licenseStatus.code.toLowerCase()]++;
  return {summary,clubs:list};
 }
 async tariff(id,input){
  if(input.action==='TRIAL_SEATS'){
    const {seats,previousSeats}=validateSeatChange(input);
    const result=await this.client.from('clubs').update({total_workstations:seats,updated_at:new Date().toISOString()})
      .eq('id',id).eq('subscription_plan','TRIAL').eq('total_workstations',previousSeats)
      .in('status',['ACTIVE','TRIAL','OFFLINE','SUSPENDED_PAYMENT']).select('id').maybeSingle();
    if(result.error)throw failure('PC soni saqlanmadi.');
    if(!result.data)throw failure('Faqat to‘lovdan oldin PC sonini tuzatish mumkin. Sahifani yangilang.',409);
    return {success:true,clubId:id,seats};
  }
  const type=String(input.tariffType).toUpperCase(),price=Number(input.pricePerPc),fixed=Number(input.fixedPrice);
  if(!['PER_PC','FIXED','FIXED_MONTHLY'].includes(type)||![price,fixed].every(v=>Number.isFinite(v)&&v>=0&&v<=1e12))throw failure('Tarif va narxlarni to‘g‘ri kiriting.',400);
  const r=await this.client.from('clubs').update({tariff_type:type==='PER_PC'?'PER_PC':'FIXED_MONTHLY',tariff_price_per_pc:price,tariff_fixed_price:fixed,updated_at:new Date().toISOString()}).eq('id',id).is('subscription_plan',null).select('id').maybeSingle();
  if(r.error)throw failure('Tarif saqlanmadi.');if(!r.data)throw failure('Klub topilmadi yoki tarif faqat to‘lov orqali belgilanadi.',409);
  return {success:true,clubId:id,tariffType:type,pricePerPc:price,fixedPrice:fixed};
 }
 async payment(input,username){
  const p=validatePayment(input);
  const r=await this.client.rpc('softech_record_subscription_payment',{p_club_id:p.clubId,p_amount:p.amount,p_method:p.method,p_months:p.months,p_notes:p.notes,p_recorded_by:username,p_request_id:p.requestId,p_plan:p.plan,p_seats:p.seats,p_expected_expiry:p.expectedExpiry});
  if(r.error)throw failure(r.error.code==='PGRST202'?'Obuna to‘lovlari uchun 20261230_subscription_plans.sql migratsiyasini bajaring.':'To‘lov saqlanmadi: '+r.error.message,r.error.code==='22023'?400:503);
  return r.data;
 }
 async inspector(id){
  const clubs=await this.rows('clubs',q=>q.eq('id',id));if(!clubs[0])throw failure('Klub topilmadi.',404);
  const date=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Tashkent'});
  const [metrics,pcs]=await Promise.all([this.rows('club_metrics',q=>q.eq('club_id',id).eq('record_date',date)),this.rows('club_workstations_cache',q=>q.eq('club_id',id))]);
  const reports=await cloudFinancialReports(this.client,date,date,id);
  return {success:true,...formatClubInspector(clubs[0],mergeFinancialReports(metrics,reports)[0]||{},pcs)};
 }
 async fleet(id){
  const clubs=await this.rows('clubs',q=>q.eq('id',id));if(!clubs[0])throw failure('Klub topilmadi.',404);
  const pcs=await this.rows('club_workstations_cache',q=>q.eq('club_id',id));
  return {success:true,serverVersion:clubs[0].server_version||null,workstations:formatClubInspector(clubs[0],{},pcs).workstations};
 }
 async dailyMetrics(date){
  const [metrics,reports]=await Promise.all([this.rows('club_metrics',q=>q.eq('record_date',date)),cloudFinancialReports(this.client,date,date)]);
  return mergeFinancialReports(metrics,reports);
 }
 async analytics(input=30){
  const {start,end,days}=platformPeriod(input);
  const [clubs,metrics,reports]=await Promise.all([this.rows('clubs'),
    this.rows('club_metrics',q=>q.gte('record_date',start).lte('record_date',end)),
    cloudFinancialReports(this.client,start,end)]);
  return platformAnalytics(clubs,mergeFinancialReports(metrics,reports),days);
 }
}
