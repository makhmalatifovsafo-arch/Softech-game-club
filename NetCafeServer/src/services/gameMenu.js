// Readiness is operational telemetry only. It never grants administrator access.
const shellStates=new Set(['ready','service','desktop','account','setup']);
export const playerState=value=>shellStates.has(value)?value:'legacy';
export function playerInventory(db,clubId,clients){
  const onsite=new Map(clients.map(c=>[c.pcId,c]));
  return db.prepare('SELECT id,pc_number FROM computers WHERE club_id=? AND pc_number>0 ORDER BY pc_number').all(clubId)
    .map(pc=>({pc:Number(pc.pc_number),state:onsite.has(pc.id)?playerState(onsite.get(pc.id).playerShell):'offline'}));
}
export function playerMenu(menu,state){
  // A pre-shell client must never interpret the new option as the old overlay.
  return menu.enabled&&!['ready','service','desktop'].includes(state)
    ? {enabled:false,revision:menu.revision,folders:[]} : menu;
}
export function shellStartIssue(state,enabled){
  if(state==='service')return 'Kompyuter texnik xizmatda. Avval Softech’ga qayting.';
  if(enabled&&state==='desktop')return 'Shell uchun o‘yinchi Windows hisobidan chiqib, qayta kiring.';
  if(enabled&&state==='account')return 'Shell uchun oddiy o‘yinchi hisobi kerak.';
  return null;
}

// Club-local preference. No commands, launch arguments or executable paths on the wire.
export function normalizeMenu(input) {
  if(typeof input?.enabled!=='boolean'||!Array.isArray(input.folders)||input.folders.length>8)return null;
  const folders=[],seen=new Set();
  for(const raw of input.folders){
    if(typeof raw!=='string'||raw.length>180)return null;
    const dir=raw.trim().replace(/\\+$/,'');
    if(!/^[A-Za-z]:\\[^\\]/.test(dir)||/[<>:"/|?*\x00-\x1f]/.test(dir.slice(2))||
       dir.slice(3).split('\\').some(p=>!p||/[. ]$/.test(p)||p.startsWith(' '))||
       /^[a-z]:\\(windows|users|programdata|program files( \(x86\))?|softechclient|softechserver)(\\|$)/i.test(dir)||
       /\.(exe|cmd|bat|ps1|lnk|com|msi)$/i.test(dir))return null;
    const key=dir.toLowerCase();
    if(!seen.has(key)){folders.push(dir);seen.add(key);}
  }
  return {enabled:input.enabled,folders};
}

export function readMenu(db,clubId) {
  const row=db.prepare('SELECT game_menu FROM club_settings WHERE club_id=?').get(clubId);
  if(row?.game_menu){
    try {
      const value=JSON.parse(row.game_menu),settings=normalizeMenu(value);
      if(settings&&Number.isSafeInteger(value.revision)&&value.revision>0)return {...settings,revision:value.revision};
    }catch{}
  }
  return {enabled:false,folders:[],revision:0};
}

export function saveMenu(db,clubId,input){
  const settings=normalizeMenu(input);
  if(!settings)return {status:400,error:'Mahalliy o‘yin papkalarini tekshiring. Masalan, D:\\ClubGames. Eng ko‘pi 8 ta papka.'};
  const current=readMenu(db,clubId);
  if(input.revision!==current.revision)return {status:409,error:'Sozlama boshqa oynada o‘zgardi. Bo‘limni qayta oching.'};
  const menu={...settings,revision:current.revision+1};
  db.prepare('INSERT INTO club_settings (club_id,game_menu) VALUES (?,?) ON CONFLICT(club_id) DO UPDATE SET game_menu=excluded.game_menu,updated_at=CURRENT_TIMESTAMP').run(clubId,JSON.stringify(menu));
  return {status:200,menu};
}
