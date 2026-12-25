import {polygonBounds,polygonProblem,penCorner,MIN_ROOM_SIZE,MAX_ROOM_SIZE} from './club-setup-geometry.js';
import {labelPosition,placementProblem,roomForDesk,freePlaces} from './desk-layout.js';
import {arrangeRoom} from './club-setup-model.js';

// One coordinate system for the cashier, the setup wizard and SQLite validation.
export function roomShape(zone){
  let points=zone.polygon_points;
  if(typeof points==='string')points=JSON.parse(points);
  if(points!=null){
    if(!Array.isArray(points)||points.some(p=>!p))throw Error('Xona burchaklari noto‘g‘ri.');
    const issue=polygonProblem(points);
    if(issue)throw Error(issue);
    return {...polygonBounds(points),polygon_points:JSON.stringify(points.map(({x,y})=>({x,y})))};
  }
  const {x,y,width,height}=zone;
  if(![x,y,width,height].every(Number.isFinite)||Math.max(Math.abs(x),Math.abs(y))>100000||
     Math.min(width,height)<MIN_ROOM_SIZE||Math.max(width,height)>MAX_ROOM_SIZE)
    throw Error('Xona koordinatalari yoki o‘lchami noto‘g‘ri. Eng kichik xona 120 × 120.');
  return {x,y,width,height,polygon_points:null};
}
export function floorDraft(zones,pcs){
  const rooms=zones.map(z=>{
    let polygonPoints=z.polygon_points;
    try{if(typeof polygonPoints==='string')polygonPoints=JSON.parse(polygonPoints);}catch{polygonPoints=null;}
    return {...z,type:z.zone_type,polygonPoints:Array.isArray(polygonPoints)?polygonPoints:null};
  });
  return {rooms,computers:pcs.map(p=>({...p,number:p.pcNumber,roomId:p.zoneId}))};
}
export function checkFloor(before,after){
  const previous=new Map(before.computers.map(pc=>[pc.id,pc]));
  for(const pc of after.computers){
    const prev=previous.get(pc.id);
    const moved=!prev||prev.roomId!==pc.roomId||prev.x!==pc.x||prev.y!==pc.y;
    if(!moved&&!pc.roomId)continue;
    const issue=placementProblem(after,pc);
    if(issue&&(moved||issue!==placementProblem(before,prev)))throw Error(pc.name+' — '+issue);
  }
}
function arrange(zones,pcs,id){
  const draft=floorDraft(zones,pcs);
  arrangeRoom(draft,id);
  checkFloor(floorDraft(zones,pcs),draft);
  draft.computers.forEach(({x,y,roomId},index)=>{if(roomId===id)Object.assign(pcs[index],{x,y});});
}
function capacity(zones,pcs,id){
  const draft=floorDraft(zones,pcs),room=draft.rooms.find(r=>r.id===id);
  const current=draft.computers.filter(c=>c.roomId===id);
  return {count:current.length,places:freePlaces(draft,room,{exclude:current.map(c=>c.id),pc:current.find(c=>/ps/i.test(c.name))}).length};
}
function landing(zones,pcs,pc){
  const draft=floorDraft(zones,pcs);
  const room=roomForDesk(draft.rooms,pc);
  const issue=placementProblem(draft,{...pc,roomId:room?.id});
  if(issue)throw Error(issue);
  return zones.find(z=>z.id===room.id);
}

export function translate(points,dx,dy){
  const box=polygonBounds(points);
  const clamp=(delta,start,extent,limit)=>Math.max(Math.min(0,-start),
    Math.min(Math.max(0,limit-start-extent),Math.round(delta)));
  dx=clamp(dx,box.x,box.width,1800);
  dy=clamp(dy,box.y,box.height,1100);
  const moved=points.map(p=>({x:p.x+dx,y:p.y+dy}));
  return {points:moved,dx,dy,bounds:polygonBounds(moved)};
}
export const label=points=>labelPosition({...polygonBounds(points),polygonPoints:points});
// Keep the current room ID (and all its tariffs) while reshaping its outline.
function handles(parent,polygon,points,position,commit){
  function knob(p,add){
    const button=document.createElement('button');
    button.type='button';
    button.title=add?'Burchak qo‘shish':'Burchakni suring. O‘chirish uchun o‘ng tugmani bosing.';
    button.setAttribute('aria-label',button.title);
    button.style.cssText='position:absolute;z-index:10;pointer-events:auto;width:16px;height:16px;transform:translate(-50%,-50%);border:2px solid #38bdf8;border-radius:50%;color:#0c2739;font:bold 13px/12px sans-serif;left:'+p.x+'px;top:'+p.y+'px;background:'+(add?'#a5f3fc;cursor:pointer':'white;cursor:move');
    if(add)button.textContent='+';
    button.onmousedown=e=>{e.preventDefault();e.stopPropagation();};
    button.onclick=e=>e.stopPropagation();
    parent.appendChild(button);
    return button;
  }
  points.forEach((p,i)=>{
    const next=points[(i+1)%points.length];
    if(Math.hypot(next.x-p.x,next.y-p.y)>36&&points.length<128){
      const mid={x:(p.x+next.x)/2,y:(p.y+next.y)/2};
      knob(mid,true).onclick=e=>{e.stopPropagation();commit([...points.slice(0,i+1),mid,...points.slice(i+1)]);};
    }
    const handle=knob(p,false);
    handle.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();commit(points.filter((_,idx)=>idx!==i));};
    handle.onmousedown=e=>{
      e.stopPropagation();e.preventDefault();
      if(e.button!==0)return;
      const draft=points.slice();
      function move(event){
        if(!handle.isConnected)return;
        const point=position(event);
        draft[i]=point;
        handle.style.left=point.x+'px';handle.style.top=point.y+'px';
        polygon.setAttribute('points',draft.map(v=>v.x+','+v.y).join(' '));
      }
      function end(){
        window.removeEventListener('mousemove',move);
        window.removeEventListener('mouseup',end);
        window.removeEventListener('blur',end);
        if(handle.isConnected&&draft[i]!==p)commit(draft);
      }
      window.addEventListener('mousemove',move);
      window.addEventListener('mouseup',end);
      window.addEventListener('blur',end);
    };
  });
}
if(typeof window!=='undefined')window.SoftechFloor=Object.freeze({translate,label,polygonProblem,penCorner,roomShape,floorDraft,checkFloor,arrange,capacity,landing,handles});
