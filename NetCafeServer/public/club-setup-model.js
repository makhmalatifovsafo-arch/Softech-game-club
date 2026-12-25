import {setupConnection} from './setup-connection.js';
export const steps=['rooms','computers','tariffs','review'];
export const dayNames=['Du','Se','Ch','Pa','Ju','Sh','Ya'];
export const newId=prefix=>prefix+'_'+crypto.randomUUID();
export {inside} from './desk-layout.js';
import {freePlaces,placementProblem} from './desk-layout.js';

export function placeInRoom(draft,pc,roomId){
  const room=draft.rooms.find(r=>r.id===roomId);
  if(!room){pc.roomId='';return;}
  if(pc.roomId===roomId&&!placementProblem(draft,pc))return;
  const [point]=freePlaces(draft,room,{exclude:[pc.id],limit:1,pc});
  if(!point)throw Error('Bo‘sh joy topilmadi. Xonani kattalashtiring yoki boshqa xonani tanlang.');
  Object.assign(pc,point,{roomId});
}
export function arrangeRoom(draft,roomId){
  const room=draft.rooms.find(r=>r.id===roomId);
  const pcs=draft.computers.filter(p=>p.roomId===roomId).sort((a,b)=>a.number-b.number);
  if(!room||!pcs.length)return;
  const places=freePlaces(draft,room,{exclude:pcs.map(c=>c.id),limit:pcs.length,pc:pcs.find(c=>/ps/i.test(c.name))});
  if(places.length<pcs.length)throw Error('Barcha kartalar sig‘madi. Xonani kattalashtiring. Avvalgi joylashuv saqlandi.');
  pcs.forEach((pc,i)=>Object.assign(pc,places[i]));
}
export function moveRoom(draft,id,x,y){
  const room=draft.rooms.find(r=>r.id===id);if(!room)return;
  const dx=x-room.x,dy=y-room.y;room.x=x;room.y=y;
  if(room.polygonPoints)room.polygonPoints=room.polygonPoints.map(p=>({x:p.x+dx,y:p.y+dy}));
  for(const pc of draft.computers.filter(c=>c.roomId===id)){pc.x+=dx;pc.y+=dy;}
}
export function addComputers(draft,roomId,count){
  if(!Number.isInteger(count)||count<1||draft.computers.length+count>500)throw Error('PC sonini tekshiring.');
  const room=draft.rooms.find(r=>r.id===(roomId||draft.rooms[0]?.id));
  if(!room)throw Error('Kompyuterlar uchun xonani tanlang.');
  const places=freePlaces(draft,room,{limit:count});
  if(places.length<count)throw Error('Avtomatik joylash uchun '+places.length+' ta bo‘sh joy topildi. Sonni kamaytiring yoki xonani kattalashtiring.');
  const taken=new Set(draft.computers.map(c=>c.number));let number=0;
  const added=places.map(point=>{
    do{number++;}while(taken.has(number));
    return {id:newId('pc'),number,name:'PC-'+String(number).padStart(2,'0'),roomId:room.id,ip:'',mac:'',...point};
  });
  draft.computers.push(...added);draft.expectedComputers=draft.computers.length;return added;
}
export function addComputer(draft,roomId){return addComputers(draft,roomId,1)[0];}
export function bindClient(draft,pcId,client){
  const pc=draft.computers.find(c=>c.id===pcId);if(!pc||!client?.connected)throw Error('Ulangan clientni tanlang.');
  const clean=value=>String(value||'').replace(/[:-]/g,'').toUpperCase();
  if(draft.computers.some(c=>c.id!==pcId&&(c.number===client.number||c.ip===client.ip||(client.mac&&clean(c.mac)===clean(client.mac)))))
    throw Error('Bu client boshqa PC’ga biriktirilgan. O‘sha PC’ni tanlang.');
  pc.number=client.number;pc.ip=client.ip;pc.mac=client.mac||'';
}
export function connected(pc,clients){
  return setupConnection(pc,clients).ok;
}
export function stepProblems(readiness,step){
  if(!readiness)return [];
  // Connecting every client is required at final readiness, but tariffs can be
  // prepared while an installer is still connecting the other computers.
  return [...readiness.issues,...(readiness.warnings||[])].filter(i=>step==='rooms'?i.step==='rooms':
    i.step===step&&(step!=='computers'||i.code!=='PC_OFFLINE'));
}
export function draftChanges(current,baseline){
  const rows=[];
  for(const [key,label] of [['rooms','Xona'],['computers','PC'],['tariffs','Tarif']]){
    const old=new Map(baseline[key].map(item=>[item.id,item]));
    for(const item of current[key]){
      const previous=old.get(item.id);old.delete(item.id);
      if(!previous)rows.push({label,name:item.name,kind:'Yangi',before:null,after:item});
      else if(JSON.stringify(item)!==JSON.stringify(previous))rows.push({label,name:item.name,kind:'O‘zgartirilgan',before:previous,after:item});
    }
    for(const previous of old.values())rows.push({label,name:previous.name,kind:'Olib tashlangan',before:previous,after:null});
  }
  return rows;
}
