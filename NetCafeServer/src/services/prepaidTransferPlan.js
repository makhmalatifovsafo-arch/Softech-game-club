import { loadRateSchedule, calculateMinuteCost, resolveZoneIdForComputer } from './pricingEngine.js';

// Freeze refund prices for the converted remaining time, including partial minutes.
export function frozenPriceSegments(pcId, clubId, start, end) {
  const zone=resolveZoneIdForComputer(pcId,clubId),segments=[];
  const until=Date.parse(end);
  const schedule=loadRateSchedule(clubId,zone);
  for(let cursor=Date.parse(start);cursor<until;) {
    const next=Math.min(until,(Math.floor(cursor/60000)+1)*60000);
    segments.push([cursor,next,calculateMinuteCost(new Date(cursor),false,clubId,zone,(next-cursor)/60000,schedule)]);
    cursor=next;
  }
  return {version:2,segments};
}

// Only sessions sold before rate plans existed may use proportional pricing.
// A damaged saved tariff must not silently turn into a different refund.
export function readFrozenPlan(session) {
  const raw=session.prepaid_rate_plan;
  if(raw==null || raw==='')return null;
  const invalid=()=>Object.assign(Error('Saqlangan tarif yozuvi buzilgan. Hisob-kitobni tekshiring.'),{statusCode:409,code:'INVALID_PRICE_PLAN'});
  let plan;
  try {plan=JSON.parse(raw);} catch {throw invalid();}
  const validRate=n=>Number.isFinite(n) && n>=0;
  if(Array.isArray(plan) && plan.length && plan.every(validRate))return plan;
  if(plan?.version!==2 || !Array.isArray(plan.segments) || !plan.segments.length)throw invalid();
  let previous=-Infinity;
  for(const part of plan.segments){
    if(!Array.isArray(part) || part.length!==3)throw invalid();
    const [from,to,amount]=part;
    if(!Number.isFinite(from) || !Number.isFinite(to) || from<previous || to<=from || !validRate(amount))throw invalid();
    previous=to;
  }
  return plan;
}

// Preserve already purchased prices, including fractional minutes and transferred
// sessions. Only newly purchased time uses the current tariff.
export function extendFrozenPricePlan(session, end) {
  const previous=readFrozenPlan(session);
  const start=Date.parse(session.started_at),until=Date.parse(session.ends_at);
  const segments=previous?.version===2 ? previous.segments : Array.isArray(previous)
    ? previous.map((rate,i)=>[start+i*60000,Math.min(until,start+(i+1)*60000),
        Number(rate)*Math.max(0,Math.min(1,(until-start)/60000-i))]).filter(([a,b])=>b>a)
    : [[start,until,Number(session.paid_amount)]];
  return {version:2,segments:[...segments,...frozenPriceSegments(session.computer_id,session.club_id,session.ends_at,end).segments]};
}
