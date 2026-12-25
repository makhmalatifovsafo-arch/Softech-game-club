// Older cashiers identify rooms by name. Prefer the stable ID when available.
export const keyOf=p=>Number.isSafeInteger(p.roomId)?'r'+p.roomId:'old:'+p.room;
export function roomNames(pcs){
 const labels=new Map(pcs.map(p=>[keyOf(p),p.room||'Umumiy zal']));
 const count=new Map();
 for(const name of labels.values())count.set(name,(count.get(name)||0)+1);
 for(const [key,name] of labels)if(count.get(name)>1&&key.startsWith('r'))
   labels.set(key,name+(key==='r0'?' · Xonasiz':' · №'+key.slice(1)));
 return labels;
}
const finite=n=>Number.isFinite(n)&&Math.abs(n)<=100000;
function inside([x,y],points){
 let yes=false;
 for(let i=0,j=points.length-1;i<points.length;j=i++){
   const [a,b]=points[i],[c,d]=points[j];
   if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)yes=!yes;
 }
 return yes;
}
export function planFor(choices,rooms){
 const r=rooms?.find(v=>v.id===choices[0]?.roomId);
 if(!r||![r.x,r.y,r.w,r.h].every(finite)||r.w<120||r.h<120||r.w>10000||r.h>10000)return null;
 const points=r.points??[[r.x,r.y],[r.x+r.w,r.y],[r.x+r.w,r.y+r.h],[r.x,r.y+r.h]];
 if(!Array.isArray(points)||points.length<3||points.length>128||
    points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(finite)))return null;
 const seats=[];
 for(const pc of choices){
   if(pc.roomId!==r.id||!finite(pc.x)||!finite(pc.y))return null;
   const x=pc.x+(r.ps?60:52),y=pc.y+(r.ps?43:41);
   if(x<r.x||y<r.y||x>r.x+r.w||y>r.y+r.h||!inside([x,y],points)||
      seats.some(s=>Math.abs(s.x-x)<78&&Math.abs(s.y-y)<76))return null;
   seats.push({x,y,pc});
 }
 return {...r,points,seats};
}
export function mapMarkup(plan,picked,zoom,esc){
 const {x,y,w,h,seats,points}=plan;
 const width=Math.ceil((w+40)*zoom),height=Math.ceil((h+40)*zoom);
 return `<div class="seat-map" tabindex="0" aria-label="Xona xaritasi. Surib ko‘rish mumkin."><div style="width:${width}px;height:${height}px">
   <svg aria-hidden="true" viewBox="${x-20} ${y-20} ${w+40} ${h+40}" preserveAspectRatio="none" width="100%" height="100%">
     <polygon points="${points.map(p=>p.join(',')).join(' ')}" stroke="#8cabc9" stroke-linejoin="round" stroke-width="3" vector-effect="non-scaling-stroke" fill="#1a2a41"/>
   </svg>
   ${seats.map(s=>{
     const p=s.pc,selected=picked.includes(p);
     return `<button type="button" data-do="seat" data-id="${esc(p.id)}" aria-label="PC-${Number(p.number)} · ${!p.free?'Yopiq':selected?'Tanlandi':'Bo‘sh'}" aria-pressed="${selected}" ${p.free?'':'disabled'}
       style="left:${(s.x-x+20)*zoom}px;top:${(s.y-y+20)*zoom}px">${String(Number(p.number)).padStart(2,'0')}</button>`;
   }).join('')}
 </div></div>
 <div class="seat-caption"><span>Bo‘sh</span><span>Tanlandi</span><span>Yopiq</span></div>`;
}
