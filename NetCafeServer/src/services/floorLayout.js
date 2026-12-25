import { createHash } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { roomShape, floorDraft, checkFloor } from '../../public/floor-geometry.js';

export {roomShape};
// BOOTCAMP_5V5 is stored on zones. The legacy computers.zone CHECK only
// accepts the three hardware categories, just as in clubSetupFinalize.
export const pcZone=type=>type==='PS5'||type==='PLAYSTATION'?'PLAYSTATION':type==='VIP'?'VIP':'STANDARD';
function stale(){
  throw Object.assign(Error('Xarita boshqa oynada o‘zgardi. Tahrirlashni yoping va qayta oching.'),{status:409});
}
export function readFloor(db,clubId){
  const zones=db.prepare('SELECT id,club_id,name,zone_type,x,y,width,height,color,polygon_points FROM zones WHERE club_id=? ORDER BY id').all(clubId);
  const computers=db.prepare(`SELECT c.id,c.pc_number AS pcNumber,c.pc_number AS computerId,c.name,c.ip_address AS ipAddress,
    c.zone,c.status,COALESCE(c.zone_id,g.zone_id) AS zoneId,COALESCE(g.grid_x,0) AS gridX,COALESCE(g.grid_y,0) AS gridY,
    COALESCE(g.x,0) AS x,COALESCE(g.y,0) AS y,COALESCE(g.rotation,0) AS rotation,COALESCE(g.is_visible,1) AS isVisible
    FROM computers c LEFT JOIN grid_layout g ON c.club_id=g.club_id AND g.computer_id=c.pc_number
    WHERE c.club_id=? AND c.pc_number>0 ORDER BY c.pc_number`).all(clubId);
  // A heartbeat, tariff change or session start does not move any desk.
  const stable=computers.map(({status,...pc})=>pc);
  const layoutVersion=createHash('sha256').update(JSON.stringify([clubId,zones,stable])).digest('hex');
  return {success:true,layoutVersion,zones,computers,canvasWidth:1800,canvasHeight:1100};
}

// Single-item CRUD is also used outside the editor. When editing, advance
// the caller's version only across its own acknowledged mutations.
export function guardFloor(db,clubId,req,res){
  const key='x-softech-layout';
  if(!req.headers[key])return ()=>{};
  if(req.headers[key]!==readFloor(db,clubId).layoutVersion)stale();
  return ()=>res.setHeader(key,readFloor(db,clubId).layoutVersion);
}
function matched(previous,incoming,transform){
  if(!Array.isArray(incoming)||previous.length!==incoming.length)stale();
  const byId=new Map(incoming.map(item=>[item.id,item]));
  return previous.map(old=>{
    const item=byId.get(old.id);
    if(!item)stale();
    return transform(old,item);
  });
}
function title(name){
  if(typeof name!=='string'||!name.trim()||name.length>80)throw Error('Xona yoki PC nomini tekshiring.');
  return name.trim();
}
export function saveFloor(db,clubId,body){
  db.exec('BEGIN IMMEDIATE');
  try{
    const current=readFloor(db,clubId);
    if(!body?.layoutVersion||current.layoutVersion!==body.layoutVersion)stale();
    const zones=matched(current.zones,body.zones,(old,z)=>{
      const {zone_type,color}=z;
      if(!['STANDARD','VIP','BOOTCAMP_5V5','PS5'].includes(zone_type)&&old.zone_type!==zone_type)throw Error('Xona turi noto‘g‘ri.');
      if(color!==old.color&&!/^#[a-f0-9]{6}$/i.test(color))throw Error('Xona rangini tekshiring.');
      const changed=['x','y','width','height','polygon_points'].some(k=>z[k]!==old[k]);
      return {...old,name:title(z.name),zone_type,color,...(changed?roomShape(z):{})};
    });
    const active=new Set(db.prepare("SELECT computer_id FROM sessions WHERE club_id=? AND status='ACTIVE'").all(clubId).map(s=>s.computer_id));
    const computers=matched(current.computers,body.computers,(old,p)=>{
      if(p.pcNumber!==old.pcNumber)stale();
      const {x,y,rotation,zoneId}=p;
      if(![x,y].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||![0,90,180,270].includes(rotation))throw Error(old.name+' koordinatalari noto‘g‘ri.');
      const room=zones.find(z=>z.id===zoneId);
      if(zoneId!=null&&!room)throw Error('Xona topilmadi.');
      const ipAddress=p.ipAddress?.trim()||old.ipAddress;
      if(ipAddress!==old.ipAddress&&!isIPv4(ipAddress))throw Error(old.name+' IP manzilini tekshiring.');
      const changedType=room&&current.zones.find(z=>z.id===zoneId)?.zone_type!==room.zone_type;
      if(active.has(old.id)&&(zoneId!==old.zoneId||changedType||ipAddress!==old.ipAddress))
        throw Error(old.name+' faol seansda. Xona, xona turi yoki IP manzilini seansdan keyin o‘zgartiring.');
      return {...old,name:title(p.name),x,y,rotation,zoneId,ipAddress,zone:room?pcZone(room.zone_type):old.zone};
    });
    checkFloor(floorDraft(current.zones,current.computers),floorDraft(zones,computers));
    const roomStmt=db.prepare('UPDATE zones SET name=?,zone_type=?,x=?,y=?,width=?,height=?,color=?,polygon_points=? WHERE id=? AND club_id=?');
    for(const z of zones)roomStmt.run(z.name,z.zone_type,z.x,z.y,z.width,z.height,z.color,z.polygon_points,z.id,clubId);
    const pcStmt=db.prepare('UPDATE computers SET name=?,ip_address=?,zone=?,zone_id=? WHERE id=? AND club_id=?');
    const grid=db.prepare(`INSERT INTO grid_layout(club_id,computer_id,grid_x,grid_y,x,y,rotation,zone_id,is_visible) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(club_id,computer_id) DO UPDATE SET grid_x=excluded.grid_x,grid_y=excluded.grid_y,x=excluded.x,y=excluded.y,
      rotation=excluded.rotation,zone_id=excluded.zone_id`);
    for(const p of computers){
      pcStmt.run(p.name,p.ipAddress,p.zone,p.zoneId,p.id,clubId);
      grid.run(clubId,p.pcNumber,Math.floor(p.x/120),Math.floor(p.y/120),p.x,p.y,p.rotation,p.zoneId,p.isVisible);
    }
    const {layoutVersion}=readFloor(db,clubId);
    db.exec('COMMIT');
    return {success:true,layoutVersion};
  }catch(error){db.exec('ROLLBACK');throw error;}
}
