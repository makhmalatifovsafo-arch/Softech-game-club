import { randomUUID } from 'node:crypto';

// One outstanding call per registered desk. No customer details in WS broadcasts.
const calls=new Map(),last=new Map();
export function requestHelp(db,manager,socket,now=Date.now()){
  const id=manager.socketToPcId.get(socket);
  if(!id||manager.clients.get(id)?.socket!==socket)return;
  const pc=db.prepare('SELECT club_id,pc_number,current_session_id FROM computers WHERE id=?').get(id);
  if(!pc)return;
  const old=calls.get(id);
  if(old&&old.expires>now&&old.session===pc.current_session_id)return 'waiting';
  if((last.get(id)??0)>now-30000)return 'slow';
  last.set(id,now);
  calls.set(id,{id:randomUUID(),pc:Number(pc.pc_number),club:pc.club_id,session:pc.current_session_id,expires:now+300000});
  manager.broadcast('HELP_QUEUE_CHANGED',{});
  return 'waiting';
}
export function helpQueue(db,club,now=Date.now()){
  const result=[];
  for(const [desk,call] of calls){
    if(call.expires<=now){calls.delete(desk);continue;}
    if(call.club!==club)continue;
    const row=db.prepare('SELECT current_session_id,pc_number FROM computers WHERE id=? AND club_id=?').get(desk,club);
    if(!row||row.current_session_id!==call.session||row.pc_number!==call.pc){calls.delete(desk);continue;}
    result.push({id:call.id,pc:call.pc,expires:call.expires});
  }
  return result;
}
export function takeHelp(db,manager,club,id,now=Date.now()){
  if(!helpQueue(db,club,now).some(row=>row.id===id))return false;
  for(const [desk,call] of calls){
    if(call.id!==id)continue;
    calls.delete(desk);
    manager.send(desk,'HELP_STATUS',{state:'accepted'});
    manager.broadcast('HELP_QUEUE_CHANGED',{});
    return true;
  }
  return false;
}
