// NULL is the grandfathered contract. Never infer a plan from a rate, PC count or club number.
export const TRIAL_DAYS = 14;
export const plans = {
  STANDARD: { name: 'Standard', price: 20000 },
  BUSINESS: { name: 'Business', price: 30000 }
};
export const terms = [
  { months: 1, days: 30, discount: 0 }, { months: 3, days: 90, discount: 5 },
  { months: 6, days: 180, discount: 10 }, { months: 12, days: 365, discount: 15 }
];
const invalid = message => { throw Object.assign(Error(message), {statusCode: 400}); };
export function businessAccess(club) {
  return club.subscription_plan == null || ['TRIAL','BUSINESS'].includes(club.subscription_plan);
}
export function requireBusiness(club) {
  if (!businessAccess(club)) throw Object.assign(Error('Bu xizmat Business tarifida mavjud.'), {statusCode:403});
}
export function perpetual(club) {
  return Date.parse(club.license_expires_at) >= Date.parse('9999-12-31T00:00:00Z');
}
export function validateSeatChange(input){
  const {seats,previousSeats}=input;
  if(![seats,previousSeats].every(n=>Number.isSafeInteger(n)&&n>0&&n<=10000))
    invalid('Klient PC sonini 1 dan 10 000 gacha kiriting.');
  return {seats,previousSeats};
}
export function recurringFee(club,base,last,now=Date.now()){
  if(!['ACTIVE','TRIAL','OFFLINE'].includes(club.status)||!(Date.parse(club.license_expires_at)>now))return 0;
  if(club.subscription_plan==='TRIAL'||perpetual(club))return 0;
  return club.subscription_plan&&last?.months_added>0?Number(last.amount)/last.months_added:base;
}
export function quote(plan, seats, months) {
  const term = terms.find(t=>t.months===months);
  if (!Object.hasOwn(plans,plan) || !term || !Number.isSafeInteger(seats) || seats<1 || seats>10000)
    invalid('Tarif, PC soni yoki muddat yaroqsiz.');
  const price = plans[plan].price;
  const gross = price * seats * months;
  return {plan,seats,price,...term,gross,amount:gross*(100-term.discount)/100};
}
export function offers(club, now=Date.now()) {
  if (club.subscription_plan == null || perpetual(club) || !['ACTIVE','TRIAL','OFFLINE','SUSPENDED_PAYMENT'].includes(club.status)) return [];
  return Object.keys(plans).filter(plan => club.subscription_plan==='TRIAL' || club.subscription_plan===plan || Date.parse(club.license_expires_at)<=now)
    .map(plan=>({...plans[plan],plan,terms:terms.map(t=>quote(plan,club.total_workstations,t.months))}));
}
export function checkPayment(club,p) {
  if (perpetual(club) || ['BLOCKED','SUSPENDED','PENDING'].includes(club.status)) invalid('Klub holatini tekshiring. To‘lov qabul qilinmadi.');
  if (club.subscription_plan == null) {
    if (p.plan!=null) invalid('Eski klubning shartlari saqlanadi.');
    return null;
  }
  const term=offers(club).find(o=>o.plan===p.plan)?.terms.find(t=>t.months===p.months);
  if (!term || term.amount!==p.amount || term.seats!==p.seats || Date.parse(club.license_expires_at)!==Date.parse(p.expectedExpiry))
    invalid('Tarif, summa yoki muddat o‘zgardi. Sahifani yangilang.');
  return term;
}
export function billingDetails(club, payments) {
  const history=payments.map(p=>({
    id:p.id,amount:Number(p.amount),method:p.payment_method,date:p.created_at,
    months:p.months_added,from:p.previous_expiry_date,to:p.new_expiry_date,
    plan:p.subscription_plan,seats:p.licensed_pcs,discount:p.discount_percent,days:p.term_days
  }));
  return { plan:club.subscription_plan??null,offers:offers(club),history,
    totalPaid:history.reduce((sum,p)=>sum+p.amount,0),lastPayment:history.at(-1)??null };
}
